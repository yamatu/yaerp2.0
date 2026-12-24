-- 088_erp_wms_inventory.sql
-- YaERP 2.0 Wave 2A: WMS Inventory, Item Master, Warehouses, Immutable Stock Ledger,
-- Stock Entries, Reconciliations, Purchase Receipts, Delivery Notes, Pick Lists & Landed Cost Vouchers.
-- Strictly additive & 100% idempotent. Zero impact on existing trade/sheets/mail/channels/001-087 tables.

-- ============================================================================
-- 1. 树形物料分类 (Item Groups)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_item_groups (
    id          BIGSERIAL PRIMARY KEY,
    code        VARCHAR(32)  UNIQUE NOT NULL,
    name        VARCHAR(100) NOT NULL,
    parent_id   BIGINT REFERENCES erp_item_groups(id) ON DELETE SET NULL,
    is_group    BOOLEAN      NOT NULL DEFAULT FALSE,
    description TEXT         NOT NULL DEFAULT '',
    sort_order  INT          NOT NULL DEFAULT 100,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_item_groups_parent ON erp_item_groups (parent_id, sort_order);

INSERT INTO erp_item_groups (code, name, parent_id, is_group, description, sort_order) VALUES
    ('ELEC',  '电子元件', NULL, FALSE, '芯片、传感器、模组与电子元器件', 10),
    ('FG',    '成品设备', NULL, FALSE, '可对外销售的整机与成品设备', 20),
    ('PKG',   '包装耗材', NULL, FALSE, '纸箱、彩盒、缓冲袋、标签与包材', 30),
    ('SPARE', '备品备件', NULL, FALSE, '售后维修替换件与易损备件', 40)
ON CONFLICT (code) DO NOTHING;

-- ============================================================================
-- 2. 树形仓库主档 (Warehouses)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_warehouses (
    id                           BIGSERIAL PRIMARY KEY,
    code                         VARCHAR(32)  UNIQUE NOT NULL,
    name                         VARCHAR(120) NOT NULL,
    parent_id                    BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    is_group                     BOOLEAN      NOT NULL DEFAULT FALSE,
    warehouse_type               VARCHAR(24)  NOT NULL DEFAULT 'standard'
                                 CHECK (warehouse_type IN ('standard','transit','rejected','overseas','subcontractor')),
    is_rejected_warehouse        BOOLEAN      NOT NULL DEFAULT FALSE,
    default_transit_warehouse_id BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    supplier_id                  BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    branch_id                    BIGINT REFERENCES erp_branches(id) ON DELETE SET NULL,
    address                      TEXT         NOT NULL DEFAULT '',
    contact_name                 VARCHAR(100) NOT NULL DEFAULT '',
    phone                        VARCHAR(64)  NOT NULL DEFAULT '',
    manager_user_id              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    is_active                    BOOLEAN      NOT NULL DEFAULT TRUE,
    notes                        TEXT         NOT NULL DEFAULT '',
    created_at                   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at                   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_warehouses_parent ON erp_warehouses (parent_id, is_active);
CREATE INDEX IF NOT EXISTS idx_erp_warehouses_type ON erp_warehouses (warehouse_type, is_active);

INSERT INTO erp_warehouses (code, name, warehouse_type, is_rejected_warehouse, is_active, notes) VALUES
    ('WH-MAIN',    '默认主仓',     'standard', FALSE, TRUE, '默认良品库存主仓库'),
    ('WH-TRANSIT', '在途仓',       'transit',  FALSE, TRUE, '两步调拨与发往海外仓在途虚拟仓'),
    ('WH-REJECT',  '不良品拒收仓', 'rejected', TRUE,  TRUE, '来料拒收与不合格品隔离仓库，不计入可售库存')
ON CONFLICT (code) DO NOTHING;

UPDATE erp_warehouses main_wh
SET default_transit_warehouse_id = transit_wh.id
FROM erp_warehouses transit_wh
WHERE main_wh.code = 'WH-MAIN'
  AND transit_wh.code = 'WH-TRANSIT'
  AND main_wh.default_transit_warehouse_id IS NULL;

-- ============================================================================
-- 3. 物料主档 (Item Master)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_items (
    id                   BIGSERIAL PRIMARY KEY,
    item_code            VARCHAR(80)   UNIQUE NOT NULL,
    item_name            VARCHAR(240)  NOT NULL,
    item_name_en         VARCHAR(240)  NOT NULL DEFAULT '',
    item_group_id        BIGINT REFERENCES erp_item_groups(id) ON DELETE SET NULL,
    specification        TEXT          NOT NULL DEFAULT '',
    description          TEXT          NOT NULL DEFAULT '',
    stock_uom            VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    purchase_uom         VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    sales_uom            VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    uom_conversions      JSONB         NOT NULL DEFAULT '[]'::jsonb,
    is_stock_item        BOOLEAN       NOT NULL DEFAULT TRUE,
    is_sales_item        BOOLEAN       NOT NULL DEFAULT TRUE,
    is_purchase_item     BOOLEAN       NOT NULL DEFAULT TRUE,
    is_bundle            BOOLEAN       NOT NULL DEFAULT FALSE,
    is_subcontracted     BOOLEAN       NOT NULL DEFAULT FALSE,
    default_drop_ship    BOOLEAN       NOT NULL DEFAULT FALSE,
    valuation_method     VARCHAR(24)   NOT NULL DEFAULT 'moving_average'
                         CHECK (valuation_method IN ('moving_average','fifo','standard')),
    standard_cost        NUMERIC(18,4) NOT NULL DEFAULT 0,
    valuation_rate       NUMERIC(18,4) NOT NULL DEFAULT 0,
    default_sell_price   NUMERIC(18,4) NOT NULL DEFAULT 0,
    currency             VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    safety_stock         NUMERIC(18,4) NOT NULL DEFAULT 0,
    reorder_level        NUMERIC(18,4) NOT NULL DEFAULT 0,
    reorder_qty          NUMERIC(18,4) NOT NULL DEFAULT 0,
    lead_time_days       INT           NOT NULL DEFAULT 0,
    min_order_qty        NUMERIC(18,4) NOT NULL DEFAULT 0,
    has_batch_no         BOOLEAN       NOT NULL DEFAULT FALSE,
    has_expiry_date      BOOLEAN       NOT NULL DEFAULT FALSE,
    has_serial_no        BOOLEAN       NOT NULL DEFAULT FALSE,
    warranty_days        INT           NOT NULL DEFAULT 0,
    weight_kg            NUMERIC(18,4) NOT NULL DEFAULT 0,
    hs_code              VARCHAR(64)   NOT NULL DEFAULT '',
    barcode              VARCHAR(120)  NOT NULL DEFAULT '',
    default_warehouse_id BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    default_supplier_id  BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    image_url            TEXT          NOT NULL DEFAULT '',
    status               VARCHAR(24)   NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active','inactive','archived')),
    notes                TEXT          NOT NULL DEFAULT '',
    custom_fields        JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_items_group_status ON erp_items (item_group_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_items_barcode ON erp_items (barcode) WHERE barcode <> '';
CREATE INDEX IF NOT EXISTS idx_erp_items_updated ON erp_items (updated_at DESC);

-- ============================================================================
-- 4. 客户/供应商料号对照映射 (Item Party Codes — Ordoro/工厂 SKU 映射)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_item_party_codes (
    id              BIGSERIAL PRIMARY KEY,
    item_id         BIGINT       NOT NULL REFERENCES erp_items(id) ON DELETE CASCADE,
    party_type      VARCHAR(16)  NOT NULL CHECK (party_type IN ('customer','supplier')),
    party_id        BIGINT       NOT NULL DEFAULT 0,
    party_name      VARCHAR(200) NOT NULL DEFAULT '',
    party_sku       VARCHAR(120) NOT NULL,
    party_item_name VARCHAR(240) NOT NULL DEFAULT '',
    notes           TEXT         NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (item_id, party_type, party_id, party_sku)
);
CREATE INDEX IF NOT EXISTS idx_erp_item_party_codes_lookup ON erp_item_party_codes (party_type, party_sku);

-- ============================================================================
-- 5. 组合商品 / 套件 (Product Bundles)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_product_bundles (
    id             BIGSERIAL PRIMARY KEY,
    parent_item_id BIGINT       NOT NULL UNIQUE REFERENCES erp_items(id) ON DELETE CASCADE,
    bundle_name    VARCHAR(200) NOT NULL DEFAULT '',
    description    TEXT         NOT NULL DEFAULT '',
    is_active      BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_product_bundle_items (
    id            BIGSERIAL PRIMARY KEY,
    bundle_id     BIGINT        NOT NULL REFERENCES erp_product_bundles(id) ON DELETE CASCADE,
    child_item_id BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    qty           NUMERIC(18,4) NOT NULL CHECK (qty > 0),
    uom           VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    sort_order    INT           NOT NULL DEFAULT 0,
    UNIQUE (bundle_id, child_item_id)
);

-- ============================================================================
-- 6. 分级价目表与物料价格 (Price Lists & Item Prices)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_price_lists (
    id          BIGSERIAL PRIMARY KEY,
    name        VARCHAR(120) UNIQUE NOT NULL,
    currency    VARCHAR(12)  NOT NULL DEFAULT 'CNY',
    is_selling  BOOLEAN      NOT NULL DEFAULT TRUE,
    is_buying   BOOLEAN      NOT NULL DEFAULT FALSE,
    is_default  BOOLEAN      NOT NULL DEFAULT FALSE,
    enabled     BOOLEAN      NOT NULL DEFAULT TRUE,
    notes       TEXT         NOT NULL DEFAULT '',
    created_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_price_lists (name, currency, is_selling, is_buying, is_default, enabled, notes) VALUES
    ('标准销售价目表', 'CNY', TRUE,  FALSE, TRUE, TRUE, '默认对客销售参考价目表'),
    ('标准采购价目表', 'CNY', FALSE, TRUE,  TRUE, TRUE, '默认供应商采购参考价目表')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_item_prices (
    id              BIGSERIAL PRIMARY KEY,
    price_list_id   BIGINT        NOT NULL REFERENCES erp_price_lists(id) ON DELETE CASCADE,
    item_id         BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE CASCADE,
    uom             VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    min_qty         NUMERIC(18,4) NOT NULL DEFAULT 0,
    price_list_rate NUMERIC(18,4) NOT NULL DEFAULT 0,
    currency        VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    party_type      VARCHAR(16)   NOT NULL DEFAULT '' CHECK (party_type IN ('','customer','supplier')),
    party_id        BIGINT,
    valid_from      DATE,
    valid_upto      DATE,
    notes           TEXT          NOT NULL DEFAULT '',
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_item_prices_lookup ON erp_item_prices (price_list_id, item_id, min_qty);

-- ============================================================================
-- 7. 实时库存余额汇总表 (Stock Bins — ERPNext 8-Term Projected Qty)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_stock_bins (
    id                           BIGSERIAL PRIMARY KEY,
    item_id                      BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE CASCADE,
    warehouse_id                 BIGINT        NOT NULL REFERENCES erp_warehouses(id) ON DELETE CASCADE,
    actual_qty                   NUMERIC(18,4) NOT NULL DEFAULT 0,
    ordered_qty                  NUMERIC(18,4) NOT NULL DEFAULT 0,
    indented_qty                 NUMERIC(18,4) NOT NULL DEFAULT 0,
    planned_qty                  NUMERIC(18,4) NOT NULL DEFAULT 0,
    reserved_qty                 NUMERIC(18,4) NOT NULL DEFAULT 0,
    reserved_for_production      NUMERIC(18,4) NOT NULL DEFAULT 0,
    reserved_for_subcontract     NUMERIC(18,4) NOT NULL DEFAULT 0,
    reserved_for_production_plan NUMERIC(18,4) NOT NULL DEFAULT 0,
    reserved_stock               NUMERIC(18,4) NOT NULL DEFAULT 0,
    projected_qty                NUMERIC(18,4) NOT NULL DEFAULT 0,
    valuation_rate               NUMERIC(18,4) NOT NULL DEFAULT 0,
    stock_value                  NUMERIC(18,4) NOT NULL DEFAULT 0,
    fifo_queue                   JSONB         NOT NULL DEFAULT '[]'::jsonb,
    updated_at                   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (item_id, warehouse_id)
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_bins_wh ON erp_stock_bins (warehouse_id, actual_qty);
CREATE INDEX IF NOT EXISTS idx_erp_stock_bins_item ON erp_stock_bins (item_id);

-- ============================================================================
-- 8. 批次与序列号追踪 (Batches & Serials)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_stock_batches (
    id          BIGSERIAL PRIMARY KEY,
    batch_no    VARCHAR(80)   UNIQUE NOT NULL,
    item_id     BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    supplier_id BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    mfg_date    DATE,
    expiry_date DATE,
    batch_qty   NUMERIC(18,4) NOT NULL DEFAULT 0,
    status      VARCHAR(24)   NOT NULL DEFAULT 'active'
                CHECK (status IN ('active','expired','depleted','disabled')),
    notes       TEXT          NOT NULL DEFAULT '',
    created_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_batches_item_exp ON erp_stock_batches (item_id, expiry_date);

CREATE TABLE IF NOT EXISTS erp_stock_serials (
    id                   BIGSERIAL PRIMARY KEY,
    serial_no            VARCHAR(120)  UNIQUE NOT NULL,
    item_id              BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    warehouse_id         BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    batch_id             BIGINT REFERENCES erp_stock_batches(id) ON DELETE SET NULL,
    status               VARCHAR(24)   NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active','delivered','consumed','expired','inactive')),
    customer_id          BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    supplier_id          BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    warranty_expiry_date DATE,
    purchase_cost_cny    NUMERIC(18,4) NOT NULL DEFAULT 0,
    last_voucher_type    VARCHAR(48)   NOT NULL DEFAULT '',
    last_voucher_id      BIGINT,
    notes                TEXT          NOT NULL DEFAULT '',
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_serials_item_wh ON erp_stock_serials (item_id, warehouse_id, status);

-- ============================================================================
-- 9. 不可变追加库存台账 (Append-Only Stock Ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_stock_ledger (
    id                 BIGSERIAL PRIMARY KEY,
    posting_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    voucher_type       VARCHAR(48)   NOT NULL,
    voucher_id         BIGINT        NOT NULL,
    voucher_no         VARCHAR(80)   NOT NULL DEFAULT '',
    voucher_item_id    BIGINT,
    item_id            BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    warehouse_id       BIGINT        NOT NULL REFERENCES erp_warehouses(id) ON DELETE RESTRICT,
    batch_id           BIGINT REFERENCES erp_stock_batches(id) ON DELETE SET NULL,
    batch_no           VARCHAR(80)   NOT NULL DEFAULT '',
    serial_no          VARCHAR(120)  NOT NULL DEFAULT '',
    qty_delta          NUMERIC(18,4) NOT NULL,
    qty_after          NUMERIC(18,4) NOT NULL,
    incoming_rate      NUMERIC(18,4) NOT NULL DEFAULT 0,
    outgoing_rate      NUMERIC(18,4) NOT NULL DEFAULT 0,
    valuation_rate     NUMERIC(18,4) NOT NULL DEFAULT 0,
    stock_value        NUMERIC(18,4) NOT NULL DEFAULT 0,
    stock_value_diff   NUMERIC(18,4) NOT NULL DEFAULT 0,
    fifo_queue         JSONB         NOT NULL DEFAULT '[]'::jsonb,
    is_cancelled       BOOLEAN       NOT NULL DEFAULT FALSE,
    is_reversal        BOOLEAN       NOT NULL DEFAULT FALSE,
    reversed_ledger_id BIGINT REFERENCES erp_stock_ledger(id) ON DELETE SET NULL,
    project_id         BIGINT,
    cost_center_id     BIGINT,
    notes              TEXT          NOT NULL DEFAULT '',
    created_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_ledger_item_wh ON erp_stock_ledger (item_id, warehouse_id, posting_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_erp_stock_ledger_voucher ON erp_stock_ledger (voucher_type, voucher_id);
CREATE INDEX IF NOT EXISTS idx_erp_stock_ledger_posting ON erp_stock_ledger (posting_at DESC, id DESC);

-- ============================================================================
-- 10. 统一物料移动 / 出入库调拨单 (Stock Entries)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_stock_entries (
    id                   BIGSERIAL PRIMARY KEY,
    entry_no             VARCHAR(80)   UNIQUE NOT NULL,
    purpose              VARCHAR(32)   NOT NULL
                         CHECK (purpose IN ('material_receipt','material_issue','material_transfer','in_transit_transfer','repack','mfg_issue','mfg_receipt','send_to_subcontractor')),
    doc_status           VARCHAR(24)   NOT NULL DEFAULT 'draft'
                         CHECK (doc_status IN ('draft','pending_approval','submitted','cancelled','amended')),
    from_warehouse_id    BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    to_warehouse_id      BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    add_to_transit       BOOLEAN       NOT NULL DEFAULT FALSE,
    outgoing_entry_id    BIGINT REFERENCES erp_stock_entries(id) ON DELETE SET NULL,
    transit_completed    BOOLEAN       NOT NULL DEFAULT FALSE,
    posting_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    total_incoming_value NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_outgoing_value NUMERIC(18,4) NOT NULL DEFAULT 0,
    additional_cost      NUMERIC(18,4) NOT NULL DEFAULT 0,
    source_doc_type      VARCHAR(48)   NOT NULL DEFAULT '',
    source_doc_id        BIGINT,
    project_id           BIGINT,
    cost_center_id       BIGINT,
    amended_from_id      BIGINT REFERENCES erp_stock_entries(id) ON DELETE SET NULL,
    remarks              TEXT          NOT NULL DEFAULT '',
    custom_fields        JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at         TIMESTAMPTZ,
    cancelled_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    cancelled_at         TIMESTAMPTZ,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_entries_status ON erp_stock_entries (doc_status, purpose, posting_at DESC);

CREATE TABLE IF NOT EXISTS erp_stock_entry_items (
    id                BIGSERIAL PRIMARY KEY,
    entry_id          BIGINT        NOT NULL REFERENCES erp_stock_entries(id) ON DELETE CASCADE,
    line_no           INT           NOT NULL DEFAULT 1,
    item_id           BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    from_warehouse_id BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    to_warehouse_id   BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    qty               NUMERIC(18,4) NOT NULL CHECK (qty > 0),
    uom               VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    conversion_factor NUMERIC(18,6) NOT NULL DEFAULT 1,
    stock_qty         NUMERIC(18,4) NOT NULL DEFAULT 0,
    basic_rate        NUMERIC(18,4) NOT NULL DEFAULT 0,
    additional_cost   NUMERIC(18,4) NOT NULL DEFAULT 0,
    valuation_rate    NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount            NUMERIC(18,4) NOT NULL DEFAULT 0,
    batch_no          VARCHAR(80)   NOT NULL DEFAULT '',
    serial_nos        JSONB         NOT NULL DEFAULT '[]'::jsonb,
    is_finished_item  BOOLEAN       NOT NULL DEFAULT FALSE,
    remarks           TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_entry_items_entry ON erp_stock_entry_items (entry_id, line_no);

-- ============================================================================
-- 11. 期初库存录入与日常盘点调账单 (Stock Reconciliations)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_stock_reconciliations (
    id               BIGSERIAL PRIMARY KEY,
    reco_no          VARCHAR(80)   UNIQUE NOT NULL,
    purpose          VARCHAR(32)   NOT NULL DEFAULT 'stock_reconciliation'
                     CHECK (purpose IN ('opening_stock','stock_reconciliation')),
    warehouse_id     BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    doc_status       VARCHAR(24)   NOT NULL DEFAULT 'draft'
                     CHECK (doc_status IN ('draft','submitted','cancelled')),
    posting_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    total_qty_diff   NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_value_diff NUMERIC(18,4) NOT NULL DEFAULT 0,
    remarks          TEXT          NOT NULL DEFAULT '',
    created_by       BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_by     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_stock_reconciliation_items (
    id                     BIGSERIAL PRIMARY KEY,
    reconciliation_id      BIGINT        NOT NULL REFERENCES erp_stock_reconciliations(id) ON DELETE CASCADE,
    line_no                INT           NOT NULL DEFAULT 1,
    item_id                BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    warehouse_id           BIGINT        NOT NULL REFERENCES erp_warehouses(id) ON DELETE RESTRICT,
    current_qty            NUMERIC(18,4) NOT NULL DEFAULT 0,
    counted_qty            NUMERIC(18,4) NOT NULL DEFAULT 0,
    qty_diff               NUMERIC(18,4) NOT NULL DEFAULT 0,
    current_valuation_rate NUMERIC(18,4) NOT NULL DEFAULT 0,
    valuation_rate         NUMERIC(18,4) NOT NULL DEFAULT 0,
    value_diff             NUMERIC(18,4) NOT NULL DEFAULT 0,
    batch_no               VARCHAR(80)   NOT NULL DEFAULT '',
    remarks                TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_reco_items_parent ON erp_stock_reconciliation_items (reconciliation_id, line_no);

-- ============================================================================
-- 12. 采购到货验收单 / 采退单 (Purchase Receipts)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_purchase_receipts (
    id                    BIGSERIAL PRIMARY KEY,
    receipt_no            VARCHAR(80)   UNIQUE NOT NULL,
    supplier_id           BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    supplier_name         VARCHAR(240)  NOT NULL DEFAULT '',
    purchase_order_id     BIGINT,
    trade_order_id        BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    is_return             BOOLEAN       NOT NULL DEFAULT FALSE,
    return_against_id     BIGINT REFERENCES erp_purchase_receipts(id) ON DELETE SET NULL,
    doc_status            VARCHAR(24)   NOT NULL DEFAULT 'draft'
                          CHECK (doc_status IN ('draft','pending_approval','submitted','cancelled','amended')),
    posting_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    accepted_warehouse_id BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    rejected_warehouse_id BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    currency              VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate_cny     NUMERIC(18,6) NOT NULL DEFAULT 1,
    total_qty             NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_rejected_qty    NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount          NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount_cny      NUMERIC(18,4) NOT NULL DEFAULT 0,
    landed_cost_total_cny NUMERIC(18,4) NOT NULL DEFAULT 0,
    remarks               TEXT          NOT NULL DEFAULT '',
    custom_fields         JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by            BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at          TIMESTAMPTZ,
    cancelled_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    cancelled_at          TIMESTAMPTZ,
    created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_pr_supplier_status ON erp_purchase_receipts (supplier_id, doc_status, posting_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_pr_trade_order ON erp_purchase_receipts (trade_order_id) WHERE trade_order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS erp_purchase_receipt_items (
    id                     BIGSERIAL PRIMARY KEY,
    receipt_id             BIGINT        NOT NULL REFERENCES erp_purchase_receipts(id) ON DELETE CASCADE,
    line_no                INT           NOT NULL DEFAULT 1,
    item_id                BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    uom                    VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    received_qty           NUMERIC(18,4) NOT NULL DEFAULT 0,
    accepted_qty           NUMERIC(18,4) NOT NULL DEFAULT 0,
    rejected_qty           NUMERIC(18,4) NOT NULL DEFAULT 0,
    accepted_warehouse_id  BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    rejected_warehouse_id  BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    unit_price             NUMERIC(18,4) NOT NULL DEFAULT 0,
    unit_cost_cny          NUMERIC(18,4) NOT NULL DEFAULT 0,
    landed_cost_cny        NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount                 NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount_cny             NUMERIC(18,4) NOT NULL DEFAULT 0,
    batch_no               VARCHAR(80)   NOT NULL DEFAULT '',
    serial_nos             JSONB         NOT NULL DEFAULT '[]'::jsonb,
    quality_inspection_id  BIGINT,
    purchase_order_item_id BIGINT,
    trade_order_item_id    BIGINT REFERENCES trade_order_items(id) ON DELETE SET NULL,
    remarks                TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_pr_items_receipt ON erp_purchase_receipt_items (receipt_id, line_no);
CREATE INDEX IF NOT EXISTS idx_erp_pr_items_trade_item ON erp_purchase_receipt_items (trade_order_item_id) WHERE trade_order_item_id IS NOT NULL;

-- ============================================================================
-- 13. 销售出库 / 退货单 (Delivery Notes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_delivery_notes (
    id                   BIGSERIAL PRIMARY KEY,
    dn_no                VARCHAR(80)   UNIQUE NOT NULL,
    customer_id          BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    customer_name        VARCHAR(240)  NOT NULL DEFAULT '',
    trade_order_id       BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    is_return            BOOLEAN       NOT NULL DEFAULT FALSE,
    return_against_id    BIGINT REFERENCES erp_delivery_notes(id) ON DELETE SET NULL,
    doc_status           VARCHAR(24)   NOT NULL DEFAULT 'draft'
                         CHECK (doc_status IN ('draft','pending_approval','submitted','cancelled','amended')),
    posting_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    source_warehouse_id  BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    currency             VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate_cny    NUMERIC(18,6) NOT NULL DEFAULT 1,
    total_qty            NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_cost_cny       NUMERIC(18,4) NOT NULL DEFAULT 0,
    carrier              VARCHAR(120)  NOT NULL DEFAULT '',
    tracking_no          VARCHAR(160)  NOT NULL DEFAULT '',
    shipping_address     TEXT          NOT NULL DEFAULT '',
    print_without_amount BOOLEAN       NOT NULL DEFAULT FALSE,
    remarks              TEXT          NOT NULL DEFAULT '',
    custom_fields        JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at         TIMESTAMPTZ,
    cancelled_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    cancelled_at         TIMESTAMPTZ,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_dn_customer_status ON erp_delivery_notes (customer_id, doc_status, posting_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_dn_trade_order ON erp_delivery_notes (trade_order_id) WHERE trade_order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS erp_delivery_note_items (
    id                 BIGSERIAL PRIMARY KEY,
    delivery_note_id   BIGINT        NOT NULL REFERENCES erp_delivery_notes(id) ON DELETE CASCADE,
    line_no            INT           NOT NULL DEFAULT 1,
    item_id            BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    warehouse_id       BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    uom                VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    qty                NUMERIC(18,4) NOT NULL DEFAULT 0,
    unit_price         NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount             NUMERIC(18,4) NOT NULL DEFAULT 0,
    cost_rate_cny      NUMERIC(18,4) NOT NULL DEFAULT 0,
    cost_amount_cny    NUMERIC(18,4) NOT NULL DEFAULT 0,
    batch_no           VARCHAR(80)   NOT NULL DEFAULT '',
    serial_nos         JSONB         NOT NULL DEFAULT '[]'::jsonb,
    trade_order_item_id BIGINT REFERENCES trade_order_items(id) ON DELETE SET NULL,
    remarks            TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_dn_items_parent ON erp_delivery_note_items (delivery_note_id, line_no);

-- ============================================================================
-- 14. 库存硬预留与波次拣货单 (Stock Reservations & Pick Lists)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_stock_reservations (
    id              BIGSERIAL PRIMARY KEY,
    item_id         BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    warehouse_id    BIGINT        NOT NULL REFERENCES erp_warehouses(id) ON DELETE RESTRICT,
    voucher_type    VARCHAR(48)   NOT NULL,
    voucher_id      BIGINT        NOT NULL,
    voucher_item_id BIGINT,
    reserved_qty    NUMERIC(18,4) NOT NULL CHECK (reserved_qty > 0),
    delivered_qty   NUMERIC(18,4) NOT NULL DEFAULT 0,
    status          VARCHAR(24)   NOT NULL DEFAULT 'reserved'
                    CHECK (status IN ('reserved','partially_delivered','delivered','released','cancelled')),
    notes           TEXT          NOT NULL DEFAULT '',
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_stock_res_item_wh ON erp_stock_reservations (item_id, warehouse_id, status);

CREATE TABLE IF NOT EXISTS erp_pick_lists (
    id              BIGSERIAL PRIMARY KEY,
    pick_no         VARCHAR(80) UNIQUE NOT NULL,
    purpose         VARCHAR(32) NOT NULL DEFAULT 'delivery'
                    CHECK (purpose IN ('delivery','manufacture','transfer')),
    customer_id     BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    trade_order_id  BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    source_doc_type VARCHAR(48) NOT NULL DEFAULT '',
    source_doc_id   BIGINT,
    doc_status      VARCHAR(24) NOT NULL DEFAULT 'draft'
                    CHECK (doc_status IN ('draft','in_progress','completed','cancelled')),
    assigned_to     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    remarks         TEXT        NOT NULL DEFAULT '',
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    completed_at    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_pick_list_items (
    id                  BIGSERIAL PRIMARY KEY,
    pick_list_id        BIGINT        NOT NULL REFERENCES erp_pick_lists(id) ON DELETE CASCADE,
    line_no             INT           NOT NULL DEFAULT 1,
    item_id             BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    warehouse_id        BIGINT        NOT NULL REFERENCES erp_warehouses(id) ON DELETE RESTRICT,
    uom                 VARCHAR(24)   NOT NULL DEFAULT 'PCS',
    required_qty        NUMERIC(18,4) NOT NULL DEFAULT 0,
    picked_qty          NUMERIC(18,4) NOT NULL DEFAULT 0,
    batch_no            VARCHAR(80)   NOT NULL DEFAULT '',
    serial_nos          JSONB         NOT NULL DEFAULT '[]'::jsonb,
    trade_order_item_id BIGINT REFERENCES trade_order_items(id) ON DELETE SET NULL,
    remarks             TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_pick_list_items_parent ON erp_pick_list_items (pick_list_id, line_no);

-- ============================================================================
-- 15. 到岸成本分摊凭证 (Landed Cost Vouchers)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_landed_cost_vouchers (
    id                          BIGSERIAL PRIMARY KEY,
    lcv_no                      VARCHAR(80)   UNIQUE NOT NULL,
    doc_status                  VARCHAR(24)   NOT NULL DEFAULT 'draft'
                                CHECK (doc_status IN ('draft','submitted','cancelled')),
    posting_at                  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    distribute_charges_based_on VARCHAR(16)   NOT NULL DEFAULT 'amount'
                                CHECK (distribute_charges_based_on IN ('amount','qty','manual')),
    total_charges_cny           NUMERIC(18,4) NOT NULL DEFAULT 0,
    remarks                     TEXT          NOT NULL DEFAULT '',
    created_by                  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_by                BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at                TIMESTAMPTZ,
    created_at                  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at                  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_landed_cost_items (
    id                       BIGSERIAL PRIMARY KEY,
    lcv_id                   BIGINT        NOT NULL REFERENCES erp_landed_cost_vouchers(id) ON DELETE CASCADE,
    purchase_receipt_id      BIGINT        NOT NULL REFERENCES erp_purchase_receipts(id) ON DELETE RESTRICT,
    purchase_receipt_item_id BIGINT        NOT NULL REFERENCES erp_purchase_receipt_items(id) ON DELETE RESTRICT,
    item_id                  BIGINT        NOT NULL REFERENCES erp_items(id) ON DELETE RESTRICT,
    warehouse_id             BIGINT        NOT NULL REFERENCES erp_warehouses(id) ON DELETE RESTRICT,
    qty                      NUMERIC(18,4) NOT NULL DEFAULT 0,
    base_amount_cny          NUMERIC(18,4) NOT NULL DEFAULT 0,
    applicable_charges_cny   NUMERIC(18,4) NOT NULL DEFAULT 0,
    new_valuation_rate       NUMERIC(18,4) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erp_lcv_items_lcv ON erp_landed_cost_items (lcv_id);

CREATE TABLE IF NOT EXISTS erp_landed_cost_charges (
    id                BIGSERIAL PRIMARY KEY,
    lcv_id            BIGINT        NOT NULL REFERENCES erp_landed_cost_vouchers(id) ON DELETE CASCADE,
    charge_type       VARCHAR(32)   NOT NULL DEFAULT 'freight'
                      CHECK (charge_type IN ('freight','customs','insurance','handling','other')),
    description       VARCHAR(240)  NOT NULL DEFAULT '',
    currency          VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate_cny NUMERIC(18,6) NOT NULL DEFAULT 1,
    amount            NUMERIC(18,4) NOT NULL DEFAULT 0,
    amount_cny        NUMERIC(18,4) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erp_lcv_charges_lcv ON erp_landed_cost_charges (lcv_id);

-- ============================================================================
-- 16. 既有外贸明细零破坏增量列 (Additive Nullable Columns on trade_order_items)
-- ============================================================================
ALTER TABLE trade_order_items
    ADD COLUMN IF NOT EXISTS item_id          BIGINT REFERENCES erp_items(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS warehouse_id     BIGINT REFERENCES erp_warehouses(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS fulfillment_mode VARCHAR(24) NOT NULL DEFAULT 'dropship';

CREATE INDEX IF NOT EXISTS idx_trade_order_items_erp_item
    ON trade_order_items (item_id) WHERE item_id IS NOT NULL;

-- Ensure pick_list naming series exists (idempotent alongside 087 seeds)
INSERT INTO erp_naming_series (doctype, label, pattern, reset_period, padding)
VALUES ('pick_list', '拣货单', 'PKL-{YYYY}{MM}-{SEQ:4}', 'monthly', 4)
ON CONFLICT (doctype) DO NOTHING;

-- Set default warehouse on erp_company_profile if not yet configured
UPDATE erp_company_profile cp
SET default_warehouse_id = wh.id
FROM erp_warehouses wh
WHERE cp.id = 1
  AND cp.default_warehouse_id IS NULL
  AND wh.code = 'WH-MAIN';
