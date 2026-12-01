-- YaERP 2.0 - Ordoro integration.
-- Orders imported from Ordoro carry source 'ordoro' and import_key
-- 'ordoro:<Ordoro order number>'.

ALTER TABLE trade_orders DROP CONSTRAINT IF EXISTS trade_orders_source_check;
ALTER TABLE trade_orders
    ADD CONSTRAINT trade_orders_source_check
    CHECK (source IN ('manual', 'ai_import', 'excel_import', 'ordoro'));

-- One Ordoro API key pair per employee; only employees with an enabled
-- account see the Ordoro import and label printing.
CREATE TABLE IF NOT EXISTS trade_ordoro_accounts (
    user_id              BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    api_key              VARCHAR(200) NOT NULL,
    api_secret_encrypted TEXT NOT NULL,
    company_name         VARCHAR(200) NOT NULL DEFAULT '',
    enabled              BOOLEAN NOT NULL DEFAULT TRUE,
    last_import_at       TIMESTAMPTZ,
    updated_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
