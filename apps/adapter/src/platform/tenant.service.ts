/**
 * TenantService — M11 租户生命周期编排（spec tenant-registry, design D1/D2）
 *
 * Endpoints: create, provision, renew, suspend, resume, terminate, list, getDetail
 * Each success writes one audit entry per the spec's action vocabulary.
 */

import {
  Injectable,
  Optional,
  OnModuleDestroy,
  HttpException,
  HttpStatus,
  ConflictException,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Pool, types } from 'pg';
import { randomUUID } from 'crypto';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '../config/config.service.js';
import { AppLogger } from '../common/logger.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { TenantQuotaService, DEFAULT_QUOTA } from './tenant-quota.service.js';
import { TenantUsageService } from './tenant-usage.service.js';
import { TenantStateMachine } from './tenant.state-machine.js';
import type { TenantProvisioner } from './provisioner/provisioner.js';
import type { TenantSecretsService } from './tenant-secrets.service.js';
import type { TenantSyncService } from './tenant-sync.service.js';
import { ShellProvisioner } from './provisioner/shell-provisioner.js';
import {
  type CertificateProvider,
  type LicenseIssuer,
  CommandCertificateProvider,
  FakeCertificateProvider,
  FileCertificateProvider,
  WildcardCertificateProvider,
  NoopLicenseIssuer,
  ShellLicenseIssuer,
} from './certificate-provider.js';
import type {
  Tenant,
  TenantCreateInput,
  TenantDetail,
  TenantListResult,
  TenantQuota,
} from './tenant.entity.js';
import {
  HttpTenantInstanceClient,
  type TenantInstanceClient,
} from './tenant-instance.client.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function selectCertificateProvider(cfg: typeof ConfigService.instance): CertificateProvider {
  if (cfg.PLATFORM_TLS_MODE === 'wildcard') {
    const dir = cfg.PLATFORM_WILDCARD_CERT_DIR || cfg.PLATFORM_CERT_DIR;
    const base = cfg.PLATFORM_WILDCARD_BASE_DOMAIN;
    if (!base) {
      throw new Error('PLATFORM_WILDCARD_BASE_DOMAIN is required when PLATFORM_TLS_MODE=wildcard');
    }
    // fake 便于单测：仍走 Wildcard 域名校验，材料由 Fake 包装不适用 → 直接 Fake 仅当 provider=fake
    if (cfg.PLATFORM_TLS_PROVIDER === 'fake') {
      return {
        async issue(domain: string) {
          const host = domain.toLowerCase();
          const b = base.replace(/^\*\./, '').toLowerCase();
          if (!(host === b || host.endsWith(`.${b}`))) {
            throw new Error(`wildcard SNI domain mismatch: ${domain} not under ${b}`);
          }
          return new FakeCertificateProvider().issue(domain);
        },
      };
    }
    return new WildcardCertificateProvider(dir, base);
  }
  switch (cfg.PLATFORM_TLS_PROVIDER) {
    case 'fake':
      return new FakeCertificateProvider();
    case 'file':
      return new FileCertificateProvider(cfg.PLATFORM_CERT_DIR);
    case 'acme':
    case 'command':
      if (!cfg.PLATFORM_CERT_CMD) {
        throw new Error('PLATFORM_CERT_CMD is required when PLATFORM_TLS_PROVIDER=acme|command');
      }
      return new CommandCertificateProvider(cfg.PLATFORM_CERT_CMD, cfg.PLATFORM_CERT_DIR);
    default:
      throw new Error(
        `unsupported PLATFORM_TLS_PROVIDER="${cfg.PLATFORM_TLS_PROVIDER}" (supported: file, acme, command, fake)`,
      );
  }
}

function selectLicenseIssuer(cfg: typeof ConfigService.instance): LicenseIssuer {
  switch (cfg.LICENSE_ISSUER) {
    case 'noop':
      return new NoopLicenseIssuer();
    case 'shell':
      return new ShellLicenseIssuer(
        cfg.LICENSE_ISSUER_BIN,
        cfg.LICENSE_ISSUER_KEY,
        cfg.LICENSE_ISSUER_OUT_DIR,
        60_000,
        cfg.LICENSE_SIGN_CMD ?? '',
      );
    default:
      throw new Error(`unsupported LICENSE_ISSUER="${cfg.LICENSE_ISSUER}" (supported: shell, noop)`);
  }
}

@Injectable()
export class TenantService implements OnModuleDestroy {
  private readonly logger = new AppLogger('TenantService');
  private readonly pool: Pool;
  private provisioner: TenantProvisioner;

  constructor(
    private readonly audit: PlatformAuditService,
    private readonly quota: TenantQuotaService,
    private readonly usage: TenantUsageService,
    _config: ConfigService,
    @Optional() private readonly secrets?: TenantSecretsService,
    @Optional() private readonly tenantSync?: TenantSyncService,
  ) {
    this.pool = new Pool({
      connectionString: ConfigService.instance.DATABASE_URL,
      max: 5,
    });
    // Default: ShellProvisioner; tests can substitute
    this.provisioner = new ShellProvisioner(ConfigService.instance);

    const cfg = ConfigService.instance;
    if (cfg.PLATFORM_ENABLED && process.env.NODE_ENV === 'production') {
      if (cfg.PLATFORM_TLS_PROVIDER === 'fake') {
        throw new Error('PLATFORM_TLS_PROVIDER=fake is not allowed when PLATFORM_ENABLED in production');
      }
      if (cfg.LICENSE_ISSUER === 'noop') {
        throw new Error('LICENSE_ISSUER=noop is not allowed when PLATFORM_ENABLED in production');
      }
    }
    this.certProvider = selectCertificateProvider(cfg);
    this.licenseIssuer = selectLicenseIssuer(cfg);
    this.instanceClient = new HttpTenantInstanceClient({
      scheme: cfg.PLATFORM_INSTANCE_SCHEME ?? 'https',
      verifyTls: cfg.PLATFORM_VERIFY_TLS !== false,
      timeoutMs: cfg.PLATFORM_INSTANCE_TIMEOUT_MS ?? 8000,
    });
  }

