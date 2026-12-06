-- YaERP 2.0 - User delegations (impersonation / acting-as-salesperson)
-- and enhanced Ordoro order linkage for label printing and deduplication.

CREATE TABLE IF NOT EXISTS user_delegations (
    id             BIGSERIAL PRIMARY KEY,
    operator_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    can_edit       BOOLEAN NOT NULL DEFAULT TRUE,
    note           TEXT NOT NULL DEFAULT '',
    created_by     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (operator_id, target_user_id),
    CHECK (operator_id <> target_user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_delegations_operator ON user_delegations(operator_id);
CREATE INDEX IF NOT EXISTS idx_user_delegations_target ON user_delegations(target_user_id);

ALTER TABLE trade_orders ADD COLUMN IF NOT EXISTS ordoro_order_number VARCHAR(120) NOT NULL DEFAULT '';
ALTER TABLE trade_orders ADD COLUMN IF NOT EXISTS ordoro_account_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_trade_orders_ordoro_order_number
    ON trade_orders(ordoro_order_number)
    WHERE ordoro_order_number <> '';

UPDATE trade_orders
SET ordoro_order_number = SUBSTRING(import_key FROM 8)
WHERE source = 'ordoro'
  AND import_key LIKE 'ordoro:%'
  AND ordoro_order_number = '';

UPDATE trade_orders
SET ordoro_account_user_id = owner_id
WHERE source = 'ordoro'
  AND ordoro_account_user_id IS NULL
  AND owner_id IS NOT NULL;
