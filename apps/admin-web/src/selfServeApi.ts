/** 控制面自助 API（无 Basic Auth） */
export class SelfServeError extends Error {
  errCode?: string;
  constructor(message: string, errCode?: string) {
    super(message);
    this.errCode = errCode;
  }
}

async function selfServe<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...init, headers });
  const contentType = res.headers.get('content-type') ?? '';
  const body = contentType.includes('json')
    ? ((await res.json()) as { errCode?: string; detail?: string; message?: string })
    : undefined;
  if (!res.ok) {
    throw new SelfServeError(
      body?.detail || body?.message || res.statusText || '请求失败',
      body?.errCode,
    );
  }
  return body as T;
}

export type BillingOrderStatus =
  | 'created'
  | 'awaiting_payment'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'manual_review'
  | 'refunded';

/** Customer-visible commercial progress from GET /self-serve/orders/:id */
export type CommercialProgress =
  | 'created'
  | 'awaiting_payment'
  | 'paid_provisioning'
  | 'paid_active'
  | 'expired'
  | 'failed'
  | 'manual_review'
  | 'refunded';

export type SelfServeOrder = {
  id: string;
  tenantId: string;
  days: number;
  amountCents: number;
  channel: 'mock' | 'wechat' | 'alipay';
  status: BillingOrderStatus;
  commercialProgress?: CommercialProgress;
  tenantStatus?: string;
  prepay?: {
    provider: string;
    /** Native/QR fields: WeChat `code_url`, Alipay `qr_code`, plus `outTradeNo`. */
    payload: { code_url?: string; qr_code?: string; outTradeNo?: string } & Record<string, string>;
  };
};

export type RegisterNextStep = 'trial_started' | 'needs_payment';

export type RegisterResult = {
  tenantId: string;
  status: string;
  email: string;
  verified?: boolean;
  nextStep: RegisterNextStep;
};

/** Progress values that end customer polling (no further auto-refresh needed). */
const POLL_TERMINAL: ReadonlySet<CommercialProgress> = new Set([
  'expired',
  'failed',
  'manual_review',
  'refunded',
  'paid_active',
]);

export function resolveOrderProgress(order: SelfServeOrder): CommercialProgress {
  if (order.commercialProgress) return order.commercialProgress;
  switch (order.status) {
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
      // Without enrichment, treat paid as settled (legacy); provisioning needs commercialProgress.
      return 'paid_active';
    case 'created':
    default:
      return 'created';
  }
}

/** Whether BillingPage should keep polling this order. */
export function shouldPollOrder(order: SelfServeOrder): boolean {
  const progress = resolveOrderProgress(order);
  if (POLL_TERMINAL.has(progress)) return false;
  return (
    progress === 'created' ||
    progress === 'awaiting_payment' ||
    progress === 'paid_provisioning'
  );
}

export function registerTenant(input: {
  name: string;
  email: string;
  plan?: string;
}): Promise<RegisterResult> {
  return selfServe('/self-serve/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function createBillingOrder(input: {
  tenantId: string;
  days: number;
  amountCents: number;
  channel?: 'mock' | 'wechat' | 'alipay';
}): Promise<SelfServeOrder> {
  return selfServe('/self-serve/orders', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getBillingOrder(id: string): Promise<SelfServeOrder> {
  return selfServe(`/self-serve/orders/${encodeURIComponent(id)}`);
}

export function mockPayOrder(id: string): Promise<SelfServeOrder> {
  return selfServe(`/self-serve/orders/${encodeURIComponent(id)}/pay`, { method: 'POST' });
}

/**
 * Platform admin order fallback (Task 2 convention).
 * POST /platform/billing/orders/:id/transition { status, reason }
 */
export type OrderTransitionStatus = 'manual_review' | 'failed' | 'paid' | 'refunded';