  private certProvider: CertificateProvider;
  private licenseIssuer: LicenseIssuer;
  private instanceClient: TenantInstanceClient;

  setCertificateProvider(p: CertificateProvider): void {
    this.certProvider = p;
  }

  setLicenseIssuer(p: LicenseIssuer): void {
    this.licenseIssuer = p;
  }

  setInstanceClient(c: TenantInstanceClient): void {
    this.instanceClient = c;
  }

  // -------------------------------------------------------------------------
  // Create
  // -------------------------------------------------------------------------

  async create(input: TenantCreateInput, actor = 'system'): Promise<Tenant> {
    if (!input.name || input.name.trim() === '') {
      throw new BadRequestException({
        errCode: 'TENANT_NAME_EMPTY',
        detail: 'name is required and must be non-empty',
        field: 'name',
      });
    }

    const trimmedName = input.name.trim();
    // Check duplicate name among non-terminated tenants
    const dupRes = await this.pool.query(
      `SELECT id FROM tenant WHERE name = $1 AND status <> 'terminated' AND deleted_at IS NULL`,
      [trimmedName],
    );
    if (dupRes.rows.length > 0) {
      throw new ConflictException({
        errCode: 'TENANT_NAME_DUPLICATE',
        detail: `tenant name "${trimmedName}" already exists`,
      });
    }

    const now = new Date();
    const expiredAt = input.subscriptionExpiresAt
      ? new Date(input.subscriptionExpiresAt).toISOString()
      : new Date(now.getTime() + 365 * 86_400_000).toISOString();

    const plan = input.plan === 'enhanced' ? 'enhanced' : 'standard';
    const tenancyMode = input.tenancyMode === 'shared' ? 'shared' : 'dedicated';
    const fingerprint = input.fingerprint?.trim() || null;
    const res = await this.pool.query(
      `INSERT INTO tenant (id, name, contact, plan, tenancy_mode, fingerprint, status, host, port, database_url, created_at, updated_at, expired_at, last_provision_log, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'created', $7, nextval('tenant_port_seq'), NULL, $8, $8, $9, NULL, NULL)
       RETURNING id, name, contact, plan, tenancy_mode, fingerprint, status, host, port, database_url, created_at, updated_at, expired_at, last_provision_log, deleted_at`,
      [randomUUID(), trimmedName, input.contact ?? null, plan, tenancyMode, fingerprint, input.domain ?? null, now.toISOString(), expiredAt],
    );

    const tenant = mapTenantRow(res.rows[0]);

    // Default quota
    await this.quota.ensureDefaultQuota(tenant.id);

    // Audit tenant.create
    await this.audit.append({
      action: 'tenant.create',
      actor,
      tenantId: tenant.id,
      payload: {
        tenantId: tenant.id,
        name: tenant.name,
        plan: input.plan ?? null,
        subscriptionExpiresAt: tenant.expiredAt,
      },
    });

    this.logger.log({ detail: 'tenant-create', tenantId: tenant.id, plan: input.plan });
    return tenant;
  }

  // -------------------------------------------------------------------------
  // Provision
  // -------------------------------------------------------------------------

