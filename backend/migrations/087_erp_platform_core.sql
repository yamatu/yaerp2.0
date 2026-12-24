-- 087_erp_platform_core.sql
-- ERPNext-inspired Modular Enterprise Platform Core for YaERP 2.0
-- Strictly additive & 100% idempotent. Zero impact on existing trade/sheets/mail/channels/047 tables.

-- ============================================================================
-- 1. 企业档案与全局配置 (Company Profile, id=1 primary record, multi-entity ready)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_company_profile (
    id                      BIGSERIAL PRIMARY KEY,
    company_name            VARCHAR(200) NOT NULL DEFAULT 'YaERP 2.0 企业工作台',
    company_name_en         VARCHAR(200) NOT NULL DEFAULT '',
    abbr                    VARCHAR(16)  NOT NULL DEFAULT 'YA',
    company_mode            VARCHAR(32)  NOT NULL DEFAULT 'foreign_trade'
                            CHECK (company_mode IN ('foreign_trade','trading','manufacturing','project_service','enterprise_full','custom')),
    tax_id                  VARCHAR(64)  NOT NULL DEFAULT '',
    legal_representative    VARCHAR(100) NOT NULL DEFAULT '',
    default_currency        VARCHAR(12)  NOT NULL DEFAULT 'CNY',
    default_tax_rate        NUMERIC(6,2) NOT NULL DEFAULT 13.00,
    fiscal_year_name        VARCHAR(32)  NOT NULL DEFAULT '2026',
    fiscal_year_start_md    VARCHAR(5)   NOT NULL DEFAULT '01-01',
    settlement_start_day    INT          NOT NULL DEFAULT 1 CHECK (settlement_start_day BETWEEN 1 AND 28),
    valuation_method        VARCHAR(24)  NOT NULL DEFAULT 'moving_average'
                            CHECK (valuation_method IN ('moving_average','fifo')),
    credit_limit_policy     VARCHAR(16)  NOT NULL DEFAULT 'warn'
                            CHECK (credit_limit_policy IN ('warn','approval','block')),
    default_warehouse_id    BIGINT,
    default_incoterm        VARCHAR(16)  NOT NULL DEFAULT 'FOB',
    default_home_route      VARCHAR(32)  NOT NULL DEFAULT '/',
    logo_attachment_id      BIGINT REFERENCES attachments(id) ON DELETE SET NULL,
    phone                   VARCHAR(64)  NOT NULL DEFAULT '',
    email                   VARCHAR(160) NOT NULL DEFAULT '',
    website                 VARCHAR(200) NOT NULL DEFAULT '',
    address_cn              TEXT         NOT NULL DEFAULT '',
    address_en              TEXT         NOT NULL DEFAULT '',
    bank_info               JSONB        NOT NULL DEFAULT '{}'::jsonb,
    letter_head_html        TEXT         NOT NULL DEFAULT '',
    onboarding_state        JSONB        NOT NULL DEFAULT '{}'::jsonb,
    extra_settings          JSONB        NOT NULL DEFAULT '{}'::jsonb,
    updated_by              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_company_profile (id, company_name, abbr, company_mode)
VALUES (1, 'YaERP 2.0 企业工作台', 'YA', 'foreign_trade')
ON CONFLICT (id) DO NOTHING;

SELECT setval(
    pg_get_serial_sequence('erp_company_profile', 'id'),
    GREATEST((SELECT COALESCE(MAX(id), 1) FROM erp_company_profile), 1)
);

-- ============================================================================
-- 2. 模块注册中心与热开关表 (19 Canonical Modules, default foreign_trade mode)
--    Disabling a module only hides UI & guards APIs; historical data is never deleted.
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_module_configs (
    module_key   VARCHAR(48) PRIMARY KEY,
    label        VARCHAR(64) NOT NULL,
    short_label  VARCHAR(32) NOT NULL DEFAULT '',
    icon         VARCHAR(48) NOT NULL DEFAULT '',
    group_id     VARCHAR(32) NOT NULL,
    route        VARCHAR(80) NOT NULL DEFAULT '',
    depends_on   VARCHAR(48) NOT NULL DEFAULT '',
    enabled      BOOLEAN     NOT NULL DEFAULT FALSE,
    sort_order   INT         NOT NULL DEFAULT 100,
    config_json  JSONB       NOT NULL DEFAULT '{}'::jsonb,
    updated_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO erp_module_configs (module_key, label, short_label, icon, group_id, route, depends_on, enabled, sort_order, config_json) VALUES
    ('erp_workspace', '企业工作台',     '工作台', 'LayoutDashboard',   'workspace',    '/erp',               '',    TRUE,  10, '{}'::jsonb),
    ('workbench',     '文档与工作簿',   '工作簿', 'FolderKanban',      'workspace',    '/',                  '',    TRUE,  20, '{}'::jsonb),
    ('tasks',         '任务与审批',     '审批',   'CheckSquare',       'workspace',    '/tasks',             '',    TRUE,  30, '{}'::jsonb),
    ('channels',      '团队频道',       '频道',   'MessageSquare',     'workspace',    '/channels',          '',    TRUE,  40, '{}'::jsonb),
    ('whatsapp',      'WhatsApp',       'WA',     'MessageCircle',     'workspace',    '/whatsapp',          '',    TRUE,  50, '{}'::jsonb),
    ('trade',         '外贸供应链',     '外贸',   'BriefcaseBusiness', 'sales_crm',    '/trade',             '',    TRUE,  60, '{}'::jsonb),
    ('crm',           '客户关系 CRM',   'CRM',    'Target',            'sales_crm',    '/erp/crm',           '',    FALSE, 70, '{"enable_lead_pool":true,"enable_blanket_orders":true}'::jsonb),
    ('wms',           '物料与仓储 WMS', '仓储',   'Warehouse',         'supply_chain', '/erp/stock',         '',    FALSE, 80, '{"allow_negative_stock":false,"enable_batch_serial":true,"enable_landed_cost":true}'::jsonb),
    ('procurement',   '采购供应链',     '采购',   'ShoppingCart',      'supply_chain', '/erp/buying',        '',    FALSE, 90, '{"enable_rfq":true,"enable_scorecard":true}'::jsonb),
    ('finance',       '财务与会计中心', '财务',   'Landmark',          'finance_ops',  '/erp/finance',       '',    FALSE, 100, '{"enable_gl_reports":true,"enable_budgets":true,"enable_bank_reconcile":true,"enable_dunning":true}'::jsonb),
    ('assets',        '固定资产',       '资产',   'HardDrive',         'finance_ops',  '/erp/assets',        '',    FALSE, 110, '{"auto_depreciation_schedule":true}'::jsonb),
    ('manufacturing', '生产制造 MES',   '生产',   'Factory',           'production',   '/erp/manufacturing', 'wms', FALSE, 120, '{"enable_subcontracting":true,"enable_shopfloor_job_cards":true,"skip_wip_transfer":false}'::jsonb),
    ('quality',       '质量管理 QMS',   '质检',   'ShieldCheck',       'production',   '/erp/quality',       '',    FALSE, 130, '{"enable_ncr_capa":true}'::jsonb),
    ('projects',      '项目管理',       '项目',   'GanttChartSquare',  'service_hr',   '/erp/projects',      '',    FALSE, 140, '{"enable_timesheets":true}'::jsonb),
    ('support',       '售后工单与 RMA', '售后',   'Headphones',        'service_hr',   '/erp/support',       '',    FALSE, 150, '{"enable_sla":true,"enable_rma":true}'::jsonb),
    ('hr',            '人事与假勤',     '人事',   'UsersRound',        'service_hr',   '/erp/hr',            '',    FALSE, 160, '{"enable_attendance":true,"enable_leave":true}'::jsonb),
    ('mail',          '企业邮箱',       '邮箱',   'Mail',              'mail_assets',  '/mail',              '',    TRUE,  170, '{}'::jsonb),
    ('gallery',       '图库素材',       '图库',   'Images',            'mail_assets',  '/gallery',           '',    TRUE,  180, '{}'::jsonb),
    ('ai_summaries',  'AI 数据总结',    'AI总结', 'Bot',               'mail_assets',  '/ai/summaries',      '',    TRUE,  190, '{}'::jsonb)
ON CONFLICT (module_key) DO NOTHING;

-- ============================================================================
-- 3. 基础主数据 (UOMs, UOM Conversions, Currency Rates, Territories, Branches, Terms)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_uoms (
    id                    BIGSERIAL PRIMARY KEY,
    code                  VARCHAR(24) UNIQUE NOT NULL,
    name                  VARCHAR(64) NOT NULL,
    category              VARCHAR(32) NOT NULL DEFAULT 'quantity',
    must_be_whole_number  BOOLEAN     NOT NULL DEFAULT FALSE,
    enabled               BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO erp_uoms (code, name, category, must_be_whole_number) VALUES
    ('PCS',  '件',   'quantity', TRUE),
    ('SET',  '套',   'quantity', TRUE),
    ('BOX',  '箱',   'package',  TRUE),
    ('CTN',  '纸箱', 'package',  TRUE),
    ('KG',   '千克', 'weight',   FALSE),
    ('G',    '克',   'weight',   FALSE),
    ('M',    '米',   'length',   FALSE),
    ('L',    '升',   'volume',   FALSE),
    ('HOUR', '小时', 'time',     FALSE),
    ('DAY',  '天',   'time',     FALSE)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_uom_conversions (
    id        BIGSERIAL PRIMARY KEY,
    from_uom  VARCHAR(24)   NOT NULL REFERENCES erp_uoms(code) ON DELETE CASCADE,
    to_uom    VARCHAR(24)   NOT NULL REFERENCES erp_uoms(code) ON DELETE CASCADE,
    factor    NUMERIC(18,6) NOT NULL CHECK (factor > 0),
    UNIQUE (from_uom, to_uom)
);

INSERT INTO erp_uom_conversions (from_uom, to_uom, factor) VALUES
    ('KG',  'G',    1000.000000),
    ('BOX', 'PCS',  12.000000),
    ('DAY', 'HOUR', 8.000000)
ON CONFLICT (from_uom, to_uom) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_currency_rates (
    id              BIGSERIAL PRIMARY KEY,
    from_currency   VARCHAR(12)   NOT NULL,
    to_currency     VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    rate            NUMERIC(18,6) NOT NULL CHECK (rate > 0),
    effective_date  DATE          NOT NULL DEFAULT CURRENT_DATE,
    for_buying      BOOLEAN       NOT NULL DEFAULT TRUE,
    for_selling     BOOLEAN       NOT NULL DEFAULT TRUE,
    notes           VARCHAR(200)  NOT NULL DEFAULT '',
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (from_currency, to_currency, effective_date)
);
CREATE INDEX IF NOT EXISTS idx_erp_currency_rates_pair ON erp_currency_rates (from_currency, to_currency, effective_date DESC);

INSERT INTO erp_currency_rates (from_currency, to_currency, rate, effective_date, notes) VALUES
    ('USD', 'CNY', 7.200000, '2026-01-01', '系统默认参考汇率'),
    ('EUR', 'CNY', 7.800000, '2026-01-01', '系统默认参考汇率'),
    ('GBP', 'CNY', 9.100000, '2026-01-01', '系统默认参考汇率'),
    ('HKD', 'CNY', 0.920000, '2026-01-01', '系统默认参考汇率'),
    ('JPY', 'CNY', 0.048000, '2026-01-01', '系统默认参考汇率')
ON CONFLICT (from_currency, to_currency, effective_date) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_territories (
    id          BIGSERIAL PRIMARY KEY,
    name        VARCHAR(100) UNIQUE NOT NULL,
    parent_id   BIGINT REFERENCES erp_territories(id) ON DELETE SET NULL,
    is_group    BOOLEAN     NOT NULL DEFAULT FALSE,
    sort_order  INT         NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO erp_territories (name, parent_id, is_group, sort_order) VALUES
    ('中国大陆', NULL, TRUE, 10),
    ('海外市场', NULL, TRUE, 20)
ON CONFLICT (name) DO NOTHING;

INSERT INTO erp_territories (name, parent_id, is_group, sort_order)
SELECT v.name, p.id, FALSE, v.sort_order
FROM (VALUES
    ('华东地区', '中国大陆', 11),
    ('华南地区', '中国大陆', 12),
    ('华北地区', '中国大陆', 13),
    ('北美市场', '海外市场', 21),
    ('欧洲市场', '海外市场', 22),
    ('东南亚市场', '海外市场', 23)
) AS v(name, parent_name, sort_order)
JOIN erp_territories p ON p.name = v.parent_name
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_branches (
    id          BIGSERIAL PRIMARY KEY,
    code        VARCHAR(32) UNIQUE NOT NULL,
    name        VARCHAR(120) NOT NULL,
    address     TEXT         NOT NULL DEFAULT '',
    phone       VARCHAR(64)  NOT NULL DEFAULT '',
    manager_id  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    enabled     BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_branches (code, name, address) VALUES
    ('HQ', '公司总部', '')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_terms_templates (
    id          BIGSERIAL PRIMARY KEY,
    title       VARCHAR(160) UNIQUE NOT NULL,
    scope       VARCHAR(24)  NOT NULL DEFAULT 'selling'
                CHECK (scope IN ('selling','buying','packing','invoice','general')),
    content     TEXT         NOT NULL DEFAULT '',
    is_default  BOOLEAN      NOT NULL DEFAULT FALSE,
    enabled     BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_terms_templates (title, scope, content, is_default) VALUES
    ('标准销售与交货条款', 'selling', '1. 报价有效期为 15 日，逾期价格以重新确认为准。\n2. 买方支付预付款后开始备货/排产，尾款于发货前结清。\n3. 如有运输破损或数量差异，请于签收后 3 个工作日内书面反馈。', TRUE),
    ('标准采购验收条款',   'buying',  '1. 供应商须按采购订单规格、型号与交期保质保量交付。\n2. 到货经来料检验 (IQC) 合格后办理入库与对账结算。\n3. 逾期交货或品质不合格导致的返工及退换费用由供应商承担。', TRUE),
    ('标准应收开票条款',   'invoice', '1. 请于账单到期日前将款项汇入抬头所示指定银行账户。\n2. 汇款时请备注发票号/订单号，以便财务及时核销。', TRUE)
ON CONFLICT (title) DO NOTHING;

-- Existing departments table: additive tree columns (zero-breakage, reused by 092 HR)
ALTER TABLE departments ADD COLUMN IF NOT EXISTS parent_id BIGINT REFERENCES departments(id) ON DELETE SET NULL;
ALTER TABLE departments ADD COLUMN IF NOT EXISTS manager_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE departments ADD COLUMN IF NOT EXISTS code VARCHAR(32) NOT NULL DEFAULT '';
ALTER TABLE departments ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0;

-- ============================================================================
-- 4. 动态单据编号规则与原子计数器 (Naming Series & Atomic Counters)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_naming_series (
    doctype       VARCHAR(48) PRIMARY KEY,
    label         VARCHAR(80) NOT NULL,
    pattern       VARCHAR(80) NOT NULL,
    reset_period  VARCHAR(16) NOT NULL DEFAULT 'monthly'
                  CHECK (reset_period IN ('never','yearly','monthly')),
    padding       INT         NOT NULL DEFAULT 4 CHECK (padding BETWEEN 3 AND 8),
    updated_by    BIGINT REFERENCES users(id) ON DELETE SET NULL,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_naming_counters (
    doctype      VARCHAR(48) NOT NULL REFERENCES erp_naming_series(doctype) ON DELETE CASCADE,
    period_key   VARCHAR(16) NOT NULL DEFAULT 'ALL',
    current_seq  BIGINT      NOT NULL DEFAULT 0,
    PRIMARY KEY (doctype, period_key)
);

INSERT INTO erp_naming_series (doctype, label, pattern, reset_period, padding) VALUES
    ('item',                 '物料主档',     'ITM-{SEQ:5}',             'never',   5),
    ('stock_entry',          '出入库调拨单', 'STK-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('stock_reconciliation', '库存盘点单',   'REC-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('purchase_receipt',     '采购入库单',   'PR-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('delivery_note',        '销售出库单',   'DN-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('landed_cost',          '到岸成本单',   'LCV-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('material_request',     '请购单',       'MR-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('rfq',                  '询比价单',     'RFQ-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('purchase_order',       '采购订单',     'PO-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('ar_invoice',           '应收发票',     'AR-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('ap_bill',              '应付账单',     'AP-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('payment',              '收付款单',     'PAY-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('journal_entry',        '记账凭证',     'JV-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('expense_claim',        '费用报销单',   'EXP-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('crm_lead',             '销售线索',     'LD-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('crm_opportunity',      '销售商机',     'OPP-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('blanket_order',        '框架协议',     'BO-{YYYY}-{SEQ:4}',       'yearly',  4),
    ('bom',                  '物料清单',     'BOM-{YYYY}-{SEQ:4}',      'yearly',  4),
    ('work_order',           '生产工单',     'WO-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('subcontract_order',    '委外加工单',   'SCO-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('qc_inspection',        '质量检验单',   'QC-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('qc_ncr',               '不合格品报告', 'NCR-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('project',              '项目档案',     'PRJ-{YYYY}-{SEQ:4}',      'yearly',  4),
    ('support_ticket',       '售后工单',     'TKT-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('warranty_rma',         '保修与RMA单',  'RMA-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('asset',                '固定资产',     'AST-{YYYY}-{SEQ:4}',      'yearly',  4)
ON CONFLICT (doctype) DO NOTHING;

-- ============================================================================
-- 5. 自定义扩展字段定义 (Custom Fields Metadata)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_custom_fields (
    id             BIGSERIAL PRIMARY KEY,
    doctype        VARCHAR(48)  NOT NULL,
    field_key      VARCHAR(48)  NOT NULL,
    label          VARCHAR(80)  NOT NULL,
    field_type     VARCHAR(24)  NOT NULL
                   CHECK (field_type IN ('text','textarea','number','currency','date','select','checkbox','url')),
    options        JSONB        NOT NULL DEFAULT '[]'::jsonb,
    default_value  TEXT         NOT NULL DEFAULT '',
    placeholder    VARCHAR(160) NOT NULL DEFAULT '',
    is_required    BOOLEAN      NOT NULL DEFAULT FALSE,
    show_in_list   BOOLEAN      NOT NULL DEFAULT FALSE,
    show_in_print  BOOLEAN      NOT NULL DEFAULT TRUE,
    sort_order     INT          NOT NULL DEFAULT 100,
    enabled        BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (doctype, field_key)
);
CREATE INDEX IF NOT EXISTS idx_erp_custom_fields_doctype ON erp_custom_fields (doctype, enabled, sort_order);

-- ============================================================================
-- 6. 单据双向关联表 (Bidirectional Document Links / Connections Bar)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_document_links (
    id             BIGSERIAL PRIMARY KEY,
    source_doctype VARCHAR(48)  NOT NULL,
    source_id      BIGINT       NOT NULL,
    source_no      VARCHAR(80)  NOT NULL DEFAULT '',
    target_doctype VARCHAR(48)  NOT NULL,
    target_id      BIGINT       NOT NULL,
    target_no      VARCHAR(80)  NOT NULL DEFAULT '',
    link_type      VARCHAR(32)  NOT NULL DEFAULT 'generated_from',
    created_by     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (source_doctype, source_id, target_doctype, target_id)
);
CREATE INDEX IF NOT EXISTS idx_erp_doc_links_source ON erp_document_links (source_doctype, source_id);
CREATE INDEX IF NOT EXISTS idx_erp_doc_links_target ON erp_document_links (target_doctype, target_id);

-- ============================================================================
-- 7. 通用单据活动与评论时间线 (Activity Timeline, @Mentions & Dual-Actor Audit)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_document_activities (
    id                  BIGSERIAL PRIMARY KEY,
    doctype             VARCHAR(48) NOT NULL,
    doc_id              BIGINT      NOT NULL,
    activity_type       VARCHAR(24) NOT NULL
                        CHECK (activity_type IN ('comment','status_change','field_change','approval','link_created','attachment','print_export','system')),
    content             TEXT        NOT NULL DEFAULT '',
    diff_json           JSONB       NOT NULL DEFAULT '[]'::jsonb,
    mentioned_user_ids  BIGINT[]    NOT NULL DEFAULT '{}',
    attachment_ids      BIGINT[]    NOT NULL DEFAULT '{}',
    actor_user_id       BIGINT REFERENCES users(id) ON DELETE SET NULL,
    real_actor_user_id  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_doc_act_target ON erp_document_activities (doctype, doc_id, created_at DESC);

-- ============================================================================
-- 8. 可视化企业审批流规则引擎 (Workflow Definitions, Instances & Tasks)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_workflow_definitions (
    id                BIGSERIAL PRIMARY KEY,
    name              VARCHAR(120) NOT NULL,
    doctype           VARCHAR(48)  NOT NULL,
    description       TEXT         NOT NULL DEFAULT '',
    priority          INT          NOT NULL DEFAULT 100,
    condition_logic   VARCHAR(8)   NOT NULL DEFAULT 'all' CHECK (condition_logic IN ('all','any')),
    conditions        JSONB        NOT NULL DEFAULT '[]'::jsonb,
    steps             JSONB        NOT NULL DEFAULT '[]'::jsonb,
    on_approve_action VARCHAR(24)  NOT NULL DEFAULT 'auto_submit' CHECK (on_approve_action IN ('auto_submit','notify_only')),
    on_reject_action  VARCHAR(24)  NOT NULL DEFAULT 'return_to_draft' CHECK (on_reject_action IN ('return_to_draft','cancel')),
    enabled           BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_wf_def_doctype ON erp_workflow_definitions (doctype, enabled, priority);

CREATE TABLE IF NOT EXISTS erp_workflow_instances (
    id              BIGSERIAL PRIMARY KEY,
    definition_id   BIGINT REFERENCES erp_workflow_definitions(id) ON DELETE SET NULL,
    definition_name VARCHAR(120)  NOT NULL,
    doctype         VARCHAR(48)   NOT NULL,
    doc_id          BIGINT        NOT NULL,
    doc_no          VARCHAR(80)   NOT NULL DEFAULT '',
    doc_title       VARCHAR(200)  NOT NULL DEFAULT '',
    doc_amount      NUMERIC(18,4),
    doc_currency    VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    status          VARCHAR(24)   NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','approved','rejected','cancelled')),
    current_step    INT           NOT NULL DEFAULT 1,
    steps_snapshot  JSONB         NOT NULL DEFAULT '[]'::jsonb,
    submitted_by    BIGINT REFERENCES users(id) ON DELETE SET NULL,
    started_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    finished_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_erp_wf_inst_doc ON erp_workflow_instances (doctype, doc_id, status);

CREATE TABLE IF NOT EXISTS erp_workflow_tasks (
    id                  BIGSERIAL PRIMARY KEY,
    instance_id         BIGINT      NOT NULL REFERENCES erp_workflow_instances(id) ON DELETE CASCADE,
    step_no             INT         NOT NULL,
    step_name           VARCHAR(80) NOT NULL,
    assignee_user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status              VARCHAR(24) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','approved','rejected','skipped')),
    comment             TEXT        NOT NULL DEFAULT '',
    decided_at          TIMESTAMPTZ,
    real_decider_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_wf_tasks_assignee ON erp_workflow_tasks (assignee_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_wf_tasks_instance ON erp_workflow_tasks (instance_id, step_no);

-- ============================================================================
-- 9. 统一企业打印模板 (Enterprise Print Templates)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_print_templates (
    id            BIGSERIAL PRIMARY KEY,
    doctype       VARCHAR(48)  NOT NULL,
    name          VARCHAR(100) NOT NULL,
    layout_style  VARCHAR(24)  NOT NULL DEFAULT 'modern'
                  CHECK (layout_style IN ('modern','classic','with_images','compact')),
    paper_size    VARCHAR(20)  NOT NULL DEFAULT 'A4',
    accent_color  VARCHAR(16)  NOT NULL DEFAULT '#2F567E',
    config_json   JSONB        NOT NULL DEFAULT '{}'::jsonb,
    header_html   TEXT         NOT NULL DEFAULT '',
    footer_html   TEXT         NOT NULL DEFAULT '',
    is_default    BOOLEAN      NOT NULL DEFAULT FALSE,
    enabled       BOOLEAN      NOT NULL DEFAULT TRUE,
    created_by    BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (doctype, name)
);
CREATE INDEX IF NOT EXISTS idx_erp_print_templates_doc ON erp_print_templates (doctype, enabled, is_default DESC);

INSERT INTO erp_print_templates (doctype, name, layout_style, paper_size, accent_color, config_json, is_default) VALUES
    ('purchase_order', '标准商务采购订单', 'classic',     'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":true,"show_barcode_qr":true,"show_item_image":false,"show_prices":true,"show_amount_in_words":true,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('ar_invoice',     '标准应收发票/对账单','modern',    'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":true,"show_barcode_qr":true,"show_item_image":false,"show_prices":true,"show_amount_in_words":true,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('delivery_note',  '标准销售出库送货单', 'modern',    'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":true,"show_prices":false,"show_amount_in_words":false,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('payment',        '标准收付款凭证',     'classic',   'A5', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":false,"show_item_image":false,"show_prices":true,"show_amount_in_words":true,"show_terms":false,"show_signature_block":true}'::jsonb, TRUE),
    ('work_order',     '车间生产派工单',     'with_images','A4','#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":true,"show_prices":false,"show_amount_in_words":false,"show_terms":false,"show_signature_block":true}'::jsonb, TRUE),
    ('qc_inspection',  '质量检验报告',       'classic',   'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":true,"show_prices":false,"show_amount_in_words":false,"show_terms":false,"show_signature_block":true}'::jsonb, TRUE),
    ('expense_claim',  '员工费用报销单',     'classic',   'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":false,"show_item_image":false,"show_prices":true,"show_amount_in_words":true,"show_terms":false,"show_signature_block":true}'::jsonb, TRUE),
    ('trade_pi',       '外贸形式发票 (PI)',  'modern',    'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":true,"show_barcode_qr":false,"show_item_image":true,"show_prices":true,"show_amount_in_words":true,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('trade_packing',  '外贸商业装箱单',     'compact',   'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":false,"show_prices":false,"show_amount_in_words":false,"show_terms":false,"show_signature_block":true}'::jsonb, TRUE)
ON CONFLICT (doctype, name) DO NOTHING;

-- ============================================================================
-- 10. 统一角色与模块权限矩阵 (Idempotent Enterprise Roles + Role Permissions)
-- ============================================================================
INSERT INTO roles (name, code, description) VALUES
    ('财务主管',   'finance_manager',  '财务与会计全权管理、核账及财务审批'),
    ('会计/出纳',  'finance_clerk',    '应收应付、收付款及日常凭证录入'),
    ('销售经理',   'sales_manager',    'CRM 客户关系与销售订单全局管理'),
    ('销售专员',   'sales_rep',        '本人负责线索/商机跟进与库存可用量查询'),
    ('采购主管',   'purchase_manager', '请购、询比价、采购订单与供应商管理'),
    ('仓库管理员', 'warehouse_keeper', '物料出入库、调拨、盘点与到货验收'),
    ('生产主管',   'mfg_manager',      'BOM、生产工单、委外加工与质量管理'),
    ('项目经理',   'project_manager',  '项目管理、工时毛利核算与售后工单'),
    ('人事主管',   'hr_manager',       '员工档案、考勤请假与固定资产领用管理')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_role_permissions (
    id             BIGSERIAL PRIMARY KEY,
    role_id        BIGINT      NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    module_key     VARCHAR(48) NOT NULL,
    doctype        VARCHAR(48) NOT NULL DEFAULT '*',
    can_read       BOOLEAN     NOT NULL DEFAULT FALSE,
    can_create     BOOLEAN     NOT NULL DEFAULT FALSE,
    can_write      BOOLEAN     NOT NULL DEFAULT FALSE,
    can_delete     BOOLEAN     NOT NULL DEFAULT FALSE,
    can_submit     BOOLEAN     NOT NULL DEFAULT FALSE,
    can_cancel     BOOLEAN     NOT NULL DEFAULT FALSE,
    can_export     BOOLEAN     NOT NULL DEFAULT FALSE,
    can_print      BOOLEAN     NOT NULL DEFAULT TRUE,
    only_own       BOOLEAN     NOT NULL DEFAULT FALSE,
    can_view_price BOOLEAN     NOT NULL DEFAULT FALSE,
    can_view_cost  BOOLEAN     NOT NULL DEFAULT FALSE,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (role_id, module_key, doctype)
);
CREATE INDEX IF NOT EXISTS idx_erp_role_perms_role ON erp_role_permissions (role_id, module_key);

-- Seed baseline default ERP module permissions for enterprise roles (idempotent)
INSERT INTO erp_role_permissions (
    role_id, module_key, doctype,
    can_read, can_create, can_write, can_delete, can_submit, can_cancel,
    can_export, can_print, only_own, can_view_price, can_view_cost
)
SELECT r.id, v.module_key, '*',
       v.can_read, v.can_create, v.can_write, v.can_delete, v.can_submit, v.can_cancel,
       v.can_export, v.can_print, v.only_own, v.can_view_price, v.can_view_cost
FROM (VALUES
    -- 财务主管: 财务全权 + 跨模块核账只读
    ('finance_manager',  'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, TRUE,  TRUE),
    ('finance_manager',  'finance',       TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, TRUE,  TRUE),
    ('finance_manager',  'assets',        TRUE, TRUE,  TRUE,  FALSE, TRUE,  TRUE,  TRUE,  TRUE, FALSE, TRUE,  TRUE),
    ('finance_manager',  'wms',           TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, TRUE,  TRUE),
    ('finance_manager',  'procurement',   TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('finance_manager',  'projects',      TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, TRUE,  TRUE),
    -- 会计/出纳: 财务建单/收付款提交（不可取消/删账）
    ('finance_clerk',    'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, FALSE, TRUE,  TRUE),
    ('finance_clerk',    'finance',       TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  TRUE, FALSE, TRUE,  TRUE),
    -- 销售经理: CRM + 库存可用量（不透出采购成本）
    ('sales_manager',    'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, TRUE,  FALSE),
    ('sales_manager',    'crm',           TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, TRUE,  FALSE),
    ('sales_manager',    'wms',           TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, FALSE, TRUE,  FALSE),
    ('sales_manager',    'support',       TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  TRUE, FALSE, TRUE,  FALSE),
    -- 销售专员: CRM 仅本人 + WMS 仅见数量（严禁成本）
    ('sales_rep',        'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, TRUE,  TRUE,  FALSE),
    ('sales_rep',        'crm',           TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, FALSE, TRUE, TRUE,  TRUE,  FALSE),
    ('sales_rep',        'wms',           TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, FALSE, FALSE, FALSE),
    ('sales_rep',        'support',       TRUE, TRUE,  TRUE,  FALSE, FALSE, FALSE, FALSE, TRUE, TRUE,  TRUE,  FALSE),
    -- 采购主管: 采购 + 仓储 + 成本可见（严禁客户卖价）
    ('purchase_manager', 'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('purchase_manager', 'procurement',   TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('purchase_manager', 'wms',           TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('purchase_manager', 'quality',       TRUE, TRUE,  FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, FALSE, FALSE, TRUE),
    -- 仓库管理员: WMS 作业 + 采购到货验收（隐藏卖价与成本）
    ('warehouse_keeper', 'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, FALSE, FALSE, FALSE),
    ('warehouse_keeper', 'wms',           TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  TRUE, FALSE, FALSE, FALSE),
    ('warehouse_keeper', 'procurement',   TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE, FALSE, FALSE, FALSE),
    ('warehouse_keeper', 'quality',       TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, FALSE, TRUE, FALSE, FALSE, FALSE),
    -- 生产主管: 生产制造 + 质检 + WMS 领料完工
    ('mfg_manager',      'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('mfg_manager',      'manufacturing', TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('mfg_manager',      'quality',       TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('mfg_manager',      'wms',           TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  TRUE, FALSE, FALSE, TRUE),
    -- 项目经理: 项目 + 售后 + 财务项目费用查看
    ('project_manager',  'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, TRUE,  TRUE),
    ('project_manager',  'projects',      TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, TRUE,  TRUE),
    ('project_manager',  'support',       TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, TRUE,  FALSE),
    -- 人事主管: 人事假勤 + 资产领用
    ('hr_manager',       'erp_workspace', TRUE, FALSE, FALSE, FALSE, FALSE, FALSE, TRUE,  TRUE, FALSE, FALSE, FALSE),
    ('hr_manager',       'hr',            TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE,  TRUE, FALSE, FALSE, TRUE),
    ('hr_manager',       'assets',        TRUE, TRUE,  TRUE,  FALSE, TRUE,  FALSE, TRUE,  TRUE, FALSE, FALSE, FALSE)
) AS v(role_code, module_key, can_read, can_create, can_write, can_delete, can_submit, can_cancel, can_export, can_print, only_own, can_view_price, can_view_cost)
JOIN roles r ON r.code = v.role_code
ON CONFLICT (role_id, module_key, doctype) DO NOTHING;

-- ============================================================================
-- 11. 用户/团队已保存筛选视图 (Saved Views)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_saved_views (
    id           BIGSERIAL PRIMARY KEY,
    doctype      VARCHAR(48)  NOT NULL,
    name         VARCHAR(80)  NOT NULL,
    view_mode    VARCHAR(16)  NOT NULL DEFAULT 'list' CHECK (view_mode IN ('list','kanban','tree','gantt','report')),
    filters_json JSONB        NOT NULL DEFAULT '{}'::jsonb,
    columns_json JSONB        NOT NULL DEFAULT '[]'::jsonb,
    is_shared    BOOLEAN      NOT NULL DEFAULT FALSE,
    is_default   BOOLEAN      NOT NULL DEFAULT FALSE,
    owner_id     BIGINT       NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_saved_views_doc ON erp_saved_views (doctype, owner_id);
