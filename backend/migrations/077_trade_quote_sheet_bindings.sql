-- Bind online spreadsheet sheets (e.g. inquiry / historical supplier quote sheets)
-- to Trade ERP so confirmed order creation, profit reconciliation, and supplier quote
-- entry can automatically match SKUs and pick historical supplier/selling quotes.

CREATE TABLE IF NOT EXISTS trade_quote_sheet_bindings (
    id BIGSERIAL PRIMARY KEY,
    workbook_id BIGINT NOT NULL REFERENCES workbooks(id) ON DELETE CASCADE,
    sheet_id BIGINT NOT NULL REFERENCES sheets(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT '',
    header_row INT NOT NULL DEFAULT -1,
    column_map JSONB NOT NULL DEFAULT '{}'::jsonb,
    supplier_currency VARCHAR(10) NOT NULL DEFAULT 'CNY',
    sales_currency VARCHAR(10) NOT NULL DEFAULT 'USD',
    priority INT NOT NULL DEFAULT 100,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    allow_sales_sell_price BOOLEAN NOT NULL DEFAULT FALSE,
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_trade_quote_sheet_bindings_sheet UNIQUE (sheet_id)
);

CREATE INDEX IF NOT EXISTS idx_trade_quote_sheet_bindings_active
    ON trade_quote_sheet_bindings (enabled, priority ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_trade_quote_sheet_bindings_workbook
    ON trade_quote_sheet_bindings (workbook_id);