  async provision(tenantId: string, actor = 'system'): Promise<Tenant> {
    const provisionStart = Date.now();
    const tenant = await this.requireTenant(tenantId);

    // Assert created → provisioning
    TenantStateMachine.assertTransition(tenant.status, 'provisioning');

    // Update to provisioning in DB
    await this.pool.query(
      `UPDATE tenant SET status = 'provisioning', updated_at = NOW() WHERE id = $1`,
      [tenantId],
    );

    try {
      const issueFingerprint = this.resolveLicenseFingerprint(tenant);
      if (ConfigService.instance.LICENSE_ISSUER === 'shell' && !issueFingerprint) {
        throw new BadRequestException({
          errCode: 'LICENSE_FINGERPRINT_MISSING',
          detail: 'tenant.fingerprint or PLATFORM_LICENSE_FINGERPRINT is required for shell license issuance',
        });
      }
      if (tenant.tenancyMode === 'shared') {
        return this.provisionShared(tenant, actor, provisionStart, issueFingerprint);
      }
      if (!tenant.port) {
        const portRes = await this.pool.query(`SELECT nextval('tenant_port_seq') AS port`);
        tenant.port = Number(portRes.rows[0]?.port ?? 30000);
      }
      const quotaForSeed = await this.quota.getQuota(tenantId);
      // 密钥与 env（幂等）；渲染器只消费 tenant.env
      const secretsResult = await this.secrets?.ensure(tenantId);
      const missingSecrets = (await this.secrets?.missingRequired(tenantId)) ?? [];
      if (missingSecrets.length > 0) {
        throw new BadRequestException({
          errCode: 'TENANT_SECRETS_MISSING',
          detail: 'tenant WeCom secrets are required before provisioning',
          missing: missingSecrets,
        });
      }
      const envFile = secretsResult?.envFile
        ?? `${ConfigService.instance.PLATFORM_COMPOSE_DIR}/${tenantId}/tenant.env`;
      await this.provisioner.render(tenant, envFile);
      await this.writeTenantSeed(tenant, quotaForSeed);
      // TLS 证书（失败 → 回滚 + provisioning_failed），落盘供 nginx 使用
      const cert = await this.certProvider.issue(tenant.host ?? tenant.id);
      await this.writeCertFiles(tenantId, cert);
      // 订阅期授权（必须在实例启动前落盘，否则 production 启动强校验会退出）
      const quota = quotaForSeed;
      await this.licenseIssuer.issue({
        id: tenant.id,
        host: tenant.host,
        fingerprint: issueFingerprint || undefined,
        expiresAtMs: tenant.expiredAt ? Date.parse(tenant.expiredAt) : Date.now() + 365 * 86_400_000,
        maxChats: quota?.maxChats,
      });
      await this.syncLicenseFile(tenant.id);
      // Up
      await this.provisioner.up(tenant);
      // Probe
      const timeoutMs = ConfigService.instance.PLATFORM_PROVISION_TIMEOUT_MS;
      const healthy = await this.provisioner.probe(tenant, timeoutMs);

      if (!healthy) {
        // Probe timeout → down + provisioning_failed
        try {
          await this.provisioner.down(tenant, false);
        } catch {
          // best-effort cleanup; ignore
        }
        await this.pool.query(
          `UPDATE tenant SET status = 'provisioning_failed', last_provision_log = 'probe timeout', updated_at = NOW()
           WHERE id = $1`,
          [tenantId],
        );
        await this.audit.append({
          action: 'tenant.provision',
          actor,
          tenantId,
          payload: { tenantId, error: 'probe timeout' },
        });
        throw new InternalServerErrorException({
          errCode: 'TENANT_PROVISION_TIMEOUT',
          detail: 'health probe timed out after ' + timeoutMs + 'ms',
        });
      }

      // Success → active
      this.logger.timing({ detail: 'tenant-provision', tenantId, status: 'active' }, Date.now() - provisionStart);
      await this.pool.query(
        `UPDATE tenant SET status = 'active', host = $2, port = $3, database_url = $4,
                tls_cert_ref = $5, secrets_ref = $6, last_provision_log = $7, updated_at = NOW()
         WHERE id = $1`,
        [tenantId, tenant.host, tenant.port, tenant.databaseUrl, `${ConfigService.instance.PLATFORM_COMPOSE_DIR}/${tenantId}/nginx/certs`, secretsResult?.secretsRef ?? null, this.adminConsoleSummary()],
      );
      await this.audit.append({
        action: 'tenant.provision',
        actor,
        tenantId,
        payload: { tenantId, instanceHost: tenant.host, instancePort: tenant.port, composeFilePath: provisionerPath(tenantId) },
      });
      await this.tenantSync?.sync(tenantId);

      if (this.secrets) {
        await this.postProvisionFingerprintRebind(tenantId, actor, issueFingerprint).catch(() => undefined);
      }

      return this.requireTenant(tenantId);
    } catch (err) {
      // On compose command failure → provisioning_failed
      this.logger.error({ detail: 'tenant-provision-failed', tenantId, err: (err as Error).message });
      const errorMsg = (err as Error).message || 'unknown provision error';
      // Best-effort down (do not drop volumes yet — provisioning may retry)
      try {
        await this.provisioner.down(tenant, false);
      } catch {
        // ignore
      }
      await this.pool.query(
        `UPDATE tenant SET status = 'provisioning_failed', last_provision_log = $2, updated_at = NOW()
         WHERE id = $1`,
        [tenantId, errorMsg.slice(0, 5000)],
      );
      await this.audit.append({
        action: 'tenant.provision',
        actor,
        tenantId,
        payload: { tenantId, error: errorMsg.slice(0, 500) },
      });
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Trial / paid activation (self-serve commercial loop)
  // -------------------------------------------------------------------------

  /** Mark a freshly registered tenant as trialing (free trial path). */
  async startTrial(tenantId: string, days = 14, actor = 'self-serve'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);
    if (tenant.status !== 'created' && tenant.status !== 'trialing') {
      throw new HttpException(
        {
          errCode: 'TENANT_TRIAL_FORBIDDEN',
          detail: `startTrial not allowed from status "${tenant.status}"`,
          currentStatus: tenant.status,
        },
        HttpStatus.CONFLICT,
      );
    }
    if (tenant.status === 'created') {
      TenantStateMachine.assertTransition('created', 'trialing');
    }
    const trialDays = Number.isInteger(days) && days > 0 ? days : 14;
    const expiredAt = new Date(Date.now() + trialDays * 86_400_000).toISOString();
    await this.pool.query(
      `UPDATE tenant SET status = 'trialing', expired_at = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, expiredAt],
    );
    await this.audit.append({
      action: 'tenant.create',
      actor,
      tenantId,
      payload: { tenantId, trial: true, trialDays },
    });
    return this.requireTenant(tenantId);
  }

  /**
   * First-purchase settlement: set subscription window then provision.
   * Used when tenant is not yet serving (created / trialing / provisioning_failed).
   */
  async activateFromPayment(tenantId: string, days: number, actor = 'system'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);
    const from = tenant.status;
    if (
      from !== 'created' &&
      from !== 'trialing' &&
      from !== 'provisioning_failed' &&
      from !== 'provisioning'
    ) {
      throw new HttpException(
        {
          errCode: 'TENANT_ACTIVATE_FORBIDDEN',
          detail: `activateFromPayment not allowed from status "${from}"`,
          currentStatus: from,
        },
        HttpStatus.CONFLICT,
      );
    }
    if (!Number.isInteger(days) || days < 1) {
      throw new BadRequestException({
        errCode: 'TENANT_ACTIVATE_INVALID',
        detail: 'days must be a positive integer',
      });
    }
    const expiredAt = new Date(Date.now() + days * 86_400_000).toISOString();
    await this.pool.query(
      `UPDATE tenant SET expired_at = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, expiredAt],
    );
    if (from === 'provisioning') {
      // Already mid-provision; subscription window updated, do not re-enter provision.
      return this.requireTenant(tenantId);
    }
    return this.provision(tenantId, actor);
  }

  // -------------------------------------------------------------------------
  // Renew
  // -------------------------------------------------------------------------

