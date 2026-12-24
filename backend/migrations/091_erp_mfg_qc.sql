-- 091_erp_mfg_qc.sql
-- Wave 2D: Manufacturing (MES), Subcontracting & Quality Control (QMS) for YaERP 2.0
-- Strictly additive & 100% idempotent. Zero modifications to 001-087 tables.

-- ============================================================================
-- 0. Ensure Naming Series entries for Manufacturing, Subcontracting & QC
-- ============================================================================
INSERT INTO erp_naming_series (doctype, label, pattern, reset_period, padding) VALUES
    ('bom',                 '物料清单',     'BOM-{YYYY}-{SEQ:4}',      'yearly',  4),
    ('production_plan',     '主生产计划',   'PP-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('work_order',          '生产工单',     'WO-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('job_card',            '工序报工单',   'JC-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('subcontract_order',   '委外加工单',   'SCO-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('subcontract_receipt', '委外入库单',   'SCR-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('qc_inspection',       '质量检验单',   'QC-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('qc_ncr',              '不合格品报告', 'NCR-{YYYY}{MM}-{SEQ:4}',  'monthly', 4)
ON CONFLICT (doctype) DO NOTHING;

-- ============================================================================
-- 1. 工站 / 工作中心 (Workstations)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_workstations (
    id                BIGSERIAL PRIMARY KEY,
    code              VARCHAR(32)    UNIQUE NOT NULL,
    name              VARCHAR(120)   NOT NULL,
    warehouse_id      BIGINT,
    electricity_rate  NUMERIC(18,4)  NOT NULL DEFAULT 0,
    labor_rate        NUMERIC(18,4)  NOT NULL DEFAULT 0,
    overhead_rate     NUMERIC(18,4)  NOT NULL DEFAULT 0,
    hourly_rate       NUMERIC(18,4)  NOT NULL DEFAULT 0,
    capacity_per_day  NUMERIC(12,2)  NOT NULL DEFAULT 8.00,
    status            VARCHAR(24)    NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active','maintenance','idle','disabled')),
    notes             TEXT           NOT NULL DEFAULT '',
    created_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_workstations_status ON erp_workstations (status, code);

-- ============================================================================
-- 2. 标准工序与工艺路线 (Operations & Routings)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_operations (
    id                      BIGSERIAL PRIMARY KEY,
    code                    VARCHAR(32)    UNIQUE NOT NULL,
    name                    VARCHAR(120)   NOT NULL,
    default_workstation_id  BIGINT REFERENCES erp_workstations(id) ON DELETE SET NULL,
    default_time_mins       NUMERIC(12,2)  NOT NULL DEFAULT 30.00 CHECK (default_time_mins >= 0),
    qc_template_id          BIGINT,
    sop_instructions        TEXT           NOT NULL DEFAULT '',
    enabled                 BOOLEAN        NOT NULL DEFAULT TRUE,
    created_by              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_operations_ws ON erp_operations (default_workstation_id, enabled);

CREATE TABLE IF NOT EXISTS erp_routings (
    id           BIGSERIAL PRIMARY KEY,
    code         VARCHAR(32)  UNIQUE NOT NULL,
    name         VARCHAR(160) NOT NULL,
    description  TEXT         NOT NULL DEFAULT '',
    enabled      BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_routing_steps (
    id              BIGSERIAL PRIMARY KEY,
    routing_id      BIGINT        NOT NULL REFERENCES erp_routings(id) ON DELETE CASCADE,
    seq             INT           NOT NULL DEFAULT 10,
    operation_id    BIGINT        NOT NULL REFERENCES erp_operations(id) ON DELETE RESTRICT,
    workstation_id  BIGINT REFERENCES erp_workstations(id) ON DELETE SET NULL,
    time_mins       NUMERIC(12,2) NOT NULL DEFAULT 30.00 CHECK (time_mins >= 0),
    notes           TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_routing_steps_routing ON erp_routing_steps (routing_id, seq);

-- ============================================================================
-- 3. 多级物料清单 (Multi-level BOMs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_boms (
    id                    BIGSERIAL PRIMARY KEY,
    bom_no                VARCHAR(40)    UNIQUE NOT NULL,
    item_id               BIGINT         NOT NULL DEFAULT 0,
    item_sku              VARCHAR(120)   NOT NULL DEFAULT '',
    item_name             VARCHAR(240)   NOT NULL DEFAULT '',
    output_qty            NUMERIC(18,4)  NOT NULL DEFAULT 1 CHECK (output_qty > 0),
    uom                   VARCHAR(32)    NOT NULL DEFAULT 'PCS',
    version               VARCHAR(24)    NOT NULL DEFAULT 'V1.0',
    is_active             BOOLEAN        NOT NULL DEFAULT TRUE,
    is_default            BOOLEAN        NOT NULL DEFAULT FALSE,
    with_operations       BOOLEAN        NOT NULL DEFAULT FALSE,
    routing_id            BIGINT REFERENCES erp_routings(id) ON DELETE SET NULL,
    rm_cost_source        VARCHAR(24)    NOT NULL DEFAULT 'valuation'
                          CHECK (rm_cost_source IN ('valuation','last_purchase','manual')),
    process_loss_pct      NUMERIC(6,2)   NOT NULL DEFAULT 0 CHECK (process_loss_pct >= 0 AND process_loss_pct < 100),
    scrap_recovery_value  NUMERIC(18,4)  NOT NULL DEFAULT 0,
    raw_material_cost     NUMERIC(18,4)  NOT NULL DEFAULT 0,
    operating_cost        NUMERIC(18,4)  NOT NULL DEFAULT 0,
    total_cost            NUMERIC(18,4)  NOT NULL DEFAULT 0,
    unit_cost             NUMERIC(18,4)  NOT NULL DEFAULT 0,
    source_warehouse_id   BIGINT,
    fg_warehouse_id       BIGINT,
    qc_template_id        BIGINT,
    status                VARCHAR(16)    NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft','submitted','obsolete')),
    notes                 TEXT           NOT NULL DEFAULT '',
    custom_fields         JSONB          NOT NULL DEFAULT '{}'::jsonb,
    created_by            BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at          TIMESTAMPTZ,
    created_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_boms_item ON erp_boms (item_id, is_active, is_default);
CREATE INDEX IF NOT EXISTS idx_erp_boms_status ON erp_boms (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_boms_sku ON erp_boms (item_sku);

CREATE TABLE IF NOT EXISTS erp_bom_items (
    id                   BIGSERIAL PRIMARY KEY,
    bom_id               BIGINT         NOT NULL REFERENCES erp_boms(id) ON DELETE CASCADE,
    line_no              INT            NOT NULL DEFAULT 1,
    item_id              BIGINT         NOT NULL DEFAULT 0,
    item_sku             VARCHAR(120)   NOT NULL DEFAULT '',
    item_name            VARCHAR(240)   NOT NULL DEFAULT '',
    sub_bom_id           BIGINT REFERENCES erp_boms(id) ON DELETE SET NULL,
    qty                  NUMERIC(18,4)  NOT NULL DEFAULT 1 CHECK (qty > 0),
    uom                  VARCHAR(32)    NOT NULL DEFAULT 'PCS',
    scrap_pct            NUMERIC(6,2)   NOT NULL DEFAULT 0 CHECK (scrap_pct >= 0 AND scrap_pct < 100),
    unit_cost            NUMERIC(18,4)  NOT NULL DEFAULT 0,
    line_cost            NUMERIC(18,4)  NOT NULL DEFAULT 0,
    source_warehouse_id  BIGINT,
    operation_id         BIGINT REFERENCES erp_operations(id) ON DELETE SET NULL,
    notes                TEXT           NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_bom_items_bom ON erp_bom_items (bom_id, line_no);
CREATE INDEX IF NOT EXISTS idx_erp_bom_items_sub ON erp_bom_items (sub_bom_id);

CREATE TABLE IF NOT EXISTS erp_bom_operations (
    id                BIGSERIAL PRIMARY KEY,
    bom_id            BIGINT         NOT NULL REFERENCES erp_boms(id) ON DELETE CASCADE,
    seq               INT            NOT NULL DEFAULT 10,
    operation_id      BIGINT REFERENCES erp_operations(id) ON DELETE SET NULL,
    operation_name    VARCHAR(120)   NOT NULL DEFAULT '',
    workstation_id    BIGINT REFERENCES erp_workstations(id) ON DELETE SET NULL,
    workstation_name  VARCHAR(120)   NOT NULL DEFAULT '',
    time_mins         NUMERIC(12,2)  NOT NULL DEFAULT 0 CHECK (time_mins >= 0),
    hourly_rate       NUMERIC(18,4)  NOT NULL DEFAULT 0,
    operating_cost    NUMERIC(18,4)  NOT NULL DEFAULT 0,
    notes             TEXT           NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_bom_ops_bom ON erp_bom_operations (bom_id, seq);

-- ============================================================================
-- 4. 主生产计划 / 简易 MRP (Production Plans)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_production_plans (
    id                    BIGSERIAL PRIMARY KEY,
    plan_no               VARCHAR(40)  UNIQUE NOT NULL,
    title                 VARCHAR(200) NOT NULL DEFAULT '',
    plan_date             DATE         NOT NULL DEFAULT CURRENT_DATE,
    default_warehouse_id  BIGINT,
    wip_warehouse_id      BIGINT,
    fg_warehouse_id       BIGINT,
    include_safety_stock  BOOLEAN      NOT NULL DEFAULT TRUE,
    status                VARCHAR(24)  NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft','computed','generated','completed','cancelled')),
    mrp_snapshot          JSONB        NOT NULL DEFAULT '[]'::jsonb,
    generated_wo_ids      JSONB        NOT NULL DEFAULT '[]'::jsonb,
    generated_mr_ids      JSONB        NOT NULL DEFAULT '[]'::jsonb,
    notes                 TEXT         NOT NULL DEFAULT '',
    created_by            BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_prod_plans_status ON erp_production_plans (status, plan_date DESC);

CREATE TABLE IF NOT EXISTS erp_production_plan_items (
    id               BIGSERIAL PRIMARY KEY,
    plan_id          BIGINT        NOT NULL REFERENCES erp_production_plans(id) ON DELETE CASCADE,
    line_no          INT           NOT NULL DEFAULT 1,
    trade_order_id   BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    trade_order_no   VARCHAR(80)   NOT NULL DEFAULT '',
    item_id          BIGINT        NOT NULL DEFAULT 0,
    item_sku         VARCHAR(120)  NOT NULL DEFAULT '',
    item_name        VARCHAR(240)  NOT NULL DEFAULT '',
    bom_id           BIGINT REFERENCES erp_boms(id) ON DELETE SET NULL,
    planned_qty      NUMERIC(18,4) NOT NULL DEFAULT 1 CHECK (planned_qty > 0),
    uom              VARCHAR(32)   NOT NULL DEFAULT 'PCS',
    warehouse_id     BIGINT,
    planned_start    TIMESTAMPTZ,
    planned_end      TIMESTAMPTZ,
    generated_wo_id  BIGINT,
    notes            TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_prod_plan_items_plan ON erp_production_plan_items (plan_id, line_no);

-- ============================================================================
-- 5. 生产工单 (Work Orders)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_work_orders (
    id                     BIGSERIAL PRIMARY KEY,
    wo_no                  VARCHAR(40)   UNIQUE NOT NULL,
    bom_id                 BIGINT REFERENCES erp_boms(id) ON DELETE SET NULL,
    item_id                BIGINT        NOT NULL DEFAULT 0,
    item_sku               VARCHAR(120)  NOT NULL DEFAULT '',
    item_name              VARCHAR(240)  NOT NULL DEFAULT '',
    planned_qty            NUMERIC(18,4) NOT NULL DEFAULT 1 CHECK (planned_qty > 0),
    transferred_qty        NUMERIC(18,4) NOT NULL DEFAULT 0,
    produced_qty           NUMERIC(18,4) NOT NULL DEFAULT 0,
    scrap_qty              NUMERIC(18,4) NOT NULL DEFAULT 0,
    uom                    VARCHAR(32)   NOT NULL DEFAULT 'PCS',
    trade_order_id         BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    trade_order_no         VARCHAR(80)   NOT NULL DEFAULT '',
    production_plan_id     BIGINT REFERENCES erp_production_plans(id) ON DELETE SET NULL,
    project_id             BIGINT,
    source_warehouse_id    BIGINT,
    wip_warehouse_id       BIGINT,
    fg_warehouse_id        BIGINT,
    skip_wip_transfer      BOOLEAN       NOT NULL DEFAULT FALSE,
    qc_template_id         BIGINT,
    planned_start          TIMESTAMPTZ,
    planned_end            TIMESTAMPTZ,
    actual_start           TIMESTAMPTZ,
    actual_end             TIMESTAMPTZ,
    planned_cost           NUMERIC(18,4) NOT NULL DEFAULT 0,
    actual_material_cost   NUMERIC(18,4) NOT NULL DEFAULT 0,
    actual_operating_cost  NUMERIC(18,4) NOT NULL DEFAULT 0,
    status                 VARCHAR(24)   NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft','not_started','in_process','completed','stopped','cancelled')),
    owner_id               BIGINT REFERENCES users(id) ON DELETE SET NULL,
    notes                  TEXT          NOT NULL DEFAULT '',
    custom_fields          JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by             BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_wo_status ON erp_work_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_wo_trade_order ON erp_work_orders (trade_order_id);
CREATE INDEX IF NOT EXISTS idx_erp_wo_bom ON erp_work_orders (bom_id);

CREATE TABLE IF NOT EXISTS erp_work_order_items (
    id                   BIGSERIAL PRIMARY KEY,
    work_order_id        BIGINT        NOT NULL REFERENCES erp_work_orders(id) ON DELETE CASCADE,
    line_no              INT           NOT NULL DEFAULT 1,
    item_id              BIGINT        NOT NULL DEFAULT 0,
    item_sku             VARCHAR(120)  NOT NULL DEFAULT '',
    item_name            VARCHAR(240)  NOT NULL DEFAULT '',
    source_warehouse_id  BIGINT,
    uom                  VARCHAR(32)   NOT NULL DEFAULT 'PCS',
    required_qty         NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (required_qty >= 0),
    transferred_qty      NUMERIC(18,4) NOT NULL DEFAULT 0,
    consumed_qty         NUMERIC(18,4) NOT NULL DEFAULT 0,
    unit_cost            NUMERIC(18,4) NOT NULL DEFAULT 0,
    actual_cost          NUMERIC(18,4) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erp_wo_items_wo ON erp_work_order_items (work_order_id, line_no);

CREATE TABLE IF NOT EXISTS erp_work_order_operations (
    id                      BIGSERIAL PRIMARY KEY,
    work_order_id           BIGINT        NOT NULL REFERENCES erp_work_orders(id) ON DELETE CASCADE,
    seq                     INT           NOT NULL DEFAULT 10,
    operation_id            BIGINT REFERENCES erp_operations(id) ON DELETE SET NULL,
    operation_name          VARCHAR(120)  NOT NULL DEFAULT '',
    workstation_id          BIGINT REFERENCES erp_workstations(id) ON DELETE SET NULL,
    workstation_name        VARCHAR(120)  NOT NULL DEFAULT '',
    planned_time_mins       NUMERIC(12,2) NOT NULL DEFAULT 0,
    actual_time_mins        NUMERIC(12,2) NOT NULL DEFAULT 0,
    hourly_rate             NUMERIC(18,4) NOT NULL DEFAULT 0,
    planned_operating_cost  NUMERIC(18,4) NOT NULL DEFAULT 0,
    actual_operating_cost   NUMERIC(18,4) NOT NULL DEFAULT 0,
    completed_qty           NUMERIC(18,4) NOT NULL DEFAULT 0,
    status                  VARCHAR(24)   NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending','in_process','completed'))
);
CREATE INDEX IF NOT EXISTS idx_erp_wo_ops_wo ON erp_work_order_operations (work_order_id, seq);

-- ============================================================================
-- 6. 车间工序任务单与报工计时 (Job Cards & Time Logs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_job_cards (
    id                       BIGSERIAL PRIMARY KEY,
    job_card_no              VARCHAR(40)   UNIQUE NOT NULL,
    work_order_id            BIGINT        NOT NULL REFERENCES erp_work_orders(id) ON DELETE CASCADE,
    work_order_operation_id  BIGINT REFERENCES erp_work_order_operations(id) ON DELETE SET NULL,
    operation_id             BIGINT REFERENCES erp_operations(id) ON DELETE SET NULL,
    operation_name           VARCHAR(120)  NOT NULL DEFAULT '',
    workstation_id           BIGINT REFERENCES erp_workstations(id) ON DELETE SET NULL,
    workstation_name         VARCHAR(120)  NOT NULL DEFAULT '',
    operator_id              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    planned_qty              NUMERIC(18,4) NOT NULL DEFAULT 0,
    completed_qty            NUMERIC(18,4) NOT NULL DEFAULT 0,
    scrap_qty                NUMERIC(18,4) NOT NULL DEFAULT 0,
    hourly_rate              NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_time_mins          NUMERIC(12,2) NOT NULL DEFAULT 0,
    actual_cost              NUMERIC(18,4) NOT NULL DEFAULT 0,
    status                   VARCHAR(24)   NOT NULL DEFAULT 'open'
                             CHECK (status IN ('open','in_progress','paused','completed','cancelled')),
    started_at               TIMESTAMPTZ,
    completed_at             TIMESTAMPTZ,
    notes                    TEXT          NOT NULL DEFAULT '',
    created_by               BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_job_cards_wo ON erp_job_cards (work_order_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_job_cards_ws ON erp_job_cards (workstation_id, status);

CREATE TABLE IF NOT EXISTS erp_job_card_logs (
    id             BIGSERIAL PRIMARY KEY,
    job_card_id    BIGINT        NOT NULL REFERENCES erp_job_cards(id) ON DELETE CASCADE,
    operator_id    BIGINT REFERENCES users(id) ON DELETE SET NULL,
    from_time      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    to_time        TIMESTAMPTZ,
    duration_mins  NUMERIC(12,2) NOT NULL DEFAULT 0,
    completed_qty  NUMERIC(18,4) NOT NULL DEFAULT 0,
    scrap_qty      NUMERIC(18,4) NOT NULL DEFAULT 0,
    notes          TEXT          NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_job_card_logs_jc ON erp_job_card_logs (job_card_id, from_time DESC);

-- ============================================================================
-- 7. 委外加工单与委外入库单 (Subcontracting Orders & Receipts)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_subcontract_orders (
    id                     BIGSERIAL PRIMARY KEY,
    sco_no                 VARCHAR(40)   UNIQUE NOT NULL,
    supplier_id            BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    supplier_name          VARCHAR(200)  NOT NULL DEFAULT '',
    purchase_order_id      BIGINT,
    trade_order_id         BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    source_warehouse_id    BIGINT,
    supplier_warehouse_id  BIGINT,
    target_warehouse_id    BIGINT,
    order_date             DATE          NOT NULL DEFAULT CURRENT_DATE,
    required_date          DATE,
    total_service_cost     NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_rm_cost          NUMERIC(18,4) NOT NULL DEFAULT 0,
    additional_cost        NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_cost             NUMERIC(18,4) NOT NULL DEFAULT 0,
    status                 VARCHAR(32)   NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft','open','partial_material_transferred','material_transferred','partially_received','completed','closed','cancelled')),
    notes                  TEXT          NOT NULL DEFAULT '',
    created_by             BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_sco_status ON erp_subcontract_orders (status, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_sco_supplier ON erp_subcontract_orders (supplier_id);

CREATE TABLE IF NOT EXISTS erp_subcontract_order_items (
    id                    BIGSERIAL PRIMARY KEY,
    subcontract_order_id  BIGINT        NOT NULL REFERENCES erp_subcontract_orders(id) ON DELETE CASCADE,
    line_no               INT           NOT NULL DEFAULT 1,
    item_id               BIGINT        NOT NULL DEFAULT 0,
    item_sku              VARCHAR(120)  NOT NULL DEFAULT '',
    item_name             VARCHAR(240)  NOT NULL DEFAULT '',
    bom_id                BIGINT REFERENCES erp_boms(id) ON DELETE SET NULL,
    qty                   NUMERIC(18,4) NOT NULL DEFAULT 1 CHECK (qty > 0),
    received_qty          NUMERIC(18,4) NOT NULL DEFAULT 0,
    uom                   VARCHAR(32)   NOT NULL DEFAULT 'PCS',
    service_unit_cost     NUMERIC(18,4) NOT NULL DEFAULT 0,
    rm_unit_cost          NUMERIC(18,4) NOT NULL DEFAULT 0,
    additional_unit_cost  NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_unit_cost       NUMERIC(18,4) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erp_sco_items_order ON erp_subcontract_order_items (subcontract_order_id, line_no);

CREATE TABLE IF NOT EXISTS erp_subcontract_supplied_items (
    id                    BIGSERIAL PRIMARY KEY,
    subcontract_order_id  BIGINT        NOT NULL REFERENCES erp_subcontract_orders(id) ON DELETE CASCADE,
    fg_item_id            BIGINT        NOT NULL DEFAULT 0,
    rm_item_id            BIGINT        NOT NULL DEFAULT 0,
    rm_item_sku           VARCHAR(120)  NOT NULL DEFAULT '',
    rm_item_name          VARCHAR(240)  NOT NULL DEFAULT '',
    uom                   VARCHAR(32)   NOT NULL DEFAULT 'PCS',
    source_warehouse_id   BIGINT,
    required_qty          NUMERIC(18,4) NOT NULL DEFAULT 0,
    supplied_qty          NUMERIC(18,4) NOT NULL DEFAULT 0,
    consumed_qty          NUMERIC(18,4) NOT NULL DEFAULT 0,
    returned_qty          NUMERIC(18,4) NOT NULL DEFAULT 0,
    unit_cost             NUMERIC(18,4) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erp_sco_supplied_order ON erp_subcontract_supplied_items (subcontract_order_id);

CREATE TABLE IF NOT EXISTS erp_subcontract_receipts (
    id                     BIGSERIAL PRIMARY KEY,
    receipt_no             VARCHAR(40)   UNIQUE NOT NULL,
    subcontract_order_id   BIGINT        NOT NULL REFERENCES erp_subcontract_orders(id) ON DELETE CASCADE,
    supplier_id            BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    supplier_name          VARCHAR(200)  NOT NULL DEFAULT '',
    supplier_warehouse_id  BIGINT,
    target_warehouse_id    BIGINT,
    rejected_warehouse_id  BIGINT,
    posting_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    additional_cost        NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_rm_cost          NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_service_cost     NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_fg_value         NUMERIC(18,4) NOT NULL DEFAULT 0,
    status                 VARCHAR(24)   NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft','submitted','cancelled')),
    notes                  TEXT          NOT NULL DEFAULT '',
    created_by             BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at           TIMESTAMPTZ,
    created_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_scr_order ON erp_subcontract_receipts (subcontract_order_id, created_at DESC);

CREATE TABLE IF NOT EXISTS erp_subcontract_receipt_items (
    id                         BIGSERIAL PRIMARY KEY,
    receipt_id                 BIGINT        NOT NULL REFERENCES erp_subcontract_receipts(id) ON DELETE CASCADE,
    subcontract_order_item_id  BIGINT REFERENCES erp_subcontract_order_items(id) ON DELETE SET NULL,
    item_id                    BIGINT        NOT NULL DEFAULT 0,
    item_sku                   VARCHAR(120)  NOT NULL DEFAULT '',
    item_name                  VARCHAR(240)  NOT NULL DEFAULT '',
    bom_id                     BIGINT REFERENCES erp_boms(id) ON DELETE SET NULL,
    received_qty               NUMERIC(18,4) NOT NULL DEFAULT 0,
    accepted_qty               NUMERIC(18,4) NOT NULL DEFAULT 0,
    rejected_qty               NUMERIC(18,4) NOT NULL DEFAULT 0,
    process_loss_qty           NUMERIC(18,4) NOT NULL DEFAULT 0,
    rm_unit_cost               NUMERIC(18,4) NOT NULL DEFAULT 0,
    service_unit_cost          NUMERIC(18,4) NOT NULL DEFAULT 0,
    additional_unit_cost       NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_unit_cost            NUMERIC(18,4) NOT NULL DEFAULT 0,
    qc_inspection_id           BIGINT
);
CREATE INDEX IF NOT EXISTS idx_erp_scr_items_receipt ON erp_subcontract_receipt_items (receipt_id);

-- ============================================================================
-- 8. 质量管理：检验模板、质量检验单与抽样读数、NCR/CAPA 不合格品管理
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_qc_templates (
    id                   BIGSERIAL PRIMARY KEY,
    code                 VARCHAR(32)   UNIQUE NOT NULL,
    name                 VARCHAR(160)  NOT NULL,
    inspection_type      VARCHAR(16)   NOT NULL DEFAULT 'iqc'
                         CHECK (inspection_type IN ('iqc','ipqc','oqc','general')),
    default_sample_size  NUMERIC(12,2) NOT NULL DEFAULT 5 CHECK (default_sample_size >= 1),
    description          TEXT          NOT NULL DEFAULT '',
    enabled              BOOLEAN       NOT NULL DEFAULT TRUE,
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_qc_templates_type ON erp_qc_templates (inspection_type, enabled);

CREATE TABLE IF NOT EXISTS erp_qc_template_params (
    id            BIGSERIAL PRIMARY KEY,
    template_id   BIGINT        NOT NULL REFERENCES erp_qc_templates(id) ON DELETE CASCADE,
    seq           INT           NOT NULL DEFAULT 10,
    param_name    VARCHAR(120)  NOT NULL,
    param_type    VARCHAR(16)   NOT NULL DEFAULT 'pass_fail'
                  CHECK (param_type IN ('numeric','pass_fail','text')),
    min_value     NUMERIC(18,4),
    max_value     NUMERIC(18,4),
    target_value  VARCHAR(120)  NOT NULL DEFAULT '',
    unit          VARCHAR(32)   NOT NULL DEFAULT '',
    is_critical   BOOLEAN       NOT NULL DEFAULT FALSE,
    method_notes  TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_qc_tpl_params_tpl ON erp_qc_template_params (template_id, seq);

CREATE TABLE IF NOT EXISTS erp_qc_inspections (
    id                    BIGSERIAL PRIMARY KEY,
    qc_no                 VARCHAR(40)   UNIQUE NOT NULL,
    inspection_type       VARCHAR(16)   NOT NULL DEFAULT 'iqc'
                          CHECK (inspection_type IN ('iqc','ipqc','oqc')),
    source_type           VARCHAR(32)   NOT NULL DEFAULT 'manual'
                          CHECK (source_type IN ('purchase_receipt','work_order','job_card','delivery_note','trade_order','subcontract_receipt','manual')),
    source_id             BIGINT,
    source_no             VARCHAR(80)   NOT NULL DEFAULT '',
    item_id               BIGINT        NOT NULL DEFAULT 0,
    item_sku              VARCHAR(120)  NOT NULL DEFAULT '',
    item_name             VARCHAR(240)  NOT NULL DEFAULT '',
    supplier_id           BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    supplier_name         VARCHAR(200)  NOT NULL DEFAULT '',
    customer_id           BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    customer_name         VARCHAR(200)  NOT NULL DEFAULT '',
    batch_no              VARCHAR(64)   NOT NULL DEFAULT '',
    inspected_qty         NUMERIC(18,4) NOT NULL DEFAULT 0,
    sample_size           NUMERIC(18,4) NOT NULL DEFAULT 0,
    passed_qty            NUMERIC(18,4) NOT NULL DEFAULT 0,
    failed_qty            NUMERIC(18,4) NOT NULL DEFAULT 0,
    template_id           BIGINT REFERENCES erp_qc_templates(id) ON DELETE SET NULL,
    inspector_id          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    inspected_at          TIMESTAMPTZ,
    doc_status            VARCHAR(16)   NOT NULL DEFAULT 'draft'
                          CHECK (doc_status IN ('draft','submitted','cancelled')),
    result                VARCHAR(16)   NOT NULL DEFAULT 'pending'
                          CHECK (result IN ('pending','accepted','rejected','conditional')),
    manual_override       BOOLEAN       NOT NULL DEFAULT FALSE,
    remarks               TEXT          NOT NULL DEFAULT '',
    photo_attachment_ids  JSONB         NOT NULL DEFAULT '[]'::jsonb,
    custom_fields         JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by            BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at          TIMESTAMPTZ,
    created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_qc_insp_type_status ON erp_qc_inspections (inspection_type, doc_status, result);
CREATE INDEX IF NOT EXISTS idx_erp_qc_insp_source ON erp_qc_inspections (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_erp_qc_insp_supplier ON erp_qc_inspections (supplier_id, result);

CREATE TABLE IF NOT EXISTS erp_qc_readings (
    id             BIGSERIAL PRIMARY KEY,
    inspection_id  BIGINT        NOT NULL REFERENCES erp_qc_inspections(id) ON DELETE CASCADE,
    seq            INT           NOT NULL DEFAULT 10,
    param_name     VARCHAR(120)  NOT NULL,
    param_type     VARCHAR(16)   NOT NULL DEFAULT 'pass_fail'
                   CHECK (param_type IN ('numeric','pass_fail','text')),
    min_value      NUMERIC(18,4),
    max_value      NUMERIC(18,4),
    target_value   VARCHAR(120)  NOT NULL DEFAULT '',
    unit           VARCHAR(32)   NOT NULL DEFAULT '',
    is_critical    BOOLEAN       NOT NULL DEFAULT FALSE,
    readings       JSONB         NOT NULL DEFAULT '[]'::jsonb,
    measured_avg   NUMERIC(18,4),
    measured_min   NUMERIC(18,4),
    measured_max   NUMERIC(18,4),
    status         VARCHAR(16)   NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','accepted','rejected')),
    remarks        TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_qc_readings_insp ON erp_qc_readings (inspection_id, seq);

CREATE TABLE IF NOT EXISTS erp_qc_non_conformances (
    id                    BIGSERIAL PRIMARY KEY,
    ncr_no                VARCHAR(40)   UNIQUE NOT NULL,
    qc_inspection_id      BIGINT REFERENCES erp_qc_inspections(id) ON DELETE SET NULL,
    source_type           VARCHAR(32)   NOT NULL DEFAULT 'manual',
    source_id             BIGINT,
    source_no             VARCHAR(80)   NOT NULL DEFAULT '',
    item_id               BIGINT        NOT NULL DEFAULT 0,
    item_sku              VARCHAR(120)  NOT NULL DEFAULT '',
    item_name             VARCHAR(240)  NOT NULL DEFAULT '',
    supplier_id           BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    supplier_name         VARCHAR(200)  NOT NULL DEFAULT '',
    customer_id           BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    severity              VARCHAR(16)   NOT NULL DEFAULT 'major'
                          CHECK (severity IN ('minor','major','critical')),
    defect_category       VARCHAR(64)   NOT NULL DEFAULT '',
    defect_description    TEXT          NOT NULL DEFAULT '',
    defect_qty            NUMERIC(18,4) NOT NULL DEFAULT 0,
    disposition           VARCHAR(24)   NOT NULL DEFAULT 'pending'
                          CHECK (disposition IN ('pending','rework','scrap','return_to_supplier','use_as_is')),
    root_cause            TEXT          NOT NULL DEFAULT '',
    corrective_action     TEXT          NOT NULL DEFAULT '',
    preventive_action     TEXT          NOT NULL DEFAULT '',
    owner_id              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    due_date              DATE,
    photo_attachment_ids  JSONB         NOT NULL DEFAULT '[]'::jsonb,
    status                VARCHAR(16)   NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open','in_progress','verified','closed','cancelled')),
    closed_by             BIGINT REFERENCES users(id) ON DELETE SET NULL,
    closed_at             TIMESTAMPTZ,
    created_by            BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_qc_ncr_status ON erp_qc_non_conformances (status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_qc_ncr_supplier ON erp_qc_non_conformances (supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_qc_ncr_insp ON erp_qc_non_conformances (qc_inspection_id);

-- ============================================================================
-- 9. 默认中文业务种子数据 (Idempotent Default Chinese Seeds)
--    2 Default Workstations, 2 Default Operations, 1 Default Routing,
--    1 Default IQC Template + 1 Default OQC Template
-- ============================================================================
INSERT INTO erp_workstations (code, name, electricity_rate, labor_rate, overhead_rate, hourly_rate, capacity_per_day, status, notes) VALUES
    ('WS-ASSY-01', '总装装配线 A',     15.0000, 65.0000, 20.0000, 100.0000, 8.00, 'active', '标准整机装配与部件组装产线'),
    ('WS-PACK-01', '成品测试与包装线', 10.0000, 50.0000, 15.0000,  75.0000, 8.00, 'active', '通电测试、外观复检与外贸装箱打包工位')
ON CONFLICT (code) DO NOTHING;

INSERT INTO erp_operations (code, name, default_workstation_id, default_time_mins, sop_instructions, enabled)
SELECT v.code, v.name, ws.id, v.default_time_mins, v.sop, TRUE
FROM (VALUES
    ('OP-ASSY',      '整机组装',       'WS-ASSY-01', 30.00, '按 BOM 核对物料齐套，执行标准装配并落实防静电与力矩校验。'),
    ('OP-TEST-PACK', '功能测试与装箱', 'WS-PACK-01', 15.00, '完成通电老化功能测试，核对铭牌与条码标签，按包装规范装箱贴唛。')
) AS v(code, name, ws_code, default_time_mins, sop)
LEFT JOIN erp_workstations ws ON ws.code = v.ws_code
ON CONFLICT (code) DO NOTHING;

INSERT INTO erp_routings (code, name, description, enabled) VALUES
    ('RT-STD-01', '标准组装与测试包装工艺路线', '适用于常规组装成品的两步标准生产工艺', TRUE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO erp_routing_steps (routing_id, seq, operation_id, workstation_id, time_mins, notes)
SELECT r.id, v.seq, op.id, op.default_workstation_id, v.time_mins, v.notes
FROM (VALUES
    ('RT-STD-01', 10, 'OP-ASSY',      30.00, '核心装配工序'),
    ('RT-STD-01', 20, 'OP-TEST-PACK', 15.00, '出厂测试与包装')
) AS v(r_code, seq, op_code, time_mins, notes)
JOIN erp_routings r ON r.code = v.r_code
JOIN erp_operations op ON op.code = v.op_code
WHERE NOT EXISTS (
    SELECT 1 FROM erp_routing_steps rs
    WHERE rs.routing_id = r.id AND rs.seq = v.seq
);

INSERT INTO erp_qc_templates (code, name, inspection_type, default_sample_size, description, enabled) VALUES
    ('QCT-IQC-STD', '标准来料检验模板 (IQC)', 'iqc', 5.00, '用于采购到货及委外原料的通用外观与关键尺寸公差抽检', TRUE),
    ('QCT-OQC-STD', '标准出货终检模板 (OQC)', 'oqc', 5.00, '用于成品完工及外贸发货前的通电功能、箱唛条码与毛重终检', TRUE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO erp_qc_template_params (template_id, seq, param_name, param_type, min_value, max_value, target_value, unit, is_critical, method_notes)
SELECT t.id, v.seq, v.param_name, v.param_type, v.min_value, v.max_value, v.target_value, v.unit, v.is_critical, v.method_notes
FROM (VALUES
    ('QCT-IQC-STD', 10, '外观与包装完好度', 'pass_fail', NULL::NUMERIC, NULL::NUMERIC, '合格',  '',   TRUE,  '目视检查无划痕、破损、受潮或混料'),
    ('QCT-IQC-STD', 20, '关键尺寸公差',     'numeric',   9.8000,        10.2000,       '10.00', 'mm', TRUE,  '使用数显卡尺抽测关键装配尺寸'),
    ('QCT-IQC-STD', 30, '单件净重检测',     'numeric',   95.0000,       105.0000,      '100',   'g',  FALSE, '电子秤复核单件净重偏差'),
    ('QCT-OQC-STD', 10, '整机通电功能测试', 'pass_fail', NULL::NUMERIC, NULL::NUMERIC, '合格',  '',   TRUE,  '通电开机检测核心功能与指示灯状态'),
    ('QCT-OQC-STD', 20, '外箱条码与唛头核对','pass_fail', NULL::NUMERIC, NULL::NUMERIC, '合格',  '',   TRUE,  '核对 SKU、装箱数量、客户唛头与物流标签'),
    ('QCT-OQC-STD', 30, '装箱毛重校验',     'numeric',   0.5000,        25.0000,       '<=25',  'kg', FALSE, '复称单箱毛重，避免超重附加费')
) AS v(tpl_code, seq, param_name, param_type, min_value, max_value, target_value, unit, is_critical, method_notes)
JOIN erp_qc_templates t ON t.code = v.tpl_code
WHERE NOT EXISTS (
    SELECT 1 FROM erp_qc_template_params p
    WHERE p.template_id = t.id AND p.seq = v.seq
);
