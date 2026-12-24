/**
 * YaERP 2.0 Wave 2B: Finance & Accounting TypeScript Contracts
 * Aligned 1:1 with `backend/internal/model/erp_finance.go`.
 */

import type { PageData } from '@/types'
import type { ErpApiResponse } from './erpPlatform'

export type FinanceApiResponse<T = unknown> = ErpApiResponse<T>
export type FinancePageData<T> = PageData<T>

/* ============================================================================
 * RBAC Access Profile
 * ============================================================================ */

export interface ErpFinanceAccessProfile {
  user_id: number
  is_admin: boolean
  is_finance: boolean
  is_sales_only: boolean
  is_purchasing_only: boolean
  can_view_ar: boolean
  can_manage_ar: boolean
  only_own_ar: boolean
  can_view_ap: boolean
  can_manage_ap: boolean
  can_view_gl: boolean
  can_manage_gl: boolean
  can_view_cash: boolean
  can_manage_payments: boolean
  can_cancel: boolean
  can_view_profit: boolean
  can_approve_expense: boolean
  can_pay_expense: boolean
  role_codes?: string[]
  position_codes?: string[]
}

/* ============================================================================
 * 1. Chart of Accounts, Cost Centers, Bank Accounts, Payment Terms
 * ============================================================================ */

export type ErpAccountRootType = 'asset' | 'liability' | 'equity' | 'income' | 'expense'
export type ErpAccountReportType = 'balance_sheet' | 'profit_loss'

export interface ErpAccount {
  id: number
  code: string
  name: string
  parent_id?: number | null
  parent_code?: string
  parent_name?: string
  is_group: boolean
  root_type: ErpAccountRootType | string
  report_type: ErpAccountReportType | string
  account_type: string
  currency: string
  is_system: boolean
  enabled: boolean
  sort_order: number
  notes: string
  balance: number
  children?: ErpAccount[]
  created_at?: string
  updated_at?: string
}

export interface ErpAccountInput {
  code: string
  name: string
  parent_id?: number | null
  is_group?: boolean
  root_type: ErpAccountRootType | string
  report_type?: ErpAccountReportType | string
  account_type?: string
  currency?: string
  enabled?: boolean
  sort_order?: number
  notes?: string
}

export interface ErpCostCenter {
  id: number
  code: string
  name: string
  parent_id?: number | null
  department_id?: number | null
  department_name?: string
  is_group: boolean
  enabled: boolean
  notes: string
  children?: ErpCostCenter[]
  created_at?: string
  updated_at?: string
}

export interface ErpCostCenterInput {
  code: string
  name: string
  parent_id?: number | null
  department_id?: number | null
  is_group?: boolean
  enabled?: boolean
  notes?: string
}

export type ErpBankAccountType = 'bank' | 'cash' | 'paypal' | 'alipay' | 'wechat' | 'other'

export interface ErpBankAccount {
  id: number
  name: string
  account_type: ErpBankAccountType | string
  bank_name: string
  account_no: string
  currency: string
  gl_account_id?: number | null
  gl_account_code?: string
  gl_account_name?: string
  opening_balance: number
  current_balance: number
  is_default: boolean
  enabled: boolean
  notes: string
  created_at?: string
  updated_at?: string
}

export interface ErpBankAccountInput {
  name: string
  account_type?: ErpBankAccountType | string
  bank_name?: string
  account_no?: string
  currency?: string
  gl_account_id?: number | null
  opening_balance?: number
  is_default?: boolean
  enabled?: boolean
  notes?: string
}

export interface ErpPaymentTermScheduleItem {
  portion_pct: number
  due_days: number
  label: string
  due_date?: string
  amount?: number
}

export interface ErpPaymentTerm {
  id: number
  name: string
  description: string
  terms: ErpPaymentTermScheduleItem[]
  enabled: boolean
  created_at?: string
  updated_at?: string
}

export interface ErpPaymentTermInput {
  name: string
  description?: string
  terms: ErpPaymentTermScheduleItem[]
  enabled?: boolean
}

/* ============================================================================
 * 2. AR Invoices (应收发票 / 红字贷项通知单)
 * ============================================================================ */

export type ErpARInvoiceType = 'invoice' | 'credit_note'
export type ErpARInvoiceStatus =
  | 'draft'
  | 'unpaid'
  | 'partial'
  | 'paid'
  | 'overdue'
  | 'returned'
  | 'cancelled'