  async renew(tenantId: string, days: number, actor = 'system'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);

    const fromStatus = tenant.status;
    // Renew: already-serving tenants (active/grace) or paused/suspended resume+extend
    if (
      fromStatus !== 'active' &&
      fromStatus !== 'grace' &&
      fromStatus !== 'paused' &&
      fromStatus !== 'suspended'
    ) {
      throw new HttpException(
        {
          errCode: 'TENANT_RENEW_FORBIDDEN',
          detail: `renew not allowed from status "${fromStatus}"`,
          currentStatus: fromStatus,
        },
        HttpStatus.CONFLICT,
      );
    }

    if (!Number.isInteger(days) || days < 1) {
      throw new BadRequestException({
        errCode: 'TENANT_RENEW_INVALID',
        detail: 'days must be a positive integer',
      });
    }

    const beforeExpiresAt = tenant.expiredAt
      ? new Date(tenant.expiredAt).toISOString()
      : null;
    // spec「Renewal extends subscription」：在现有 expired_at 基础上累加 days
    // （例：10 天后到期 + renew 90 天 → 100 天后到期）；无 expired_at 时从 now 起算
    const baseMs = beforeExpiresAt ? new Date(beforeExpiresAt).getTime() : Date.now();
    const afterExpiresAt = new Date(
      baseMs + days * 86_400_000,
    ).toISOString();

    // Renew lands on active (grace/paused/suspended resume into serving)
    const toStatus: import('./tenant.entity.js').TenantStatus = 'active';
    if (toStatus !== fromStatus) {
      TenantStateMachine.assertTransition(fromStatus, toStatus);
    }

    // 先签发新 license，再落订阅；签发失败不更新到期时间
    const quota = await this.quota.getQuota(tenantId);
    const issueFingerprint = this.resolveLicenseFingerprint(tenant);
    if (ConfigService.instance.LICENSE_ISSUER === 'shell' && !issueFingerprint) {
      throw new BadRequestException({
        errCode: 'LICENSE_FINGERPRINT_MISSING',
        detail: 'tenant.fingerprint or PLATFORM_LICENSE_FINGERPRINT is required for shell license issuance',
      });
    }
    await this.licenseIssuer.issue({
      id: tenant.id,
      host: tenant.host,
      fingerprint: issueFingerprint || undefined,
      expiresAtMs: Date.parse(afterExpiresAt),
      maxChats: quota?.maxChats,
    });
    await this.syncLicenseFile(tenantId);

    await this.pool.query(
      `UPDATE tenant SET expired_at = $2, status = $3, updated_at = NOW() WHERE id = $1`,
      [tenantId, afterExpiresAt, toStatus],
    );

    await this.tenantSync?.sync(tenantId);
    // license 文件更新后重启 adapter 使新授权生效（无远端 reload 通道时的兜底）
    if (ConfigService.instance.LICENSE_ISSUER !== 'noop') {
      await this.provisioner.restart(tenant).catch(() => undefined);
    }
    await this.audit.append({
      action: 'tenant.renew',
      actor,
      tenantId,
      payload: {
        tenantId,
        days,
        beforeExpiresAt: beforeExpiresAt ?? null,
        afterExpiresAt,
        licenseIssued: true,
      },
    });

