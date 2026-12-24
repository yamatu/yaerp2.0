-- 092_erp_projects_support_hr_assets.sql
-- Wave 2E: Projects & Timesheets, Support/SLA/RMA/Maintenance, HR/Leave/Attendance, Fixed Assets/Depreciation
-- Strictly additive & 100% idempotent.
-- NOTE: departments tree columns (parent_id, manager_user_id, code, sort_order) are ALREADY added in 087_erp_platform_core.sql.

-- ============================================================================
-- 1. 项目管理与工时毛利核算 (Projects, WBS Tasks, Activity Types, Timesheets)
-- ============================================================================

CREATE TABLE IF NOT EXISTS erp_projects (
    id                BIGSERIAL PRIMARY KEY,
    project_no        VARCHAR(40)  UNIQUE NOT NULL,
    name              VARCHAR(200) NOT NULL,
    project_type      VARCHAR(64)  NOT NULL DEFAULT 'implementation',
    status            VARCHAR(24)  NOT NULL DEFAULT 'planning'
                      CHECK (status IN ('planning','active','on_hold','completed','cancelled')),
    priority          VARCHAR(16)  NOT NULL DEFAULT 'normal'
                      CHECK (priority IN ('low','normal','high','urgent')),
    customer_id       BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    trade_order_id    BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    manager_id        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    department_id     BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    cost_center_id    BIGINT,
    start_date        DATE,
    end_date          DATE,
    actual_start_date DATE,
    actual_end_date   DATE,
    progress_method   VARCHAR(24)   NOT NULL DEFAULT 'task_weight'
                      CHECK (progress_method IN ('manual','task_count','task_weight')),
    progress_pct      NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
    contract_amount   NUMERIC(18,4) NOT NULL DEFAULT 0,
    estimated_cost    NUMERIC(18,4) NOT NULL DEFAULT 0,
    billed_amount     NUMERIC(18,4) NOT NULL DEFAULT 0,
    currency          VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    member_ids        JSONB         NOT NULL DEFAULT '[]'::jsonb,
    custom_fields     JSONB         NOT NULL DEFAULT '{}'::jsonb,
    notes             TEXT          NOT NULL DEFAULT '',
    created_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_projects_status ON erp_projects (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_projects_manager ON erp_projects (manager_id);
CREATE INDEX IF NOT EXISTS idx_erp_projects_customer ON erp_projects (customer_id);
CREATE INDEX IF NOT EXISTS idx_erp_projects_trade_order ON erp_projects (trade_order_id);

CREATE TABLE IF NOT EXISTS erp_project_tasks (
    id              BIGSERIAL PRIMARY KEY,
    project_id      BIGINT       NOT NULL REFERENCES erp_projects(id) ON DELETE CASCADE,
    parent_id       BIGINT REFERENCES erp_project_tasks(id) ON DELETE SET NULL,
    title           VARCHAR(240) NOT NULL,
    task_type       VARCHAR(32)  NOT NULL DEFAULT 'task',
    status          VARCHAR(24)  NOT NULL DEFAULT 'todo'
                    CHECK (status IN ('todo','in_progress','review','blocked','done','cancelled')),
    priority        VARCHAR(16)  NOT NULL DEFAULT 'normal'
                    CHECK (priority IN ('low','normal','high','urgent')),
    assignee_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    is_group        BOOLEAN       NOT NULL DEFAULT FALSE,
    is_milestone    BOOLEAN       NOT NULL DEFAULT FALSE,
    weight          NUMERIC(8,2)  NOT NULL DEFAULT 1.00 CHECK (weight >= 0),
    progress_pct    NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
    start_date      DATE,
    due_date        DATE,
    completed_at    TIMESTAMPTZ,
    estimated_hours NUMERIC(10,2) NOT NULL DEFAULT 0,
    actual_hours    NUMERIC(10,2) NOT NULL DEFAULT 0,
    depends_on_ids  JSONB         NOT NULL DEFAULT '[]'::jsonb,
    sort_order      INT           NOT NULL DEFAULT 0,
    description     TEXT          NOT NULL DEFAULT '',
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_project_tasks_project ON erp_project_tasks (project_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_erp_project_tasks_parent ON erp_project_tasks (parent_id);
CREATE INDEX IF NOT EXISTS idx_erp_project_tasks_assignee ON erp_project_tasks (assignee_id, status);

CREATE TABLE IF NOT EXISTS erp_activity_types (
    id                   BIGSERIAL PRIMARY KEY,
    code                 VARCHAR(32)   UNIQUE NOT NULL,
    name                 VARCHAR(120)  UNIQUE NOT NULL,
    default_costing_rate NUMERIC(18,4) NOT NULL DEFAULT 0,
    default_billing_rate NUMERIC(18,4) NOT NULL DEFAULT 0,
    description          TEXT          NOT NULL DEFAULT '',
    enabled              BOOLEAN       NOT NULL DEFAULT TRUE,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

INSERT INTO erp_activity_types (code, name, default_costing_rate, default_billing_rate, description) VALUES
    ('DESIGN',   '方案设计',     180.0000, 360.0000, '需求调研、架构与技术方案设计'),
    ('DEV_IMPL', '研发实施',     200.0000, 420.0000, '系统研发、工程部署与配置实施'),
    ('ONSITE',   '现场调试',     160.0000, 350.0000, '客户现场安装、联调与上线验收'),
    ('TECH_SUP', '售后技术支持', 140.0000, 300.0000, '上线后故障排查、运维与技术支持'),
    ('PM',       '项目管理',     220.0000, 450.0000, '项目进度协调、干系人沟通与里程碑管控')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_timesheets (
    id                BIGSERIAL PRIMARY KEY,
    timesheet_no      VARCHAR(40)   UNIQUE NOT NULL,
    employee_user_id  BIGINT        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    project_id        BIGINT        NOT NULL REFERENCES erp_projects(id) ON DELETE CASCADE,
    task_id           BIGINT REFERENCES erp_project_tasks(id) ON DELETE SET NULL,
    activity_type_id  BIGINT REFERENCES erp_activity_types(id) ON DELETE SET NULL,
    work_date         DATE          NOT NULL DEFAULT CURRENT_DATE,
    hours             NUMERIC(10,2) NOT NULL CHECK (hours > 0),
    is_billable       BOOLEAN       NOT NULL DEFAULT TRUE,
    costing_rate      NUMERIC(18,4) NOT NULL DEFAULT 0,
    costing_amount    NUMERIC(18,4) NOT NULL DEFAULT 0,
    billing_rate      NUMERIC(18,4) NOT NULL DEFAULT 0,
    billing_amount    NUMERIC(18,4) NOT NULL DEFAULT 0,
    status            VARCHAR(24)   NOT NULL DEFAULT 'draft'
                      CHECK (status IN ('draft','submitted','approved','billed','cancelled')),
    billed_invoice_id BIGINT,
    billed_at         TIMESTAMPTZ,
    notes             TEXT          NOT NULL DEFAULT '',
    created_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at      TIMESTAMPTZ,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_timesheets_project ON erp_timesheets (project_id, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_timesheets_employee ON erp_timesheets (employee_user_id, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_timesheets_task ON erp_timesheets (task_id);

-- ============================================================================
-- 2. 售后客服工单、SLA 时效、保修 RMA 与定期维保 (Support, SLA, RMA, Maintenance)
-- ============================================================================

CREATE TABLE IF NOT EXISTS erp_support_slas (
    id                 BIGSERIAL PRIMARY KEY,
    code               VARCHAR(32)  UNIQUE NOT NULL,
    name               VARCHAR(120) UNIQUE NOT NULL,
    priority           VARCHAR(16)  NOT NULL
                       CHECK (priority IN ('urgent','high','normal','low')),
    response_minutes   INT          NOT NULL CHECK (response_minutes > 0),
    resolution_minutes INT          NOT NULL CHECK (resolution_minutes > 0),
    working_hours_only BOOLEAN      NOT NULL DEFAULT TRUE,
    work_start_hour    INT          NOT NULL DEFAULT 9 CHECK (work_start_hour BETWEEN 0 AND 23),
    work_end_hour      INT          NOT NULL DEFAULT 18 CHECK (work_end_hour BETWEEN 1 AND 24),
    work_days          JSONB        NOT NULL DEFAULT '[1,2,3,4,5]'::jsonb,
    is_default         BOOLEAN      NOT NULL DEFAULT FALSE,
    enabled            BOOLEAN      NOT NULL DEFAULT TRUE,
    description        TEXT         NOT NULL DEFAULT '',
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_support_slas (code, name, priority, response_minutes, resolution_minutes, working_hours_only, is_default, description) VALUES
    ('SLA-P1', '紧急 P1: 1h响应/4h解决',   'urgent', 60,   240,  FALSE, TRUE, '业务阻断或核心故障，7x24 小时极速响应'),
    ('SLA-P2', '高 P2: 2h/8h',             'high',   120,  480,  TRUE,  TRUE, '重要客户或核心功能受损，工作日 2 小时响应 / 8 小时解决'),
    ('SLA-P3', '常规 P3: 4h/24h',          'normal', 240,  1440, TRUE,  TRUE, '标准售后咨询与常规异常处理'),
    ('SLA-P4', '低 P4: 8h/72h',            'low',    480,  4320, TRUE,  TRUE, '低优先级建议、文档或非紧急需求')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_support_tickets (
    id                 BIGSERIAL PRIMARY KEY,
    ticket_no          VARCHAR(40)  UNIQUE NOT NULL,
    subject            VARCHAR(240) NOT NULL,
    category           VARCHAR(48)  NOT NULL DEFAULT 'general'
                       CHECK (category IN ('quality','logistics','shortage','technical','billing','rma','general')),
    priority           VARCHAR(16)  NOT NULL DEFAULT 'normal'
                       CHECK (priority IN ('urgent','high','normal','low')),
    status             VARCHAR(24)  NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open','in_progress','on_hold','resolved','closed')),
    customer_id        BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    trade_order_id     BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    project_id         BIGINT REFERENCES erp_projects(id) ON DELETE SET NULL,
    sla_id             BIGINT REFERENCES erp_support_slas(id) ON DELETE SET NULL,
    assignee_id        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    reporter_name      VARCHAR(120) NOT NULL DEFAULT '',
    reporter_contact   VARCHAR(160) NOT NULL DEFAULT '',
    response_due_at    TIMESTAMPTZ,
    first_responded_at TIMESTAMPTZ,
    resolution_due_at  TIMESTAMPTZ,
    resolved_at        TIMESTAMPTZ,
    closed_at          TIMESTAMPTZ,
    hold_started_at    TIMESTAMPTZ,
    total_hold_seconds BIGINT       NOT NULL DEFAULT 0,
    sla_status         VARCHAR(24)  NOT NULL DEFAULT 'on_track'
                       CHECK (sla_status IN ('on_track','response_due','resolution_due','paused','fulfilled','breached')),
    description        TEXT         NOT NULL DEFAULT '',
    resolution_notes   TEXT         NOT NULL DEFAULT '',
    attachments        JSONB        NOT NULL DEFAULT '[]'::jsonb,
    custom_fields      JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_support_tickets_status ON erp_support_tickets (status, priority, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_support_tickets_customer ON erp_support_tickets (customer_id);
CREATE INDEX IF NOT EXISTS idx_erp_support_tickets_order ON erp_support_tickets (trade_order_id);
CREATE INDEX IF NOT EXISTS idx_erp_support_tickets_assignee ON erp_support_tickets (assignee_id, status);

CREATE TABLE IF NOT EXISTS erp_warranty_rma (
    id                       BIGSERIAL PRIMARY KEY,
    rma_no                   VARCHAR(40)   UNIQUE NOT NULL,
    ticket_id                BIGINT REFERENCES erp_support_tickets(id) ON DELETE SET NULL,
    customer_id              BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    trade_order_id           BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    item_id                  BIGINT,
    warehouse_id             BIGINT,
    item_sku                 VARCHAR(120)  NOT NULL DEFAULT '',
    item_name                VARCHAR(240)  NOT NULL DEFAULT '',
    serial_or_batch_no       VARCHAR(120)  NOT NULL DEFAULT '',
    qty                      NUMERIC(18,4) NOT NULL DEFAULT 1 CHECK (qty > 0),
    warranty_status          VARCHAR(24)   NOT NULL DEFAULT 'unknown'
                             CHECK (warranty_status IN ('under_warranty','out_of_warranty','unknown')),
    warranty_expiry          DATE,
    rma_type                 VARCHAR(24)   NOT NULL DEFAULT 'replacement'
                             CHECK (rma_type IN ('replacement','repair','refund','credit')),
    return_tracking_no       VARCHAR(120)  NOT NULL DEFAULT '',
    status                   VARCHAR(24)   NOT NULL DEFAULT 'requested'
                             CHECK (status IN ('requested','approved','goods_received','inspecting','resolved','rejected')),
    currency                 VARCHAR(12)   NOT NULL DEFAULT 'USD',
    credit_amount            NUMERIC(18,4) NOT NULL DEFAULT 0,
    unit_cost                NUMERIC(18,4) NOT NULL DEFAULT 0,
    linked_credit_entry_id   BIGINT REFERENCES trade_customer_credit_entries(id) ON DELETE SET NULL,
    linked_ar_credit_note_id BIGINT,
    linked_stock_entry_id    BIGINT,
    linked_stock_ledger_id   BIGINT,
    fault_description        TEXT          NOT NULL DEFAULT '',
    resolution_notes         TEXT          NOT NULL DEFAULT '',
    resolved_by              BIGINT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at              TIMESTAMPTZ,
    created_by               BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_warranty_rma_status ON erp_warranty_rma (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_warranty_rma_customer ON erp_warranty_rma (customer_id);
CREATE INDEX IF NOT EXISTS idx_erp_warranty_rma_order ON erp_warranty_rma (trade_order_id);
CREATE INDEX IF NOT EXISTS idx_erp_warranty_rma_ticket ON erp_warranty_rma (ticket_id);

CREATE TABLE IF NOT EXISTS erp_maintenance_schedules (
    id              BIGSERIAL PRIMARY KEY,
    schedule_no     VARCHAR(40)  UNIQUE NOT NULL,
    title           VARCHAR(200) NOT NULL,
    customer_id     BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    trade_order_id  BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    project_id      BIGINT REFERENCES erp_projects(id) ON DELETE SET NULL,
    item_sku        VARCHAR(120) NOT NULL DEFAULT '',
    item_name       VARCHAR(240) NOT NULL DEFAULT '',
    serial_no       VARCHAR(120) NOT NULL DEFAULT '',
    frequency       VARCHAR(24)  NOT NULL DEFAULT 'quarterly'
                    CHECK (frequency IN ('monthly','quarterly','semi_annual','annual','custom')),
    interval_days   INT          NOT NULL DEFAULT 90 CHECK (interval_days > 0),
    start_date      DATE         NOT NULL DEFAULT CURRENT_DATE,
    end_date        DATE,
    next_visit_date DATE,
    last_visit_date DATE,
    assignee_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
    status          VARCHAR(24)  NOT NULL DEFAULT 'active'
                    CHECK (status IN ('active','paused','completed','cancelled')),
    visit_logs      JSONB        NOT NULL DEFAULT '[]'::jsonb,
    notes           TEXT         NOT NULL DEFAULT '',
    created_by      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_maint_sched_next ON erp_maintenance_schedules (status, next_visit_date);

-- ============================================================================
-- 3. 人事档案、岗位职级、请假审批与考勤 (HR, Designations, Leave, Attendance)
-- ============================================================================

CREATE TABLE IF NOT EXISTS erp_hr_designations (
    id          BIGSERIAL PRIMARY KEY,
    code        VARCHAR(32)  UNIQUE NOT NULL,
    name        VARCHAR(120) UNIQUE NOT NULL,
    level       INT          NOT NULL DEFAULT 1,
    description TEXT         NOT NULL DEFAULT '',
    enabled     BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_hr_designations (code, name, level, description) VALUES
    ('GM',       '总经理',     10, '企业整体经营管理'),
    ('DEPT_MGR', '部门经理',   7,  '负责部门业务规划与团队管理'),
    ('PM',       '项目经理',   6,  '负责项目交付、工期与毛利管控'),
    ('SALES',    '业务专员',   4,  '负责客户开发、报价与订单跟进'),
    ('ENGINEER', '技术工程师', 5,  '负责研发实施、测试与售后技术支持'),
    ('FINANCE',  '财务会计',   5,  '负责账务核算、收付款与财务报表'),
    ('HR',       '人事专员',   4,  '负责员工档案、招聘与假勤管理'),
    ('OPS',      '运营专员',   4,  '负责供应链与日常运营支持')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_hr_employees (
    id                  BIGSERIAL PRIMARY KEY,
    employee_no         VARCHAR(32)   UNIQUE NOT NULL,
    user_id             BIGINT        UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    full_name           VARCHAR(120)  NOT NULL,
    gender              VARCHAR(16)   NOT NULL DEFAULT 'unspecified'
                        CHECK (gender IN ('male','female','other','unspecified')),
    phone               VARCHAR(40)   NOT NULL DEFAULT '',
    work_email          VARCHAR(160)  NOT NULL DEFAULT '',
    department_id       BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    designation_id      BIGINT REFERENCES erp_hr_designations(id) ON DELETE SET NULL,
    reports_to_id       BIGINT REFERENCES erp_hr_employees(id) ON DELETE SET NULL,
    employment_type     VARCHAR(24)   NOT NULL DEFAULT 'full_time'
                        CHECK (employment_type IN ('full_time','part_time','intern','contractor')),
    status              VARCHAR(24)   NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','probation','on_leave','resigned')),
    join_date           DATE,
    confirmation_date   DATE,
    contract_end_date   DATE,
    resign_date         DATE,
    bank_name           VARCHAR(120)  NOT NULL DEFAULT '',
    bank_account_no     VARCHAR(80)   NOT NULL DEFAULT '',
    emergency_contact   VARCHAR(120)  NOT NULL DEFAULT '',
    emergency_phone     VARCHAR(40)   NOT NULL DEFAULT '',
    base_salary_monthly NUMERIC(18,2) NOT NULL DEFAULT 0,
    currency            VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    custom_fields       JSONB         NOT NULL DEFAULT '{}'::jsonb,
    notes               TEXT          NOT NULL DEFAULT '',
    created_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_hr_employees_dept ON erp_hr_employees (department_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_hr_employees_user ON erp_hr_employees (user_id);

CREATE TABLE IF NOT EXISTS erp_hr_leave_types (
    id                  BIGSERIAL PRIMARY KEY,
    code                VARCHAR(32)  UNIQUE NOT NULL,
    name                VARCHAR(80)  UNIQUE NOT NULL,
    annual_quota_days   NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (annual_quota_days >= 0),
    is_paid             BOOLEAN      NOT NULL DEFAULT TRUE,
    allow_carry_forward BOOLEAN      NOT NULL DEFAULT FALSE,
    requires_approval   BOOLEAN      NOT NULL DEFAULT TRUE,
    enabled             BOOLEAN      NOT NULL DEFAULT TRUE,
    description         TEXT         NOT NULL DEFAULT '',
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_hr_leave_types (code, name, annual_quota_days, is_paid, allow_carry_forward, requires_approval, description) VALUES
    ('ANNUAL',             '年假',      10.00, TRUE,  TRUE,  TRUE, '带薪年休假'),
    ('SICK',               '病假',      12.00, TRUE,  FALSE, TRUE, '因病休假，需附相关说明'),
    ('PERSONAL',           '事假',      15.00, FALSE, FALSE, TRUE, '因私事请假（无薪）'),
    ('COMP',               '调休',      10.00, TRUE,  FALSE, TRUE, '加班补休与调休'),
    ('MARRIAGE_MATERNITY', '婚假/产假', 15.00, TRUE,  FALSE, TRUE, '法定婚假、产假及陪产假')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_hr_leave_applications (
    id                   BIGSERIAL PRIMARY KEY,
    application_no       VARCHAR(40)  UNIQUE NOT NULL,
    employee_id          BIGINT       NOT NULL REFERENCES erp_hr_employees(id) ON DELETE CASCADE,
    leave_type_id        BIGINT       NOT NULL REFERENCES erp_hr_leave_types(id) ON DELETE RESTRICT,
    start_date           DATE         NOT NULL,
    end_date             DATE         NOT NULL,
    days                 NUMERIC(6,2) NOT NULL CHECK (days > 0),
    reason               TEXT         NOT NULL DEFAULT '',
    status               VARCHAR(24)  NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','pending_approval','approved','rejected','cancelled')),
    approver_id          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    workflow_instance_id BIGINT,
    decision_comment     TEXT         NOT NULL DEFAULT '',
    decided_at           TIMESTAMPTZ,
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_erp_hr_leaves_emp_dates ON erp_hr_leave_applications (employee_id, status, start_date, end_date);

CREATE TABLE IF NOT EXISTS erp_hr_attendance (
    id                   BIGSERIAL PRIMARY KEY,
    employee_id          BIGINT       NOT NULL REFERENCES erp_hr_employees(id) ON DELETE CASCADE,
    work_date            DATE         NOT NULL,
    check_in_at          TIMESTAMPTZ,
    check_out_at         TIMESTAMPTZ,
    work_hours           NUMERIC(6,2) NOT NULL DEFAULT 0,
    status               VARCHAR(24)  NOT NULL DEFAULT 'present'
                         CHECK (status IN ('present','late','early_leave','absent','leave','remote')),
    leave_application_id BIGINT REFERENCES erp_hr_leave_applications(id) ON DELETE SET NULL,
    note                 TEXT         NOT NULL DEFAULT '',
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    UNIQUE (employee_id, work_date)
);
CREATE INDEX IF NOT EXISTS idx_erp_hr_attendance_date ON erp_hr_attendance (work_date DESC, employee_id);

-- ============================================================================
-- 4. 固定资产台账、折旧计划、领用调拨与维修保养 (Fixed Assets & Depreciation)
-- ============================================================================

CREATE TABLE IF NOT EXISTS erp_asset_categories (
    id                       BIGSERIAL PRIMARY KEY,
    code                     VARCHAR(32)  UNIQUE NOT NULL,
    name                     VARCHAR(120) UNIQUE NOT NULL,
    depreciation_method      VARCHAR(24)  NOT NULL DEFAULT 'straight_line'
                             CHECK (depreciation_method IN ('straight_line','double_declining','wdv','none')),
    useful_life_months       INT          NOT NULL DEFAULT 36 CHECK (useful_life_months >= 0),
    salvage_rate_pct         NUMERIC(5,2) NOT NULL DEFAULT 5.00 CHECK (salvage_rate_pct >= 0 AND salvage_rate_pct <= 100),
    asset_account_id         BIGINT,
    accum_depr_account_id    BIGINT,
    depr_expense_account_id  BIGINT,
    asset_account_code       VARCHAR(32)  NOT NULL DEFAULT '1601',
    accum_depr_account_code  VARCHAR(32)  NOT NULL DEFAULT '1602',
    depr_expense_account_code VARCHAR(32) NOT NULL DEFAULT '6602',
    enabled                  BOOLEAN      NOT NULL DEFAULT TRUE,
    description              TEXT         NOT NULL DEFAULT '',
    created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_asset_categories (
    code, name, depreciation_method, useful_life_months, salvage_rate_pct,
    asset_account_code, accum_depr_account_code, depr_expense_account_code, description
) VALUES
    ('CAT-ELEC', '电子与办公设备', 'straight_line', 36,  5.00, '1601', '1602', '6602', '电脑、服务器、打印机、摄影器材等电子办公设备（3年/5%残值）'),
    ('CAT-MFG',  '生产制造设备',   'straight_line', 120, 5.00, '1601', '1602', '6401', '生产机台、模具、检测仪器与车间制造装备（10年/5%残值）'),
    ('CAT-VEH',  '运输车辆',       'straight_line', 48,  5.00, '1601', '1602', '6602', '商务车、货车及厂区物流车辆（4年/5%残值）'),
    ('CAT-FURN', '办公家具',       'straight_line', 60,  5.00, '1601', '1602', '6602', '办公桌椅、货架、会议设备及固定器具（5年/5%残值）')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS erp_assets (
    id                  BIGSERIAL PRIMARY KEY,
    asset_no            VARCHAR(40)   UNIQUE NOT NULL,
    name                VARCHAR(200)  NOT NULL,
    category_id         BIGINT        NOT NULL REFERENCES erp_asset_categories(id) ON DELETE RESTRICT,
    purchase_date       DATE          NOT NULL DEFAULT CURRENT_DATE,
    available_date      DATE          NOT NULL DEFAULT CURRENT_DATE,
    purchase_amount     NUMERIC(18,4) NOT NULL CHECK (purchase_amount >= 0),
    salvage_value       NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (salvage_value >= 0),
    opening_accum_depr  NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (opening_accum_depr >= 0),
    accum_depr          NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (accum_depr >= 0),
    net_book_value      NUMERIC(18,4) NOT NULL DEFAULT 0,
    depreciation_method VARCHAR(24)   NOT NULL DEFAULT 'straight_line'
                        CHECK (depreciation_method IN ('straight_line','double_declining','wdv','none')),
    useful_life_months  INT           NOT NULL DEFAULT 36 CHECK (useful_life_months >= 0),
    location            VARCHAR(160)  NOT NULL DEFAULT '',
    department_id       BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    cost_center_id      BIGINT,
    custodian_user_id   BIGINT REFERENCES users(id) ON DELETE SET NULL,
    supplier_id         BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    ap_bill_id          BIGINT,
    serial_no           VARCHAR(120)  NOT NULL DEFAULT '',
    status              VARCHAR(24)   NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft','active','in_maintenance','fully_depreciated','disposed','scrapped')),
    disposal_date       DATE,
    disposal_amount     NUMERIC(18,4),
    custom_fields       JSONB         NOT NULL DEFAULT '{}'::jsonb,
    notes               TEXT          NOT NULL DEFAULT '',
    created_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    activated_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_assets_status ON erp_assets (status, category_id);
CREATE INDEX IF NOT EXISTS idx_erp_assets_custodian ON erp_assets (custodian_user_id);

CREATE TABLE IF NOT EXISTS erp_asset_depreciation_schedules (
    id               BIGSERIAL PRIMARY KEY,
    asset_id         BIGINT        NOT NULL REFERENCES erp_assets(id) ON DELETE CASCADE,
    period_no        INT           NOT NULL,
    schedule_date    DATE          NOT NULL,
    period           VARCHAR(7)    NOT NULL,
    depr_amount      NUMERIC(18,4) NOT NULL DEFAULT 0,
    accum_depr_after NUMERIC(18,4) NOT NULL DEFAULT 0,
    net_value_after  NUMERIC(18,4) NOT NULL DEFAULT 0,
    status           VARCHAR(16)   NOT NULL DEFAULT 'scheduled'
                     CHECK (status IN ('scheduled','posted','skipped')),
    journal_entry_id BIGINT,
    posted_at        TIMESTAMPTZ,
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (asset_id, period_no)
);
CREATE INDEX IF NOT EXISTS idx_erp_asset_depr_period ON erp_asset_depreciation_schedules (period, status);
CREATE INDEX IF NOT EXISTS idx_erp_asset_depr_asset ON erp_asset_depreciation_schedules (asset_id, period_no);

CREATE TABLE IF NOT EXISTS erp_asset_movements (
    id                 BIGSERIAL PRIMARY KEY,
    movement_no        VARCHAR(40)  UNIQUE NOT NULL,
    asset_id           BIGINT       NOT NULL REFERENCES erp_assets(id) ON DELETE CASCADE,
    movement_type      VARCHAR(24)  NOT NULL
                       CHECK (movement_type IN ('checkout','transfer','return')),
    movement_date      DATE         NOT NULL DEFAULT CURRENT_DATE,
    from_location      VARCHAR(160) NOT NULL DEFAULT '',
    to_location        VARCHAR(160) NOT NULL DEFAULT '',
    from_department_id BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    to_department_id   BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    from_custodian_id  BIGINT REFERENCES users(id) ON DELETE SET NULL,
    to_custodian_id    BIGINT REFERENCES users(id) ON DELETE SET NULL,
    notes              TEXT         NOT NULL DEFAULT '',
    created_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_asset_movements_asset ON erp_asset_movements (asset_id, movement_date DESC);

CREATE TABLE IF NOT EXISTS erp_asset_maintenance (
    id               BIGSERIAL PRIMARY KEY,
    asset_id         BIGINT        NOT NULL REFERENCES erp_assets(id) ON DELETE CASCADE,
    maintenance_type VARCHAR(24)   NOT NULL DEFAULT 'preventive'
                     CHECK (maintenance_type IN ('preventive','repair','calibration','inspection')),
    title            VARCHAR(200)  NOT NULL,
    scheduled_date   DATE,
    completed_date   DATE,
    cost_amount      NUMERIC(18,4) NOT NULL DEFAULT 0,
    currency         VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    vendor_name      VARCHAR(200)  NOT NULL DEFAULT '',
    assignee_id      BIGINT REFERENCES users(id) ON DELETE SET NULL,
    status           VARCHAR(24)   NOT NULL DEFAULT 'scheduled'
                     CHECK (status IN ('scheduled','in_progress','completed','cancelled')),
    notes            TEXT          NOT NULL DEFAULT '',
    created_by       BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_asset_maint_asset ON erp_asset_maintenance (asset_id, status);

-- ============================================================================
-- 5. 补充单据编号规则种子 (Idempotent Additive Naming Series)
-- ============================================================================
INSERT INTO erp_naming_series (doctype, label, pattern, reset_period, padding) VALUES
    ('timesheet',            '项目工时单',   'TS-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('maintenance_schedule', '设备维保计划', 'MS-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('employee',             '员工档案',     'EMP-{SEQ:4}',            'never',   4),
    ('leave_application',    '请假申请单',   'LV-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('asset_movement',       '资产流转单',   'AMV-{YYYY}{MM}-{SEQ:4}', 'monthly', 4)
ON CONFLICT (doctype) DO NOTHING;
