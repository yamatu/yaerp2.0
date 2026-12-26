-- 096_trade_customer_pool_and_procurement_quotes.sql
--
-- 1. Separate trade customers into two explicit lifecycle pools:
--      * 'cooperating' (合作中客户 / 客户池): customers with >= 1 real non-quote, non-cancelled order
--      * 'unconverted' (未成交客户): quote-only or never-ordered prospects
--    Backfill is 100% idempotent and safe to run on production.
--
-- 2. Add supplier_website_name across trade_suppliers, trade_order_items, and
--    trade_supplier_quotes, plus explicit salesperson_id attribution on supplier quotes.
--
-- 3. Create trade_procurement_quotes + trade_procurement_quote_images so procurement
--    can enter standalone or order-linked quotes attributed to a specific salesperson
--    with strict separation between internal cost/supplier/website/link data and
--    sales-callable quote price, weight, and product photos.
--
-- 4. Lock down trade_quote_sheet_bindings.allow_sales_cost_ref = FALSE so sales
--    roles can never read supplier cost prices from bound quote sheets.

-- ============================================================================
-- 1. Customer Cooperation Stage (合作中 vs 未成交)
-- ============================================================================

ALTER TABLE trade_customers
    ADD COLUMN IF NOT EXISTS cooperation_stage VARCHAR(24) NOT NULL DEFAULT 'unconverted',
    ADD COLUMN IF NOT EXISTS first_order_at    TIMESTAMPTZ;

ALTER TABLE trade_customers
    DROP CONSTRAINT IF EXISTS trade_customers_cooperation_stage_check;
ALTER TABLE trade_customers
    ADD CONSTRAINT trade_customers_cooperation_stage_check
    CHECK (cooperation_stage IN ('unconverted', 'cooperating'));

CREATE INDEX IF NOT EXISTS idx_trade_customers_coop_stage
    ON trade_customers (cooperation_stage, updated_at DESC, id DESC)
    WHERE deleted_at IS NULL;

UPDATE trade_customers c
SET cooperation_stage = CASE
        WHEN EXISTS (
            SELECT 1
            FROM trade_orders o
            WHERE o.customer_id = c.id
              AND o.deleted_at IS NULL
              AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation', 'cancelled')
        ) THEN 'cooperating'
        ELSE 'unconverted'
    END,
    first_order_at = COALESCE(
        c.first_order_at,
        (
            SELECT MIN(COALESCE(o.deal_date::timestamptz, o.created_at))
            FROM trade_orders o
            WHERE o.customer_id = c.id
              AND o.deleted_at IS NULL
              AND o.stage NOT IN ('inquiry', 'supplier_quote', 'quotation', 'cancelled')
        )
    )
WHERE c.deleted_at IS NULL;

-- ============================================================================
-- 2. Supplier Website Name & Salesperson Attribution on Existing Trade Tables
-- ============================================================================

ALTER TABLE trade_suppliers
    ADD COLUMN IF NOT EXISTS website_name VARCHAR(120) NOT NULL DEFAULT '';

ALTER TABLE trade_order_items
    ADD COLUMN IF NOT EXISTS supplier_website_name VARCHAR(120) NOT NULL DEFAULT '';

ALTER TABLE trade_supplier_quotes
    ADD COLUMN IF NOT EXISTS supplier_website_name VARCHAR(120) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS salesperson_id        BIGINT REFERENCES users(id) ON DELETE SET NULL;

UPDATE trade_supplier_quotes q
SET salesperson_id = o.owner_id
FROM trade_orders o
WHERE q.order_id = o.id
  AND q.salesperson_id IS NULL;

-- ============================================================================
-- 3. Dedicated Procurement Quote & Sales-Callable Quote Pool
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS trade_procurement_quote_code_seq START WITH 1;