export interface ErpARInvoiceItem {
  id: number
  invoice_id: number
  line_no: number
  item_id?: number | null
  sku: string
  item_name: string
  qty: number
  unit: string
  unit_price: number
  tax_rate: number
  tax_amount: number
  line_amount: number
  income_account_id?: number | null
  income_account_code?: string
  income_account_name?: string
  notes: string
}

export interface ErpARInvoice {
  id: number
  invoice_no: string
  invoice_type: ErpARInvoiceType | string
  return_against_id?: number | null
  return_against_no?: string
  customer_id?: number | null
  customer_name: string
  trade_order_id?: number | null
  trade_order_no?: string
  project_id?: number | null
  owner_id?: number | null
  owner_name?: string
  cost_center_id?: number | null
  cost_center_name?: string
  invoice_date: string
  due_date: string
  payment_term_id?: number | null
  currency: string
  exchange_rate: number
  subtotal: number
  tax_amount: number
  discount_amount: number
  total_amount: number
  base_total_amount: number
  credit_applied_amount: number
  paid_amount: number
  outstanding_amount: number
  status: ErpARInvoiceStatus | string
  payment_schedule: ErpPaymentTermScheduleItem[]
  journal_entry_id?: number | null
  notes: string
  custom_fields?: Record<string, unknown>
  created_by?: number | null
  submitted_at?: string | null
  cancelled_at?: string | null
  items?: ErpARInvoiceItem[]
  created_at: string
  updated_at: string
}

export interface ErpARInvoiceItemInput {
  item_id?: number | null
  sku?: string
  item_name: string
  qty: number
  unit?: string
  unit_price: number
  tax_rate?: number
  income_account_id?: number | null
  notes?: string
}

export interface ErpARInvoiceInput {
  invoice_type?: ErpARInvoiceType | string
  return_against_id?: number | null
  customer_id?: number | null
  customer_name?: string
  trade_order_id?: number | null
  project_id?: number | null
  owner_id?: number | null
  cost_center_id?: number | null
  invoice_date?: string
  due_date?: string
  payment_term_id?: number | null
  currency?: string
  exchange_rate?: number
  discount_amount?: number
  credit_applied_amount?: number
  notes?: string
  custom_fields?: Record<string, unknown>
  items: ErpARInvoiceItemInput[]
}

export interface CreateARCreditNoteRequest {
  invoice_date?: string
  notes?: string
  auto_submit?: boolean
  items?: ErpARInvoiceItemInput[]
}

export interface SyncARFromTradeOrderRequest {
  invoice_date?: string
  due_date?: string
  payment_term_id?: number | null
  cost_center_id?: number | null
  exchange_rate?: number
  auto_submit?: boolean
  notes?: string
}

/* ============================================================================
 * 3. AP Bills (应付账单 / 借项通知单)
 * ============================================================================ */

export type ErpAPBillType = 'bill' | 'debit_note'
export type ErpAPBillStatus =
  | 'draft'
  | 'unpaid'
  | 'partial'
  | 'paid'
  | 'overdue'
  | 'on_hold'
  | 'returned'
  | 'cancelled'

export interface ErpAPBillItem {
  id: number
  bill_id: number
  line_no: number
  item_id?: number | null
  sku: string
  item_name: string
  qty: number
  unit: string
  unit_price: number
  tax_rate: number
  tax_amount: number
  line_amount: number
  expense_account_id?: number | null
  expense_account_code?: string
  expense_account_name?: string
  notes: string
}

export interface ErpAPBill {
  id: number
  bill_no: string
  bill_type: ErpAPBillType | string
  return_against_id?: number | null
  supplier_id?: number | null
  supplier_name: string
  supplier_invoice_no: string
  trade_order_id?: number | null
  trade_order_no?: string
  purchase_order_id?: number | null
  project_id?: number | null
  cost_center_id?: number | null
  cost_center_name?: string
  bill_date: string
  due_date: string
  payment_term_id?: number | null
  currency: string
  exchange_rate: number
  subtotal: number
  tax_amount: number
  discount_amount: number
  total_amount: number
  base_total_amount: number
  paid_amount: number
  outstanding_amount: number
  on_hold: boolean
  hold_reason: string
  status: ErpAPBillStatus | string
  journal_entry_id?: number | null
  notes: string
  custom_fields?: Record<string, unknown>
  created_by?: number | null
  submitted_at?: string | null
  cancelled_at?: string | null
  items?: ErpAPBillItem[]
  budget_warnings?: string[]
  created_at: string
  updated_at: string
}

