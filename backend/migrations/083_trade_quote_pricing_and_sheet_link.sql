-- YaERP 2.0: 采购报价加价利润算法、多轮砍价重算、供应商商品超链接、选填重量与报价表只增不改删双向联动

ALTER TABLE trade_supplier_quotes
    ADD COLUMN IF NOT EXISTS supplier_link          TEXT           NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS quote_currency         VARCHAR(16)    NOT NULL DEFAULT 'USD',
    ADD COLUMN IF NOT EXISTS exchange_rate          NUMERIC(14, 6) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS markup_percent         NUMERIC(10, 4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS quoted_unit_price      NUMERIC(18, 4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS profit_unit_cny        NUMERIC(18, 4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS profit_total_cny       NUMERIC(18, 4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS weight_kg              NUMERIC(14, 4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS round_no               INTEGER        NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS parent_quote_id        BIGINT         REFERENCES trade_supplier_quotes(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS adjust_mode            VARCHAR(40)    NOT NULL DEFAULT 'initial',
    ADD COLUMN IF NOT EXISTS sheet_synced_binding_id BIGINT        REFERENCES trade_quote_sheet_bindings(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS sheet_synced_row       INTEGER        NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_trade_supplier_quotes_item_round
    ON trade_supplier_quotes(order_id, order_item_id, round_no DESC, id DESC);

ALTER TABLE trade_order_items
    ADD COLUMN IF NOT EXISTS supplier_link TEXT           NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS weight_kg     NUMERIC(14, 4) NOT NULL DEFAULT 0;

ALTER TABLE trade_quote_sheet_bindings
    ADD COLUMN IF NOT EXISTS auto_append_enabled  BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS allow_sales_cost_ref BOOLEAN NOT NULL DEFAULT TRUE;