CREATE TABLE IF NOT EXISTS trade_procurement_quotes (
    id                      BIGSERIAL PRIMARY KEY,
    quote_code              VARCHAR(40)    NOT NULL UNIQUE,
    salesperson_id          BIGINT         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    order_id                BIGINT         REFERENCES trade_orders(id) ON DELETE SET NULL,
    order_item_id           BIGINT         REFERENCES trade_order_items(id) ON DELETE SET NULL,
    supplier_quote_id       BIGINT         REFERENCES trade_supplier_quotes(id) ON DELETE SET NULL,
    sku                     VARCHAR(160)   NOT NULL DEFAULT '',
    product_name            VARCHAR(240)   NOT NULL DEFAULT '',
    specification           TEXT           NOT NULL DEFAULT '',
    quantity                NUMERIC(18, 4) NOT NULL DEFAULT 1,
    unit                    VARCHAR(40)    NOT NULL DEFAULT '件',
    supplier_id             BIGINT         REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    supplier_name           VARCHAR(240)   NOT NULL DEFAULT '',
    supplier_website_name   VARCHAR(120)   NOT NULL DEFAULT '',
    supplier_link           TEXT           NOT NULL DEFAULT '',
    cost_currency           VARCHAR(16)    NOT NULL DEFAULT 'CNY',
    cost_unit_price         NUMERIC(18, 4) NOT NULL DEFAULT 0,
    exchange_rate           NUMERIC(14, 6) NOT NULL DEFAULT 0,
    markup_percent          NUMERIC(10, 4) NOT NULL DEFAULT 0,
    profit_unit_cny         NUMERIC(18, 4) NOT NULL DEFAULT 0,
    profit_total_cny        NUMERIC(18, 4) NOT NULL DEFAULT 0,
    callable_currency       VARCHAR(16)    NOT NULL DEFAULT 'USD',
    callable_unit_price     NUMERIC(18, 4) NOT NULL DEFAULT 0,
    weight_kg               NUMERIC(14, 4) NOT NULL DEFAULT 0,
    moq                     NUMERIC(18, 4) NOT NULL DEFAULT 0,
    lead_time_days          INTEGER        NOT NULL DEFAULT 0,
    valid_until             DATE,
    internal_notes          TEXT           NOT NULL DEFAULT '',
    public_notes            TEXT           NOT NULL DEFAULT '',
    created_by              BIGINT         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    updated_by              BIGINT         REFERENCES users(id) ON DELETE SET NULL,
    created_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    deleted_at              TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_trade_proc_quotes_salesperson
    ON trade_procurement_quotes (salesperson_id, updated_at DESC, id DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_proc_quotes_sku_lower
    ON trade_procurement_quotes (LOWER(sku))
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_trade_proc_quotes_order
    ON trade_procurement_quotes (order_id)
    WHERE deleted_at IS NULL AND order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_trade_proc_quotes_supplier_quote_active
    ON trade_procurement_quotes (supplier_quote_id)
    WHERE supplier_quote_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS trade_procurement_quote_images (
    id                   BIGSERIAL PRIMARY KEY,
    procurement_quote_id BIGINT      NOT NULL REFERENCES trade_procurement_quotes(id) ON DELETE CASCADE,
    attachment_id        BIGINT      NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    caption              TEXT        NOT NULL DEFAULT '',
    sort_order           INTEGER     NOT NULL DEFAULT 0,
    uploaded_by          BIGINT      REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (procurement_quote_id, attachment_id)
);

CREATE INDEX IF NOT EXISTS idx_trade_proc_quote_images_quote
    ON trade_procurement_quote_images (procurement_quote_id, sort_order ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_trade_proc_quote_images_attachment
    ON trade_procurement_quote_images (attachment_id);

-- ============================================================================
-- 4. Hard Security Lockdown: Disable Sales Cost Reference on Quote Sheets
-- ============================================================================

UPDATE trade_quote_sheet_bindings
SET allow_sales_cost_ref = FALSE
WHERE allow_sales_cost_ref IS DISTINCT FROM FALSE;

ALTER TABLE trade_quote_sheet_bindings
    ALTER COLUMN allow_sales_cost_ref SET DEFAULT FALSE;
