-- Expand billing_order lifecycle for commercial loop
-- created | awaiting_payment | paid | failed | expired | manual_review | refunded

ALTER TABLE billing_order DROP CONSTRAINT IF EXISTS billing_order_status_check;

ALTER TABLE billing_order
  ADD CONSTRAINT billing_order_status_check
  CHECK (status IN (
    'created',
    'awaiting_payment',
    'paid',
    'failed',
    'expired',
    'manual_review',
    'refunded'
  ));

-- awaiting_payment / created are unpaid; keep partial index useful for sweeps
DROP INDEX IF EXISTS idx_billing_order_status;
CREATE INDEX IF NOT EXISTS idx_billing_order_unpaid
  ON billing_order (status, created_at)
  WHERE status IN ('created', 'awaiting_payment');

COMMENT ON TABLE billing_order IS
  '自助计费订单；paid 后按租户状态分流 activate / renew';
