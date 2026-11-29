/**
 * Platform billing order ops client (Basic Auth).
 *
 * Task 2 convention (backend may land in parallel):
 * - GET  /platform/billing/orders/:id
 * - POST /platform/billing/orders/:id/transition  { status, reason }
 */
import { api, requireReason } from './api.js';
import type { OrderTransitionStatus, SelfServeOrder } from './selfServeApi.js';

export type { OrderTransitionStatus };

export function getPlatformBillingOrder(id: string): Promise<SelfServeOrder> {
  return api(`/platform/billing/orders/${encodeURIComponent(id)}`);
}

export function transitionBillingOrder(
  id: string,
  status: OrderTransitionStatus,
  reason: string | undefined | null,
): Promise<SelfServeOrder> {
  return api(`/platform/billing/orders/${encodeURIComponent(id)}/transition`, {
    method: 'POST',
    body: JSON.stringify({ status, reason: requireReason(reason) }),
  });
}
