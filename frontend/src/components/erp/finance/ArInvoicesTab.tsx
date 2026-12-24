'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDownLeft,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileMinus2,
  FilePlus2,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import financeApi from '@/lib/erp/financeApi'
import type { TradeCustomer, TradeOrder } from '@/types'
import type {
  ErpAccount,
  ErpARInvoice,
  ErpARInvoiceInput,
  ErpARInvoiceItemInput,
  ErpCostCenter,
  ErpFinanceAccessProfile,
  ErpPaymentTerm,
  QuickPaymentDraftContext,
} from '@/types/erpFinance'
import { FinanceDrawer, FinanceModal } from './FinanceDrawerModal'
import {
  addDaysISO,
  COMMON_CURRENCIES,
  FINANCE_STATUS_LABELS,
  financeStatusBadgeStatus,
  formatDateShort,
  formatMoney,
  formatNumber,
  round2,
  todayISO,
} from './financeFormat'

interface ArInvoicesTabProps {
  access: ErpFinanceAccessProfile
  readOnly: boolean
  accounts: ErpAccount[]
  costCenters: ErpCostCenter[]
  paymentTerms: ErpPaymentTerm[]
  search: string
  refreshTick: number
  openActionNew?: boolean
  onConsumeActionNew?: () => void
  deepLinkId?: number | null
  onConsumeDeepLink?: () => void
  onChanged: () => void
  onStartQuickPayment: (ctx: QuickPaymentDraftContext) => void
  onToast: (msg: string, tone?: 'success' | 'error') => void
}

interface EditableArLine {
  key: string
  sku: string
  item_name: string
  qty: number
  unit: string
  unit_price: number
  tax_rate: number
  income_account_id: number | null
  notes: string
}

function makeEmptyLine(defaultIncomeId: number | null): EditableArLine {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sku: '',
    item_name: '',
    qty: 1,
    unit: '件',
    unit_price: 0,
    tax_rate: 0,
    income_account_id: defaultIncomeId,
    notes: '',
  }
}

const AR_STATUS_FILTERS = [
  { id: '', label: '全部' },
  { id: 'draft', label: '草稿' },
  { id: 'unpaid', label: '未结清' },
  { id: 'partial', label: '部分核销' },
  { id: 'overdue', label: '已逾期' },
  { id: 'paid', label: '已结清' },
  { id: 'returned', label: '已红冲' },
  { id: 'cancelled', label: '已取消' },
]

