-- 093_erp_trade_integration_indexes.sql
-- Wave 3 Backend Total Integration:
-- 1. 100% idempotent deferred cross-module foreign keys (avoiding circular deps across 087-092)
-- 2. Cross-module leaf GL account binding for fixed asset categories (6602 -> 660203 leaf account)
-- 3. High-frequency composite indexes for Awesomebar search, Workspace KPIs, AR/AP aging,
--    P&L/Balance Sheet/Trial Balance GL reports, Project Profitability, and Stock Ledger
-- 4. Idempotent default erp_naming_series & erp_print_templates seeds (ON CONFLICT DO NOTHING)
--
-- Strictly additive & 100% idempotent. Zero modifications to 001-092 or production hardening files.

-- ============================================================================
-- 1. Deferred Cross-Module Foreign Keys (100% Idempotent via pg_constraint)
-- ============================================================================

-- 1.1 Platform Company Profile -> WMS Default Warehouse
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_company_profile_default_warehouse') THEN
        ALTER TABLE erp_company_profile
            ADD CONSTRAINT fk_erp_company_profile_default_warehouse
            FOREIGN KEY (default_warehouse_id) REFERENCES erp_warehouses(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 1.2 Finance AR Invoices -> Projects
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_ar_invoices_project') THEN
        ALTER TABLE erp_ar_invoices
            ADD CONSTRAINT fk_erp_ar_invoices_project
            FOREIGN KEY (project_id) REFERENCES erp_projects(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 1.3 Finance AP Bills -> Procurement Purchase Orders & Projects
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_ap_bills_purchase_order') THEN
        ALTER TABLE erp_ap_bills
            ADD CONSTRAINT fk_erp_ap_bills_purchase_order
            FOREIGN KEY (purchase_order_id) REFERENCES erp_purchase_orders(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_ap_bills_project') THEN
        ALTER TABLE erp_ap_bills
            ADD CONSTRAINT fk_erp_ap_bills_project
            FOREIGN KEY (project_id) REFERENCES erp_projects(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 1.4 Manufacturing Work Orders -> Projects & BOMs / Operations / Work Orders -> QC Templates
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_work_orders_project') THEN
        ALTER TABLE erp_work_orders
            ADD CONSTRAINT fk_erp_work_orders_project
            FOREIGN KEY (project_id) REFERENCES erp_projects(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_boms_qc_template') THEN
        ALTER TABLE erp_boms
            ADD CONSTRAINT fk_erp_boms_qc_template
            FOREIGN KEY (qc_template_id) REFERENCES erp_qc_templates(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_operations_qc_template') THEN
        ALTER TABLE erp_operations
            ADD CONSTRAINT fk_erp_operations_qc_template
            FOREIGN KEY (qc_template_id) REFERENCES erp_qc_templates(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_work_orders_qc_template') THEN
        ALTER TABLE erp_work_orders
            ADD CONSTRAINT fk_erp_work_orders_qc_template
            FOREIGN KEY (qc_template_id) REFERENCES erp_qc_templates(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_subcontract_orders_purchase_order') THEN
        ALTER TABLE erp_subcontract_orders
            ADD CONSTRAINT fk_erp_subcontract_orders_purchase_order
            FOREIGN KEY (purchase_order_id) REFERENCES erp_purchase_orders(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 1.5 Support Warranty/RMA -> Finance AR Credit Note, WMS Stock Entry & Stock Ledger
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_warranty_rma_ar_credit_note') THEN
        ALTER TABLE erp_warranty_rma
            ADD CONSTRAINT fk_erp_warranty_rma_ar_credit_note
            FOREIGN KEY (linked_ar_credit_note_id) REFERENCES erp_ar_invoices(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_warranty_rma_stock_entry') THEN
        ALTER TABLE erp_warranty_rma
            ADD CONSTRAINT fk_erp_warranty_rma_stock_entry
            FOREIGN KEY (linked_stock_entry_id) REFERENCES erp_stock_entries(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_warranty_rma_stock_ledger') THEN
        ALTER TABLE erp_warranty_rma
            ADD CONSTRAINT fk_erp_warranty_rma_stock_ledger
            FOREIGN KEY (linked_stock_ledger_id) REFERENCES erp_stock_ledger(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 1.6 Fixed Assets -> Finance AP Bills, Cost Centers, Journal Entries & Accounts
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_assets_ap_bill') THEN
        ALTER TABLE erp_assets
            ADD CONSTRAINT fk_erp_assets_ap_bill
            FOREIGN KEY (ap_bill_id) REFERENCES erp_ap_bills(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_assets_cost_center') THEN
        ALTER TABLE erp_assets
            ADD CONSTRAINT fk_erp_assets_cost_center
            FOREIGN KEY (cost_center_id) REFERENCES erp_cost_centers(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_asset_depr_schedules_journal') THEN
        ALTER TABLE erp_asset_depreciation_schedules
            ADD CONSTRAINT fk_erp_asset_depr_schedules_journal
            FOREIGN KEY (journal_entry_id) REFERENCES erp_journal_entries(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_asset_categories_asset_account') THEN
        ALTER TABLE erp_asset_categories
            ADD CONSTRAINT fk_erp_asset_categories_asset_account
            FOREIGN KEY (asset_account_id) REFERENCES erp_accounts(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_asset_categories_accum_depr_account') THEN
        ALTER TABLE erp_asset_categories
            ADD CONSTRAINT fk_erp_asset_categories_accum_depr_account
            FOREIGN KEY (accum_depr_account_id) REFERENCES erp_accounts(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_asset_categories_depr_expense_account') THEN
        ALTER TABLE erp_asset_categories
            ADD CONSTRAINT fk_erp_asset_categories_depr_expense_account
            FOREIGN KEY (depr_expense_account_id) REFERENCES erp_accounts(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 1.7 Existing Trade Orders & Customers -> CRM Opportunities, Blanket Orders & Price Lists
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_trade_orders_crm_opportunity') THEN
        ALTER TABLE trade_orders
            ADD CONSTRAINT fk_trade_orders_crm_opportunity
            FOREIGN KEY (crm_opportunity_id) REFERENCES erp_crm_opportunities(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_trade_orders_blanket_order') THEN
        ALTER TABLE trade_orders
            ADD CONSTRAINT fk_trade_orders_blanket_order
            FOREIGN KEY (blanket_order_id) REFERENCES erp_blanket_orders(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_trade_customers_default_price_list') THEN
        ALTER TABLE trade_customers
            ADD CONSTRAINT fk_trade_customers_default_price_list
            FOREIGN KEY (default_price_list_id) REFERENCES erp_price_lists(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 1.8 Additional Nullable Cross-Module FKs (WMS, Finance, Projects, HR Workflows)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_purchase_receipts_purchase_order') THEN
        ALTER TABLE erp_purchase_receipts
            ADD CONSTRAINT fk_erp_purchase_receipts_purchase_order
            FOREIGN KEY (purchase_order_id) REFERENCES erp_purchase_orders(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_purchase_receipt_items_po_item') THEN
        ALTER TABLE erp_purchase_receipt_items
            ADD CONSTRAINT fk_erp_purchase_receipt_items_po_item
            FOREIGN KEY (purchase_order_item_id) REFERENCES erp_purchase_order_items(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_purchase_receipt_items_qc_inspection') THEN
        ALTER TABLE erp_purchase_receipt_items
            ADD CONSTRAINT fk_erp_purchase_receipt_items_qc_inspection
            FOREIGN KEY (quality_inspection_id) REFERENCES erp_qc_inspections(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_stock_entries_project') THEN
        ALTER TABLE erp_stock_entries
            ADD CONSTRAINT fk_erp_stock_entries_project
            FOREIGN KEY (project_id) REFERENCES erp_projects(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_stock_entries_cost_center') THEN
        ALTER TABLE erp_stock_entries
            ADD CONSTRAINT fk_erp_stock_entries_cost_center
            FOREIGN KEY (cost_center_id) REFERENCES erp_cost_centers(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_stock_ledger_project') THEN
        ALTER TABLE erp_stock_ledger
            ADD CONSTRAINT fk_erp_stock_ledger_project
            FOREIGN KEY (project_id) REFERENCES erp_projects(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_stock_ledger_cost_center') THEN
        ALTER TABLE erp_stock_ledger
            ADD CONSTRAINT fk_erp_stock_ledger_cost_center
            FOREIGN KEY (cost_center_id) REFERENCES erp_cost_centers(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_journal_lines_project') THEN
        ALTER TABLE erp_journal_lines
            ADD CONSTRAINT fk_erp_journal_lines_project
            FOREIGN KEY (project_id) REFERENCES erp_projects(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_expense_claims_project') THEN
        ALTER TABLE erp_expense_claims
            ADD CONSTRAINT fk_erp_expense_claims_project
            FOREIGN KEY (project_id) REFERENCES erp_projects(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_expense_claims_workflow_instance') THEN
        ALTER TABLE erp_expense_claims
            ADD CONSTRAINT fk_erp_expense_claims_workflow_instance
            FOREIGN KEY (workflow_instance_id) REFERENCES erp_workflow_instances(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_projects_cost_center') THEN
        ALTER TABLE erp_projects
            ADD CONSTRAINT fk_erp_projects_cost_center
            FOREIGN KEY (cost_center_id) REFERENCES erp_cost_centers(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_timesheets_billed_invoice') THEN
        ALTER TABLE erp_timesheets
            ADD CONSTRAINT fk_erp_timesheets_billed_invoice
            FOREIGN KEY (billed_invoice_id) REFERENCES erp_ar_invoices(id) ON DELETE SET NULL;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_erp_hr_leave_applications_workflow_instance') THEN
        ALTER TABLE erp_hr_leave_applications
            ADD CONSTRAINT fk_erp_hr_leave_applications_workflow_instance
            FOREIGN KEY (workflow_instance_id) REFERENCES erp_workflow_instances(id) ON DELETE SET NULL;
    END IF;
END $$;

-- ============================================================================
-- 2. Align Default Asset Category GL Accounts to China GAAP Leaf Accounts (089)
--    6602 is a group account in 089; 660203 (管理费用-固定资产折旧费) is the leaf
--    account included in Trial Balance & P&L reports (WHERE is_group = FALSE).
-- ============================================================================
UPDATE erp_asset_categories
SET depr_expense_account_code = '660203'
WHERE depr_expense_account_code = '6602'
  AND EXISTS (SELECT 1 FROM erp_accounts WHERE code = '660203' AND is_group = FALSE);

UPDATE erp_asset_categories c
SET asset_account_id = a.id
FROM erp_accounts a
WHERE c.asset_account_id IS NULL
  AND a.code = c.asset_account_code
  AND a.is_group = FALSE;

UPDATE erp_asset_categories c
SET accum_depr_account_id = a.id
FROM erp_accounts a
WHERE c.accum_depr_account_id IS NULL
  AND a.code = c.accum_depr_account_code
  AND a.is_group = FALSE;

UPDATE erp_asset_categories c
SET depr_expense_account_id = a.id
FROM erp_accounts a
WHERE c.depr_expense_account_id IS NULL
  AND a.code = c.depr_expense_account_code
  AND a.is_group = FALSE;

-- ============================================================================
-- 3. High-Frequency Composite Indexes
-- ============================================================================

-- 3.1 Awesomebar Global Search Indexes
CREATE INDEX IF NOT EXISTS idx_erp_items_search_code_name
    ON erp_items (status, item_code, item_name);
CREATE INDEX IF NOT EXISTS idx_erp_crm_leads_search
    ON erp_crm_leads (lead_no, company_name, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_crm_opps_search
    ON erp_crm_opportunities (opp_no, title, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_po_search_no
    ON erp_purchase_orders (po_no, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_mr_search_no
    ON erp_material_requests (mr_no, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_rfq_search_no
    ON erp_rfqs (rfq_no, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_ar_invoices_search_no
    ON erp_ar_invoices (invoice_no, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_ap_bills_search_no
    ON erp_ap_bills (bill_no, bill_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_payments_search_no
    ON erp_payments (payment_no, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_wo_search_no
    ON erp_work_orders (wo_no, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_qc_insp_search_no
    ON erp_qc_inspections (qc_no, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_projects_search_no
    ON erp_projects (project_no, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_support_tickets_search_no
    ON erp_support_tickets (ticket_no, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_assets_search_no
    ON erp_assets (asset_no, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_hr_employees_search_no
    ON erp_hr_employees (employee_no, full_name);

-- 3.2 Workspace KPI Cards, Approvals & Cross-Module Document Links
CREATE INDEX IF NOT EXISTS idx_erp_doc_links_pair_created
    ON erp_document_links (source_doctype, source_id, target_doctype, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_wf_inst_status_started
    ON erp_workflow_instances (status, doctype, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_crm_opps_kpi_open
    ON erp_crm_opportunities (status, owner_id, weighted_amount_cny)
    WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_erp_po_kpi_open
    ON erp_purchase_orders (doc_status, status, total_amount_cny)
    WHERE doc_status = 'submitted';
CREATE INDEX IF NOT EXISTS idx_erp_wo_kpi_active
    ON erp_work_orders (status, planned_end)
    WHERE status IN ('not_started', 'in_process');
CREATE INDEX IF NOT EXISTS idx_erp_qc_insp_kpi_fpy
    ON erp_qc_inspections (doc_status, inspection_type, result, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_erp_support_tickets_kpi_sla
    ON erp_support_tickets (status, sla_status, resolution_due_at)
    WHERE status IN ('open', 'in_progress', 'on_hold');
CREATE INDEX IF NOT EXISTS idx_erp_hr_leaves_kpi_pending
    ON erp_hr_leave_applications (status, start_date DESC);
CREATE INDEX IF NOT EXISTS idx_erp_assets_kpi_active
    ON erp_assets (status, net_book_value)
    WHERE status IN ('active', 'in_maintenance');

-- 3.3 AR/AP Aging, Trade Order Sync & Project Profitability
CREATE INDEX IF NOT EXISTS idx_erp_ar_aging_open
    ON erp_ar_invoices (status, due_date, customer_id, outstanding_amount)
    WHERE status IN ('unpaid', 'partial', 'overdue') AND outstanding_amount > 0;
CREATE INDEX IF NOT EXISTS idx_erp_ap_aging_open
    ON erp_ap_bills (status, due_date, supplier_id, outstanding_amount)
    WHERE status IN ('unpaid', 'partial', 'overdue', 'on_hold') AND outstanding_amount > 0;
CREATE INDEX IF NOT EXISTS idx_erp_ar_invoices_project
    ON erp_ar_invoices (project_id, status)
    WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_ap_bills_project
    ON erp_ap_bills (project_id, status)
    WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_ap_bills_po
    ON erp_ap_bills (purchase_order_id)
    WHERE purchase_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_expense_claims_project
    ON erp_expense_claims (project_id, status)
    WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_timesheets_project_status
    ON erp_timesheets (project_id, status, work_date DESC);

-- 3.4 P&L, Balance Sheet, Trial Balance & General Ledger Reports
CREATE INDEX IF NOT EXISTS idx_erp_journal_entries_posted_date
    ON erp_journal_entries (posting_date, id)
    WHERE status = 'posted';
CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_account_entry
    ON erp_journal_lines (account_id, entry_id);
CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_project_entry
    ON erp_journal_lines (project_id, account_id, entry_id)
    WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_journal_lines_party
    ON erp_journal_lines (party_type, party_id, entry_id)
    WHERE party_id IS NOT NULL;

-- 3.5 Stock Ledger, Low-Stock Reorder, Manufacturing & RMA Lookups
CREATE INDEX IF NOT EXISTS idx_erp_stock_ledger_active_item_wh
    ON erp_stock_ledger (item_id, warehouse_id, posting_at DESC, id DESC)
    WHERE is_cancelled = FALSE;
CREATE INDEX IF NOT EXISTS idx_erp_stock_ledger_project_active
    ON erp_stock_ledger (project_id, posting_at DESC)
    WHERE project_id IS NOT NULL AND is_cancelled = FALSE;
CREATE INDEX IF NOT EXISTS idx_erp_stock_bins_reorder
    ON erp_stock_bins (warehouse_id, item_id, projected_qty);
CREATE INDEX IF NOT EXISTS idx_erp_purchase_receipts_po
    ON erp_purchase_receipts (purchase_order_id)
    WHERE purchase_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_work_orders_project
    ON erp_work_orders (project_id, status)
    WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_warranty_rma_links
    ON erp_warranty_rma (linked_ar_credit_note_id, linked_stock_entry_id)
    WHERE linked_ar_credit_note_id IS NOT NULL OR linked_stock_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_erp_assets_ap_bill
    ON erp_assets (ap_bill_id)
    WHERE ap_bill_id IS NOT NULL;

-- ============================================================================
-- 4. Idempotent Default Naming Series & Print Templates Safety Net Seeds
-- ============================================================================
INSERT INTO erp_naming_series (doctype, label, pattern, reset_period, padding) VALUES
    ('item',                 '物料主档',     'ITM-{SEQ:5}',             'never',   5),
    ('stock_entry',          '出入库调拨单', 'STK-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('stock_reconciliation', '库存盘点单',   'REC-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('purchase_receipt',     '采购入库单',   'PR-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('delivery_note',        '销售出库单',   'DN-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('pick_list',            '波次拣货单',   'PKL-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('landed_cost',          '到岸成本单',   'LCV-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('material_request',     '请购单',       'MR-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('rfq',                  '询比价单',     'RFQ-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('purchase_order',       '采购订单',     'PO-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('ar_invoice',           '应收发票',     'AR-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('ap_bill',              '应付账单',     'AP-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('payment',              '收付款单',     'PAY-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('journal_entry',        '记账凭证',     'JV-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('expense_claim',        '费用报销单',   'EXP-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('dunning',              '催款通知单',   'DUN-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('fx_revaluation',       '汇兑重估单',   'FXR-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('crm_lead',             '销售线索',     'LD-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('crm_opportunity',      '销售商机',     'OPP-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('blanket_order',        '框架协议',     'BO-{YYYY}-{SEQ:4}',       'yearly',  4),
    ('bom',                  '物料清单',     'BOM-{YYYY}-{SEQ:4}',      'yearly',  4),
    ('production_plan',      '主生产计划',   'PP-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('work_order',           '生产工单',     'WO-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('job_card',             '工序报工单',   'JC-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('subcontract_order',    '委外加工单',   'SCO-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('subcontract_receipt',  '委外入库单',   'SCR-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('qc_inspection',        '质量检验单',   'QC-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('qc_ncr',               '不合格品报告', 'NCR-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('project',              '项目档案',     'PRJ-{YYYY}-{SEQ:4}',      'yearly',  4),
    ('timesheet',            '项目工时单',   'TS-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('support_ticket',       '售后工单',     'TKT-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('warranty_rma',         '保修与RMA单',  'RMA-{YYYY}{MM}-{SEQ:4}',  'monthly', 4),
    ('maintenance_schedule', '设备维保计划', 'MS-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('employee',             '员工档案',     'EMP-{SEQ:4}',             'never',   4),
    ('leave_application',    '请假申请单',   'LV-{YYYY}{MM}-{SEQ:4}',   'monthly', 4),
    ('asset',                '固定资产',     'AST-{YYYY}-{SEQ:4}',      'yearly',  4),
    ('asset_movement',       '资产流转单',   'AMV-{YYYY}{MM}-{SEQ:4}',  'monthly', 4)
ON CONFLICT (doctype) DO NOTHING;

INSERT INTO erp_print_templates (doctype, name, layout_style, paper_size, accent_color, config_json, is_default) VALUES
    ('ap_bill',           '标准供应商应付账单',     'classic',     'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":true,"show_barcode_qr":false,"show_item_image":false,"show_prices":true,"show_amount_in_words":true,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('purchase_receipt',  '标准采购入库验收单',     'compact',     'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":false,"show_prices":false,"show_amount_in_words":false,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('rfq',               '标准供应商询比价单',     'classic',     'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":false,"show_item_image":true,"show_prices":false,"show_amount_in_words":false,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('subcontract_order', '委外加工发料与结算单',   'classic',     'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":false,"show_prices":true,"show_amount_in_words":true,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('warranty_rma',      '售后保修与退换货单',     'modern',      'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":true,"show_prices":false,"show_amount_in_words":false,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('dunning',           '逾期应收催款通知书',     'classic',     'A4', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":true,"show_barcode_qr":false,"show_item_image":false,"show_prices":true,"show_amount_in_words":true,"show_terms":true,"show_signature_block":true}'::jsonb, TRUE),
    ('pick_list',         '仓库波次拣货作业单',     'compact',     'A4', '#2F567E', '{"show_logo":true,"show_letterhead":false,"show_tax_id":false,"show_barcode_qr":true,"show_item_image":true,"show_prices":false,"show_amount_in_words":false,"show_terms":false,"show_signature_block":true}'::jsonb, TRUE),
    ('leave_application', '员工请假审批单',         'compact',     'A5', '#2F567E', '{"show_logo":true,"show_letterhead":true,"show_tax_id":false,"show_barcode_qr":false,"show_item_image":false,"show_prices":false,"show_amount_in_words":false,"show_terms":false,"show_signature_block":true}'::jsonb, TRUE)
ON CONFLICT (doctype, name) DO NOTHING;