export interface ErpAPBillItemInput {
  item_id?: number | null
  sku?: string
  item_name: string
  qty: number
  unit?: string
  unit_price: number
  tax_rate?: number
  expense_account_id?: number | null
  notes?: string
}

export interface ErpAPBillInput {
  bill_type?: ErpAPBillType | string
  return_against_id?: number | null
  supplier_id?: number | null
  supplier_name?: string
  supplier_invoice_no?: string
  trade_order_id?: number | null
  purchase_order_id?: number | null
  project_id?: number | null
  cost_center_id?: number | null
  bill_date?: string
  due_date?: string
  payment_term_id?: number | null
  currency?: string
  exchange_rate?: number
  discount_amount?: number
  on_hold?: boolean
  hold_reason?: string
  notes?: string
  custom_fields?: Record<string, unknown>
  items: ErpAPBillItemInput[]
}

export interface HoldAPBillRequest {
  on_hold: boolean
  hold_reason?: string
}

export interface SyncAPFromTradeOrderRequest {
  supplier_name?: string
  bill_date?: string
  due_date?: string
  payment_term_id?: number | null
  cost_center_id?: number | null
  include_freight?: boolean
  auto_submit?: boolean
  notes?: string
}

export interface SyncAPFromTradeOrderResult {
  bill?: ErpAPBill | null
  bills: ErpAPBill[]
}

/* ============================================================================
 * 4. Multi-Currency Payments & Allocations (收付款与核销单)
 * ============================================================================ */

export type ErpPaymentType = 'receive' | 'pay' | 'internal_transfer'
export type ErpPaymentPartyType = 'customer' | 'supplier' | 'employee' | 'other' | ''
export type ErpPaymentStatus = 'draft' | 'submitted' | 'cancelled'
export type ErpAllocationVoucherType = 'ar_invoice' | 'ap_bill' | 'expense_claim' | 'trade_order'

export interface ErpPaymentAllocation {
  id: number
  payment_id: number
  voucher_type: ErpAllocationVoucherType | string
  voucher_id: number
  voucher_no: string
  allocated_amount: number
  voucher_exchange_rate: number
  fx_gain_loss_base: number
}

export interface ErpPayment {
  id: number
  payment_no: string
  payment_type: ErpPaymentType | string
  party_type: ErpPaymentPartyType | string
  party_id?: number | null
  party_name: string
  payment_date: string
  from_bank_account_id?: number | null
  from_bank_account_name?: string
  to_bank_account_id?: number | null
  to_bank_account_name?: string
  payment_method: string
  currency: string
  exchange_rate: number
  amount: number
  base_amount: number
  target_currency: string
  target_exchange_rate: number
  target_amount: number
  fee_amount: number
  fx_gain_loss_base: number
  reference_no: string
  attachment_id?: number | null
  clearance_date?: string | null
  status: ErpPaymentStatus | string
  journal_entry_id?: number | null
  remarks: string
  created_by?: number | null
  submitted_at?: string | null
  cancelled_at?: string | null
  allocations?: ErpPaymentAllocation[]
  created_at: string
  updated_at: string
}

export interface ErpPaymentAllocationInput {
  voucher_type: ErpAllocationVoucherType | string
  voucher_id: number
  allocated_amount: number
}

export interface ErpPaymentInput {
  payment_type: ErpPaymentType | string
  party_type?: ErpPaymentPartyType | string
  party_id?: number | null
  party_name?: string
  payment_date?: string
  from_bank_account_id?: number | null
  to_bank_account_id?: number | null
  payment_method?: string
  currency?: string
  exchange_rate?: number
  amount: number
  target_currency?: string
  target_exchange_rate?: number
  target_amount?: number
  fee_amount?: number
  reference_no?: string
  attachment_id?: number | null
  remarks?: string
  allocations?: ErpPaymentAllocationInput[]
}

/* ============================================================================
 * 5. Double-Entry Journal Entries (记账凭证)
 * ============================================================================ */

