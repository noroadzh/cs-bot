/**
 * 自助计费：订单持久化 → 支付回调 → activate / renew 分流 + 审计
 * 微信/支付宝商户配置走 env；无凭证时 channel=mock（sandbox）
 */
import { BadRequestException, Injectable, Optional, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import { ConfigService } from '../config/config.service.js';
import { TenantService } from './tenant.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { AppLogger } from '../common/logger.js';
import { randomUUID } from 'crypto';
import {
  type PaymentChannel,
  type PaymentHttpPost,
  type PrepayArtifacts,
  resolvePaymentProvider,
} from './billing/payment-provider.js';
import type { TenantStatus } from './tenant.entity.js';

export type { PaymentChannel };

export type BillingOrderStatus =
  | 'created'
  | 'awaiting_payment'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'manual_review'
  | 'refunded';

/** Customer-visible commercial progress for polling / UI. */
export type CommercialProgress =
  | 'awaiting_payment'
  | 'paid_provisioning'
  | 'paid_active'
  | 'expired'
  | 'failed'
  | 'manual_review'
  | 'refunded'
  | 'created';

export interface BillingOrder {
  id: string;
  tenantId: string;
  days: number;
  amountCents: number;
  channel: PaymentChannel;
  status: BillingOrderStatus;
  createdAt: string;
  paidAt?: string;
  /** Populated by getOrder for self-serve polling. */
  commercialProgress?: CommercialProgress;
  tenantStatus?: string;
}

export type CreateOrderResult = BillingOrder & { prepay?: PrepayArtifacts };

/** Platform admin operator fallback targets (Task 2 commercial loop). */
export type OperatorOrderStatus = 'manual_review' | 'failed' | 'paid' | 'refunded';

const OPERATOR_STATUSES: ReadonlySet<string> = new Set([
  'manual_review',
  'failed',
  'paid',
  'refunded',
]);

/** Default unpaid order TTL (24h). Override via BILLING_ORDER_EXPIRE_HOURS when wired. */
const DEFAULT_ORDER_EXPIRE_MS = 24 * 60 * 60 * 1000;

const PRE_ACTIVATION: ReadonlySet<string> = new Set([
  'created',
  'trialing',
  'provisioning_failed',
]);

const RENEWABLE: ReadonlySet<string> = new Set([
  'active',
  'grace',
  'paused',
  'suspended',
]);

@Injectable()
export class BillingService implements OnModuleDestroy {
  private readonly logger = new AppLogger('BillingService');
  private readonly pool: Pool;
  private readonly paymentHttpPost?: PaymentHttpPost;
  private orderExpireMs = DEFAULT_ORDER_EXPIRE_MS;

  constructor(
    private readonly tenants: TenantService,
    private readonly audit: PlatformAuditService,
    @Optional() pool?: Pool,
    @Optional() paymentHttpPost?: PaymentHttpPost,
  ) {
    this.pool =
      pool ??
      new Pool({ connectionString: ConfigService.instance.DATABASE_URL, max: 5 });
    this.paymentHttpPost = paymentHttpPost;
    const hours = Number(
      (ConfigService.instance as { BILLING_ORDER_EXPIRE_HOURS?: number | string })
        .BILLING_ORDER_EXPIRE_HOURS,
    );
    if (Number.isFinite(hours) && hours > 0) {
      this.orderExpireMs = hours * 60 * 60 * 1000;
    }
  }

  /** Test / ops hook for unpaid deadline. */
  setOrderExpireMs(ms: number): void {
    this.orderExpireMs = ms;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }

  paymentConfigured(): boolean {
    return this.channelConfigured('wechat') || this.channelConfigured('alipay');
  }

  channelConfigured(channel: PaymentChannel): boolean {
    return resolvePaymentProvider(channel).configured();
  }

  async createOrder(input: {
    tenantId: string;
    days: number;
    amountCents: number;
    channel?: PaymentChannel;
  }): Promise<CreateOrderResult> {
    const channel: PaymentChannel =
      input.channel ?? (this.channelConfigured('wechat') ? 'wechat' : 'mock');
    const provider = resolvePaymentProvider(channel, { httpPost: this.paymentHttpPost });
    if (channel !== 'mock' && !provider.configured()) {
      throw new Error(`payment channel ${channel} is not configured`);
    }
    const id = randomUUID();
    const res = await this.pool.query(
      `INSERT INTO billing_order
         (id, tenant_id, days, amount_cents, channel, status, created_at)
       VALUES ($1,$2,$3,$4,$5,'created',now())
       RETURNING id, tenant_id, days, amount_cents, channel, status, created_at, paid_at`,
      [id, input.tenantId, input.days, input.amountCents, channel],
    );
    const order = mapRow(res.rows[0]);
    if (channel === 'mock') {
      return order;
    }
    const prepay = await provider.createPrepay(order);
    const updated = await this.pool.query(
      `UPDATE billing_order
          SET status = 'awaiting_payment'
        WHERE id = $1 AND status = 'created'
        RETURNING id, tenant_id, days, amount_cents, channel, status, created_at, paid_at`,
      [id],
    );
    const awaiting = updated.rows[0] ? mapRow(updated.rows[0]) : { ...order, status: 'awaiting_payment' as const };
    return { ...awaiting, prepay };
  }

  /** mock 直付：无凭证或 channel=mock；真实渠道须走 webhook */
  mockPayAllowed(order: BillingOrder): boolean {
    if (order.channel === 'mock') return true;
    return !this.paymentConfigured();
  }

  async mockPay(orderId: string): Promise<BillingOrder> {
    const order = await this.getOrder(orderId);
    if (!order) {
      throw new BadRequestException({ errCode: 'ORDER_NOT_FOUND' });
    }
    if (!this.mockPayAllowed(order)) {
      throw new BadRequestException({ errCode: 'PAYMENT_USE_WEBHOOK' });
    }
    return this.markPaid(orderId, 'mock-pay');
  }

  /**
   * 官方异步通知结算：校验渠道/金额后幂等 markPaid。
   * outTradeNo 映射订单 id。
   */
  async settleOfficialNotify(input: {
    channel: 'wechat' | 'alipay';
    outTradeNo: string;
    amountCents: number;
    actor: string;
  }): Promise<BillingOrder> {
    if (!this.channelConfigured(input.channel)) {
      throw new BadRequestException({ errCode: 'PAYMENT_NOT_CONFIGURED' });
    }
    const order = await this.getOrder(input.outTradeNo);
    if (!order) {
      throw new BadRequestException({ errCode: 'ORDER_NOT_FOUND' });
    }
    if (order.amountCents !== input.amountCents) {
      throw new BadRequestException({ errCode: 'PAYMENT_AMOUNT_MISMATCH' });
    }
    if (order.channel !== input.channel) {
      throw new BadRequestException({ errCode: 'PAYMENT_CHANNEL_MISMATCH' });
    }
    return this.markPaid(input.outTradeNo, input.actor);
  }

  async markPaid(
    orderId: string,
    actor = 'payment-webhook',
    opts?: { force?: boolean },
  ): Promise<BillingOrder> {
    const existing = await this.getOrderRaw(orderId);
    if (!existing) throw new Error(`order ${orderId} not found`);
    if (existing.status === 'paid') return this.enrichOrder(existing);
    if (existing.status === 'refunded') {
      throw new BadRequestException({ errCode: 'ORDER_NOT_PAYABLE', status: existing.status });
    }
    if (existing.status === 'expired' && !opts?.force) {
      throw new BadRequestException({ errCode: 'ORDER_NOT_PAYABLE', status: existing.status });
    }

    const tenant = await this.tenants.requireTenant(existing.tenantId);
    const outcome = resolvePaidOutcome(tenant.status);
    if (outcome === 'activate') {
      await this.tenants.activateFromPayment(existing.tenantId, existing.days, actor);
    } else {
      await this.tenants.renew(existing.tenantId, existing.days, actor);
    }

    const res = await this.pool.query(
      `UPDATE billing_order
          SET status = 'paid', paid_at = now()
        WHERE id = $1 AND status <> 'paid'
        RETURNING id, tenant_id, days, amount_cents, channel, status, created_at, paid_at`,
      [orderId],
    );
    const order = res.rows[0] ? mapRow(res.rows[0]) : existing;
    order.status = 'paid';
    order.paidAt = order.paidAt ?? new Date().toISOString();

    await this.audit.append({
      action: outcome === 'activate' ? 'tenant.provision' : 'tenant.renew',
      actor,
      tenantId: order.tenantId,
      payload: {
        orderId,
        days: order.days,
        channel: order.channel,
        billing: true,
        outcome,
      },
    });
    this.logger.log({ detail: 'billing-paid', orderId, tenantId: order.tenantId, outcome });
    return this.enrichOrder(order, tenant.status);
  }

  /**
   * Platform admin fallback: move order to manual_review | failed | paid | refunded.
   * Requires non-empty reason; paid reuses markPaid activate/renew once (idempotent).
   */
  async operatorTransition(
    orderId: string,
    input: { status: OperatorOrderStatus; reason: string; actor: string },
  ): Promise<BillingOrder> {
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!reason) {
      throw new BadRequestException({
        errCode: 'PLATFORM_REASON_REQUIRED',
        detail: 'reason is required',
      });
    }
    if (!OPERATOR_STATUSES.has(input.status)) {
      throw new BadRequestException({
        errCode: 'ORDER_STATUS_INVALID',
        detail: 'status must be manual_review|failed|paid|refunded',
      });
    }

    const existing = await this.getOrderRaw(orderId);
    if (!existing) {
      throw new BadRequestException({ errCode: 'ORDER_NOT_FOUND' });
    }

    let order: BillingOrder;
    if (input.status === 'paid') {
      order = await this.markPaid(orderId, input.actor, { force: true });
    } else {
      const res = await this.pool.query(
        `UPDATE billing_order
            SET status = $2
          WHERE id = $1
          RETURNING id, tenant_id, days, amount_cents, channel, status, created_at, paid_at`,
        [orderId, input.status],
      );
      order = res.rows[0] ? mapRow(res.rows[0]) : { ...existing, status: input.status };
    }

    await this.audit.append({
      action: 'billing.order.operator',
      actor: input.actor,
      tenantId: order.tenantId,
      payload: {
        orderId,
        channel: order.channel,
        outcome: input.status,
        reason,
      },
    });
    this.logger.log({
      detail: 'billing-operator-transition',
      orderId,
      tenantId: order.tenantId,
      outcome: input.status,
    });
    return this.enrichOrder(order);
  }

  async getOrder(id: string): Promise<BillingOrder | undefined> {
    const order = await this.getOrderRaw(id);
    if (!order) return undefined;
    const maybeExpired = await this.expireIfPastDeadline(order);
    return this.enrichOrder(maybeExpired);
  }

  /** Expire unpaid orders older than the configured deadline. */
  async expireUnpaidOrders(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - this.orderExpireMs).toISOString();
    const res = await this.pool.query(
      `UPDATE billing_order
          SET status = 'expired'
        WHERE status IN ('created', 'awaiting_payment')
          AND created_at < $1
        RETURNING id`,
      [cutoff],
    );
    return res.rowCount ?? res.rows.length;
  }

  private async getOrderRaw(id: string): Promise<BillingOrder | undefined> {
    const res = await this.pool.query(
      `SELECT id, tenant_id, days, amount_cents, channel, status, created_at, paid_at
         FROM billing_order WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? mapRow(res.rows[0]) : undefined;
  }

  private async expireIfPastDeadline(order: BillingOrder): Promise<BillingOrder> {
    if (order.status !== 'created' && order.status !== 'awaiting_payment') {
      return order;
    }
    const age = Date.now() - new Date(order.createdAt).getTime();
    if (age < this.orderExpireMs) return order;

    const res = await this.pool.query(
      `UPDATE billing_order
          SET status = 'expired'
        WHERE id = $1 AND status IN ('created', 'awaiting_payment')
        RETURNING id, tenant_id, days, amount_cents, channel, status, created_at, paid_at`,
      [order.id],
    );
    return res.rows[0] ? mapRow(res.rows[0]) : { ...order, status: 'expired' };
  }

  private async enrichOrder(
    order: BillingOrder,
    knownTenantStatus?: string,
  ): Promise<BillingOrder> {
    let tenantStatus = knownTenantStatus;
    if (tenantStatus === undefined && order.status === 'paid') {
      try {
        const t = await this.tenants.requireTenant(order.tenantId);
        tenantStatus = t.status;
      } catch {
        tenantStatus = undefined;
      }
    }
    return {
      ...order,
      tenantStatus,
      commercialProgress: resolveCommercialProgress(order.status, tenantStatus),
    };
  }
}

export function resolvePaidOutcome(status: TenantStatus | string): 'activate' | 'renew' {
  if (PRE_ACTIVATION.has(status)) return 'activate';
  if (RENEWABLE.has(status)) return 'renew';
  // Mid-provision or unknown: prefer activate retry for provisioning; else renew-safe statuses only
  if (status === 'provisioning') return 'activate';
  return 'activate';
}

export function resolveCommercialProgress(
  status: BillingOrderStatus,
  tenantStatus?: string,
): CommercialProgress {
  switch (status) {
    case 'awaiting_payment':
      return 'awaiting_payment';
    case 'expired':
      return 'expired';
    case 'failed':
      return 'failed';
    case 'manual_review':
      return 'manual_review';
    case 'refunded':
      return 'refunded';
    case 'paid':
      if (
        tenantStatus === 'provisioning' ||
        tenantStatus === 'created' ||
        tenantStatus === 'trialing' ||
        tenantStatus === 'provisioning_failed'
      ) {
        return 'paid_provisioning';
      }
      if (
        tenantStatus === 'active' ||
        tenantStatus === 'grace' ||
        tenantStatus === 'paused' ||
        tenantStatus === 'suspended'
      ) {
        return 'paid_active';
      }
      return 'paid_provisioning';
    case 'created':
    default:
      return 'created';
  }
}

function mapRow(row: Record<string, unknown>): BillingOrder {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    days: Number(row.days),
    amountCents: Number(row.amount_cents),
    channel: row.channel as PaymentChannel,
    status: row.status as BillingOrder['status'],
    createdAt: new Date(row.created_at as string).toISOString(),
    paidAt: row.paid_at ? new Date(row.paid_at as string).toISOString() : undefined,
  };
}
