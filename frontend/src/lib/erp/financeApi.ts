import api from '@/lib/api'
import type { TradeCustomer, TradeOrder, TradeSupplier } from '@/types'
import type {
  CreateARCreditNoteRequest,
  ErpAccount,
  ErpAccountInput,
  ErpAgingReport,
  ErpAPBill,
  ErpAPBillInput,
  ErpARInvoice,
  ErpARInvoiceInput,
  ErpBalanceSheetReport,
  ErpBankAccount,
  ErpBankAccountInput,
  ErpBankTransaction,
  ErpBankTransactionImportRequest,
  ErpBankTransactionInput,
  ErpBankTransactionReconcileRequest,
  ErpBudget,
  ErpBudgetCheckRequest,
  ErpBudgetCheckResult,
  ErpBudgetInput,
  ErpCashFlowReport,
  ErpCostCenter,
  ErpCostCenterInput,
  ErpDunningInput,
  ErpDunningNotice,
  ErpDunningOverview,
  ErpExpenseClaim,
  ErpExpenseClaimInput,
  ErpFinanceAccessProfile,
  ErpFinanceSummaryKPIs,
  ErpFXRevaluation,
  ErpFXRevaluationInput,
  ErpJournalEntry,
  ErpJournalEntryInput,
  ErpPayment,
  ErpPaymentInput,
  ErpPaymentTerm,
  ErpPaymentTermInput,
  ErpPnLReport,
  ErpTrialBalanceReport,
  FinanceApiResponse,
  FinancePageData,
  HoldAPBillRequest,
  PayExpenseClaimRequest,
  SyncAPFromTradeOrderRequest,
  SyncAPFromTradeOrderResult,
  SyncARFromTradeOrderRequest,
} from '@/types/erpFinance'

const BASE = '/erp/finance'

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue
    qs.set(k, String(v))
  }
  const str = qs.toString()
  return str ? `?${str}` : ''
}

