-- Support dedicated Ordoro bundled-total accounting template alongside itemized order quotes.
-- In 'ordoro_bundled' mode, Ordoro's imported gross payment (e.g. $667.80) is stored directly
-- on the order rather than artificially dividing into fake per-SKU unit prices; profit is
-- computed strictly as (ordoro_gross_amount - payment_fee_amount) * exchange_rate_cny
--   - SUM(effective_qty * purchase_price_cny) - actual_freight_cny - additional_cost_cny.

ALTER TABLE trade_orders
  ADD COLUMN IF NOT EXISTS pricing_mode VARCHAR(32) NOT NULL DEFAULT 'itemized',
  ADD COLUMN IF NOT EXISTS ordoro_gross_amount DOUBLE PRECISION NOT NULL DEFAULT 0;