export type ErpJournalVoucherType =
  | 'manual'
  | 'ar_invoice'
  | 'ap_bill'
  | 'payment'
  | 'expense_claim'
  | 'depreciation'
  | 'fx_revaluation'
  | 'stock_cogs'
  | 'closing'
  | 'reversal'

export type ErpJournalStatus = 'draft' | 'posted' | 'reversed' | 'cancelled'

export interface ErpJournalLine {
  id: number
  entry_id: number
  line_no: number
  account_id: number
  account_code?: string
  account_name?: string
  cost_center_id?: number | null
  cost_center_name?: string
  project_id?: number | null
  party_type?: string
  party_id?: number | null
  currency: string
  exchange_rate: number
  debit_orig: number
  credit_orig: number
  debit_base: number
  credit_base: number
  remarks: string
}

export interface ErpJournalLineInput {
  account_id: number
  account_code?: string
  cost_center_id?: number | null
  project_id?: number | null
  party_type?: string
  party_id?: number | null
  currency?: string
  exchange_rate?: number
  debit: number
  credit: number
  debit_base?: number
  credit_base?: number
  remarks?: string
}

export interface ErpJournalEntry {
  id: number
  voucher_no: string
  voucher_type: ErpJournalVoucherType | string
  posting_date: string
  period: string
  source_type?: string
  source_id?: number | null
  source_no?: string
  reversed_entry_id?: number | null
  currency: string
  total_debit: number
  total_credit: number
  status: ErpJournalStatus | string
  remarks: string
  created_by?: number | null
  created_by_name?: string
  posted_by?: number | null
  posted_by_name?: string
  posted_at?: string | null
  lines?: ErpJournalLine[]
  created_at: string
  updated_at: string
}

export interface ErpJournalEntryInput {
  voucher_type?: ErpJournalVoucherType | string
  posting_date?: string
  currency?: string
  exchange_rate?: number
  remarks?: string
  lines: ErpJournalLineInput[]
}

/* ============================================================================
 * 6. Expense Claims (员工费用报销单)
 * ============================================================================ */

export type ErpExpenseClaimStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'paid'
  | 'cancelled'

export interface ErpExpenseClaimItem {
  id: number
  claim_id: number
  line_no: number
  expense_date: string
  category: string
  account_id?: number | null
  account_code?: string
  account_name?: string
  description: string
  amount: number
  attachment_id?: number | null
}

export interface ErpExpenseClaim {
  id: number
  claim_no: string
  applicant_id: number
  applicant_name?: string
  department_id?: number | null
  department_name?: string
  cost_center_id?: number | null
  cost_center_name?: string
  project_id?: number | null
  trade_order_id?: number | null
  title: string
  claim_date: string
  currency: string
  exchange_rate: number
  total_amount: number
  base_total_amount: number
  approved_amount: number
  paid_amount: number
  status: ErpExpenseClaimStatus | string
  workflow_instance_id?: number | null
  approver_id?: number | null
  approver_name?: string
  approved_at?: string | null
  reject_reason: string
  payment_id?: number | null
  journal_entry_id?: number | null
  notes: string
  items?: ErpExpenseClaimItem[]
  budget_warnings?: string[]
  created_at: string
  updated_at: string
}

export interface ErpExpenseClaimItemInput {
  expense_date?: string
  category?: string
  account_id?: number | null
  description?: string
  amount: number
  attachment_id?: number | null
}

export interface ErpExpenseClaimInput {
  department_id?: number | null
  cost_center_id?: number | null
  project_id?: number | null
  trade_order_id?: number | null
  title: string
  claim_date?: string
  currency?: string
  exchange_rate?: number
  notes?: string
  items: ErpExpenseClaimItemInput[]
}

export interface PayExpenseClaimRequest {
  bank_account_id: number
  payment_date?: string
  payment_method?: string
  exchange_rate?: number
  reference_no?: string
  remarks?: string
}

/* ============================================================================
 * 7. Bank Transactions, Budgets, Dunning, FX Revaluation
 * ============================================================================ */

export interface ErpBankTransactionSuggestion {
  payment_id: number
  payment_no: string
  payment_date: string
  party_name: string
  amount: number
  reference_no: string
  score: number
}

export interface ErpBankTransaction {
  id: number
  bank_account_id: number
  bank_account_name?: string
  tx_date: string
  direction: 'in' | 'out' | string
  amount: number
  currency: string
  counterparty: string
  reference_no: string
  description: string
  matched_payment_id?: number | null
  matched_payment_no?: string
  status: 'unreconciled' | 'matched' | 'ignored' | string
  import_batch: string
  reconciled_by?: number | null
  reconciled_at?: string | null
  suggested_payments?: ErpBankTransactionSuggestion[]
  created_at: string
}