export const financeApi = {
  /* ========================================================================
   * Summary KPIs & Access Profile
   * ======================================================================== */
  getAccessProfile() {
    return api.get<ErpFinanceAccessProfile>(`${BASE}/access`) as Promise<
      FinanceApiResponse<ErpFinanceAccessProfile>
    >
  },
  getSummary(params?: { start_date?: string; end_date?: string }) {
    const q = buildQuery({
      start_date: params?.start_date,
      end_date: params?.end_date,
    })
    return api.get<ErpFinanceSummaryKPIs>(`${BASE}/reports/summary${q}`) as Promise<
      FinanceApiResponse<ErpFinanceSummaryKPIs>
    >
  },

  /* ========================================================================
   * Master Data: Accounts (COA), Cost Centers, Bank Accounts, Payment Terms
   * ======================================================================== */
  listAccounts(params?: { tree?: boolean; root_type?: string; enabled_only?: boolean }) {
    const q = buildQuery({
      tree: params?.tree ? 'true' : undefined,
      root_type: params?.root_type,
      enabled_only: params?.enabled_only ? 'true' : undefined,
    })
    return api.get<ErpAccount[]>(`${BASE}/accounts${q}`) as Promise<
      FinanceApiResponse<ErpAccount[]>
    >
  },
  createAccount(payload: ErpAccountInput) {
    return api.post<ErpAccount>(`${BASE}/accounts`, payload) as Promise<
      FinanceApiResponse<ErpAccount>
    >
  },
  updateAccount(id: number, payload: Partial<ErpAccountInput>) {
    return api.put<ErpAccount>(`${BASE}/accounts/${id}`, payload) as Promise<
      FinanceApiResponse<ErpAccount>
    >
  },
  deleteAccount(id: number) {
    return api.delete<unknown>(`${BASE}/accounts/${id}`) as Promise<FinanceApiResponse<unknown>>
  },

  listCostCenters(enabledOnly?: boolean) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpCostCenter[]>(`${BASE}/cost-centers${q}`) as Promise<
      FinanceApiResponse<ErpCostCenter[]>
    >
  },
  createCostCenter(payload: ErpCostCenterInput) {
    return api.post<ErpCostCenter>(`${BASE}/cost-centers`, payload) as Promise<
      FinanceApiResponse<ErpCostCenter>
    >
  },
  updateCostCenter(id: number, payload: Partial<ErpCostCenterInput>) {
    return api.put<ErpCostCenter>(`${BASE}/cost-centers/${id}`, payload) as Promise<
      FinanceApiResponse<ErpCostCenter>
    >
  },
  deleteCostCenter(id: number) {
    return api.delete<unknown>(`${BASE}/cost-centers/${id}`) as Promise<FinanceApiResponse<unknown>>
  },

  listBankAccounts(enabledOnly?: boolean) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpBankAccount[]>(`${BASE}/bank-accounts${q}`) as Promise<
      FinanceApiResponse<ErpBankAccount[]>
    >
  },
  createBankAccount(payload: ErpBankAccountInput) {
    return api.post<ErpBankAccount>(`${BASE}/bank-accounts`, payload) as Promise<
      FinanceApiResponse<ErpBankAccount>
    >
  },
  updateBankAccount(id: number, payload: Partial<ErpBankAccountInput>) {
    return api.put<ErpBankAccount>(`${BASE}/bank-accounts/${id}`, payload) as Promise<
      FinanceApiResponse<ErpBankAccount>
    >
  },
  deleteBankAccount(id: number) {
    return api.delete<unknown>(`${BASE}/bank-accounts/${id}`) as Promise<FinanceApiResponse<unknown>>
  },

  listPaymentTerms(enabledOnly?: boolean) {
    const q = buildQuery({ enabled_only: enabledOnly ? 'true' : undefined })
    return api.get<ErpPaymentTerm[]>(`${BASE}/payment-terms${q}`) as Promise<
      FinanceApiResponse<ErpPaymentTerm[]>
    >
  },
  createPaymentTerm(payload: ErpPaymentTermInput) {
    return api.post<ErpPaymentTerm>(`${BASE}/payment-terms`, payload) as Promise<
      FinanceApiResponse<ErpPaymentTerm>
    >
  },
  updatePaymentTerm(id: number, payload: Partial<ErpPaymentTermInput>) {
    return api.put<ErpPaymentTerm>(`${BASE}/payment-terms/${id}`, payload) as Promise<
      FinanceApiResponse<ErpPaymentTerm>
    >
  },
  deletePaymentTerm(id: number) {
    return api.delete<unknown>(`${BASE}/payment-terms/${id}`) as Promise<
      FinanceApiResponse<unknown>
    >
  },

  /* ========================================================================
   * AR Invoices (应收发票)
   * ======================================================================== */
  listARInvoices(params?: {
    search?: string
    status?: string
    invoice_type?: string
    customer_id?: number
    trade_order_id?: number
    start_date?: string
    end_date?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      invoice_type: params?.invoice_type,
      customer_id: params?.customer_id,
      trade_order_id: params?.trade_order_id,
      start_date: params?.start_date,
      end_date: params?.end_date,
      page: params?.page ?? 1,
      size: params?.size ?? 20,
    })
    return api.get<FinancePageData<ErpARInvoice>>(`${BASE}/ar-invoices${q}`) as Promise<
      FinanceApiResponse<FinancePageData<ErpARInvoice>>
    >
  },
  getARInvoice(id: number) {
    return api.get<ErpARInvoice>(`${BASE}/ar-invoices/${id}`) as Promise<
      FinanceApiResponse<ErpARInvoice>
    >
  },
  createARInvoice(payload: ErpARInvoiceInput) {
    return api.post<ErpARInvoice>(`${BASE}/ar-invoices`, payload) as Promise<
      FinanceApiResponse<ErpARInvoice>
    >
  },
  updateARInvoice(id: number, payload: ErpARInvoiceInput) {
    return api.put<ErpARInvoice>(`${BASE}/ar-invoices/${id}`, payload) as Promise<
      FinanceApiResponse<ErpARInvoice>
    >
  },
  deleteARInvoice(id: number) {
    return api.delete<unknown>(`${BASE}/ar-invoices/${id}`) as Promise<FinanceApiResponse<unknown>>
  },
  submitARInvoice(id: number) {
    return api.post<ErpARInvoice>(`${BASE}/ar-invoices/${id}/submit`) as Promise<
      FinanceApiResponse<ErpARInvoice>
    >
  },
  cancelARInvoice(id: number, reason?: string) {
    return api.post<ErpARInvoice>(`${BASE}/ar-invoices/${id}/cancel`, { reason: reason || '' }) as Promise<
      FinanceApiResponse<ErpARInvoice>
    >
  },
  createARCreditNote(id: number, payload: CreateARCreditNoteRequest) {
    return api.post<ErpARInvoice>(`${BASE}/ar-invoices/${id}/credit-note`, payload) as Promise<
      FinanceApiResponse<ErpARInvoice>
    >
  },
  syncARFromTradeOrder(orderId: number, payload?: SyncARFromTradeOrderRequest) {
    return api.post<ErpARInvoice>(
      `${BASE}/ar-invoices/from-trade-order/${orderId}`,
      payload || {},
    ) as Promise<FinanceApiResponse<ErpARInvoice>>
  },

  /* ========================================================================
   * AP Bills (应付账单)
   * ======================================================================== */
  listAPBills(params?: {
    search?: string
    status?: string
    bill_type?: string
    supplier_id?: number
    trade_order_id?: number
    start_date?: string
    end_date?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      bill_type: params?.bill_type,
      supplier_id: params?.supplier_id,
      trade_order_id: params?.trade_order_id,
      start_date: params?.start_date,
      end_date: params?.end_date,
      page: params?.page ?? 1,
      size: params?.size ?? 20,
    })
    return api.get<FinancePageData<ErpAPBill>>(`${BASE}/ap-bills${q}`) as Promise<
      FinanceApiResponse<FinancePageData<ErpAPBill>>
    >
  },
  getAPBill(id: number) {
    return api.get<ErpAPBill>(`${BASE}/ap-bills/${id}`) as Promise<FinanceApiResponse<ErpAPBill>>
  },
  createAPBill(payload: ErpAPBillInput) {
    return api.post<ErpAPBill>(`${BASE}/ap-bills`, payload) as Promise<
      FinanceApiResponse<ErpAPBill>
    >
  },
  updateAPBill(id: number, payload: ErpAPBillInput) {
    return api.put<ErpAPBill>(`${BASE}/ap-bills/${id}`, payload) as Promise<
      FinanceApiResponse<ErpAPBill>
    >
  },
  deleteAPBill(id: number) {
    return api.delete<unknown>(`${BASE}/ap-bills/${id}`) as Promise<FinanceApiResponse<unknown>>
  },
  submitAPBill(id: number) {
    return api.post<ErpAPBill>(`${BASE}/ap-bills/${id}/submit`) as Promise<
      FinanceApiResponse<ErpAPBill>
    >
  },
  cancelAPBill(id: number, reason?: string) {
    return api.post<ErpAPBill>(`${BASE}/ap-bills/${id}/cancel`, { reason: reason || '' }) as Promise<
      FinanceApiResponse<ErpAPBill>
    >
  },
  holdAPBill(id: number, payload: HoldAPBillRequest) {
    return api.post<ErpAPBill>(`${BASE}/ap-bills/${id}/hold`, payload) as Promise<
      FinanceApiResponse<ErpAPBill>
    >
  },
  syncAPFromTradeOrder(orderId: number, payload?: SyncAPFromTradeOrderRequest) {
    return api.post<SyncAPFromTradeOrderResult>(
      `${BASE}/ap-bills/from-trade-order/${orderId}`,
      payload || {},
    ) as Promise<FinanceApiResponse<SyncAPFromTradeOrderResult>>
  },

  /* ========================================================================
   * Payments & Allocations (收付款与核销单)
   * ======================================================================== */
  listPayments(params?: {
    search?: string
    payment_type?: string
    party_type?: string
    party_id?: number
    bank_account_id?: number
    status?: string
    start_date?: string
    end_date?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      payment_type: params?.payment_type,
      party_type: params?.party_type,
      party_id: params?.party_id,
      bank_account_id: params?.bank_account_id,
      status: params?.status,
      start_date: params?.start_date,
      end_date: params?.end_date,
      page: params?.page ?? 1,
      size: params?.size ?? 20,
    })
    return api.get<FinancePageData<ErpPayment>>(`${BASE}/payments${q}`) as Promise<
      FinanceApiResponse<FinancePageData<ErpPayment>>
    >
  },
  getPayment(id: number) {
    return api.get<ErpPayment>(`${BASE}/payments/${id}`) as Promise<FinanceApiResponse<ErpPayment>>
  },
  createPayment(payload: ErpPaymentInput) {
    return api.post<ErpPayment>(`${BASE}/payments`, payload) as Promise<
      FinanceApiResponse<ErpPayment>
    >
  },
  updatePayment(id: number, payload: ErpPaymentInput) {
    return api.put<ErpPayment>(`${BASE}/payments/${id}`, payload) as Promise<
      FinanceApiResponse<ErpPayment>
    >
  },
  deletePayment(id: number) {
    return api.delete<unknown>(`${BASE}/payments/${id}`) as Promise<FinanceApiResponse<unknown>>
  },
  submitPayment(id: number) {
    return api.post<ErpPayment>(`${BASE}/payments/${id}/submit`) as Promise<
      FinanceApiResponse<ErpPayment>
    >
  },
  cancelPayment(id: number, reason?: string) {
    return api.post<ErpPayment>(`${BASE}/payments/${id}/cancel`, { reason: reason || '' }) as Promise<
      FinanceApiResponse<ErpPayment>
    >
  },

  /* ========================================================================
   * Journal Entries (记账凭证)
   * ======================================================================== */
  listJournalEntries(params?: {
    search?: string
    voucher_type?: string
    status?: string
    account_id?: number
    start_date?: string
    end_date?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      voucher_type: params?.voucher_type,
      status: params?.status,
      account_id: params?.account_id,
      start_date: params?.start_date,
      end_date: params?.end_date,
      page: params?.page ?? 1,
      size: params?.size ?? 20,
    })
    return api.get<FinancePageData<ErpJournalEntry>>(`${BASE}/journal-entries${q}`) as Promise<
      FinanceApiResponse<FinancePageData<ErpJournalEntry>>
    >
  },
  getJournalEntry(id: number) {
    return api.get<ErpJournalEntry>(`${BASE}/journal-entries/${id}`) as Promise<
      FinanceApiResponse<ErpJournalEntry>
    >
  },
  createJournalEntry(payload: ErpJournalEntryInput) {
    return api.post<ErpJournalEntry>(`${BASE}/journal-entries`, payload) as Promise<
      FinanceApiResponse<ErpJournalEntry>
    >
  },
  updateJournalEntry(id: number, payload: ErpJournalEntryInput) {
    return api.put<ErpJournalEntry>(`${BASE}/journal-entries/${id}`, payload) as Promise<
      FinanceApiResponse<ErpJournalEntry>
    >
  },
  deleteJournalEntry(id: number) {
    return api.delete<unknown>(`${BASE}/journal-entries/${id}`) as Promise<
      FinanceApiResponse<unknown>
    >
  },
  submitJournalEntry(id: number) {
    return api.post<ErpJournalEntry>(`${BASE}/journal-entries/${id}/submit`) as Promise<
      FinanceApiResponse<ErpJournalEntry>
    >
  },
  reverseJournalEntry(id: number, reason?: string) {
    return api.post<ErpJournalEntry>(`${BASE}/journal-entries/${id}/reverse`, {
      reason: reason || '',
    }) as Promise<FinanceApiResponse<ErpJournalEntry>>
  },

  /* ========================================================================
   * Expense Claims (员工费用报销单)
   * ======================================================================== */
  listExpenseClaims(params?: {
    search?: string
    status?: string
    applicant_id?: number
    start_date?: string
    end_date?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      search: params?.search,
      status: params?.status,
      applicant_id: params?.applicant_id,
      start_date: params?.start_date,
      end_date: params?.end_date,
      page: params?.page ?? 1,
      size: params?.size ?? 20,
    })
    return api.get<FinancePageData<ErpExpenseClaim>>(`${BASE}/expense-claims${q}`) as Promise<
      FinanceApiResponse<FinancePageData<ErpExpenseClaim>>
    >
  },
  getExpenseClaim(id: number) {
    return api.get<ErpExpenseClaim>(`${BASE}/expense-claims/${id}`) as Promise<
      FinanceApiResponse<ErpExpenseClaim>
    >
  },
  createExpenseClaim(payload: ErpExpenseClaimInput) {
    return api.post<ErpExpenseClaim>(`${BASE}/expense-claims`, payload) as Promise<
      FinanceApiResponse<ErpExpenseClaim>
    >
  },
  updateExpenseClaim(id: number, payload: ErpExpenseClaimInput) {
    return api.put<ErpExpenseClaim>(`${BASE}/expense-claims/${id}`, payload) as Promise<
      FinanceApiResponse<ErpExpenseClaim>
    >
  },
  deleteExpenseClaim(id: number) {
    return api.delete<unknown>(`${BASE}/expense-claims/${id}`) as Promise<
      FinanceApiResponse<unknown>
    >
  },
  submitExpenseClaim(id: number) {
    return api.post<ErpExpenseClaim>(`${BASE}/expense-claims/${id}/submit`) as Promise<
      FinanceApiResponse<ErpExpenseClaim>
    >
  },
  payExpenseClaim(id: number, payload: PayExpenseClaimRequest) {
    return api.post<ErpExpenseClaim>(`${BASE}/expense-claims/${id}/pay`, payload) as Promise<
      FinanceApiResponse<ErpExpenseClaim>
    >
  },

  /* ========================================================================
   * Bank Transactions, Budgets, Dunning, FX Revaluation
   * ======================================================================== */
  listBankTransactions(params?: {
    bank_account_id?: number
    status?: string
    start_date?: string
    end_date?: string
    page?: number
    size?: number
  }) {
    const q = buildQuery({
      bank_account_id: params?.bank_account_id,
      status: params?.status,
      start_date: params?.start_date,
      end_date: params?.end_date,
      page: params?.page ?? 1,
      size: params?.size ?? 50,
    })
    return api.get<FinancePageData<ErpBankTransaction>>(`${BASE}/bank-transactions${q}`) as Promise<
      FinanceApiResponse<FinancePageData<ErpBankTransaction>>
    >
  },
  createBankTransaction(payload: ErpBankTransactionInput) {
    return api.post<ErpBankTransaction>(`${BASE}/bank-transactions`, payload) as Promise<
      FinanceApiResponse<ErpBankTransaction>
    >
  },
  importBankTransactions(payload: ErpBankTransactionImportRequest) {
    return api.post<ErpBankTransaction[]>(`${BASE}/bank-transactions/import`, payload) as Promise<
      FinanceApiResponse<ErpBankTransaction[]>
    >
  },
  reconcileBankTransaction(id: number, payload: ErpBankTransactionReconcileRequest) {
    return api.post<ErpBankTransaction>(
      `${BASE}/bank-transactions/${id}/reconcile`,
      payload,
    ) as Promise<FinanceApiResponse<ErpBankTransaction>>
  },

  listBudgets(params?: { fiscal_year?: number; budget_against?: string; target_id?: number }) {
    const q = buildQuery({
      fiscal_year: params?.fiscal_year,
      budget_against: params?.budget_against,
      target_id: params?.target_id,
    })
    return api.get<ErpBudget[]>(`${BASE}/budgets${q}`) as Promise<FinanceApiResponse<ErpBudget[]>>
  },
  createBudget(payload: ErpBudgetInput) {
    return api.post<ErpBudget>(`${BASE}/budgets`, payload) as Promise<FinanceApiResponse<ErpBudget>>
  },
  updateBudget(id: number, payload: ErpBudgetInput) {
    return api.put<ErpBudget>(`${BASE}/budgets/${id}`, payload) as Promise<
      FinanceApiResponse<ErpBudget>
    >
  },
  deleteBudget(id: number) {
    return api.delete<unknown>(`${BASE}/budgets/${id}`) as Promise<FinanceApiResponse<unknown>>
  },
  checkBudget(payload: ErpBudgetCheckRequest) {
    return api.post<ErpBudgetCheckResult>(`${BASE}/budgets/check`, payload) as Promise<
      FinanceApiResponse<ErpBudgetCheckResult>
    >
  },

  getDunningOverview(params?: { status?: string; customer_id?: number }) {
    const q = buildQuery({ status: params?.status, customer_id: params?.customer_id })
    return api.get<ErpDunningOverview>(`${BASE}/dunning${q}`) as Promise<
      FinanceApiResponse<ErpDunningOverview>
    >
  },
  createDunningNotice(payload: ErpDunningInput) {
    return api.post<ErpDunningNotice>(`${BASE}/dunning`, payload) as Promise<
      FinanceApiResponse<ErpDunningNotice>
    >
  },
  resolveDunningNotice(id: number) {
    return api.post<ErpDunningNotice>(`${BASE}/dunning/${id}/resolve`) as Promise<
      FinanceApiResponse<ErpDunningNotice>
    >
  },

  listFXRevaluations(currency?: string) {
    const q = buildQuery({ currency })
    return api.get<ErpFXRevaluation[]>(`${BASE}/fx-revaluations${q}`) as Promise<
      FinanceApiResponse<ErpFXRevaluation[]>
    >
  },
  createFXRevaluation(payload: ErpFXRevaluationInput) {
    return api.post<ErpFXRevaluation>(`${BASE}/fx-revaluations`, payload) as Promise<
      FinanceApiResponse<ErpFXRevaluation>
    >
  },

  /* ========================================================================
   * Real SQL Financial Reports
   * ======================================================================== */
  getARAging(asOfDate?: string, customerId?: number) {
    const q = buildQuery({ as_of_date: asOfDate, customer_id: customerId })
    return api.get<ErpAgingReport>(`${BASE}/reports/ar-aging${q}`) as Promise<
      FinanceApiResponse<ErpAgingReport>
    >
  },
  getAPAging(asOfDate?: string, supplierId?: number) {
    const q = buildQuery({ as_of_date: asOfDate, supplier_id: supplierId })
    return api.get<ErpAgingReport>(`${BASE}/reports/ap-aging${q}`) as Promise<
      FinanceApiResponse<ErpAgingReport>
    >
  },
  getPnL(params?: { start_date?: string; end_date?: string; cost_center_id?: number; project_id?: number }) {
    const q = buildQuery({
      start_date: params?.start_date,
      end_date: params?.end_date,
      cost_center_id: params?.cost_center_id,
      project_id: params?.project_id,
    })
    return api.get<ErpPnLReport>(`${BASE}/reports/pnl${q}`) as Promise<
      FinanceApiResponse<ErpPnLReport>
    >
  },
  getBalanceSheet(asOfDate?: string) {
    const q = buildQuery({ as_of_date: asOfDate })
    return api.get<ErpBalanceSheetReport>(`${BASE}/reports/balance-sheet${q}`) as Promise<
      FinanceApiResponse<ErpBalanceSheetReport>
    >
  },
  getCashFlow(params?: { start_date?: string; end_date?: string }) {
    const q = buildQuery({
      start_date: params?.start_date,
      end_date: params?.end_date,
    })
    return api.get<ErpCashFlowReport>(`${BASE}/reports/cash-flow${q}`) as Promise<
      FinanceApiResponse<ErpCashFlowReport>
    >
  },
  getTrialBalance(params?: { start_date?: string; end_date?: string }) {
    const q = buildQuery({
      start_date: params?.start_date,
      end_date: params?.end_date,
    })
    return api.get<ErpTrialBalanceReport>(`${BASE}/reports/trial-balance${q}`) as Promise<
      FinanceApiResponse<ErpTrialBalanceReport>
    >
  },

  /* ========================================================================
   * Existing Trade Master Lookups (read-only selectors for forms & 1-click sync)
   * ======================================================================== */
  listTradeCustomers(search = '') {
    const q = buildQuery({ search })
    return api.get<TradeCustomer[]>(`/trade/customers${q}`) as Promise<
      FinanceApiResponse<TradeCustomer[]>
    >
  },
  listTradeSuppliers(search = '') {
    const q = buildQuery({ search })
    return api.get<TradeSupplier[]>(`/trade/suppliers${q}`) as Promise<
      FinanceApiResponse<TradeSupplier[]>
    >
  },
  listTradeOrders(search = '') {
    const q = buildQuery({ search })
    return api.get<TradeOrder[]>(`/trade/orders${q}`) as Promise<FinanceApiResponse<TradeOrder[]>>
  },
}

export default financeApi