export function ArInvoicesTab({
  access,
  readOnly,
  accounts,
  costCenters,
  paymentTerms,
  search,
  refreshTick,
  openActionNew,
  onConsumeActionNew,
  deepLinkId,
  onConsumeDeepLink,
  onChanged,
  onStartQuickPayment,
  onToast,
}: ArInvoicesTabProps) {
  const [invoices, setInvoices] = useState<ErpARInvoice[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')

  // Master selectors loaded lazily
  const [customers, setCustomers] = useState<TradeCustomer[]>([])
  const [tradeOrders, setTradeOrders] = useState<TradeOrder[]>([])
  const [orderSearch, setOrderSearch] = useState('')
  const [loadingOrders, setLoadingOrders] = useState(false)

  // Detail Drawer state
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ErpARInvoice | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTab, setDetailTab] = useState<'info' | 'schedule' | 'links' | 'timeline'>('info')
  const [acting, setActing] = useState(false)

  // Print Modal
  const [printOpen, setPrintOpen] = useState(false)

  // Create / Edit Modal
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [customerId, setCustomerId] = useState<string>('')
  const [customerName, setCustomerName] = useState('')
  const [costCenterId, setCostCenterId] = useState<string>('')
  const [paymentTermId, setPaymentTermId] = useState<string>('')
  const [invoiceDate, setInvoiceDate] = useState(todayISO())
  const [dueDate, setDueDate] = useState(addDaysISO(todayISO(), 30))
  const [currency, setCurrency] = useState('USD')
  const [exchangeRate, setExchangeRate] = useState('7.2')
  const [discountAmount, setDiscountAmount] = useState('0')
  const [creditAppliedAmount, setCreditAppliedAmount] = useState('0')
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<EditableArLine[]>([])

  // 1-Click Sync from Trade Order Modal
  const [syncModalOpen, setSyncModalOpen] = useState(false)
  const [syncOrderId, setSyncOrderId] = useState<number | null>(null)
  const [syncInvoiceDate, setSyncInvoiceDate] = useState(todayISO())
  const [syncDueDate, setSyncDueDate] = useState(addDaysISO(todayISO(), 30))
  const [syncTermId, setSyncTermId] = useState<string>('')
  const [syncCostCenterId, setSyncCostCenterId] = useState<string>('')
  const [syncExchangeRate, setSyncExchangeRate] = useState('')
  const [syncAutoSubmit, setSyncAutoSubmit] = useState(false)
  const [syncNotes, setSyncNotes] = useState('')
  const [syncingOrder, setSyncingOrder] = useState(false)

  // Red Credit Note Modal
  const [creditModalOpen, setCreditModalOpen] = useState(false)
  const [creditDate, setCreditDate] = useState(todayISO())
  const [creditNotes, setCreditNotes] = useState('')
  const [creditAutoSubmit, setCreditAutoSubmit] = useState(true)
  const [creditItems, setCreditItems] = useState<EditableArLine[]>([])
  const [creatingCredit, setCreatingCredit] = useState(false)

  const canWrite = access.can_manage_ar && !readOnly

  const incomeAccounts = useMemo(
    () => accounts.filter((a) => !a.is_group && a.enabled && a.root_type === 'income'),
    [accounts],
  )
  const defaultIncomeAccountId = useMemo(
    () => incomeAccounts.find((a) => a.code === '6001')?.id ?? incomeAccounts[0]?.id ?? null,
    [incomeAccounts],
  )

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await financeApi.listARInvoices({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        invoice_type: typeFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setInvoices(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      }
    } finally {
      setLoading(false)
    }
  }, [page, search, statusFilter, typeFilter])

  useEffect(() => {
    void loadList()
  }, [loadList, refreshTick])

  useEffect(() => {
    setPage(1)
  }, [search, statusFilter, typeFilter])

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true)
    try {
      const res = await financeApi.getARInvoice(id)
      if (res.code === 0 && res.data) {
        setDetail(res.data)
      }
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId)
    } else {
      setDetail(null)
    }
  }, [selectedId, loadDetail])

  useEffect(() => {
    if (deepLinkId && deepLinkId > 0) {
      setSelectedId(deepLinkId)
      setDetailTab('info')
      onConsumeDeepLink?.()
    }
  }, [deepLinkId, onConsumeDeepLink])

  const ensureCustomers = useCallback(async () => {
    if (customers.length > 0) return
    try {
      const res = await financeApi.listTradeCustomers()
      if (res.code === 0 && Array.isArray(res.data)) {
        setCustomers(res.data)
      }
    } catch {
      // ignore if user has no trade access
    }
  }, [customers.length])

  const loadTradeOrders = useCallback(async (kw = '') => {
    setLoadingOrders(true)
    try {
      const res = await financeApi.listTradeOrders(kw)
      if (res.code === 0 && Array.isArray(res.data)) {
        setTradeOrders(res.data)
      }
    } finally {
      setLoadingOrders(false)
    }
  }, [])

  const openCreateModal = useCallback(() => {
    void ensureCustomers()
    setEditingId(null)
    setCustomerId('')
    setCustomerName('')
    setCostCenterId(costCenters[0] ? String(costCenters[0].id) : '')
    setPaymentTermId('')
    const today = todayISO()
    setInvoiceDate(today)
    setDueDate(addDaysISO(today, 30))
    setCurrency('USD')
    setExchangeRate('7.2')
    setDiscountAmount('0')
    setCreditAppliedAmount('0')
    setNotes('')
    setCustomFields({})
    setLines([makeEmptyLine(defaultIncomeAccountId)])
    setFormOpen(true)
  }, [costCenters, defaultIncomeAccountId, ensureCustomers])

  useEffect(() => {
    if (openActionNew && canWrite) {
      openCreateModal()
      onConsumeActionNew?.()
    }
  }, [canWrite, onConsumeActionNew, openActionNew, openCreateModal])

  const openEditModal = (inv: ErpARInvoice) => {
    void ensureCustomers()
    setEditingId(inv.id)
    setCustomerId(inv.customer_id ? String(inv.customer_id) : '')
    setCustomerName(inv.customer_name || '')
    setCostCenterId(inv.cost_center_id ? String(inv.cost_center_id) : '')
    setPaymentTermId(inv.payment_term_id ? String(inv.payment_term_id) : '')
    setInvoiceDate(formatDateShort(inv.invoice_date))
    setDueDate(formatDateShort(inv.due_date))
    setCurrency(inv.currency || 'CNY')
    setExchangeRate(String(inv.exchange_rate || 1))
    setDiscountAmount(String(inv.discount_amount || 0))
    setCreditAppliedAmount(String(inv.credit_applied_amount || 0))
    setNotes(inv.notes || '')
    setCustomFields(inv.custom_fields || {})
    setLines(
      (inv.items || []).length > 0
        ? (inv.items || []).map((it) => ({
            key: String(it.id),
            sku: it.sku || '',
            item_name: it.item_name,
            qty: it.qty,
            unit: it.unit || '件',
            unit_price: it.unit_price,
            tax_rate: it.tax_rate || 0,
            income_account_id: it.income_account_id ?? defaultIncomeAccountId,
            notes: it.notes || '',
          }))
        : [makeEmptyLine(defaultIncomeAccountId)],
    )
    setFormOpen(true)
  }

  const handlePaymentTermChange = (termIdStr: string, baseDate: string, setTargetDue: (d: string) => void) => {
    const term = paymentTerms.find((t) => String(t.id) === termIdStr)
    if (term && term.terms?.length > 0) {
      const maxDays = Math.max(...term.terms.map((s) => Number(s.due_days) || 0))
      setTargetDue(addDaysISO(baseDate, maxDays))
    }
  }

  const formTotals = useMemo(() => {
    let subtotal = 0
    let tax = 0
    for (const line of lines) {
      const amt = (Number(line.qty) || 0) * (Number(line.unit_price) || 0)
      const lineTax = (amt * (Number(line.tax_rate) || 0)) / 100
      subtotal += amt
      tax += lineTax
    }
    const disc = Number(discountAmount) || 0
    const totalAmt = Math.max(0, round2(subtotal + tax - disc))
    const rate = currency.toUpperCase() === 'CNY' ? 1 : Math.max(0.0001, Number(exchangeRate) || 1)
    const baseTotal = round2(totalAmt * rate)
    const credit = Math.max(0, Number(creditAppliedAmount) || 0)
    const netReceivable = Math.max(0, round2(totalAmt - credit))
    return {
      subtotal: round2(subtotal),
      tax: round2(tax),
      totalAmt,
      baseTotal,
      netReceivable,
    }
  }, [creditAppliedAmount, currency, discountAmount, exchangeRate, lines])

  const handleSaveInvoice = async () => {
    if (!canWrite || saving) return
    const validItems: ErpARInvoiceItemInput[] = lines
      .filter((l) => l.item_name.trim() && Number(l.qty) > 0)
      .map((l) => ({
        sku: l.sku.trim(),
        item_name: l.item_name.trim(),
        qty: Number(l.qty),
        unit: l.unit.trim() || '件',
        unit_price: Number(l.unit_price) || 0,
        tax_rate: Number(l.tax_rate) || 0,
        income_account_id: l.income_account_id || undefined,
        notes: l.notes.trim(),
      }))

    if (!customerName.trim() && !customerId) {
      onToast('请选择客户或填写客户名称', 'error')
      return
    }
    if (validItems.length === 0) {
      onToast('请至少填写一条有效发票明细行', 'error')
      return
    }

    const payload: ErpARInvoiceInput = {
      invoice_type: 'invoice',
      customer_id: customerId ? Number(customerId) : undefined,
      customer_name: customerName.trim(),
      cost_center_id: costCenterId ? Number(costCenterId) : undefined,
      payment_term_id: paymentTermId ? Number(paymentTermId) : undefined,
      invoice_date: invoiceDate,
      due_date: dueDate,
      currency: currency.toUpperCase(),
      exchange_rate: currency.toUpperCase() === 'CNY' ? 1 : Number(exchangeRate) || 1,
      discount_amount: Number(discountAmount) || 0,
      credit_applied_amount: Number(creditAppliedAmount) || 0,
      notes: notes.trim(),
      custom_fields: customFields,
      items: validItems,
    }

    setSaving(true)
    try {
      const res = editingId
        ? await financeApi.updateARInvoice(editingId, payload)
        : await financeApi.createARInvoice(payload)
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '保存应收发票失败', 'error')
        return
      }
      onToast(editingId ? '应收发票已更新' : `已创建应收发票 ${res.data.invoice_no}`)
      setFormOpen(false)
      await loadList()
      setSelectedId(res.data.id)
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleOpenSyncModal = () => {
    setSyncOrderId(null)
    setOrderSearch('')
    const today = todayISO()
    setSyncInvoiceDate(today)
    setSyncDueDate(addDaysISO(today, 30))
    setSyncTermId('')
    setSyncCostCenterId(costCenters[0] ? String(costCenters[0].id) : '')
    setSyncExchangeRate('')
    setSyncAutoSubmit(false)
    setSyncNotes('')
    setSyncModalOpen(true)
    void loadTradeOrders('')
  }

  const handleSyncFromOrder = async () => {
    if (!syncOrderId || syncingOrder || !canWrite) return
    setSyncingOrder(true)
    try {
      const res = await financeApi.syncARFromTradeOrder(syncOrderId, {
        invoice_date: syncInvoiceDate,
        due_date: syncDueDate,
        payment_term_id: syncTermId ? Number(syncTermId) : undefined,
        cost_center_id: syncCostCenterId ? Number(syncCostCenterId) : undefined,
        exchange_rate: syncExchangeRate ? Number(syncExchangeRate) : undefined,
        auto_submit: syncAutoSubmit,
        notes: syncNotes.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '从外贸订单生成应收发票失败', 'error')
        return
      }
      onToast(`已从外贸订单生成应收发票 ${res.data.invoice_no}`)
      setSyncModalOpen(false)
      await loadList()
      setSelectedId(res.data.id)
      onChanged()
    } finally {
      setSyncingOrder(false)
    }
  }

  const handleSubmitInvoice = async (id: number) => {
    if (!canWrite || acting) return
    setActing(true)
    try {
      const res = await financeApi.submitARInvoice(id)
      if (res.code !== 0) {
        onToast(res.message || '提交过账失败', 'error')
        return
      }
      onToast('应收发票已正式提交并自动生成总账凭证')
      await loadList()
      if (selectedId === id) await loadDetail(id)
      onChanged()
    } finally {
      setActing(false)
    }
  }

  const handleCancelInvoice = async (id: number) => {
    if (!access.can_cancel || readOnly || acting) return
    if (!window.confirm('确认取消该应收发票？已过账凭证将自动生成红字反向冲销分录。')) return
    setActing(true)
    try {
      const res = await financeApi.cancelARInvoice(id, '前端手动取消')
      if (res.code !== 0) {
        onToast(res.message || '取消发票失败', 'error')
        return
      }
      onToast('应收发票已取消并冲销原总账分录')
      await loadList()
      if (selectedId === id) await loadDetail(id)
      onChanged()
    } finally {
      setActing(false)
    }
  }

  const openCreditNoteModal = (inv: ErpARInvoice) => {
    setCreditDate(todayISO())
    setCreditNotes(`红字冲销原发票 ${inv.invoice_no}`)
    setCreditAutoSubmit(true)
    setCreditItems(
      (inv.items || []).map((it) => ({
        key: String(it.id),
        sku: it.sku || '',
        item_name: it.item_name,
        qty: it.qty,
        unit: it.unit || '件',
        unit_price: it.unit_price,
        tax_rate: it.tax_rate || 0,
        income_account_id: it.income_account_id ?? defaultIncomeAccountId,
        notes: it.notes || '',
      })),
    )
    setCreditModalOpen(true)
  }

  const handleCreateCreditNote = async () => {
    if (!detail || !canWrite || creatingCredit) return
    const itemsPayload: ErpARInvoiceItemInput[] = creditItems
      .filter((it) => it.item_name.trim() && Number(it.qty) > 0)
      .map((it) => ({
        sku: it.sku,
        item_name: it.item_name,
        qty: Number(it.qty),
        unit: it.unit || '件',
        unit_price: Number(it.unit_price) || 0,
        tax_rate: Number(it.tax_rate) || 0,
        income_account_id: it.income_account_id || undefined,
        notes: it.notes,
      }))
    setCreatingCredit(true)
    try {
      const res = await financeApi.createARCreditNote(detail.id, {
        invoice_date: creditDate,
        notes: creditNotes.trim(),
        auto_submit: creditAutoSubmit,
        items: itemsPayload.length > 0 ? itemsPayload : undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '创建红字冲销单失败', 'error')
        return
      }
      onToast(`已生成红字冲销单 ${res.data.invoice_no}`)
      setCreditModalOpen(false)
      await loadList()
      setSelectedId(res.data.id)
      onChanged()
    } finally {
      setCreatingCredit(false)
    }
  }

  const currentIdx = useMemo(
    () => (selectedId ? invoices.findIndex((i) => i.id === selectedId) : -1),
    [invoices, selectedId],
  )

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!detail) return null
    return {
      doctype: 'ar_invoice',
      docTitle: detail.invoice_type === 'credit_note' ? '红字贷项通知单 (Credit Note)' : '应收销售发票',
      docNo: detail.invoice_no,
      docDate: formatDateShort(detail.invoice_date),
      dueDate: formatDateShort(detail.due_date),
      statusLabel: FINANCE_STATUS_LABELS[detail.status] || detail.status,
      currency: detail.currency,
      partyLabel: '购方客户',
      partyName: detail.customer_name,
      metaFields: [
        ...(detail.trade_order_no ? [{ label: '关联外贸单', value: detail.trade_order_no }] : []),
        ...(detail.cost_center_name ? [{ label: '成本中心', value: detail.cost_center_name }] : []),
        { label: '记账汇率', value: String(detail.exchange_rate) },
        ...(detail.credit_applied_amount > 0
          ? [{ label: '挂账抵扣', value: formatMoney(detail.credit_applied_amount, detail.currency) }]
          : []),
      ],
      items: (detail.items || []).map((it) => ({
        code: it.sku,
        name: it.item_name,
        qty: it.qty,
        uom: it.unit,
        unitPrice: it.unit_price,
        amount: it.line_amount,
        remark: it.notes,
      })),
      subtotal: detail.subtotal,
      taxAmount: detail.tax_amount,
      grandTotal: detail.total_amount,
      remark: detail.notes,
      preparedBy: detail.owner_name,
    }
  }, [detail])

  const totalPages = Math.max(1, Math.ceil(total / 20))

  return (
    <div className="space-y-3.5">
      {/* Filter & Actions Bar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {AR_STATUS_FILTERS.map((st) => (
            <button
              key={st.id || 'all'}
              type="button"
              onClick={() => setStatusFilter(st.id)}
              className={`h-8 rounded-lg px-2.5 text-xs font-medium transition ${
                statusFilter === st.id
                  ? 'bg-[#2F567E] text-white'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {st.label}
            </button>
          ))}
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="发票类型"
            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部类型</option>
            <option value="invoice">蓝字应收发票</option>
            <option value="credit_note">红字冲销单</option>
          </select>
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenSyncModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-3 text-xs font-semibold text-[#224264] transition hover:bg-[#2F567E]/12"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#2F567E]" />
              从外贸订单一键生成
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white transition hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建应收发票
            </button>
          </div>
        )}
      </div>

      {/* List Body */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载应收发票台账...
          </div>
        ) : invoices.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
            <FilePlus2 className="h-9 w-9 text-slate-300" />
            <p className="mt-2.5 text-sm font-medium text-slate-700">暂无符合条件的应收发票</p>
            <p className="mt-1 text-xs text-slate-400">
              可手工新建应收发票，或直接从外贸成交订单一键同步开票并自动保留客户挂账抵扣。
            </p>
            {canWrite && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenSyncModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-3 text-xs font-semibold text-[#2F567E] hover:bg-slate-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  从外贸订单一键生成
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建应收发票
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Accounting Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-2.5">发票单号</th>
                    <th className="px-3 py-2.5">客户 / 关联外贸单</th>
                    <th className="px-3 py-2.5">开票 / 到期日</th>
                    <th className="px-3 py-2.5 text-right">价税合计</th>
                    <th className="px-3 py-2.5 text-right">折本位币 (CNY)</th>
                    <th className="px-3 py-2.5">已回款进度</th>
                    <th className="px-3 py-2.5 text-right">未收余额</th>
                    <th className="px-3 py-2.5">状态</th>
                    <th className="px-4 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoices.map((inv) => {
                    const isCredit = inv.invoice_type === 'credit_note'
                    const effectiveTarget = Math.max(0.01, Math.abs(inv.total_amount) - Math.max(0, inv.credit_applied_amount))
                    const paidPct = isCredit
                      ? 100
                      : Math.min(100, Math.max(0, Math.round(((inv.paid_amount || 0) / effectiveTarget) * 100)))
                    const isOverdue = inv.status === 'overdue'
                    return (
                      <tr
                        key={inv.id}
                        onClick={() => {
                          setSelectedId(inv.id)
                          setDetailTab('info')
                        }}
                        className="cursor-pointer transition hover:bg-slate-50/90"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-[#2F567E]">
                              {inv.invoice_no}
                            </span>
                            {isCredit && (
                              <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                红字
                              </span>
                            )}
                          </div>
                          {inv.cost_center_name && (
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {inv.cost_center_name}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="max-w-[200px] truncate font-medium text-slate-900">
                            {inv.customer_name || '-'}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                            {inv.trade_order_no && (
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
                                {inv.trade_order_no}
                              </span>
                            )}
                            {inv.credit_applied_amount > 0 && (
                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                                抵扣挂账 {formatMoney(inv.credit_applied_amount, inv.currency)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums text-slate-600">
                          <div>{formatDateShort(inv.invoice_date)}</div>
                          <div className={`text-[11px] ${isOverdue ? 'font-semibold text-rose-600' : 'text-slate-400'}`}>
                            止 {formatDateShort(inv.due_date)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(inv.total_amount, inv.currency)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">
                          {formatMoney(inv.base_total_amount, 'CNY')}
                        </td>
                        <td className="px-3 py-3">
                          {isCredit ? (
                            <span className="text-[11px] text-slate-400">红字冲销</span>
                          ) : (
                            <div className="w-28">
                              <div className="flex items-center justify-between text-[10px] tabular-nums text-slate-500">
                                <span>{formatMoney(inv.paid_amount, inv.currency)}</span>
                                <span className="font-semibold text-slate-700">{paidPct}%</span>
                              </div>
                              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    paidPct >= 100
                                      ? 'bg-emerald-500'
                                      : isOverdue
                                        ? 'bg-rose-500'
                                        : 'bg-[#2F567E]'
                                  }`}
                                  style={{ width: `${paidPct}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </td>
                        <td
                          className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${
                            inv.outstanding_amount > 0
                              ? isOverdue
                                ? 'text-rose-600'
                                : 'text-slate-900'
                              : 'text-emerald-700'
                          }`}
                        >
                          {formatMoney(inv.outstanding_amount, inv.currency)}
                        </td>
                        <td className="px-3 py-3">
                          <DocumentStatusBadge
                            docStatus={financeStatusBadgeStatus(inv.status)}
                            customLabel={FINANCE_STATUS_LABELS[inv.status] || inv.status}
                          />
                        </td>
                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            {inv.status === 'draft' && canWrite && (
                              <button
                                type="button"
                                onClick={() => void handleSubmitInvoice(inv.id)}
                                className="rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                              >
                                提交
                              </button>
                            )}
                            {!isCredit &&
                              inv.outstanding_amount > 0 &&
                              ['unpaid', 'partial', 'overdue'].includes(inv.status) &&
                              access.can_manage_payments &&
                              !readOnly && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onStartQuickPayment({
                                      paymentType: 'receive',
                                      partyType: 'customer',
                                      partyId: inv.customer_id,
                                      partyName: inv.customer_name,
                                      currency: inv.currency,
                                      exchangeRate: inv.exchange_rate,
                                      voucherType: 'ar_invoice',
                                      voucherId: inv.id,
                                      voucherNo: inv.invoice_no,
                                      outstandingAmount: inv.outstanding_amount,
                                    })
                                  }
                                  className="rounded-md bg-[#2F567E]/10 px-2 py-1 text-[11px] font-semibold text-[#2F567E] hover:bg-[#2F567E]/20"
                                >
                                  收款
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(inv.id)
                                setDetailTab('info')
                              }}
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                            >
                              详情
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards (390x844 zero horizontal overflow) */}
            <div className="divide-y divide-slate-100 md:hidden">
              {invoices.map((inv) => {
                const isCredit = inv.invoice_type === 'credit_note'
                const effectiveTarget = Math.max(0.01, Math.abs(inv.total_amount) - Math.max(0, inv.credit_applied_amount))
                const paidPct = isCredit
                  ? 100
                  : Math.min(100, Math.max(0, Math.round(((inv.paid_amount || 0) / effectiveTarget) * 100)))
                return (
                  <div
                    key={inv.id}
                    onClick={() => {
                      setSelectedId(inv.id)
                      setDetailTab('info')
                    }}
                    className="space-y-2 p-3.5 active:bg-slate-50"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-[#2F567E]">
                            {inv.invoice_no}
                          </span>
                          {isCredit && (
                            <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              红字
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {inv.customer_name || '-'}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        docStatus={financeStatusBadgeStatus(inv.status)}
                        customLabel={FINANCE_STATUS_LABELS[inv.status] || inv.status}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs">
                      <div>
                        <span className="text-[11px] text-slate-400">发票总额</span>
                        <div className="font-mono font-bold tabular-nums text-slate-900">
                          {formatMoney(inv.total_amount, inv.currency)}
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-[11px] text-slate-400">未收余额</span>
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            inv.status === 'overdue' ? 'text-rose-600' : 'text-slate-900'
                          }`}
                        >
                          {formatMoney(inv.outstanding_amount, inv.currency)}
                        </div>
                      </div>
                    </div>

                    {!isCredit && (
                      <div>
                        <div className="flex justify-between text-[11px] tabular-nums text-slate-500">
                          <span>已回款 {paidPct}%</span>
                          <span>到期 {formatDateShort(inv.due_date)}</span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${
                              paidPct >= 100 ? 'bg-emerald-500' : 'bg-[#2F567E]'
                            }`}
                            style={{ width: `${paidPct}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
                <span className="tabular-nums">共 {total} 条应收发票</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="h-8 rounded-lg border border-slate-200 px-2.5 disabled:opacity-40"
                  >
                    上一页
                  </button>
                  <span className="px-2 tabular-nums">
                    {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="h-8 rounded-lg border border-slate-200 px-2.5 disabled:opacity-40"
                  >
                    下一页
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* AR Detail Drawer */}
      <FinanceDrawer
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.invoice_no || '加载中...'}
        subtitle={
          detail
            ? `${detail.customer_name || '未指定客户'} · 开票 ${formatDateShort(detail.invoice_date)} · 到期 ${formatDateShort(detail.due_date)}`
            : ''
        }
        badge={
          detail ? (
            <DocumentStatusBadge
              docStatus={financeStatusBadgeStatus(detail.status)}
              customLabel={FINANCE_STATUS_LABELS[detail.status] || detail.status}
              size="md"
            />
          ) : null
        }
        hasPrev={currentIdx > 0}
        hasNext={currentIdx >= 0 && currentIdx < invoices.length - 1}
        onPrev={() => {
          if (currentIdx > 0) setSelectedId(invoices[currentIdx - 1].id)
        }}
        onNext={() => {
          if (currentIdx >= 0 && currentIdx < invoices.length - 1) {
            setSelectedId(invoices[currentIdx + 1].id)
          }
        }}
        headerActions={
          detail && (
            <>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">打印</span>
              </button>
              {detail.status === 'draft' && canWrite && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditModal(detail)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void handleSubmitInvoice(detail.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    提交过账
                  </button>
                </>
              )}
              {detail.invoice_type !== 'credit_note' &&
                detail.outstanding_amount > 0 &&
                ['unpaid', 'partial', 'overdue'].includes(detail.status) &&
                access.can_manage_payments &&
                !readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      onStartQuickPayment({
                        paymentType: 'receive',
                        partyType: 'customer',
                        partyId: detail.customer_id,
                        partyName: detail.customer_name,
                        currency: detail.currency,
                        exchangeRate: detail.exchange_rate,
                        voucherType: 'ar_invoice',
                        voucherId: detail.id,
                        voucherNo: detail.invoice_no,
                        outstandingAmount: detail.outstanding_amount,
                      })
                      setSelectedId(null)
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <ArrowDownLeft className="h-3.5 w-3.5" />
                    立即收款核销
                  </button>
                )}
              {detail.invoice_type !== 'credit_note' &&
                ['unpaid', 'partial', 'overdue', 'paid'].includes(detail.status) &&
                canWrite && (
                  <button
                    type="button"
                    onClick={() => openCreditNoteModal(detail)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <FileMinus2 className="h-3.5 w-3.5" />
                    红字冲销
                  </button>
                )}
              {['unpaid', 'overdue'].includes(detail.status) &&
                detail.paid_amount === 0 &&
                access.can_cancel &&
                !readOnly && (
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void handleCancelInvoice(detail.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    取消
                  </button>
                )}
            </>
          )
        }
      >
        {detailLoading || !detail ? (
          <div className="flex items-center justify-center gap-2 py-20 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载发票详情...
          </div>
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={detail.status}
              message={
                detail.status === 'draft'
                  ? '当前为草稿状态，核对金额、汇率及客户挂账抵扣无误后，请点击「提交过账」正式确认应收账款并生成总账凭证。'
                  : detail.status === 'overdue'
                    ? `该发票已逾期，尚有 ${formatMoney(detail.outstanding_amount, detail.currency)} 未收回，建议立即发起收款核销或前往催款清单发送催款通知。`
                    : detail.status === 'cancelled'
                      ? '该发票已取消并完成总账冲销。'
                      : undefined
              }
            />

            {/* Drawer Sub-tabs */}
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/80 bg-white p-1">
              {(
                [
                  ['info', '详细信息'],
                  ['schedule', `回款计划 (${detail.payment_schedule?.length || 0})`],
                  ['links', '关联单据'],
                  ['timeline', '操作记录'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDetailTab(id)}
                  className={`h-8 rounded-lg px-3 text-xs font-medium transition ${
                    detailTab === id
                      ? 'bg-[#2F567E] text-white'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {detailTab === 'info' && (
              <div className="space-y-4">
                {/* Summary KPI Strip */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <div className="text-[11px] text-slate-400">价税合计</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                      {formatMoney(detail.total_amount, detail.currency)}
                    </div>
                    <div className="text-[11px] tabular-nums text-slate-400">
                      ≈ {formatMoney(detail.base_total_amount, 'CNY')}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <div className="text-[11px] text-slate-400">已核销回款</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-700">
                      {formatMoney(detail.paid_amount, detail.currency)}
                    </div>
                    {detail.credit_applied_amount > 0 && (
                      <div className="text-[11px] tabular-nums text-amber-700">
                        含挂账抵扣 {formatMoney(detail.credit_applied_amount, detail.currency)}
                      </div>
                    )}
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <div className="text-[11px] text-slate-400">未收余额</div>
                    <div
                      className={`mt-1 font-mono text-base font-bold tabular-nums ${
                        detail.outstanding_amount > 0 ? 'text-rose-600' : 'text-emerald-700'
                      }`}
                    >
                      {formatMoney(detail.outstanding_amount, detail.currency)}
                    </div>
                    <div className="text-[11px] tabular-nums text-slate-400">
                      汇率 {detail.exchange_rate}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <div className="text-[11px] text-slate-400">关联来源</div>
                    <div className="mt-1 truncate text-xs font-semibold text-slate-800">
                      {detail.trade_order_id ? (
                        <Link
                          href={`/trade?view=orders&orderId=${detail.trade_order_id}`}
                          className="inline-flex items-center gap-1 font-mono text-[#2F567E] hover:underline"
                        >
                          {detail.trade_order_no || `外贸单 #${detail.trade_order_id}`}
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : detail.return_against_no ? (
                        <span className="font-mono text-rose-700">冲销 {detail.return_against_no}</span>
                      ) : (
                        '手工建单'
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                      {detail.cost_center_name || '公司总部'}
                    </div>
                  </div>
                </div>

                {/* Line Items */}
                <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                    发票商品与服务明细（{detail.items?.length || 0} 行）
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                          <th className="px-3 py-2 text-left">品名 / SKU</th>
                          <th className="px-3 py-2 text-left">收入科目</th>
                          <th className="px-3 py-2 text-right">数量</th>
                          <th className="px-3 py-2 text-right">单价</th>
                          <th className="px-3 py-2 text-right">税率</th>
                          <th className="px-3 py-2 text-right">金额</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(detail.items || []).map((item) => (
                          <tr key={item.id}>
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-slate-900">{item.item_name}</div>
                              {item.sku && (
                                <div className="font-mono text-[11px] text-slate-400">{item.sku}</div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">
                              {item.income_account_code
                                ? `${item.income_account_code} ${item.income_account_name || ''}`
                                : '6001 主营业务收入'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {formatNumber(item.qty, 2)} {item.unit}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              {formatMoney(item.unit_price, detail.currency)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                              {item.tax_rate}%
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {formatMoney(item.line_amount, detail.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-col items-end gap-1 border-t border-slate-100 bg-slate-50/50 px-4 py-3 text-xs">
                    <div className="flex w-56 justify-between text-slate-600">
                      <span>不含税小计</span>
                      <span className="font-mono tabular-nums">{formatMoney(detail.subtotal, detail.currency)}</span>
                    </div>
                    <div className="flex w-56 justify-between text-slate-600">
                      <span>税额合计</span>
                      <span className="font-mono tabular-nums">{formatMoney(detail.tax_amount, detail.currency)}</span>
                    </div>
                    {detail.discount_amount > 0 && (
                      <div className="flex w-56 justify-between text-slate-600">
                        <span>整单折扣</span>
                        <span className="font-mono tabular-nums text-rose-600">
                          -{formatMoney(detail.discount_amount, detail.currency)}
                        </span>
                      </div>
                    )}
                    <div className="flex w-56 justify-between border-t border-slate-200 pt-1.5 text-sm font-bold text-slate-900">
                      <span>价税合计</span>
                      <span className="font-mono tabular-nums text-[#2F567E]">
                        {formatMoney(detail.total_amount, detail.currency)}
                      </span>
                    </div>
                  </div>
                </div>

                {detail.notes && (
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs text-slate-600">
                    <div className="font-semibold text-slate-800">单据备注</div>
                    <p className="mt-1 whitespace-pre-wrap">{detail.notes}</p>
                  </div>
                )}

                <CustomFieldsSection
                  doctype="ar_invoice"
                  value={detail.custom_fields || {}}
                  readOnly
                />
              </div>
            )}

            {detailTab === 'schedule' && (
              <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                <h4 className="text-xs font-semibold text-slate-800">分期回款计划</h4>
                {!detail.payment_schedule || detail.payment_schedule.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    单笔一次性回款 · 到期日 {formatDateShort(detail.due_date)}
                  </p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {detail.payment_schedule.map((sch, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-slate-50/50 px-3 py-2.5 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-800">
                            第 {idx + 1} 期 · {sch.label || '回款节点'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            占比 {sch.portion_pct}% · 账期 {sch.due_days} 天 · 预计到期{' '}
                            {sch.due_date || addDaysISO(detail.invoice_date, sch.due_days)}
                          </div>
                        </div>
                        <div className="font-mono font-bold tabular-nums text-[#2F567E]">
                          {formatMoney(
                            sch.amount ?? round2((detail.total_amount * sch.portion_pct) / 100),
                            detail.currency,
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detailTab === 'links' && (
              <DocumentConnectionsBar
                doctype="ar_invoice"
                docId={detail.id}
                docNo={detail.invoice_no}
                targets={[
                  { doctype: 'trade_order', label: '外贸订单', module_key: 'trade', disableCreate: true },
                  {
                    doctype: 'payment',
                    label: '收付款核销单',
                    module_key: 'finance',
                    onCreate:
                      detail.outstanding_amount > 0 && access.can_manage_payments && !readOnly
                        ? () => {
                            onStartQuickPayment({
                              paymentType: 'receive',
                              partyType: 'customer',
                              partyId: detail.customer_id,
                              partyName: detail.customer_name,
                              currency: detail.currency,
                              exchangeRate: detail.exchange_rate,
                              voucherType: 'ar_invoice',
                              voucherId: detail.id,
                              voucherNo: detail.invoice_no,
                              outstandingAmount: detail.outstanding_amount,
                            })
                            setSelectedId(null)
                          }
                        : undefined,
                  },
                  { doctype: 'journal_entry', label: '记账凭证', module_key: 'finance', disableCreate: true },
                ]}
              />
            )}

            {detailTab === 'timeline' && (
              <DocumentTimeline doctype="ar_invoice" docId={detail.id} />
            )}
          </div>
        )}
      </FinanceDrawer>

      {/* Print Preview Modal */}
      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="finance"
      />

      {/* Create / Edit AR Invoice Modal */}
      <FinanceModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? '编辑应收发票' : '新建应收发票'}
        subtitle="填写客户、币种汇率及商品服务明细，保存为草稿后可核对并提交过账"
        maxWidthClass="max-w-4xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveInvoice()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {editingId ? '保存修改' : '保存应收发票'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">关联客户档案</label>
              <select
                value={customerId}
                onChange={(e) => {
                  const idVal = e.target.value
                  setCustomerId(idVal)
                  const found = customers.find((c) => String(c.id) === idVal)
                  if (found) setCustomerName(found.company_name || found.name)
                }}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-[#2F567E]"
              >
                <option value="">手工填写 / 不绑定档案</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_name || c.name} ({c.customer_code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                客户名称 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="输入客户或公司全称"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">成本中心</label>
              <select
                value={costCenterId}
                onChange={(e) => setCostCenterId(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
              >
                <option value="">默认成本中心</option>
                {costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.code} · {cc.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">付款条件模板</label>
              <select
                value={paymentTermId}
                onChange={(e) => {
                  setPaymentTermId(e.target.value)
                  handlePaymentTermChange(e.target.value, invoiceDate, setDueDate)
                }}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
              >
                <option value="">自定义到期日</option>
                {paymentTerms.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">开票日期</label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">收款到期日</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">币种</label>
              <select
                value={currency}
                onChange={(e) => {
                  const next = e.target.value
                  setCurrency(next)
                  if (next === 'CNY') setExchangeRate('1')
                  else if (exchangeRate === '1') setExchangeRate('7.2')
                }}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
              >
                {COMMON_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                记账汇率（折 CNY）
              </label>
              <input
                type="number"
                step="0.0001"
                disabled={currency === 'CNY'}
                value={currency === 'CNY' ? '1' : exchangeRate}
                onChange={(e) => setExchangeRate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E] disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                客户挂账抵扣额（原币）
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={creditAppliedAmount}
                onChange={(e) => setCreditAppliedAmount(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
              />
            </div>
          </div>

          {/* Line items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">发票明细行</span>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, makeEmptyLine(defaultIncomeAccountId)])}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                新增一行
              </button>
            </div>

            <div className="space-y-2">
              {lines.map((line, idx) => {
                const lineAmt = round2(
                  (Number(line.qty) || 0) * (Number(line.unit_price) || 0) * (1 + (Number(line.tax_rate) || 0) / 100),
                )
                return (
                  <div
                    key={line.key}
                    className="grid gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-3">
                      <label className="mb-0.5 block text-[10px] text-slate-400">品名/项目 *</label>
                      <input
                        type="text"
                        value={line.item_name}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, item_name: e.target.value } : l)),
                          )
                        }
                        placeholder="商品名称或服务项"
                        className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-[#2F567E]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-0.5 block text-[10px] text-slate-400">SKU 编码</label>
                      <input
                        type="text"
                        value={line.sku}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, sku: e.target.value } : l)),
                          )
                        }
                        placeholder="选填"
                        className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs outline-none focus:border-[#2F567E]"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 sm:col-span-4">
                      <div>
                        <label className="mb-0.5 block text-[10px] text-slate-400">数量</label>
                        <input
                          type="number"
                          min="0.0001"
                          step="1"
                          value={line.qty}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, qty: Number(e.target.value) } : l)),
                            )
                          }
                          className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] text-slate-400">单价</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.unit_price}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, unit_price: Number(e.target.value) } : l)),
                            )
                          }
                          className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] text-slate-400">税率%</label>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          value={line.tax_rate}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, tax_rate: Number(e.target.value) } : l)),
                            )
                          }
                          className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                        />
                      </div>
                    </div>
                    <div className="flex items-end justify-between gap-2 sm:col-span-3">
                      <div className="min-w-0 flex-1">
                        <label className="mb-0.5 block text-[10px] text-slate-400">收入科目</label>
                        <select
                          value={line.income_account_id ?? ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? { ...l, income_account_id: e.target.value ? Number(e.target.value) : null }
                                  : l,
                              ),
                            )
                          }
                          className="h-8 w-full rounded-md border border-slate-200 bg-white px-1.5 text-[11px] outline-none focus:border-[#2F567E]"
                        >
                          {incomeAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.code} {acc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-[10px] text-slate-400">含税额</div>
                        <div className="font-mono text-xs font-semibold tabular-nums text-slate-800">
                          {formatMoney(lineAmt, currency)}
                        </div>
                      </div>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label="删除行"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">整单折扣（原币）</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">备注说明</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="选填：发票条款、收款说明等"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
          </div>

          <CustomFieldsSection
            doctype="ar_invoice"
            value={customFields}
            onChange={setCustomFields}
          />

          {/* Live Totals Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2F567E]/20 bg-[#2F567E]/[0.04] px-4 py-3 text-xs">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 tabular-nums">
              <span>小计：{formatMoney(formTotals.subtotal, currency)}</span>
              <span>税额：{formatMoney(formTotals.tax, currency)}</span>
              <span>折合人民币：{formatMoney(formTotals.baseTotal, 'CNY')}</span>
            </div>
            <div className="text-right">
              <span className="text-slate-500">价税合计：</span>
              <span className="font-mono text-sm font-bold tabular-nums text-[#2F567E]">
                {formatMoney(formTotals.totalAmt, currency)}
              </span>
              {Number(creditAppliedAmount) > 0 && (
                <span className="ml-2 text-[11px] font-medium text-amber-700">
                  （扣除挂账后实收 {formatMoney(formTotals.netReceivable, currency)}）
                </span>
              )}
            </div>
          </div>
        </div>
      </FinanceModal>

      {/* 1-Click Sync AR from Trade Order Modal */}
      <FinanceModal
        open={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
        title="从外贸订单一键生成应收发票"
        subtitle="自动带入订单商品、运费、PayPal 手续费及客户挂账抵扣额（credit_applied_amount）"
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setSyncModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!syncOrderId || syncingOrder}
              onClick={() => void handleSyncFromOrder()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {syncingOrder && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              生成应收发票
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex gap-2">
            <div className="relative flex flex-1 items-center rounded-lg border border-slate-200 bg-slate-50 focus-within:border-[#2F567E] focus-within:bg-white">
              <Search className="ml-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadTradeOrders(orderSearch)
                }}
                placeholder="搜索外贸单号、客户名称或标题..."
                className="h-9 flex-1 bg-transparent px-2 text-xs outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadTradeOrders(orderSearch)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              搜索
            </button>
          </div>

          <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
            {loadingOrders ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载外贸订单...
              </div>
            ) : tradeOrders.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">暂无可选外贸订单</div>
            ) : (
              tradeOrders.slice(0, 30).map((ord) => {
                const selected = syncOrderId === ord.id
                return (
                  <button
                    key={ord.id}
                    type="button"
                    onClick={() => setSyncOrderId(ord.id)}
                    className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition ${
                      selected ? 'bg-[#2F567E]/10 text-[#224264]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-[#2F567E]">{ord.order_no}</span>
                        <span className="truncate font-medium text-slate-800">
                          {ord.customer_company || ord.customer_name || '-'}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-400">
                        {ord.title || '无标题'} · 负责人 {ord.owner_name || '-'}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono font-semibold tabular-nums text-slate-900">
                      {formatMoney(ord.total_amount, ord.currency || 'USD')}
                    </div>
                  </button>
                )
              })
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">开票日期</label>
              <input
                type="date"
                value={syncInvoiceDate}
                onChange={(e) => setSyncInvoiceDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">到期日期</label>
              <input
                type="date"
                value={syncDueDate}
                onChange={(e) => setSyncDueDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">付款条件</label>
              <select
                value={syncTermId}
                onChange={(e) => {
                  setSyncTermId(e.target.value)
                  handlePaymentTermChange(e.target.value, syncInvoiceDate, setSyncDueDate)
                }}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
              >
                <option value="">沿用默认到期日</option>
                {paymentTerms.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                指定结汇汇率（选填，留空自动取值）
              </label>
              <input
                type="number"
                step="0.0001"
                value={syncExchangeRate}
                onChange={(e) => setSyncExchangeRate(e.target.value)}
                placeholder="例如 7.20"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={syncAutoSubmit}
              onChange={(e) => setSyncAutoSubmit(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            生成后立即提交过账（自动入总账并计入应收余额）
          </label>
        </div>
      </FinanceModal>

      {/* Red Credit Note Modal */}
      <FinanceModal
        open={creditModalOpen}
        onClose={() => setCreditModalOpen(false)}
        title={`红字冲销 · ${detail?.invoice_no || ''}`}
        subtitle="生成红字贷项通知单冲减原应收账款与主营业务收入"
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCreditModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={creatingCredit}
              onClick={() => void handleCreateCreditNote()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {creatingCredit ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              确认生成红字冲销单
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">冲销日期</label>
              <input
                type="date"
                value={creditDate}
                onChange={(e) => setCreditDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">冲销原因</label>
              <input
                type="text"
                value={creditNotes}
                onChange={(e) => setCreditNotes(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-700">冲销明细（可调整退货/折让数量）</div>
            {creditItems.map((it, idx) => (
              <div
                key={it.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/50 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1 truncate font-medium text-slate-800">{it.item_name}</div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">数量</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={it.qty}
                    onChange={(e) =>
                      setCreditItems((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, qty: Number(e.target.value) } : row)),
                      )
                    }
                    className="h-7 w-20 rounded border border-slate-200 bg-white px-2 text-right font-mono text-xs tabular-nums"
                  />
                  <span className="w-24 text-right font-mono tabular-nums text-rose-700">
                    -{formatMoney((Number(it.qty) || 0) * (Number(it.unit_price) || 0), detail?.currency || 'CNY')}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={creditAutoSubmit}
              onChange={(e) => setCreditAutoSubmit(e.target.checked)}
              className="h-4 w-4 accent-rose-600"
            />
            立即过账红字冲销单并冲减原发票未收余额
          </label>
        </div>
      </FinanceModal>
    </div>
  )
}

export default ArInvoicesTab