export interface ErpBankTransactionInput {
  bank_account_id: number
  tx_date?: string
  direction: 'in' | 'out'
  amount: number
  currency?: string
  counterparty?: string
  reference_no?: string
  description?: string
  import_batch?: string
}

export interface ErpBankTransactionImportRequest {
  bank_account_id: number
  import_batch?: string
  transactions: ErpBankTransactionInput[]
}

export interface ErpBankTransactionReconcileRequest {
  action: 'match' | 'ignore' | 'create_payment' | 'unmatch'
  payment_id?: number | null
  party_type?: string
  party_id?: number | null
  party_name?: string
  payment_method?: string
  remarks?: string
}

export interface ErpBudget {
  id: number
  name: string
  fiscal_year: number
  budget_against: 'cost_center' | 'project' | string
  target_id: number
  target_name?: string
  account_id: number
  account_code?: string
  account_name?: string
  annual_amount: number
  monthly_amounts: Record<string, number>
  action_on_exceed: 'stop' | 'warn' | 'ignore' | string
  enabled: boolean
  notes: string
  actual_amount: number
  remaining_amount: number
  utilization_pct: number
  is_exceeded: boolean
  created_at?: string
  updated_at?: string
}

export interface ErpBudgetInput {
  name?: string
  fiscal_year: number
  budget_against?: 'cost_center' | 'project' | string
  target_id: number
  account_id: number
  annual_amount: number
  monthly_amounts?: Record<string, number>
  action_on_exceed?: 'stop' | 'warn' | 'ignore' | string
  enabled?: boolean
  notes?: string
}

export interface ErpBudgetCheckRequest {
  fiscal_year?: number
  budget_against?: string
  target_id: number
  account_id: number
  amount: number
}

export interface ErpBudgetCheckResult {
  allowed: boolean
  action: 'ok' | 'warn' | 'stop' | string
  budget_id?: number
  budget_amount: number
  actual_amount: number
  projected_total: number
  utilization_pct: number
  message?: string
}

export interface ErpDunningNotice {
  id: number
  dunning_no: string
  customer_id?: number | null
  customer_name: string
  ar_invoice_id?: number | null
  invoice_no: string
  currency: string
  overdue_amount: number
  overdue_days: number
  annual_interest_rate: number
  interest_amount: number
  dunning_fee: number
  total_due: number
  dunning_date: string
  status: 'draft' | 'open' | 'resolved' | 'cancelled' | string
  remarks: string
  resolved_at?: string | null
  created_at: string
  updated_at: string
}

export interface ErpDunningInput {
  ar_invoice_id: number
  annual_interest_rate?: number
  dunning_fee?: number
  dunning_date?: string
  remarks?: string
}

export interface ErpDunningOverview {
  notices: ErpDunningNotice[]
  overdue_invoices: ErpARInvoice[]
}

export interface ErpFXRevaluationDetail {
  source_type: string
  source_id: number
  source_no: string
  account_id: number
  account_code: string
  account_name: string
  foreign_balance: number
  booked_rate: number
  new_rate: number
  booked_base: number
  revalued_base: number
  gain_loss_base: number
}

export interface ErpFXRevaluation {
  id: number
  reval_no: string
  revaluation_date: string
  period: string
  currency: string
  old_rate: number
  new_rate: number
  total_gain_loss_base: number
  details: ErpFXRevaluationDetail[]
  journal_entry_id?: number | null
  status: string
  remarks: string
  created_by?: number | null
  created_at: string
}

export interface ErpFXRevaluationInput {
  revaluation_date?: string
  currency: string
  new_rate: number
  remarks?: string
  preview?: boolean
}

/* ============================================================================
 * 8. Real SQL Financial Reports DTOs
 * ============================================================================ */

export interface ErpAgingBuckets {
  not_due: number
  days_0_30: number
  days_31_60: number
  days_61_90: number
  days_91_120: number
  days_120_plus: number
  total: number
}

