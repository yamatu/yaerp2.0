-- 066_trade_credits_and_shortages.sql
-- Support per-SKU out-of-stock refunds & customer store credit ledger
-- (so out-of-stock items refunded or held as customer credit for next-order
-- deduction keep both cash reconciliation and real profit 100% accurate).

ALTER TABLE trade_order_items
  ADD COLUMN IF NOT EXISTS cancelled_quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancel_settlement VARCHAR(32) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cancel_freight_refund DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT NOT NULL DEFAULT '';

ALTER TABLE trade_orders
  ADD COLUMN IF NOT EXISTS credit_applied_amount DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS trade_customer_credit_entries (
  id BIGSERIAL PRIMARY KEY,
  customer_id BIGINT NOT NULL REFERENCES trade_customers(id) ON DELETE CASCADE,
  order_id BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
  order_item_id BIGINT REFERENCES trade_order_items(id) ON DELETE SET NULL,
  entry_type VARCHAR(32) NOT NULL, -- shortage_credit | order_apply | refund_payout | manual_adjust
  currency VARCHAR(16) NOT NULL DEFAULT 'USD',
  amount DOUBLE PRECISION NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trade_customer_credit_entries_customer
  ON trade_customer_credit_entries(customer_id, currency, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_trade_customer_credit_entries_order
  ON trade_customer_credit_entries(order_id);

CREATE INDEX IF NOT EXISTS idx_trade_customer_credit_entries_item
  ON trade_customer_credit_entries(order_item_id);