    return this.requireTenant(tenantId);
  }

  // -------------------------------------------------------------------------
  // Suspend
  // -------------------------------------------------------------------------

  async suspend(tenantId: string, actor = 'system'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);

    // Spec: suspend allowed from active or grace only; result status = paused
    if (tenant.status !== 'active' && tenant.status !== 'grace') {
      throw new HttpException(
        {
          errCode: 'TENANT_SUSPEND_FORBIDDEN',
          detail: `suspend not allowed from status "${tenant.status}"`,
          currentStatus: tenant.status,
          action: 'suspend',
        },
        HttpStatus.CONFLICT,
      );
    }

    // Assert transition (state machine allows active|grace → paused)
    TenantStateMachine.assertTransition(tenant.status, 'paused');

    await this.pool.query(
      `UPDATE tenant SET status = 'paused', updated_at = NOW() WHERE id = $1`,
      [tenantId],
    );

    // docker compose stop (best-effort; if no compose dir yet, skip)
    try {
      await this.provisioner.stop(tenant);
    } catch {
      // ignore: compose dir may not exist for created tenants
    }

    await this.tenantSync?.sync(tenantId);
    await this.audit.append({
      action: 'tenant.suspend',
      actor,
      tenantId,
      payload: { tenantId },
    });

    return this.requireTenant(tenantId);
  }

  // -------------------------------------------------------------------------
  // Resume
  // -------------------------------------------------------------------------

  async resume(tenantId: string, actor = 'system'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);

    // Spec: resume allowed only from paused
    if (tenant.status !== 'paused') {
      throw new HttpException(
        {
          errCode: 'TENANT_RESUME_FORBIDDEN',
          detail: `resume not allowed from status "${tenant.status}"`,
          currentStatus: tenant.status,
          action: 'resume',
        },
        HttpStatus.CONFLICT,
      );
    }

    TenantStateMachine.assertTransition('paused', 'active');

    await this.pool.query(
      `UPDATE tenant SET status = 'active', updated_at = NOW() WHERE id = $1`,
      [tenantId],
    );

    try {
      await this.provisioner.start(tenant);
    } catch {
      // ignore; instance may need re-provision
    }

    await this.tenantSync?.sync(tenantId);
    await this.audit.append({
      action: 'tenant.resume',
      actor,
      tenantId,
      payload: { tenantId },
    });

    return this.requireTenant(tenantId);
  }

  // -------------------------------------------------------------------------
  // Terminate
  // -------------------------------------------------------------------------

  async terminate(tenantId: string, actor = 'system'): Promise<Tenant> {
    // includeDeleted：已终止的租户被软删后，二次 terminate 仍需幂等返回
    const tenant = await this.requireTenant(tenantId, true);

    // Idempotent: already terminated → return as-is
    if (tenant.status === 'terminated') {
      return tenant;
    }

    // Assert transition (state machine allows all non-terminal → terminated)
    TenantStateMachine.assertTransition(tenant.status, 'terminated');

    const droppedDatabase = !!tenant.databaseUrl;

    // docker compose down -v (best-effort)
    try {
      await this.provisioner.down(tenant, true);
    } catch {
      // ignore
    }

    // DROP DATABASE (best-effort)
    if (droppedDatabase) {
      const dbName = extractDbName(tenant.databaseUrl!);
      const conn = await this.pool.connect().catch(() => null);
      if (conn && dbName) {
        try {
          // 只终止该租户库的连接，绝不能动适配层自身库
          await conn.query(
            'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
            [dbName],
          );
          await conn.query(`DROP DATABASE IF EXISTS "${dbName.replace(/"/g, '""')}"`);
        } catch {
          // ignore DROP DATABASE failures
        } finally {
          conn.release();
        }
      } else {
        conn?.release();
      }
    }

    await this.pool.query(
      `UPDATE tenant SET status = 'terminated', deleted_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [tenantId],
    );

    await this.audit.append({
      action: 'tenant.terminate',
      actor,
      tenantId,
      payload: { tenantId, droppedDatabase },
    });

    // 已软删（deleted_at 非空），返回时需 includeDeleted
    return this.requireTenant(tenantId, true);
  }

  // -------------------------------------------------------------------------
  // List
  // -------------------------------------------------------------------------

  async list(status?: string, limit = DEFAULT_LIMIT, offset = 0): Promise<TenantListResult> {
    const cappedLimit = Math.min(Math.max(limit, 1), MAX_LIMIT);
    const params: unknown[] = [];
    const whereClauses: string[] = ['deleted_at IS NULL'];

    if (status) {
      whereClauses.push(`status = $${params.length + 1}`);
      params.push(status);
    }

    const whereStr = whereClauses.join(' AND ');

    const countRes = await this.pool.query(
      `SELECT COUNT(*) AS cnt FROM tenant WHERE ${whereStr}`,
      params,
    );
    const total = Number(countRes.rows[0].cnt);

    const dataRes = await this.pool.query(
      `SELECT id, name, contact, plan, tenancy_mode, fingerprint, fingerprint_pending, status, host, port, database_url,
              created_at, updated_at, expired_at, last_provision_log, deleted_at
       FROM tenant WHERE ${whereStr}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, cappedLimit, offset],
    );

    return {
      total,
      limit: cappedLimit,
      offset,
      rows: dataRes.rows.map(mapTenantRow),
    };
  }

  // -------------------------------------------------------------------------
  // Get Detail (tenant + quota + today usage)
  // -------------------------------------------------------------------------

  async getDetail(tenantId: string): Promise<TenantDetail> {
    const tenant = await this.requireTenant(tenantId);
    const quota = await this.quota.getQuota(tenantId);
    const usageToday = await this.usage.todaySummary(tenantId);
    return { tenant, quota, usageToday };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  async requireTenant(id: string, includeDeleted = false): Promise<Tenant> {
    const res = await this.pool.query(
      `SELECT id, name, contact, plan, tenancy_mode, fingerprint, fingerprint_pending, status, host, port, database_url,
              created_at, updated_at, expired_at, last_provision_log, deleted_at
       FROM tenant WHERE id = $1${includeDeleted ? '' : ' AND deleted_at IS NULL'}`,
      [id],
    );
    if (res.rows.length === 0) {
      throw new NotFoundException({
        errCode: 'TENANT_NOT_FOUND',
        detail: `tenant ${id} not found`,
      });
    }
    return mapTenantRow(res.rows[0]);
  }

  /** Allow tests to inject a custom provisioner */
  setProvisioner(p: TenantProvisioner): void {
    this.provisioner = p;
  }

  /** 更新密钥后重启租户 adapter（FastGPT 初始化交接） */
  /** 记录一次运维 shell 访问（跳板/运维通道调用，不提供 shell 本身） */
  async recordShellAccess(
    tenantId: string,
    durationMs: number,
    actor = 'system',
  ): Promise<{ ok: true }> {
    const tenant = await this.requireTenant(tenantId);
    if (!Number.isInteger(durationMs) || durationMs < 1) {
      throw new BadRequestException({
        errCode: 'SHELL_ACCESS_DURATION_INVALID',
        detail: 'durationMs must be a positive integer',
      });
    }
    await this.audit.append({
      action: 'shell_access',
      actor,
      tenantId: tenant.id,
      payload: { tenantId: tenant.id, durationMs },
    });
    return { ok: true };
  }

  /** 租户联系人（升级/到期通知用） */
  async getContact(tenantId: string): Promise<string | null> {
    const res = await this.pool.query('SELECT contact FROM tenant WHERE id = $1 AND deleted_at IS NULL', [tenantId]);
    const contact = res.rows[0]?.contact;
    return contact === null || contact === undefined || String(contact).trim() === '' ? null : String(contact);
  }

  /**
   * 一次性交接生成的管理员/FastGPT 根口令。
   * 不写日志/审计，二次读取返回 410。
   */
  async handoffCredentials(tenantId: string, actor = 'system'): Promise<Record<string, string>> {
    const tenant = await this.requireTenant(tenantId);
    const handed = await this.pool.query(
      'SELECT credentials_handed_at FROM tenant WHERE id = $1',
      [tenantId],
    );
    if (handed.rows[0]?.credentials_handed_at) {
      throw new HttpException(
        { errCode: 'TENANT_CREDENTIALS_ALREADY_HANDED_OFF', detail: 'credentials were already handed off' },
        HttpStatus.GONE,
      );
    }
    if (!this.secrets) {
      throw new HttpException(
        { errCode: 'TENANT_SECRETS_UNAVAILABLE', detail: 'tenant secret service is not configured' },
        500,
      );
    }
    const bundle = await this.secrets.load(tenantId);
    const credentials: Record<string, string> = {};
    for (const key of ['ADMIN_PASSWORD', 'FASTGPT_ROOT_PASSWORD']) {
      if (bundle[key]) credentials[key] = bundle[key];
    }
    if (Object.keys(credentials).length === 0) {
      throw new HttpException(
        { errCode: 'TENANT_CREDENTIALS_MISSING', detail: 'no generated credentials available' },
        HttpStatus.CONFLICT,
      );
    }
    await this.pool.query(
      'UPDATE tenant SET credentials_handed_at = NOW(), updated_at = NOW() WHERE id = $1',
      [tenantId],
    );
    await this.audit.append({
      action: 'tenant.credentials',
      actor,
      tenantId: tenant.id,
      payload: { keys: Object.keys(credentials) },
    });
    return credentials;
  }

  /** 把签发器输出复制为租户实例挂载的 /app/license/license.lic */
  private async syncLicenseFile(tenantId: string): Promise<void> {
    const cfg = ConfigService.instance;
    const src = join(cfg.LICENSE_ISSUER_OUT_DIR, tenantId, 'license', 'license.lic');
    const destDir = join(cfg.PLATFORM_COMPOSE_DIR, tenantId, 'license');
    try {
      const license = await fs.readFile(src, 'utf8');
      await fs.mkdir(destDir, { recursive: true });
      await fs.writeFile(join(destDir, 'license.lic'), license, { mode: 0o600 });
    } catch {
      /* noop/测试签发器无落盘文件；实例启动时由部署方另行放置 */
    }
  }

  private adminConsoleSummary(): string {
    const cidrs = (ConfigService.instance.TENANT_ADMIN_ALLOW_CIDRS ?? '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    return cidrs.length === 0 ? 'admin_console=off' : `admin_console=on:${cidrs.join('|')}`;
  }

  async restart(tenantId: string, actor = 'system'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);
    await this.provisioner.restart(tenant);
    await this.audit.append({
      action: 'tenant.restart',
      actor,
      tenantId,
      payload: { tenantId },
    });
    await this.tenantSync?.sync(tenantId);
    return tenant;
  }

  /** 租户实例 DB 初始化种子：本租户状态与配额（供数据面 TenantGate 本地准入） */
  private async writeTenantSeed(tenant: Tenant, quota: TenantQuota | null): Promise<void> {
    const esc = (v: string | null | undefined) => (v ?? '').replace(/'/g, "''");
    const dir = `${ConfigService.instance.PLATFORM_COMPOSE_DIR}/${tenant.id}/initdb`;
    const sql = [
      `INSERT INTO tenant (id, name, status, host, port, expired_at, created_at, updated_at)`,
      `VALUES ('${tenant.id}', '${esc(tenant.name)}', 'active', '${esc(tenant.host)}', ${tenant.port ?? 0},`,
      `        ${tenant.expiredAt ? `'${esc(tenant.expiredAt)}'` : 'NULL'}, NOW(), NOW())`,
      `ON CONFLICT (id) DO NOTHING;`,
      `INSERT INTO tenant_quota (tenant_id, max_chats, max_storage_mb, max_api_calls, max_users, max_llm_tokens_per_month, max_docs, max_qa, max_asset_mb)`,
      `VALUES ('${tenant.id}', ${quota?.maxChats ?? 5}, ${quota?.maxStorageMb ?? 2048}, ${quota?.maxApiCalls ?? 5000}, ${quota?.maxUsers ?? 2}, ${quota?.maxLlmTokensPerMonth ?? 0}, ${quota?.maxDocs ?? 0}, ${quota?.maxQa ?? 0}, ${quota?.maxAssetMb ?? 0})`,
      `ON CONFLICT (tenant_id) DO NOTHING;`,
      '',
    ].join('\n');
    const fs = await import('node:fs/promises');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/99-tenant-seed.sql`, sql, { mode: 0o644 });
  }

  private async writeCertFiles(tenantId: string, cert: { cert: string; key: string }): Promise<void> {
    const dir = `${ConfigService.instance.PLATFORM_COMPOSE_DIR}/${tenantId}/nginx/certs`;
    const fs = await import('node:fs/promises');
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/fullchain.pem`, cert.cert, { mode: 0o644 });
    await fs.writeFile(`${dir}/privkey.pem`, cert.key, { mode: 0o600 });
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }

  /** 优先租户指纹，其次全局 PLATFORM_LICENSE_FINGERPRINT */
  resolveLicenseFingerprint(tenant: Tenant): string {
    const fromTenant = tenant.fingerprint?.trim() ?? '';
    if (fromTenant) return fromTenant;
    return ConfigService.instance.PLATFORM_LICENSE_FINGERPRINT?.trim() ?? '';
  }

  /** 运营重试：回采实例指纹（必要时自动重签 license） */
  async collectFingerprint(tenantId: string, actor = 'system'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);
    if (tenant.tenancyMode === 'shared') {
      throw new BadRequestException({
        errCode: 'FINGERPRINT_COLLECT_FORBIDDEN',
        detail: 'shared tenancy has no dedicated instance fingerprint',
      });
    }
    if (tenant.status !== 'active') {
      throw new HttpException(
        {
          errCode: 'FINGERPRINT_COLLECT_FORBIDDEN',
          detail: `collect not allowed from status "${tenant.status}"`,
          currentStatus: tenant.status,
        },
        HttpStatus.CONFLICT,
      );
    }
    const boundBefore = this.resolveLicenseFingerprint(tenant).trim().toLowerCase();
    const live = await this.collectLiveFingerprint(tenant);
    if (!live) {
      await this.markFingerprintPending(tenantId, true);
      await this.audit.append({
        action: 'license.reissue_failed',
        actor,
        tenantId,
        payload: { tenantId, phase: 'collect' },
      });
      throw new InternalServerErrorException({
        errCode: 'INSTANCE_FINGERPRINT_UNREACHABLE',
        detail: 'could not collect instance fingerprint',
      });
    }
    await this.pool.query(
      `UPDATE tenant SET fingerprint = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, live],
    );
    await this.audit.append({
      action: 'tenant.fingerprint_collect',
      actor,
      tenantId,
      payload: { tenantId },
    });
    if (live !== boundBefore) {
      try {
        await this.issueAndDeployLicense(tenantId, actor);
        await this.markFingerprintPending(tenantId, false);
        await this.audit.append({
          action: 'license.reissue',
          actor,
          tenantId,
          payload: { tenantId, trigger: 'collect-fingerprint' },
        });
      } catch (err) {
        await this.markFingerprintPending(tenantId, true);
        await this.audit.append({
          action: 'license.reissue_failed',
          actor,
          tenantId,
          payload: { tenantId, phase: 'reissue', error: (err as Error).message.slice(0, 200) },
        });
        throw err;
      }
    } else {
      await this.markFingerprintPending(tenantId, false);
    }
    return this.requireTenant(tenantId);
  }

  /** 运营重试：按当前 tenant.fingerprint 重签并下发 license + 热加载 */
  async reissueLicense(tenantId: string, actor = 'system'): Promise<Tenant> {
    const tenant = await this.requireTenant(tenantId);
    if (tenant.tenancyMode === 'shared') {
      throw new BadRequestException({
        errCode: 'LICENSE_REISSUE_FORBIDDEN',
        detail: 'shared tenancy has no dedicated instance license mount',
      });
    }
    if (tenant.status !== 'active') {
      throw new HttpException(
        {
          errCode: 'LICENSE_REISSUE_FORBIDDEN',
          detail: `reissue not allowed from status "${tenant.status}"`,
          currentStatus: tenant.status,
        },
        HttpStatus.CONFLICT,
      );
    }
    const fp = this.resolveLicenseFingerprint(tenant);
    if (ConfigService.instance.LICENSE_ISSUER === 'shell' && !fp) {
      throw new BadRequestException({
        errCode: 'LICENSE_FINGERPRINT_MISSING',
        detail: 'tenant.fingerprint or PLATFORM_LICENSE_FINGERPRINT is required for shell license issuance',
      });
    }
    try {
      await this.issueAndDeployLicense(tenantId, actor);
      await this.markFingerprintPending(tenantId, false);
      await this.audit.append({
        action: 'license.reissue',
        actor,
        tenantId,
        payload: { tenantId, trigger: 'reissue-license' },
      });
    } catch (err) {
      await this.markFingerprintPending(tenantId, true);
      await this.audit.append({
        action: 'license.reissue_failed',
        actor,
        tenantId,
        payload: { tenantId, phase: 'reissue', error: (err as Error).message.slice(0, 200) },
      });
      throw err;
    }
    return this.requireTenant(tenantId);
  }

  /** 开通/采集后回写实例指纹 */
  async setFingerprint(tenantId: string, fingerprint: string): Promise<Tenant> {
    const fp = fingerprint.trim();
    if (!/^[a-fA-F0-9]{64}$/.test(fp)) {
      throw new BadRequestException({
        errCode: 'LICENSE_FINGERPRINT_INVALID',
        detail: 'fingerprint must be 64 hex chars',
      });
    }
    await this.pool.query(
      `UPDATE tenant SET fingerprint = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, fp],
    );
    return this.requireTenant(tenantId);
  }

  /** dedicated 开通健康探测后：回采指纹 → 更新 → 必要时重签 license */
  private async postProvisionFingerprintRebind(
    tenantId: string,
    actor: string,
    issuedWithFingerprint: string,
  ): Promise<void> {
    const tenant = await this.requireTenant(tenantId);
    if (tenant.tenancyMode === 'shared') return;
    if (ConfigService.instance.LICENSE_ISSUER === 'noop') return;
    await this.runFingerprintRebind(tenantId, actor, issuedWithFingerprint);
  }

  private async runFingerprintRebind(
    tenantId: string,
    actor: string,
    issuedWithFingerprint: string,
  ): Promise<void> {
    const tenant = await this.requireTenant(tenantId);
    const live = await this.collectLiveFingerprint(tenant);
    if (!live) {
      await this.markFingerprintPending(tenantId, true);
      await this.audit.append({
        action: 'license.reissue_failed',
        actor,
        tenantId,
        payload: { tenantId, phase: 'collect', trigger: 'post-provision' },
      });
      return;
    }

    const issuedNorm = issuedWithFingerprint.trim().toLowerCase();
    const storedNorm = tenant.fingerprint?.trim().toLowerCase() ?? '';

    if (live === issuedNorm && storedNorm === live) {
      await this.markFingerprintPending(tenantId, false);
      return;
    }

    await this.pool.query(
      `UPDATE tenant SET fingerprint = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, live],
    );

    if (live === issuedNorm) {
      await this.markFingerprintPending(tenantId, false);
      await this.audit.append({
        action: 'tenant.fingerprint_collect',
        actor,
        tenantId,
        payload: { tenantId, trigger: 'post-provision' },
      });
      return;
    }

    try {
      await this.issueAndDeployLicense(tenantId, actor);
      await this.markFingerprintPending(tenantId, false);
      await this.audit.append({
        action: 'license.reissue',
        actor,
        tenantId,
        payload: { tenantId, trigger: 'post-provision' },
      });
    } catch (err) {
      await this.markFingerprintPending(tenantId, true);
      await this.audit.append({
        action: 'license.reissue_failed',
        actor,
        tenantId,
        payload: {
          tenantId,
          phase: 'reissue',
          trigger: 'post-provision',
          error: (err as Error).message.slice(0, 200),
        },
      });
    }
  }

  private async collectLiveFingerprint(tenant: Tenant): Promise<string | null> {
    if (!tenant.host || !tenant.port) return null;
    const token = (await this.secrets?.load(tenant.id))?.TENANT_SYNC_TOKEN?.trim();
    if (!token) return null;
    try {
      return await this.instanceClient.fetchFingerprint(
        { host: tenant.host, port: tenant.port },
        token,
      );
    } catch {
      return null;
    }
  }

  private async issueAndDeployLicense(tenantId: string, _actor: string): Promise<void> {
    const tenant = await this.requireTenant(tenantId);
    const issueFingerprint = this.resolveLicenseFingerprint(tenant);
    if (ConfigService.instance.LICENSE_ISSUER === 'shell' && !issueFingerprint) {
      throw new BadRequestException({
        errCode: 'LICENSE_FINGERPRINT_MISSING',
        detail: 'tenant.fingerprint or PLATFORM_LICENSE_FINGERPRINT is required for shell license issuance',
      });
    }
    const quota = await this.quota.getQuota(tenantId);
    await this.licenseIssuer.issue({
      id: tenant.id,
      host: tenant.host,
      fingerprint: issueFingerprint || undefined,
      expiresAtMs: tenant.expiredAt ? Date.parse(tenant.expiredAt) : Date.now() + 365 * 86_400_000,
      maxChats: quota?.maxChats,
    });
    await this.syncLicenseFile(tenantId);
    await this.reloadInstanceLicense(tenant);
  }

  private async reloadInstanceLicense(tenant: Tenant): Promise<void> {
    if (!tenant.host || !tenant.port) return;
    const adminPassword = (await this.secrets?.load(tenant.id))?.ADMIN_PASSWORD;
    if (!adminPassword) {
      await this.provisioner.restart(tenant);
      return;
    }
    const adminUser = ConfigService.instance.ADMIN_USER ?? 'admin';
    try {
      await this.instanceClient.reloadLicense(
        { host: tenant.host, port: tenant.port },
        adminUser,
        adminPassword,
      );
    } catch {
      await this.provisioner.restart(tenant);
    }
  }

  private async markFingerprintPending(tenantId: string, pending: boolean): Promise<void> {
    await this.pool.query(
      `UPDATE tenant SET fingerprint_pending = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, pending],
    );
  }

  /**
   * shared 模式：不启独立 compose，只登记租户并签发绑定指纹的 license 元数据。
   * 数据面靠 TENANT_ID / redis key 前缀做逻辑隔离。
   */
  private async provisionShared(
    tenant: Tenant,
    actor: string,
    provisionStart: number,
    issueFingerprint: string,
  ): Promise<Tenant> {
    const tenantId = tenant.id;
    const quota = await this.quota.getQuota(tenantId);
    if (issueFingerprint) {
      await this.licenseIssuer.issue({
        id: tenant.id,
        host: tenant.host,
        fingerprint: issueFingerprint,
        expiresAtMs: tenant.expiredAt ? Date.parse(tenant.expiredAt) : Date.now() + 365 * 86_400_000,
        maxChats: quota?.maxChats,
      });
    }
    await this.pool.query(
      `UPDATE tenant SET status = 'active', last_provision_log = $2, updated_at = NOW() WHERE id = $1`,
      [tenantId, 'shared-tenancy:logical-isolation'],
    );
    this.logger.timing({ detail: 'tenant-provision-shared', tenantId, status: 'active' }, Date.now() - provisionStart);
    await this.audit.append({
      action: 'tenant.provision',
      actor,
      tenantId,
      payload: { tenantId, tenancyMode: 'shared' },
    });
    return this.requireTenant(tenantId);
  }

}