export interface ErpAgingVoucherRow {
  voucher_id: number
  voucher_no: string
  party_id?: number | null
  party_name: string
  invoice_date: string
  due_date: string
  currency: string
  exchange_rate: number
  total_amount: number
  outstanding_amount: number
  outstanding_base: number
  overdue_days: number
  bucket: string
  status: string
}

export interface ErpAgingPartyRow {
  party_id?: number | null
  party_name: string
  invoice_count: number
  buckets: ErpAgingBuckets
  vouchers?: ErpAgingVoucherRow[]
}

export interface ErpAgingReport {
  report_type: 'ar' | 'ap' | string
  as_of_date: string
  currency: string
  totals: ErpAgingBuckets
  parties: ErpAgingPartyRow[]
}

export interface ErpFinancialStatementLine {
  account_id: number
  account_code: string
  account_name: string
  root_type: string
  account_type: string
  amount: number
  pct_of_income?: number
}

export interface ErpPnLMonthPoint {
  month: string
  income: number
  cogs: number
  expenses: number
  net_profit: number
}

export interface ErpPnLReport {
  start_date: string
  end_date: string
  cost_center_id?: number | null
  project_id?: number | null
  currency: string
  income_lines: ErpFinancialStatementLine[]
  cogs_lines: ErpFinancialStatementLine[]
  expense_lines: ErpFinancialStatementLine[]
  total_income: number
  total_cogs: number
  gross_profit: number
  gross_margin_pct: number
  total_expenses: number
  fx_gain_loss_net: number
  net_profit: number
  net_margin_pct: number
  monthly_series: ErpPnLMonthPoint[]
}

export interface ErpBalanceSheetReport {
  as_of_date: string
  currency: string
  asset_lines: ErpFinancialStatementLine[]
  liability_lines: ErpFinancialStatementLine[]
  equity_lines: ErpFinancialStatementLine[]
  total_assets: number
  total_liabilities: number
  total_equity: number
  provisional_profit_loss: number
  total_liabilities_and_equity: number
  balance_diff: number
  is_balanced: boolean
}

export interface ErpCashFlowAccountRow {
  bank_account_id: number
  bank_account_name: string
  account_type: string
  currency: string
  opening_balance: number
  period_inflow: number
  period_outflow: number
  net_flow: number
  closing_balance: number
}

export interface ErpCashFlowMonthPoint {
  month: string
  inflow: number
  outflow: number
  net_flow: number
}

export interface ErpCashFlowReport {
  start_date: string
  end_date: string
  currency: string
  operating_inflow: number
  operating_outflow: number
  expense_outflow: number
  bank_fee_outflow: number
  internal_transfer: number
  net_operating_flow: number
  net_cash_flow: number
  opening_cash_base: number
  closing_cash_base: number
  accounts: ErpCashFlowAccountRow[]
  monthly_series: ErpCashFlowMonthPoint[]
}

export interface ErpTrialBalanceRow {
  account_id: number
  account_code: string
  account_name: string
  root_type: string
  opening_debit: number
  opening_credit: number
  period_debit: number
  period_credit: number
  closing_debit: number
  closing_credit: number
}

export interface ErpTrialBalanceReport {
  start_date: string
  end_date: string
  currency: string
  rows: ErpTrialBalanceRow[]
  total_opening_debit: number
  total_opening_credit: number
  total_period_debit: number
  total_period_credit: number
  total_closing_debit: number
  total_closing_credit: number
  is_balanced: boolean
}

export interface ErpFinanceSummaryKPIs {
  start_date: string
  end_date: string
  currency: string
  ar_outstanding_base: number
  ar_overdue_base: number
  ar_overdue_count: number
  ap_outstanding_base: number
  ap_overdue_base: number
  ap_overdue_count: number
  cash_balance_base: number
  period_income_base: number
  period_expense_base: number
  period_net_profit_base: number
  realized_fx_gain_loss_base: number
  pending_expense_count: number
  pending_expense_amount: number
  unreconciled_bank_tx_count: number
  access: ErpFinanceAccessProfile
}

/* ============================================================================
 * Cross-Tab Quick Prefill Contexts
 * ============================================================================ */

export interface QuickPaymentDraftContext {
  paymentType: 'receive' | 'pay'
  partyType: 'customer' | 'supplier'
  partyId?: number | null
  partyName: string
  currency: string
  exchangeRate: number
  voucherType: 'ar_invoice' | 'ap_bill'
  voucherId: number
  voucherNo: string
  outstandingAmount: number
}
