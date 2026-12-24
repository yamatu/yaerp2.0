-- 089_erp_finance.sql
-- YaERP 2.0 Wave 2B: Finance & Accounting Center (China GAAP 42-Account COA, Multi-Currency AR/AP,
-- Double-Entry GL, Realized FX Gain/Loss, Bank Reconciliation, Budgets, Expense Claims, Dunning, FX Revaluation)
-- Strictly additive & 100% idempotent. Deferred cross-module FKs (projects/PO/items) are added in 093.

-- ============================================================================
-- 1. 会计科目表 (Chart of Accounts — Pre-seeded 42 China GAAP Accounts 1001–660302)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_accounts (
    id            BIGSERIAL PRIMARY KEY,
    code          VARCHAR(32)  UNIQUE NOT NULL,
    name          VARCHAR(120) NOT NULL,
    parent_id     BIGINT REFERENCES erp_accounts(id) ON DELETE SET NULL,
    is_group      BOOLEAN      NOT NULL DEFAULT FALSE,
    root_type     VARCHAR(16)  NOT NULL
                  CHECK (root_type IN ('asset','liability','equity','income','expense')),
    report_type   VARCHAR(16)  NOT NULL
                  CHECK (report_type IN ('balance_sheet','profit_loss')),
    account_type  VARCHAR(32)  NOT NULL DEFAULT '',
    currency      VARCHAR(12)  NOT NULL DEFAULT 'CNY',
    is_system     BOOLEAN      NOT NULL DEFAULT FALSE,
    enabled       BOOLEAN      NOT NULL DEFAULT TRUE,
    sort_order    INT          NOT NULL DEFAULT 100,
    notes         TEXT         NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_accounts_parent ON erp_accounts (parent_id);
CREATE INDEX IF NOT EXISTS idx_erp_accounts_root_report ON erp_accounts (root_type, report_type, enabled);

-- Top-level China GAAP Accounts (30 root accounts)
INSERT INTO erp_accounts (code, name, parent_id, is_group, root_type, report_type, account_type, currency, is_system, sort_order) VALUES
    -- 资产类 (Asset - Balance Sheet)
    ('1001', '库存现金',                   NULL, FALSE, 'asset',     'balance_sheet', 'cash',                     'CNY', TRUE, 1001),
    ('1002', '银行存款',                   NULL, TRUE,  'asset',     'balance_sheet', 'bank',                     'CNY', TRUE, 1002),
    ('1012', '其他货币资金-第三方支付',     NULL, FALSE, 'asset',     'balance_sheet', 'bank',                     'USD', TRUE, 1012),
    ('1122', '应收账款',                   NULL, FALSE, 'asset',     'balance_sheet', 'receivable',               'CNY', TRUE, 1122),
    ('1123', '预付账款',                   NULL, FALSE, 'asset',     'balance_sheet', 'prepayment',               'CNY', TRUE, 1123),
    ('1221', '其他应收款',                 NULL, FALSE, 'asset',     'balance_sheet', 'receivable',               'CNY', TRUE, 1221),
    ('1403', '原材料',                     NULL, FALSE, 'asset',     'balance_sheet', 'stock',                    'CNY', TRUE, 1403),
    ('1405', '库存商品',                   NULL, FALSE, 'asset',     'balance_sheet', 'stock',                    'CNY', TRUE, 1405),
    ('1406', '在产品/生产成本',             NULL, FALSE, 'asset',     'balance_sheet', 'stock',                    'CNY', TRUE, 1406),
    ('1407', '发出商品/在途物资',           NULL, FALSE, 'asset',     'balance_sheet', 'stock',                    'CNY', TRUE, 1407),
    ('1601', '固定资产',                   NULL, FALSE, 'asset',     'balance_sheet', 'fixed_asset',              'CNY', TRUE, 1601),
    ('1602', '累计折旧',                   NULL, FALSE, 'asset',     'balance_sheet', 'accumulated_depreciation', 'CNY', TRUE, 1602),
    -- 负债类 (Liability - Balance Sheet)
    ('2001', '短期借款',                   NULL, FALSE, 'liability', 'balance_sheet', 'liability',                'CNY', TRUE, 2001),
    ('2202', '应付账款',                   NULL, FALSE, 'liability', 'balance_sheet', 'payable',                  'CNY', TRUE, 2202),
    ('2203', '预收账款/客户挂账',           NULL, FALSE, 'liability', 'balance_sheet', 'payable',                  'CNY', TRUE, 2203),
    ('2211', '应付职工薪酬',               NULL, FALSE, 'liability', 'balance_sheet', 'liability',                'CNY', TRUE, 2211),
    ('2221', '应交税费',                   NULL, TRUE,  'liability', 'balance_sheet', 'tax',                      'CNY', TRUE, 2221),
    ('2241', '其他应付款',                 NULL, FALSE, 'liability', 'balance_sheet', 'payable',                  'CNY', TRUE, 2241),
    -- 所有者权益类 (Equity - Balance Sheet)
    ('4001', '实收资本',                   NULL, FALSE, 'equity',    'balance_sheet', 'equity',                   'CNY', TRUE, 4001),
    ('4002', '资本公积',                   NULL, FALSE, 'equity',    'balance_sheet', 'equity',                   'CNY', TRUE, 4002),
    ('4103', '本年利润',                   NULL, FALSE, 'equity',    'balance_sheet', 'equity',                   'CNY', TRUE, 4103),
    ('4104', '利润分配-未分配利润',         NULL, FALSE, 'equity',    'balance_sheet', 'equity',                   'CNY', TRUE, 4104),
    -- 收入类 (Income - Profit & Loss)
    ('6001', '主营业务收入',               NULL, FALSE, 'income',    'profit_loss',   'income',                   'CNY', TRUE, 6001),
    ('6051', '其他业务收入',               NULL, FALSE, 'income',    'profit_loss',   'income',                   'CNY', TRUE, 6051),
    ('6301', '营业外收入',                 NULL, FALSE, 'income',    'profit_loss',   'income',                   'CNY', TRUE, 6301),
    -- 成本与费用类 (Expense - Profit & Loss)
    ('6401', '主营业务成本',               NULL, FALSE, 'expense',   'profit_loss',   'cogs',                     'CNY', TRUE, 6401),
    ('6402', '运费与物流成本',             NULL, FALSE, 'expense',   'profit_loss',   'cogs',                     'CNY', TRUE, 6402),
    ('6601', '销售费用',                   NULL, TRUE,  'expense',   'profit_loss',   'expense',                  'CNY', TRUE, 6601),
    ('6602', '管理费用',                   NULL, TRUE,  'expense',   'profit_loss',   'expense',                  'CNY', TRUE, 6602),
    ('6603', '财务费用',                   NULL, TRUE,  'expense',   'profit_loss',   'expense',                  'CNY', TRUE, 6603)
ON CONFLICT (code) DO NOTHING;

-- Sub-accounts (12 child accounts => total 42 pre-seeded China GAAP accounts 1001–660302)
INSERT INTO erp_accounts (code, name, parent_id, is_group, root_type, report_type, account_type, currency, is_system, sort_order)
SELECT v.code, v.name, p.id, FALSE, v.root_type, v.report_type, v.account_type, v.currency, TRUE, v.sort_order
FROM (VALUES
    ('100201', '银行存款-人民币基本户',          '1002', 'asset',     'balance_sheet', 'bank',         'CNY', 100201),
    ('100202', '银行存款-外币账户',              '1002', 'asset',     'balance_sheet', 'bank',         'USD', 100202),
    ('222101', '应交税费-应交增值税(进项税额)',   '2221', 'liability', 'balance_sheet', 'tax',          'CNY', 222101),
    ('222102', '应交税费-应交增值税(销项税额)',   '2221', 'liability', 'balance_sheet', 'tax',          'CNY', 222102),
    ('222103', '应交税费-出口退税',              '2221', 'liability', 'balance_sheet', 'tax',          'CNY', 222103),
    ('222104', '应交税费-应交企业所得税',        '2221', 'liability', 'balance_sheet', 'tax',          'CNY', 222104),
    ('660101', '销售费用-平台推广与佣金',        '6601', 'expense',   'profit_loss',   'expense',      'CNY', 660101),
    ('660201', '管理费用-房租水电与办公',        '6602', 'expense',   'profit_loss',   'expense',      'CNY', 660201),
    ('660202', '管理费用-差旅与业务招待',        '6602', 'expense',   'profit_loss',   'expense',      'CNY', 660202),
    ('660203', '管理费用-固定资产折旧费',        '6602', 'expense',   'profit_loss',   'depreciation', 'CNY', 660203),
    ('660301', '财务费用-银行及平台手续费',      '6603', 'expense',   'profit_loss',   'bank_fee',     'CNY', 660301),
    ('660302', '财务费用-汇兑损益',              '6603', 'expense',   'profit_loss',   'fx_gain_loss', 'CNY', 660302)
) AS v(code, name, parent_code, root_type, report_type, account_type, currency, sort_order)
JOIN erp_accounts p ON p.code = v.parent_code
ON CONFLICT (code) DO NOTHING;

-- ============================================================================
-- 2. 成本中心 (Cost Centers)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_cost_centers (
    id             BIGSERIAL PRIMARY KEY,
    code           VARCHAR(32)  UNIQUE NOT NULL,
    name           VARCHAR(120) NOT NULL,
    parent_id      BIGINT REFERENCES erp_cost_centers(id) ON DELETE SET NULL,
    department_id  BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    is_group       BOOLEAN      NOT NULL DEFAULT FALSE,
    enabled        BOOLEAN      NOT NULL DEFAULT TRUE,
    notes          TEXT         NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_cost_centers_parent ON erp_cost_centers (parent_id);

INSERT INTO erp_cost_centers (code, name, parent_id, is_group, enabled) VALUES
    ('HQ', '公司总部', NULL, FALSE, TRUE)
ON CONFLICT (code) DO NOTHING;

-- ============================================================================
-- 3. 多币种资金账户 (Bank & Cash Accounts)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_bank_accounts (
    id               BIGSERIAL PRIMARY KEY,
    name             VARCHAR(120)  UNIQUE NOT NULL,
    account_type     VARCHAR(24)   NOT NULL DEFAULT 'bank'
                     CHECK (account_type IN ('bank','cash','paypal','alipay','wechat','other')),
    bank_name        VARCHAR(120)  NOT NULL DEFAULT '',
    account_no       VARCHAR(80)   NOT NULL DEFAULT '',
    currency         VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    gl_account_id    BIGINT REFERENCES erp_accounts(id) ON DELETE SET NULL,
    opening_balance  NUMERIC(18,4) NOT NULL DEFAULT 0,
    current_balance  NUMERIC(18,4) NOT NULL DEFAULT 0,
    is_default       BOOLEAN       NOT NULL DEFAULT FALSE,
    enabled          BOOLEAN       NOT NULL DEFAULT TRUE,
    notes            TEXT          NOT NULL DEFAULT '',
    created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

INSERT INTO erp_bank_accounts (name, account_type, bank_name, currency, gl_account_id, is_default)
SELECT v.name, v.account_type, v.bank_name, v.currency, a.id, v.is_default
FROM (VALUES
    ('公司基本户 (CNY)',   'bank',   '中国银行', 'CNY', '100201', TRUE),
    ('PayPal 外币户 (USD)', 'paypal', 'PayPal',   'USD', '1012',   FALSE),
    ('现金账户 (CNY)',     'cash',   '公司出纳', 'CNY', '1001',   FALSE)
) AS v(name, account_type, bank_name, currency, gl_code, is_default)
LEFT JOIN erp_accounts a ON a.code = v.gl_code
ON CONFLICT (name) DO NOTHING;

-- ============================================================================
-- 4. 付款条件模板 (Payment Terms Templates)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_payment_terms (
    id           BIGSERIAL PRIMARY KEY,
    name         VARCHAR(120) UNIQUE NOT NULL,
    description  TEXT         NOT NULL DEFAULT '',
    terms        JSONB        NOT NULL DEFAULT '[]'::jsonb,
    enabled      BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO erp_payment_terms (name, description, terms) VALUES
    ('款到发货 100%',       '发货前付清全部货款',          '[{"portion_pct":100,"due_days":0,"label":"款到发货全款"}]'::jsonb),
    ('30% 定金 + 70% 发货前','下单付 30% 定金，发货前付 70% 尾款', '[{"portion_pct":30,"due_days":0,"label":"30% 定金"},{"portion_pct":70,"due_days":15,"label":"70% 发货前尾款"}]'::jsonb),
    ('月结 30 天',          '开票日起 30 天内结清货款',     '[{"portion_pct":100,"due_days":30,"label":"月结 30 天"}]'::jsonb)
ON CONFLICT (name) DO NOTHING;

-- ============================================================================
-- 5. 记账凭证与双分录总账 (Double-Entry General Ledger)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_journal_entries (
    id                 BIGSERIAL PRIMARY KEY,
    voucher_no         VARCHAR(40)   UNIQUE NOT NULL,
    voucher_type       VARCHAR(32)   NOT NULL DEFAULT 'manual'
                       CHECK (voucher_type IN ('manual','ar_invoice','ap_bill','payment','expense_claim','depreciation','fx_revaluation','stock_cogs','closing','reversal')),
    posting_date       DATE          NOT NULL DEFAULT CURRENT_DATE,
    period             VARCHAR(7)    NOT NULL DEFAULT '',
    source_type        VARCHAR(32)   NOT NULL DEFAULT '',
    source_id          BIGINT,
    source_no          VARCHAR(64)   NOT NULL DEFAULT '',
    reversed_entry_id  BIGINT REFERENCES erp_journal_entries(id) ON DELETE SET NULL,
    currency           VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    total_debit        NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_credit       NUMERIC(18,4) NOT NULL DEFAULT 0,
    status             VARCHAR(16)   NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft','posted','reversed','cancelled')),
    remarks            TEXT          NOT NULL DEFAULT '',
    created_by         BIGINT REFERENCES users(id) ON DELETE SET NULL,
    posted_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    posted_at          TIMESTAMPTZ,
    created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_erp_journal_balanced CHECK (status <> 'posted' OR ABS(total_debit - total_credit) < 0.005)
);
CREATE INDEX IF NOT EXISTS idx_erp_journal_entries_date ON erp_journal_entries (posting_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_erp_journal_entries_source ON erp_journal_entries (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_erp_journal_entries_period ON erp_journal_entries (period, status);

CREATE TABLE IF NOT EXISTS erp_journal_lines (
    id              BIGSERIAL PRIMARY KEY,
    entry_id        BIGINT        NOT NULL REFERENCES erp_journal_entries(id) ON DELETE CASCADE,
    line_no         INT           NOT NULL DEFAULT 1,
    account_id      BIGINT        NOT NULL REFERENCES erp_accounts(id) ON DELETE RESTRICT,
    cost_center_id  BIGINT REFERENCES erp_cost_centers(id) ON DELETE SET NULL,
    project_id      BIGINT,
    party_type      VARCHAR(24)   NOT NULL DEFAULT '',
    party_id        BIGINT,
    currency        VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate   NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
    debit_orig      NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (debit_orig >= 0),
    credit_orig     NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (credit_orig >= 0),
    debit_base      NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (debit_base >= 0),
    credit_base     NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (credit_base >= 0),
    remarks         TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_entry ON erp_journal_lines (entry_id, line_no);
CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_account ON erp_journal_lines (account_id);
CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_cc_proj ON erp_journal_lines (cost_center_id, project_id);

-- ============================================================================
-- 6. 应收账单/销售发票与红字冲销 (AR Invoices & Credit Notes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_ar_invoices (
    id                     BIGSERIAL PRIMARY KEY,
    invoice_no             VARCHAR(40)   UNIQUE NOT NULL,
    invoice_type           VARCHAR(16)   NOT NULL DEFAULT 'invoice'
                           CHECK (invoice_type IN ('invoice','credit_note')),
    return_against_id      BIGINT REFERENCES erp_ar_invoices(id) ON DELETE SET NULL,
    customer_id            BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    customer_name          VARCHAR(200)  NOT NULL DEFAULT '',
    trade_order_id         BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    project_id             BIGINT,
    owner_id               BIGINT REFERENCES users(id) ON DELETE SET NULL,
    cost_center_id         BIGINT REFERENCES erp_cost_centers(id) ON DELETE SET NULL,
    invoice_date           DATE          NOT NULL DEFAULT CURRENT_DATE,
    due_date               DATE          NOT NULL DEFAULT CURRENT_DATE,
    payment_term_id        BIGINT REFERENCES erp_payment_terms(id) ON DELETE SET NULL,
    currency               VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate          NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
    subtotal               NUMERIC(18,4) NOT NULL DEFAULT 0,
    tax_amount             NUMERIC(18,4) NOT NULL DEFAULT 0,
    discount_amount        NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount           NUMERIC(18,4) NOT NULL DEFAULT 0,
    base_total_amount      NUMERIC(18,4) NOT NULL DEFAULT 0,
    credit_applied_amount  NUMERIC(18,4) NOT NULL DEFAULT 0,
    paid_amount            NUMERIC(18,4) NOT NULL DEFAULT 0,
    outstanding_amount     NUMERIC(18,4) NOT NULL DEFAULT 0,
    status                 VARCHAR(24)   NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft','unpaid','partial','paid','overdue','returned','cancelled')),
    payment_schedule       JSONB         NOT NULL DEFAULT '[]'::jsonb,
    journal_entry_id       BIGINT REFERENCES erp_journal_entries(id) ON DELETE SET NULL,
    notes                  TEXT          NOT NULL DEFAULT '',
    custom_fields          JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by             BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at           TIMESTAMPTZ,
    cancelled_at           TIMESTAMPTZ,
    created_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_ar_invoices_customer ON erp_ar_invoices (customer_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_ar_invoices_order ON erp_ar_invoices (trade_order_id);
CREATE INDEX IF NOT EXISTS idx_erp_ar_invoices_due ON erp_ar_invoices (due_date, status);
CREATE INDEX IF NOT EXISTS idx_erp_ar_invoices_owner ON erp_ar_invoices (owner_id, invoice_date DESC);

CREATE TABLE IF NOT EXISTS erp_ar_invoice_items (
    id                 BIGSERIAL PRIMARY KEY,
    invoice_id         BIGINT        NOT NULL REFERENCES erp_ar_invoices(id) ON DELETE CASCADE,
    line_no            INT           NOT NULL DEFAULT 1,
    item_id            BIGINT,
    sku                VARCHAR(120)  NOT NULL DEFAULT '',
    item_name          VARCHAR(240)  NOT NULL,
    qty                NUMERIC(18,4) NOT NULL DEFAULT 1,
    unit               VARCHAR(32)   NOT NULL DEFAULT '件',
    unit_price         NUMERIC(18,4) NOT NULL DEFAULT 0,
    tax_rate           NUMERIC(6,2)  NOT NULL DEFAULT 0,
    tax_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    line_amount        NUMERIC(18,4) NOT NULL DEFAULT 0,
    income_account_id  BIGINT REFERENCES erp_accounts(id) ON DELETE SET NULL,
    notes              TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_ar_invoice_items_inv ON erp_ar_invoice_items (invoice_id, line_no);

-- ============================================================================
-- 7. 应付账单/供应商账单 (AP Bills & Debit Notes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_ap_bills (
    id                  BIGSERIAL PRIMARY KEY,
    bill_no             VARCHAR(40)   UNIQUE NOT NULL,
    bill_type           VARCHAR(16)   NOT NULL DEFAULT 'bill'
                        CHECK (bill_type IN ('bill','debit_note')),
    return_against_id   BIGINT REFERENCES erp_ap_bills(id) ON DELETE SET NULL,
    supplier_id         BIGINT REFERENCES trade_suppliers(id) ON DELETE SET NULL,
    supplier_name       VARCHAR(200)  NOT NULL DEFAULT '',
    supplier_invoice_no VARCHAR(120)  NOT NULL DEFAULT '',
    trade_order_id      BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    purchase_order_id   BIGINT,
    project_id          BIGINT,
    cost_center_id      BIGINT REFERENCES erp_cost_centers(id) ON DELETE SET NULL,
    bill_date           DATE          NOT NULL DEFAULT CURRENT_DATE,
    due_date            DATE          NOT NULL DEFAULT CURRENT_DATE,
    payment_term_id     BIGINT REFERENCES erp_payment_terms(id) ON DELETE SET NULL,
    currency            VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate       NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
    subtotal            NUMERIC(18,4) NOT NULL DEFAULT 0,
    tax_amount          NUMERIC(18,4) NOT NULL DEFAULT 0,
    discount_amount     NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_amount        NUMERIC(18,4) NOT NULL DEFAULT 0,
    base_total_amount   NUMERIC(18,4) NOT NULL DEFAULT 0,
    paid_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    outstanding_amount  NUMERIC(18,4) NOT NULL DEFAULT 0,
    on_hold             BOOLEAN       NOT NULL DEFAULT FALSE,
    hold_reason         TEXT          NOT NULL DEFAULT '',
    status              VARCHAR(24)   NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft','unpaid','partial','paid','overdue','on_hold','returned','cancelled')),
    journal_entry_id    BIGINT REFERENCES erp_journal_entries(id) ON DELETE SET NULL,
    notes               TEXT          NOT NULL DEFAULT '',
    custom_fields       JSONB         NOT NULL DEFAULT '{}'::jsonb,
    created_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at        TIMESTAMPTZ,
    cancelled_at        TIMESTAMPTZ,
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_ap_bills_supplier ON erp_ap_bills (supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_ap_bills_order ON erp_ap_bills (trade_order_id);
CREATE INDEX IF NOT EXISTS idx_erp_ap_bills_due ON erp_ap_bills (due_date, status);

CREATE TABLE IF NOT EXISTS erp_ap_bill_items (
    id                  BIGSERIAL PRIMARY KEY,
    bill_id             BIGINT        NOT NULL REFERENCES erp_ap_bills(id) ON DELETE CASCADE,
    line_no             INT           NOT NULL DEFAULT 1,
    item_id             BIGINT,
    sku                 VARCHAR(120)  NOT NULL DEFAULT '',
    item_name           VARCHAR(240)  NOT NULL,
    qty                 NUMERIC(18,4) NOT NULL DEFAULT 1,
    unit                VARCHAR(32)   NOT NULL DEFAULT '件',
    unit_price          NUMERIC(18,4) NOT NULL DEFAULT 0,
    tax_rate            NUMERIC(6,2)  NOT NULL DEFAULT 0,
    tax_amount          NUMERIC(18,4) NOT NULL DEFAULT 0,
    line_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    expense_account_id  BIGINT REFERENCES erp_accounts(id) ON DELETE SET NULL,
    notes               TEXT          NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_erp_ap_bill_items_bill ON erp_ap_bill_items (bill_id, line_no);

-- ============================================================================
-- 8. 多币种收付款与核销单 (Payments & Allocations with Realized FX Gain/Loss)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_payments (
    id                    BIGSERIAL PRIMARY KEY,
    payment_no            VARCHAR(40)   UNIQUE NOT NULL,
    payment_type          VARCHAR(24)   NOT NULL
                          CHECK (payment_type IN ('receive','pay','internal_transfer')),
    party_type            VARCHAR(24)   NOT NULL DEFAULT ''
                          CHECK (party_type IN ('customer','supplier','employee','other','')),
    party_id              BIGINT,
    party_name            VARCHAR(200)  NOT NULL DEFAULT '',
    payment_date          DATE          NOT NULL DEFAULT CURRENT_DATE,
    from_bank_account_id  BIGINT REFERENCES erp_bank_accounts(id) ON DELETE SET NULL,
    to_bank_account_id    BIGINT REFERENCES erp_bank_accounts(id) ON DELETE SET NULL,
    payment_method        VARCHAR(64)   NOT NULL DEFAULT '',
    currency              VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate         NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
    amount                NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (amount >= 0),
    base_amount           NUMERIC(18,4) NOT NULL DEFAULT 0,
    target_currency       VARCHAR(12)   NOT NULL DEFAULT '',
    target_exchange_rate  NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (target_exchange_rate > 0),
    target_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    fee_amount            NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
    fx_gain_loss_base     NUMERIC(18,4) NOT NULL DEFAULT 0,
    reference_no          VARCHAR(120)  NOT NULL DEFAULT '',
    attachment_id         BIGINT REFERENCES attachments(id) ON DELETE SET NULL,
    clearance_date        DATE,
    status                VARCHAR(16)   NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft','submitted','cancelled')),
    journal_entry_id      BIGINT REFERENCES erp_journal_entries(id) ON DELETE SET NULL,
    remarks               TEXT          NOT NULL DEFAULT '',
    created_by            BIGINT REFERENCES users(id) ON DELETE SET NULL,
    submitted_at          TIMESTAMPTZ,
    cancelled_at          TIMESTAMPTZ,
    created_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_payments_date ON erp_payments (payment_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_erp_payments_party ON erp_payments (party_type, party_id);

CREATE TABLE IF NOT EXISTS erp_payment_allocations (
    id                     BIGSERIAL PRIMARY KEY,
    payment_id             BIGINT        NOT NULL REFERENCES erp_payments(id) ON DELETE CASCADE,
    voucher_type           VARCHAR(24)   NOT NULL
                           CHECK (voucher_type IN ('ar_invoice','ap_bill','expense_claim','trade_order')),
    voucher_id             BIGINT        NOT NULL,
    voucher_no             VARCHAR(64)   NOT NULL DEFAULT '',
    allocated_amount       NUMERIC(18,4) NOT NULL CHECK (allocated_amount > 0),
    voucher_exchange_rate  NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (voucher_exchange_rate > 0),
    fx_gain_loss_base      NUMERIC(18,4) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_erp_payment_alloc_payment ON erp_payment_allocations (payment_id);
CREATE INDEX IF NOT EXISTS idx_erp_payment_alloc_voucher ON erp_payment_allocations (voucher_type, voucher_id);

-- ============================================================================
-- 9. 员工费用报销单 (Expense Claims — Integrated with /tasks Approval Workflow)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_expense_claims (
    id                   BIGSERIAL PRIMARY KEY,
    claim_no             VARCHAR(40)   UNIQUE NOT NULL,
    applicant_id         BIGINT        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    department_id        BIGINT REFERENCES departments(id) ON DELETE SET NULL,
    cost_center_id       BIGINT REFERENCES erp_cost_centers(id) ON DELETE SET NULL,
    project_id           BIGINT,
    trade_order_id       BIGINT REFERENCES trade_orders(id) ON DELETE SET NULL,
    title                VARCHAR(200)  NOT NULL,
    claim_date           DATE          NOT NULL DEFAULT CURRENT_DATE,
    currency             VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    exchange_rate        NUMERIC(18,6) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
    total_amount         NUMERIC(18,4) NOT NULL DEFAULT 0,
    base_total_amount    NUMERIC(18,4) NOT NULL DEFAULT 0,
    approved_amount      NUMERIC(18,4) NOT NULL DEFAULT 0,
    paid_amount          NUMERIC(18,4) NOT NULL DEFAULT 0,
    status               VARCHAR(24)   NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','pending_approval','approved','rejected','paid','cancelled')),
    workflow_instance_id BIGINT,
    approver_id          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    approved_at          TIMESTAMPTZ,
    reject_reason        TEXT          NOT NULL DEFAULT '',
    payment_id           BIGINT REFERENCES erp_payments(id) ON DELETE SET NULL,
    journal_entry_id     BIGINT REFERENCES erp_journal_entries(id) ON DELETE SET NULL,
    notes                TEXT          NOT NULL DEFAULT '',
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_expense_claims_applicant ON erp_expense_claims (applicant_id, status);
CREATE INDEX IF NOT EXISTS idx_erp_expense_claims_status ON erp_expense_claims (status, created_at DESC);

CREATE TABLE IF NOT EXISTS erp_expense_claim_items (
    id             BIGSERIAL PRIMARY KEY,
    claim_id       BIGINT        NOT NULL REFERENCES erp_expense_claims(id) ON DELETE CASCADE,
    line_no        INT           NOT NULL DEFAULT 1,
    expense_date   DATE          NOT NULL DEFAULT CURRENT_DATE,
    category       VARCHAR(64)   NOT NULL DEFAULT '',
    account_id     BIGINT REFERENCES erp_accounts(id) ON DELETE SET NULL,
    description    TEXT          NOT NULL DEFAULT '',
    amount         NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (amount >= 0),
    attachment_id  BIGINT REFERENCES attachments(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_erp_expense_claim_items_claim ON erp_expense_claim_items (claim_id, line_no);

-- ============================================================================
-- 10. 银行流水与对账 (Bank Transactions & Reconciliation)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_bank_transactions (
    id                  BIGSERIAL PRIMARY KEY,
    bank_account_id     BIGINT        NOT NULL REFERENCES erp_bank_accounts(id) ON DELETE CASCADE,
    tx_date             DATE          NOT NULL DEFAULT CURRENT_DATE,
    direction           VARCHAR(12)   NOT NULL CHECK (direction IN ('in','out')),
    amount              NUMERIC(18,4) NOT NULL CHECK (amount > 0),
    currency            VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    counterparty        VARCHAR(200)  NOT NULL DEFAULT '',
    reference_no        VARCHAR(120)  NOT NULL DEFAULT '',
    description         TEXT          NOT NULL DEFAULT '',
    matched_payment_id  BIGINT REFERENCES erp_payments(id) ON DELETE SET NULL,
    status              VARCHAR(16)   NOT NULL DEFAULT 'unreconciled'
                        CHECK (status IN ('unreconciled','matched','ignored')),
    import_batch        VARCHAR(64)   NOT NULL DEFAULT '',
    reconciled_by       BIGINT REFERENCES users(id) ON DELETE SET NULL,
    reconciled_at       TIMESTAMPTZ,
    created_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_bank_tx_account_status ON erp_bank_transactions (bank_account_id, status, tx_date DESC);

-- ============================================================================
-- 11. 预算控制 (Budgets — Cost Center / Project Dimension)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_budgets (
    id                BIGSERIAL PRIMARY KEY,
    name              VARCHAR(160)  NOT NULL DEFAULT '',
    fiscal_year       INT           NOT NULL,
    budget_against    VARCHAR(16)   NOT NULL DEFAULT 'cost_center'
                      CHECK (budget_against IN ('cost_center','project')),
    target_id         BIGINT        NOT NULL,
    account_id        BIGINT        NOT NULL REFERENCES erp_accounts(id) ON DELETE CASCADE,
    annual_amount     NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (annual_amount >= 0),
    monthly_amounts   JSONB         NOT NULL DEFAULT '{}'::jsonb,
    action_on_exceed  VARCHAR(12)   NOT NULL DEFAULT 'warn'
                      CHECK (action_on_exceed IN ('stop','warn','ignore')),
    enabled           BOOLEAN       NOT NULL DEFAULT TRUE,
    notes             TEXT          NOT NULL DEFAULT '',
    created_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (fiscal_year, budget_against, target_id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_erp_budgets_year_target ON erp_budgets (fiscal_year, budget_against, target_id);

-- ============================================================================
-- 12. 逾期应收催款单 & 期末外币汇兑重估 (Dunning & FX Revaluations)
-- ============================================================================
CREATE TABLE IF NOT EXISTS erp_dunning_notices (
    id                   BIGSERIAL PRIMARY KEY,
    dunning_no           VARCHAR(40)   UNIQUE NOT NULL,
    customer_id          BIGINT REFERENCES trade_customers(id) ON DELETE SET NULL,
    customer_name        VARCHAR(200)  NOT NULL DEFAULT '',
    ar_invoice_id        BIGINT REFERENCES erp_ar_invoices(id) ON DELETE SET NULL,
    invoice_no           VARCHAR(40)   NOT NULL DEFAULT '',
    currency             VARCHAR(12)   NOT NULL DEFAULT 'CNY',
    overdue_amount       NUMERIC(18,4) NOT NULL DEFAULT 0,
    overdue_days         INT           NOT NULL DEFAULT 0,
    annual_interest_rate NUMERIC(6,2)  NOT NULL DEFAULT 0,
    interest_amount      NUMERIC(18,4) NOT NULL DEFAULT 0,
    dunning_fee          NUMERIC(18,4) NOT NULL DEFAULT 0,
    total_due            NUMERIC(18,4) NOT NULL DEFAULT 0,
    dunning_date         DATE          NOT NULL DEFAULT CURRENT_DATE,
    status               VARCHAR(24)   NOT NULL DEFAULT 'open'
                         CHECK (status IN ('draft','open','resolved','cancelled')),
    remarks              TEXT          NOT NULL DEFAULT '',
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at          TIMESTAMPTZ,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_dunning_customer_status ON erp_dunning_notices (customer_id, status);

CREATE TABLE IF NOT EXISTS erp_fx_revaluations (
    id                   BIGSERIAL PRIMARY KEY,
    reval_no             VARCHAR(40)   UNIQUE NOT NULL,
    revaluation_date     DATE          NOT NULL DEFAULT CURRENT_DATE,
    period               VARCHAR(7)    NOT NULL DEFAULT '',
    currency             VARCHAR(12)   NOT NULL,
    old_rate             NUMERIC(18,6) NOT NULL DEFAULT 1,
    new_rate             NUMERIC(18,6) NOT NULL CHECK (new_rate > 0),
    total_gain_loss_base NUMERIC(18,4) NOT NULL DEFAULT 0,
    details_json         JSONB         NOT NULL DEFAULT '[]'::jsonb,
    journal_entry_id     BIGINT REFERENCES erp_journal_entries(id) ON DELETE SET NULL,
    status               VARCHAR(16)   NOT NULL DEFAULT 'posted'
                         CHECK (status IN ('draft','posted','cancelled')),
    remarks              TEXT          NOT NULL DEFAULT '',
    created_by           BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_erp_fx_reval_date ON erp_fx_revaluations (revaluation_date DESC, currency);

-- Idempotent naming series additions for dunning & fx_revaluation
INSERT INTO erp_naming_series (doctype, label, pattern, reset_period, padding) VALUES
    ('dunning',        '催款通知单', 'DUN-{YYYY}{MM}-{SEQ:4}', 'monthly', 4),
    ('fx_revaluation', '汇兑重估单', 'FXR-{YYYY}{MM}-{SEQ:4}', 'monthly', 4)
ON CONFLICT (doctype) DO NOTHING;
