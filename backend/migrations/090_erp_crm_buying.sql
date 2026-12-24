-- 090_erp_crm_buying.sql
-- Wave 2C: CRM Sales Pipeline & Standard Procurement / Buying Governance for YaERP 2.0
-- Strictly additive & 100% idempotent.
-- Zero breakage on trade_customers, trade_suppliers, trade_orders, trade_order_items,
-- and strictly decoupled from trade_customer_credit_entries (customer store credit).

-- ============================================================================
-- 1. Zero-Breakage Incremental Columns on Existing Master & Order Tables
-- ============================================================================

-- B2B Credit Control & CRM attributes on trade_customers
-- (Strictly DECOUPLED from trade_customer_credit_entries prepaid/shortage balance!)
ALTER TABLE trade_customers
    ADD COLUMN IF NOT EXISTS credit_limit          NUMERIC(18,4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS credit_limit_currency VARCHAR(8)    NOT NULL DEFAULT 'USD',
    ADD COLUMN IF NOT EXISTS overdue_threshold     NUMERIC(18,4) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS is_on_hold            BOOLEAN       NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS hold_release_date     DATE,
    ADD COLUMN IF NOT EXISTS default_price_list_id BIGINT,
    ADD COLUMN IF NOT EXISTS payment_terms_days    INT           NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS territory_id          BIGINT REFERENCES erp_territories(id) ON DELETE SET NULL;

-- Supplier Governance & Scorecard attributes on trade_suppliers
ALTER TABLE trade_suppliers
    ADD COLUMN IF NOT EXISTS supplier_group        VARCHAR(64)   NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS tax_id                VARCHAR(64)   NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS payment_terms_days    INT           NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS is_on_hold            BOOLEAN       NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_subcontractor      BOOLEAN       NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS scorecard_grade       VARCHAR(8)    NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS scorecard_score       NUMERIC(6,2)  NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS warn_po               BOOLEAN       NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS prevent_po            BOOLEAN       NOT NULL DEFAULT FALSE;

-- CRM Opportunity & Blanket Order linkage on trade_orders (delayed FK added in 093)
ALTER TABLE trade_orders
    ADD COLUMN IF NOT EXISTS crm_opportunity_id    BIGINT,
    ADD COLUMN IF NOT EXISTS blanket_order_id      BIGINT;

CREATE INDEX IF NOT EXISTS idx_trade_orders_crm_opp ON trade_orders (crm_opportunity_id) WHERE crm_opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_trade_orders_blanket ON trade_orders (blanket_order_id) WHERE blanket_order_id IS NOT NULL;

-- ============================================================================
-- 2. CRM: Sales Stages (Pre-seeded Standard Chinese B2B Pipeline)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_crm_sales_stages (
    id                  BIGSERIAL PRIMARY KEY,
    code                VARCHAR(32)  UNIQUE NOT NULL,
    name                VARCHAR(80)  NOT NULL,
    default_probability NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (default_probability BETWEEN 0 AND 100),
    sort_order          INT          NOT NULL DEFAULT 0,
    color               VARCHAR(24)  NOT NULL DEFAULT '#2F567E',
    is_closed_won       BOOLEAN      NOT NULL DEFAULT FALSE,
    is_closed_lost      BOOLEAN      NOT NULL DEFAULT FALSE,
    enabled             BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_crm_sales_stages (code, name, default_probability, sort_order, color, is_closed_won, is_closed_lost) VALUES
    ('initial_contact', '初步接触',   15.00,  10, '#3B82F6', FALSE, FALSE),
    ('qualification',   '需求确认',   30.00,  20, '#06B6D4', FALSE, FALSE),
    ('proposal',        '方案与报价', 50.00,  30, '#8B5CF6', FALSE, FALSE),
    ('negotiation',     '商务谈判',   75.00,  40, '#F59E0B', FALSE, FALSE),
    ('closed_won',      '赢单成交',   100.00, 50, '#10B981', TRUE,  FALSE),
    ('closed_lost',     '丢单关闭',   0.00,   60, '#EF4444', FALSE, TRUE)
ON CONFLICT (code) DO NOTHING;

-- ============================================================================
-- 3. CRM: Leads & Public Lead Pool (销售线索与公海池)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_crm_leads (
    id                       BIGSERIAL PRIMARY KEY,
    lead_no                  VARCHAR(48)   UNIQUE NOT NULL,
    lead_name                VARCHAR(200)  NOT NULL,
    company_name             VARCHAR(240)  NOT NULL DEFAULT '',
    contact_name             VARCHAR(160)  NOT NULL DEFAULT '',
    email                    VARCHAR(200)  NOT NULL DEFAULT '',
    phone                    VARCHAR(80)   NOT NULL DEFAULT '',
    whatsapp                 VARCHAR(120)  NOT NULL DEFAULT '',
    website                  VARCHAR(240)  NOT NULL DEFAULT '',
    country                  VARCHAR(120)  NOT NULL DEFAULT '',
    region                   VARCHAR(120)  NOT NULL DEFAULT '',
    territory_id             BIGINT REFERENCES erp_territories(id) ON DELETE SET NULL,
    source                   VARCHAR(48)   NOT NULL DEFAULT 'manual',
    utm_source               VARCHAR(120)  NOT NULL DEFAULT '',
    utm_medium               VARCHAR(120)  NOT NULL DEFAULT '',
    utm_campaign             VARCHAR(120)  NOT NULL DEFAULT '',
    status                   VARCHAR(32)   NOT NULL DEFAULT 'new'
                             CHECK (status IN ('new','contacted','replied','qualified','opportunity','converted','unqualified','do_not_contact')),
    qualification_status     VARCHAR(24)   NOT NULL DEFAULT 'unqualified'
                             CHECK (qualification_status IN ('unqualified','in_process','qualified')),
    is_pool                  BOOLEAN       NOT NULL DEFAULT FALSE,
    owner_id                 BIGINT REFERENCES users(id) ON DELETE SET NULL,
    claimed_at               TIMESTAMPTZ,
    first_response_at        TIMESTAMPTZ,
    first_response_seconds   BIGINT,
    next_followup_at         TIMESTAMPTZ,
    last_followup_at         TIMESTAMPTZ,
    converted_customer_id    BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    converted_opportunity_id BIGINT,
    converted_at             TIMESTAMPTZ,
    estimated_value          NUMERIC(18,4) NOT NULL DEFAULT 0,
    currency                 VARCHAR(8)    NOT NULL DEFAULT 'USD',
    tags                     JSONB         NOT NULL DEFAULT '[]'::jsonb,
    notes                    TEXT          NOT NULL DEFAULT '',
    custom_fields            JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by               BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_crm_leads_owner_status ON erp_crm_leads (owner_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_crm_leads_pool ON erp_crm_leads (is_pool, updated_at DESC) WHERE is_pool = TRUE;
CREATE INDEX IF NOT EXISTS idx_erp_crm_leads_followup ON erp_crm_leads (next_followup_at) WHERE next_followup_at IS NOT NULL;

-- ============================================================================
-- 4. CRM: Opportunities & Opportunity Items (商机看板与加权预测)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_crm_opportunities (
    id                      BIGSERIAL PRIMARY KEY,
    opp_no                  VARCHAR(48)   UNIQUE NOT NULL,
    title                   VARCHAR(240)  NOT NULL,
    lead_id                 BIGINT REFERENCES erp_crm_leads(id) ON DELETE SET NULL,
    customer_id             BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    stage_id                BIGINT        NOT NULL REFERENCES erp_crm_sales_stages(id) ON DELETE RESTRICT,
    status                  VARCHAR(24)   NOT NULL DEFAULT 'open'
                            CHECK (status IN ('open','won','lost','on_hold')),
    probability             NUMERIC(5,2)  NOT NULL DEFAULT 15.00 CHECK (probability BETWEEN 0 AND 100),
    currency                VARCHAR(8)    NOT NULL DEFAULT 'USD',
    expected_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    exchange_rate_cny       NUMERIC(14,6) NOT NULL DEFAULT 7.200000,
    expected_amount_cny     NUMERIC(18,4) NOT NULL DEFAULT 0,
    weighted_amount_cny     NUMERIC(18,4) NOT NULL DEFAULT 0,
    expected_close_date     DATE,
    owner_id                BIGINT        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    source                  VARCHAR(48)   NOT NULL DEFAULT 'manual',
    competitor_names        VARCHAR(300)  NOT NULL DEFAULT '',
    lost_reason             VARCHAR(160)  NOT NULL DEFAULT '',
    lost_detail             TEXT          NOT NULL DEFAULT '',
    lost_at                 TIMESTAMPTZ,
    won_at                  TIMESTAMPTZ,
    first_response_at       TIMESTAMPTZ,
    first_response_seconds  BIGINT,
    converted_order_id      BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    next_followup_at        TIMESTAMPTZ,
    last_followup_at        TIMESTAMPTZ,
    notes                   TEXT          NOT NULL DEFAULT '',
    custom_fields           JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_crm_opps_owner_stage ON erp_crm_opportunities (owner_id, stage_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_crm_opps_customer ON erp_crm_opportunities (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_crm_opps_status ON erp_crm_opportunities (status, expected_close_date);

CREATE TABLE IF NOT EXISTS erp_crm_opportunity_items (
    id              BIGSERIAL PRIMARY KEY,
    opportunity_id  BIGINT        NOT NULL REFERENCES erp_crm_opportunities(id) ON DELETE CASCADE,
    line_no         INT           NOT NULL DEFAULT 1,
    item_id         BIGINT,
    sku             VARCHAR(120)  NOT NULL DEFAULT '',
    product_name    VARCHAR(240)  NOT NULL,
    specification   TEXT          NOT NULL DEFAULT '',
    qty             NUMERIC(18,4) NOT NULL DEFAULT 1,
    unit            VARCHAR(32)   NOT NULL DEFAULT '件',
    expected_price  NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount          NUMERIC(18,4) NOT NULL DEFAULT 0,
    notes           TEXT          NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_crm_opp_items_opp ON erp_crm_opportunity_items (opportunity_id, line_no);

-- ============================================================================
-- 5. CRM: Unified Follow-Up Activities (跨线索/商机/客户统一跟进日志)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_crm_activities (
    id               BIGSERIAL PRIMARY KEY,
    entity_type      VARCHAR(24)  NOT NULL CHECK (entity_type IN ('lead','opportunity','customer')),
    entity_id        BIGINT       NOT NULL,
    activity_type    VARCHAR(24)  NOT NULL DEFAULT 'followup'
                     CHECK (activity_type IN ('followup','call','whatsapp','email','meeting','appointment','quote','note')),
    channel          VARCHAR(32)  NOT NULL DEFAULT '',
    summary          TEXT         NOT NULL,
    outcome          VARCHAR(160) NOT NULL DEFAULT '',
    next_followup_at TIMESTAMPTZ,
    scheduled_at     TIMESTAMPTZ,
    completed_at     TIMESTAMPTZ,
    status           VARCHAR(24)  NOT NULL DEFAULT 'done' CHECK (status IN ('planned','done','cancelled')),
    owner_id         BIGINT       NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_by       BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_crm_activities_entity ON erp_crm_activities (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_crm_activities_due ON erp_crm_activities (owner_id, status, next_followup_at);

-- ============================================================================
-- 6. CRM & Buying: Blanket Orders (销售/采购框架协议)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_blanket_orders (
    id                BIGSERIAL PRIMARY KEY,
    blanket_no        VARCHAR(48)   UNIQUE NOT NULL,
    order_type        VARCHAR(16)   NOT NULL CHECK (order_type IN ('selling','purchasing')),
    customer_id       BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    supplier_id       BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    title             VARCHAR(240)  NOT NULL DEFAULT '',
    currency          VARCHAR(8)    NOT NULL DEFAULT 'USD',
    from_date         DATE          NOT NULL,
    to_date           DATE          NOT NULL,
    allowance_percent NUMERIC(6,2)  NOT NULL DEFAULT 0,
    total_qty         NUMERIC(18,4) NOT NULL DEFAULT 0,
    ordered_qty       NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount      NUMERIC(18,4) NOT NULL DEFAULT 0,
    status            VARCHAR(24)   NOT NULL DEFAULT 'active'
                      CHECK (status IN ('draft','active','completed','expired','cancelled')),
    terms             TEXT          NOT NULL DEFAULT '',
    notes             TEXT          NOT NULL DEFAULT '',
    owner_id          BIGINT        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_blanket_orders_type_status ON erp_blanket_orders (order_type, status, to_date);

CREATE TABLE IF NOT EXISTS erp_blanket_order_items (
    id               BIGSERIAL PRIMARY KEY,
    blanket_order_id BIGINT        NOT NULL REFERENCES erp_blanket_orders(id) ON DELETE CASCADE,
    line_no          INT           NOT NULL DEFAULT 1,
    item_id          BIGINT,
    sku              VARCHAR(120)  NOT NULL DEFAULT '',
    product_name     VARCHAR(240)  NOT NULL,
    unit             VARCHAR(32)   NOT NULL DEFAULT '件',
    qty              NUMERIC(18,4) NOT NULL DEFAULT 0,
    ordered_qty      NUMERIC(18,4) NOT NULL DEFAULT 0,
    rate             NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount           NUMERIC(18,4) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erp_blanket_items_parent ON erp_blanket_order_items (blanket_order_id, line_no);

-- ============================================================================
-- 7. CRM: Sales Partners & Order Sales Team (渠道居间佣金与业绩分摊)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_sales_partners (
    id              BIGSERIAL PRIMARY KEY,
    partner_code    VARCHAR(32)  UNIQUE NOT NULL,
    name            VARCHAR(160) NOT NULL,
    partner_type    VARCHAR(32)  NOT NULL DEFAULT 'agent',
    contact_name    VARCHAR(120) NOT NULL DEFAULT '',
    email           VARCHAR(200) NOT NULL DEFAULT '',
    phone           VARCHAR(80)  NOT NULL DEFAULT '',
    territory_id    BIGINT REFERENCES erp_territories(id) ON DELETE SET NULL,
    commission_rate NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (commission_rate BETWEEN 0 AND 100),
    status          VARCHAR(24)  NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
    notes           TEXT         NOT NULL DEFAULT '',
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_order_sales_team (
    id                   BIGSERIAL PRIMARY KEY,
    order_id             BIGINT        NOT NULL REFERENCES trade_orders(id) ON DELETE CASCADE,
    sales_partner_id     BIGINT REFERENCES erp_sales_partners(id) ON DELETE SET NULL,
    user_id              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    allocated_percentage NUMERIC(6,2)  NOT NULL DEFAULT 100 CHECK (allocated_percentage >= 0 AND allocated_percentage <= 100),
    commission_rate      NUMERIC(6,2)  NOT NULL DEFAULT 0,
    incentives           NUMERIC(18,4) NOT NULL DEFAULT 0,
    notes                TEXT          NOT NULL DEFAULT '',
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_order_sales_team_order ON erp_order_sales_team (order_id);

-- ============================================================================
-- 8. Buying: Material Requests (请购 / 调拨 / 领料 / 生产 / 委外需求单)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_material_requests (
    id                       BIGSERIAL PRIMARY KEY,
    mr_no                    VARCHAR(48)  UNIQUE NOT NULL,
    purpose                  VARCHAR(32)  NOT NULL DEFAULT 'purchase'
                             CHECK (purpose IN ('purchase','material_transfer','material_issue','manufacture','subcontracting','customer_provided')),
    doc_status               VARCHAR(24)  NOT NULL DEFAULT 'draft'
                             CHECK (doc_status IN ('draft','pending_approval','submitted','cancelled')),
    status                   VARCHAR(32)  NOT NULL DEFAULT 'draft'
                             CHECK (status IN ('draft','pending','partially_ordered','ordered','partially_received','received','stopped','cancelled')),
    target_warehouse_id      BIGINT,
    required_date            DATE         NOT NULL DEFAULT CURRENT_DATE,
    auto_created_via_reorder BOOLEAN      NOT NULL DEFAULT FALSE,
    source_order_id          BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    per_ordered              NUMERIC(6,2) NOT NULL DEFAULT 0,
    per_received             NUMERIC(6,2) NOT NULL DEFAULT 0,
    department_id            BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    notes                    TEXT         NOT NULL DEFAULT '',
    custom_fields            JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_by               BIGINT       NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    submitted_by             BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at             TIMESTAMPTZ,
    created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_mr_status ON erp_material_requests (doc_status, status, required_date);

CREATE TABLE IF NOT EXISTS erp_material_request_items (
    id                  BIGSERIAL PRIMARY KEY,
    material_request_id BIGINT        NOT NULL REFERENCES erp_material_requests(id) ON DELETE CASCADE,
    line_no             INT           NOT NULL DEFAULT 1,
    item_id             BIGINT,
    sku                 VARCHAR(120)  NOT NULL DEFAULT '',
    product_name        VARCHAR(240)  NOT NULL,
    specification       TEXT          NOT NULL DEFAULT '',
    qty                 NUMERIC(18,4) NOT NULL DEFAULT 0,
    ordered_qty         NUMERIC(18,4) NOT NULL DEFAULT 0,
    received_qty        NUMERIC(18,4) NOT NULL DEFAULT 0,
    unit                VARCHAR(32)   NOT NULL DEFAULT '件',
    warehouse_id        BIGINT,
    required_date       DATE,
    trade_order_id      BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    trade_order_item_id BIGINT REFERENCES trade_order_items(id) ON DELETE SET NULL,
    notes               TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_mr_items_parent ON erp_material_request_items (material_request_id, line_no);

-- ============================================================================
-- 9. Buying: Request for Quotation (多供应商询比价与中标管理)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_rfqs (
    id                   BIGSERIAL PRIMARY KEY,
    rfq_no               VARCHAR(48)  UNIQUE NOT NULL,
    title                VARCHAR(240) NOT NULL,
    doc_status           VARCHAR(24)  NOT NULL DEFAULT 'draft'
                         CHECK (doc_status IN ('draft','submitted','cancelled')),
    status               VARCHAR(24)  NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','open','quoted','awarded','closed','cancelled')),
    material_request_id  BIGINT REFERENCES erp_material_requests(id) ON DELETE SET NULL,
    source_order_id      BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    currency             VARCHAR(8)   NOT NULL DEFAULT 'CNY',
    deadline             DATE,
    message_for_supplier TEXT         NOT NULL DEFAULT '',
    notes                TEXT         NOT NULL DEFAULT '',
    custom_fields        JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_by           BIGINT       NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    submitted_at         TIMESTAMPTZ,
    awarded_at           TIMESTAMPTZ,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_rfqs_status ON erp_rfqs (doc_status, status, deadline);

CREATE TABLE IF NOT EXISTS erp_rfq_items (
    id                       BIGSERIAL PRIMARY KEY,
    rfq_id                   BIGINT        NOT NULL REFERENCES erp_rfqs(id) ON DELETE CASCADE,
    line_no                  INT           NOT NULL DEFAULT 1,
    item_id                  BIGINT,
    sku                      VARCHAR(120)  NOT NULL DEFAULT '',
    product_name             VARCHAR(240)  NOT NULL,
    specification            TEXT          NOT NULL DEFAULT '',
    qty                      NUMERIC(18,4) NOT NULL DEFAULT 1,
    unit                     VARCHAR(32)   NOT NULL DEFAULT '件',
    required_date            DATE,
    warehouse_id             BIGINT,
    material_request_item_id BIGINT REFERENCES erp_material_request_items(id) ON DELETE SET NULL,
    trade_order_id           BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    trade_order_item_id      BIGINT REFERENCES trade_order_items(id) ON DELETE SET NULL,
    notes                    TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_rfq_items_parent ON erp_rfq_items (rfq_id, line_no);

CREATE TABLE IF NOT EXISTS erp_rfq_suppliers (
    id            BIGSERIAL PRIMARY KEY,
    rfq_id        BIGINT       NOT NULL REFERENCES erp_rfqs(id) ON DELETE CASCADE,
    supplier_id   BIGINT       NOT NULL REFERENCES trade_suppliers(id) ON DELETE RESTRICT,
    contact_email VARCHAR(200) NOT NULL DEFAULT '',
    email_sent    BOOLEAN      NOT NULL DEFAULT FALSE,
    sent_at       TIMESTAMPTZ,
    quote_status  VARCHAR(24)  NOT NULL DEFAULT 'pending'
                  CHECK (quote_status IN ('pending','received','declined')),
    responded_at  TIMESTAMPTZ,
    notes         TEXT         NOT NULL DEFAULT '',
    UNIQUE (rfq_id, supplier_id)
);
CREATE INDEX IF NOT EXISTS idx_erp_rfq_suppliers_supplier ON erp_rfq_suppliers (supplier_id, quote_status);

CREATE TABLE IF NOT EXISTS erp_rfq_quotes (
    id                    BIGSERIAL PRIMARY KEY,
    rfq_id                BIGINT        NOT NULL REFERENCES erp_rfqs(id) ON DELETE CASCADE,
    rfq_item_id           BIGINT        NOT NULL REFERENCES erp_rfq_items(id) ON DELETE CASCADE,
    supplier_id           BIGINT        NOT NULL REFERENCES trade_suppliers(id) ON DELETE RESTRICT,
    currency              VARCHAR(8)    NOT NULL DEFAULT 'CNY',
    unit_price            NUMERIC(18,4) NOT NULL DEFAULT 0,
    exchange_rate_cny     NUMERIC(14,6) NOT NULL DEFAULT 1.000000,
    unit_price_cny        NUMERIC(18,4) NOT NULL DEFAULT 0,
    moq                   NUMERIC(18,4) NOT NULL DEFAULT 1,
    lead_time_days        INT           NOT NULL DEFAULT 0,
    valid_until           DATE,
    supplier_part_no      VARCHAR(120)  NOT NULL DEFAULT '',
    is_winner             BOOLEAN       NOT NULL DEFAULT FALSE,
    awarded_po_id         BIGINT,
    synced_trade_quote_id BIGINT REFERENCES trade_supplier_quotes(id) ON DELETE SET NULL,
    notes                 TEXT          NOT NULL DEFAULT '',
    quoted_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    created_by            BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (rfq_id, rfq_item_id, supplier_id)
);
CREATE INDEX IF NOT EXISTS idx_erp_rfq_quotes_rfq ON erp_rfq_quotes (rfq_id, rfq_item_id, unit_price_cny);

-- ============================================================================
-- 10. Buying: Purchase Orders & Items (标准采购订单与外贸跨单合并采购)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_purchase_orders (
    id                 BIGSERIAL PRIMARY KEY,
    po_no              VARCHAR(48)   UNIQUE NOT NULL,
    supplier_id        BIGINT        NOT NULL REFERENCES trade_suppliers(id) ON DELETE RESTRICT,
    doc_status         VARCHAR(24)   NOT NULL DEFAULT 'draft'
                       CHECK (doc_status IN ('draft','pending_approval','submitted','cancelled')),
    status             VARCHAR(32)   NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft','pending_approval','to_receive_and_bill','to_receive','to_bill','completed','on_hold','closed','cancelled')),
    order_date         DATE          NOT NULL DEFAULT CURRENT_DATE,
    expected_date      DATE,
    currency           VARCHAR(8)    NOT NULL DEFAULT 'CNY',
    exchange_rate_cny  NUMERIC(14,6) NOT NULL DEFAULT 1.000000,
    subtotal_amount    NUMERIC(18,4) NOT NULL DEFAULT 0,
    tax_rate           NUMERIC(6,2)  NOT NULL DEFAULT 0,
    tax_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount       NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount_cny   NUMERIC(18,4) NOT NULL DEFAULT 0,
    payment_terms      VARCHAR(200)  NOT NULL DEFAULT '',
    is_drop_ship       BOOLEAN       NOT NULL DEFAULT FALSE,
    is_subcontracted   BOOLEAN       NOT NULL DEFAULT FALSE,
    target_warehouse_id BIGINT,
    per_received       NUMERIC(6,2)  NOT NULL DEFAULT 0,
    per_billed         NUMERIC(6,2)  NOT NULL DEFAULT 0,
    blanket_order_id   BIGINT REFERENCES erp_blanket_orders(id) ON DELETE SET NULL,
    rfq_id             BIGINT REFERENCES erp_rfqs(id) ON DELETE SET NULL,
    scorecard_warning  TEXT          NOT NULL DEFAULT '',
    notes              TEXT          NOT NULL DEFAULT '',
    custom_fields      JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by         BIGINT        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    submitted_by       BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at       TIMESTAMPTZ,
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_po_supplier_status ON erp_purchase_orders (supplier_id, doc_status, status, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_po_expected_date ON erp_purchase_orders (expected_date) WHERE doc_status = 'submitted' AND per_received < 100;

CREATE TABLE IF NOT EXISTS erp_purchase_order_items (
    id                       BIGSERIAL PRIMARY KEY,
    purchase_order_id        BIGINT        NOT NULL REFERENCES erp_purchase_orders(id) ON DELETE CASCADE,
    line_no                  INT           NOT NULL DEFAULT 1,
    item_id                  BIGINT,
    sku                      VARCHAR(120)  NOT NULL DEFAULT '',
    product_name             VARCHAR(240)  NOT NULL,
    specification            TEXT          NOT NULL DEFAULT '',
    qty                      NUMERIC(18,4) NOT NULL DEFAULT 0,
    received_qty             NUMERIC(18,4) NOT NULL DEFAULT 0,
    accepted_qty             NUMERIC(18,4) NOT NULL DEFAULT 0,
    rejected_qty             NUMERIC(18,4) NOT NULL DEFAULT 0,
    billed_qty               NUMERIC(18,4) NOT NULL DEFAULT 0,
    unit                     VARCHAR(32)   NOT NULL DEFAULT '件',
    unit_price               NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount                   NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount_cny               NUMERIC(18,4) NOT NULL DEFAULT 0,
    expected_date            DATE,
    last_received_at         TIMESTAMPTZ,
    warehouse_id             BIGINT,
    trade_order_id           BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    trade_order_item_id      BIGINT REFERENCES trade_order_items(id) ON DELETE SET NULL,
    material_request_item_id BIGINT REFERENCES erp_material_request_items(id) ON DELETE SET NULL,
    rfq_quote_id             BIGINT REFERENCES erp_rfq_quotes(id) ON DELETE SET NULL,
    notes                    TEXT          NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_erp_po_items_parent ON erp_purchase_order_items (purchase_order_id, line_no);
CREATE INDEX IF NOT EXISTS idx_erp_po_items_trade_item ON erp_purchase_order_items (trade_order_item_id) WHERE trade_order_item_id IS NOT NULL;

-- ============================================================================
-- 11. Buying: Supplier Performance Scorecards (数据驱动供应商绩效评分卡)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_supplier_scorecards (
    id                 BIGSERIAL PRIMARY KEY,
    supplier_id        BIGINT       NOT NULL UNIQUE REFERENCES trade_suppliers(id) ON DELETE CASCADE,
    period_type        VARCHAR(16)  NOT NULL DEFAULT 'monthly'
                       CHECK (period_type IN ('weekly','monthly','quarterly','yearly')),
    weight_on_time     NUMERIC(5,2) NOT NULL DEFAULT 40.00,
    weight_quality     NUMERIC(5,2) NOT NULL DEFAULT 40.00,
    weight_response    NUMERIC(5,2) NOT NULL DEFAULT 20.00,
    current_score      NUMERIC(6,2) NOT NULL DEFAULT 100.00,
    standing_grade     VARCHAR(8)   NOT NULL DEFAULT 'A'
                       CHECK (standing_grade IN ('A','B','C','D')),
    warn_rfq           BOOLEAN      NOT NULL DEFAULT FALSE,
    warn_po            BOOLEAN      NOT NULL DEFAULT FALSE,
    prevent_rfq        BOOLEAN      NOT NULL DEFAULT FALSE,
    prevent_po         BOOLEAN      NOT NULL DEFAULT FALSE,
    last_calculated_at TIMESTAMPTZ,
    notes              TEXT         NOT NULL DEFAULT '',
    updated_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_supplier_scorecard_periods (
    id                  BIGSERIAL PRIMARY KEY,
    scorecard_id        BIGINT        NOT NULL REFERENCES erp_supplier_scorecards(id) ON DELETE CASCADE,
    supplier_id         BIGINT        NOT NULL REFERENCES trade_suppliers(id) ON DELETE CASCADE,
    period_start        DATE          NOT NULL,
    period_end          DATE          NOT NULL,
    total_po_lines      INT           NOT NULL DEFAULT 0,
    on_time_po_lines    INT           NOT NULL DEFAULT 0,
    on_time_rate        NUMERIC(6,2)  NOT NULL DEFAULT 100.00,
    total_inspected_qty NUMERIC(18,4) NOT NULL DEFAULT 0,
    accepted_qty        NUMERIC(18,4) NOT NULL DEFAULT 0,
    quality_pass_rate   NUMERIC(6,2)  NOT NULL DEFAULT 100.00,
    total_rfqs          INT           NOT NULL DEFAULT 0,
    responded_rfqs      INT           NOT NULL DEFAULT 0,
    rfq_response_rate   NUMERIC(6,2)  NOT NULL DEFAULT 100.00,
    total_score         NUMERIC(6,2)  NOT NULL DEFAULT 100.00,
    standing_grade      VARCHAR(8)    NOT NULL DEFAULT 'A'
                        CHECK (standing_grade IN ('A','B','C','D')),
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (scorecard_id, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS idx_erp_scorecard_periods_supplier ON erp_supplier_scorecard_periods (supplier_id, period_end DESC);