function mapTenantRow(row: Record<string, unknown>): Tenant {
  return {
    id: String(row.id),
    name: String(row.name),
    contact: row.contact == null ? null : String(row.contact),
    plan: row.plan === 'enhanced' ? 'enhanced' : 'standard',
    tenancyMode: row.tenancy_mode === 'shared' ? 'shared' : 'dedicated',
    fingerprint: row.fingerprint == null ? null : String(row.fingerprint),
    fingerprintPending: row.fingerprint_pending === true || row.fingerprint_pending === 't',
    status: String(row.status) as Tenant['status'],
    host: row.host === null || row.host === undefined ? null : String(row.host),
    port: row.port === null || row.port === undefined ? null : Number(row.port),
    databaseUrl:
      row.database_url === null || row.database_url === undefined
        ? null
        : String(row.database_url),
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
    expiredAt:
      row.expired_at === null || row.expired_at === undefined
        ? null
        : new Date(row.expired_at as string).toISOString(),
    lastProvisionLog:
      row.last_provision_log === null || row.last_provision_log === undefined
        ? null
        : String(row.last_provision_log),
    deletedAt:
      row.deleted_at === null || row.deleted_at === undefined
        ? null
        : new Date(row.deleted_at as string).toISOString(),
  };
}

function provisionerPath(tenantId: string): string {
  return ConfigService.instance.PLATFORM_COMPOSE_DIR + '/' + tenantId + '/docker-compose.yml';
}

/**
 * 从 database_url 解析库名：既兼容连接串（postgresql://.../dbname），
 * 也兼容直接给库名的旧数据。
 */
function extractDbName(databaseUrl: string): string {
  if (databaseUrl.includes('://')) {
    try {
      return new URL(databaseUrl).pathname.replace(/^\//, '');
    } catch {
      return '';
    }
  }
  return databaseUrl;
}
