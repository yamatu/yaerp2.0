'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Lock,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Unlock,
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
import type { TradeOrder, TradeSupplier } from '@/types'
import type {
  ErpAccount,
  ErpAPBill,
  ErpAPBillInput,
  ErpAPBillItemInput,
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

interface ApBillsTabProps {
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

interface EditableApLine {
  key: string
  sku: string
  item_name: string
  qty: number
  unit: string
  unit_price: number
  tax_rate: number
  expense_account_id: number | null
  notes: string
}

function makeEmptyApLine(defaultExpId: number | null): EditableApLine {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sku: '',
    item_name: '',
    qty: 1,
    unit: '件',
    unit_price: 0,
    tax_rate: 0,
    expense_account_id: defaultExpId,
    notes: '',
  }
}

const AP_STATUS_FILTERS = [
  { id: '', label: '全部' },
  { id: 'draft', label: '草稿' },
  { id: 'unpaid', label: '未结清' },
  { id: 'partial', label: '部分付款' },
  { id: 'overdue', label: '已逾期' },
  { id: 'on_hold', label: '暂扣付款' },
  { id: 'paid', label: '已结清' },
  { id: 'cancelled', label: '已取消' },
]

export function ApBillsTab({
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
}: ApBillsTabProps) {
  const [bills, setBills] = useState<ErpAPBill[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')

  const [suppliers, setSuppliers] = useState<TradeSupplier[]>([])
  const [tradeOrders, setTradeOrders] = useState<TradeOrder[]>([])
  const [orderSearch, setOrderSearch] = useState('')
  const [loadingOrders, setLoadingOrders] = useState(false)

  // Detail Drawer
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detail, setDetail] = useState<ErpAPBill | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTab, setDetailTab] = useState<'info' | 'links' | 'timeline'>('info')
  const [acting, setActing] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  // Create / Edit Modal
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [supplierId, setSupplierId] = useState('')
  const [supplierName, setSupplierName] = useState('')
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('')
  const [costCenterId, setCostCenterId] = useState('')
  const [paymentTermId, setPaymentTermId] = useState('')
  const [billDate, setBillDate] = useState(todayISO())
  const [dueDate, setDueDate] = useState(addDaysISO(todayISO(), 30))
  const [currency, setCurrency] = useState('CNY')
  const [exchangeRate, setExchangeRate] = useState('1')
  const [discountAmount, setDiscountAmount] = useState('0')
  const [onHold, setOnHold] = useState(false)
  const [holdReason, setHoldReason] = useState('')
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<EditableApLine[]>([])

  // Hold toggle modal
  const [holdModalBill, setHoldModalBill] = useState<ErpAPBill | null>(null)
  const [holdModalReason, setHoldModalReason] = useState('')
  const [holding, setHolding] = useState(false)

  // Sync AP from Trade Order modal
  const [syncModalOpen, setSyncModalOpen] = useState(false)
  const [syncOrderId, setSyncOrderId] = useState<number | null>(null)
  const [syncSupplierFilter, setSyncSupplierFilter] = useState('')
  const [syncBillDate, setSyncBillDate] = useState(todayISO())
  const [syncDueDate, setSyncDueDate] = useState(addDaysISO(todayISO(), 30))
  const [syncIncludeFreight, setSyncIncludeFreight] = useState(true)
  const [syncAutoSubmit, setSyncAutoSubmit] = useState(false)
  const [syncingOrder, setSyncingOrder] = useState(false)

  const canWrite = access.can_manage_ap && !readOnly

  const expenseAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          !a.is_group &&
          a.enabled &&
          (a.root_type === 'expense' || a.account_type === 'stock' || a.account_type === 'fixed_asset'),
      ),
    [accounts],
  )
  const defaultExpenseAccountId = useMemo(
    () => expenseAccounts.find((a) => a.code === '6401')?.id ?? expenseAccounts[0]?.id ?? null,
    [expenseAccounts],
  )

  const loadList = useCallback(async () => {
    if (!access.can_view_ap) return
    setLoading(true)
    try {
      const res = await financeApi.listAPBills({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setBills(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      }
    } finally {
      setLoading(false)
    }
  }, [access.can_view_ap, page, search, statusFilter])

  useEffect(() => {
    void loadList()
  }, [loadList, refreshTick])

  useEffect(() => {
    setPage(1)
  }, [search, statusFilter])

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true)
    try {
      const res = await financeApi.getAPBill(id)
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

  const ensureSuppliers = useCallback(async () => {
    if (suppliers.length > 0) return
    try {
      const res = await financeApi.listTradeSuppliers()
      if (res.code === 0 && Array.isArray(res.data)) {
        setSuppliers(res.data)
      }
    } catch {
      // ignore
    }
  }, [suppliers.length])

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
    void ensureSuppliers()
    setEditingId(null)
    setSupplierId('')
    setSupplierName('')
    setSupplierInvoiceNo('')
    setCostCenterId(costCenters[0] ? String(costCenters[0].id) : '')
    setPaymentTermId('')
    const today = todayISO()
    setBillDate(today)
    setDueDate(addDaysISO(today, 30))
    setCurrency('CNY')
    setExchangeRate('1')
    setDiscountAmount('0')
    setOnHold(false)
    setHoldReason('')
    setNotes('')
    setCustomFields({})
    setLines([makeEmptyApLine(defaultExpenseAccountId)])
    setFormOpen(true)
  }, [costCenters, defaultExpenseAccountId, ensureSuppliers])

  useEffect(() => {
    if (openActionNew && canWrite) {
      openCreateModal()
      onConsumeActionNew?.()
    }
  }, [canWrite, onConsumeActionNew, openActionNew, openCreateModal])

  const openEditModal = (bill: ErpAPBill) => {
    void ensureSuppliers()
    setEditingId(bill.id)
    setSupplierId(bill.supplier_id ? String(bill.supplier_id) : '')
    setSupplierName(bill.supplier_name || '')
    setSupplierInvoiceNo(bill.supplier_invoice_no || '')
    setCostCenterId(bill.cost_center_id ? String(bill.cost_center_id) : '')
    setPaymentTermId(bill.payment_term_id ? String(bill.payment_term_id) : '')
    setBillDate(formatDateShort(bill.bill_date))
    setDueDate(formatDateShort(bill.due_date))
    setCurrency(bill.currency || 'CNY')
    setExchangeRate(String(bill.exchange_rate || 1))
    setDiscountAmount(String(bill.discount_amount || 0))
    setOnHold(Boolean(bill.on_hold))
    setHoldReason(bill.hold_reason || '')
    setNotes(bill.notes || '')
    setCustomFields(bill.custom_fields || {})
    setLines(
      (bill.items || []).length > 0
        ? (bill.items || []).map((it) => ({
            key: String(it.id),
            sku: it.sku || '',
            item_name: it.item_name,
            qty: it.qty,
            unit: it.unit || '件',
            unit_price: it.unit_price,
            tax_rate: it.tax_rate || 0,
            expense_account_id: it.expense_account_id ?? defaultExpenseAccountId,
            notes: it.notes || '',
          }))
        : [makeEmptyApLine(defaultExpenseAccountId)],
    )
    setFormOpen(true)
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
    return {
      subtotal: round2(subtotal),
      tax: round2(tax),
      totalAmt,
      baseTotal: round2(totalAmt * rate),
    }
  }, [currency, discountAmount, exchangeRate, lines])

  const handleSaveBill = async () => {
    if (!canWrite || saving) return
    const validItems: ErpAPBillItemInput[] = lines
      .filter((l) => l.item_name.trim() && Number(l.qty) > 0)
      .map((l) => ({
        sku: l.sku.trim(),
        item_name: l.item_name.trim(),
        qty: Number(l.qty),
        unit: l.unit.trim() || '件',
        unit_price: Number(l.unit_price) || 0,
        tax_rate: Number(l.tax_rate) || 0,
        expense_account_id: l.expense_account_id || undefined,
        notes: l.notes.trim(),
      }))

    if (!supplierName.trim() && !supplierId) {
      onToast('请选择供应商或填写供应商名称', 'error')
      return
    }
    if (validItems.length === 0) {
      onToast('请至少填写一条有效应付明细行', 'error')
      return
    }

    const payload: ErpAPBillInput = {
      bill_type: 'bill',
      supplier_id: supplierId ? Number(supplierId) : undefined,
      supplier_name: supplierName.trim(),
      supplier_invoice_no: supplierInvoiceNo.trim(),
      cost_center_id: costCenterId ? Number(costCenterId) : undefined,
      payment_term_id: paymentTermId ? Number(paymentTermId) : undefined,
      bill_date: billDate,
      due_date: dueDate,
      currency: currency.toUpperCase(),
      exchange_rate: currency.toUpperCase() === 'CNY' ? 1 : Number(exchangeRate) || 1,
      discount_amount: Number(discountAmount) || 0,
      on_hold: onHold,
      hold_reason: onHold ? holdReason.trim() : '',
      notes: notes.trim(),
      custom_fields: customFields,
      items: validItems,
    }

    setSaving(true)
    try {
      const res = editingId
        ? await financeApi.updateAPBill(editingId, payload)
        : await financeApi.createAPBill(payload)
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '保存应付账单失败', 'error')
        return
      }
      onToast(editingId ? '应付账单已更新' : `已创建应付账单 ${res.data.bill_no}`)
      setFormOpen(false)
      await loadList()
      setSelectedId(res.data.id)
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitBill = async (id: number) => {
    if (!canWrite || acting) return
    setActing(true)
    try {
      const res = await financeApi.submitAPBill(id)
      if (res.code !== 0) {
        onToast(res.message || '提交应付账单失败', 'error')
        return
      }
      const warnCount = res.data?.budget_warnings?.length || 0
      onToast(
        warnCount > 0
          ? `应付账单已提交过账（触发 ${warnCount} 条预算预警，请在详情查看）`
          : '应付账单已正式提交并生成总账凭证',
      )
      await loadList()
      if (selectedId === id) await loadDetail(id)
      onChanged()
    } finally {
      setActing(false)
    }
  }

  const handleCancelBill = async (id: number) => {
    if (!access.can_cancel || readOnly || acting) return
    if (!window.confirm('确认取消该应付账单？已过账总账凭证将自动红字冲销。')) return
    setActing(true)
    try {
      const res = await financeApi.cancelAPBill(id, '前端手动取消')
      if (res.code !== 0) {
        onToast(res.message || '取消应付账单失败', 'error')
        return
      }
      onToast('应付账单已取消')
      await loadList()
      if (selectedId === id) await loadDetail(id)
      onChanged()
    } finally {
      setActing(false)
    }
  }

  const handleConfirmHoldToggle = async () => {
    if (!holdModalBill || !canWrite || holding) return
    const nextHold = !holdModalBill.on_hold
    setHolding(true)
    try {
      const res = await financeApi.holdAPBill(holdModalBill.id, {
        on_hold: nextHold,
        hold_reason: nextHold ? holdModalReason.trim() || '财务暂扣待复核' : '',
      })
      if (res.code !== 0) {
        onToast(res.message || '更新暂扣付款状态失败', 'error')
        return
      }
      onToast(nextHold ? '已开启暂扣付款，出纳付款时将自动阻断' : '已解除暂扣付款状态')
      setHoldModalBill(null)
      await loadList()
      if (selectedId === holdModalBill.id) await loadDetail(holdModalBill.id)
      onChanged()
    } finally {
      setHolding(false)
    }
  }

  const handleOpenSyncModal = () => {
    setSyncOrderId(null)
    setOrderSearch('')
    setSyncSupplierFilter('')
    const today = todayISO()
    setSyncBillDate(today)
    setSyncDueDate(addDaysISO(today, 30))
    setSyncIncludeFreight(true)
    setSyncAutoSubmit(false)
    setSyncModalOpen(true)
    void loadTradeOrders('')
  }

  const handleSyncFromOrder = async () => {
    if (!syncOrderId || syncingOrder || !canWrite) return
    setSyncingOrder(true)
    try {
      const res = await financeApi.syncAPFromTradeOrder(syncOrderId, {
        supplier_name: syncSupplierFilter.trim() || undefined,
        bill_date: syncBillDate,
        due_date: syncDueDate,
        include_freight: syncIncludeFreight,
        auto_submit: syncAutoSubmit,
      })
      if (res.code !== 0 || !res.data) {
        onToast(res.message || '从外贸订单生成应付账单失败', 'error')
        return
      }
      const createdList = res.data.bills?.length ? res.data.bills : res.data.bill ? [res.data.bill] : []
      onToast(`已从外贸订单按供应商生成 ${createdList.length} 张应付账单`)
      setSyncModalOpen(false)
      await loadList()
      if (createdList[0]) setSelectedId(createdList[0].id)
      onChanged()
    } finally {
      setSyncingOrder(false)
    }
  }

  // Strict RBAC guard: never render AP UI to unauthorized roles
  if (!access.can_view_ap) {
    return (
      <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-6 text-center text-xs text-amber-900">
        当前岗位无权查看供应商应付账单及采购成本信息。
      </div>
    )
  }

  const currentIdx = selectedId ? bills.findIndex((b) => b.id === selectedId) : -1
  const totalPages = Math.max(1, Math.ceil(total / 20))

  const printableDoc: PrintableDocumentData | null = detail
    ? {
        doctype: 'ap_bill',
        docTitle: '供应商应付账单',
        docNo: detail.bill_no,
        docDate: formatDateShort(detail.bill_date),
        dueDate: formatDateShort(detail.due_date),
        statusLabel: FINANCE_STATUS_LABELS[detail.status] || detail.status,
        currency: detail.currency,
        partyLabel: '供应商',
        partyName: detail.supplier_name,
        metaFields: [
          ...(detail.supplier_invoice_no ? [{ label: '供应商发票号', value: detail.supplier_invoice_no }] : []),
          ...(detail.trade_order_no ? [{ label: '关联外贸单', value: detail.trade_order_no }] : []),
          ...(detail.on_hold ? [{ label: '付款状态', value: `已暂扣（${detail.hold_reason || '待复核'}）` }] : []),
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
      }
    : null

  return (
    <div className="space-y-3.5">
      {/* Toolbar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {AP_STATUS_FILTERS.map((st) => (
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
        </div>

        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenSyncModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-3 text-xs font-semibold text-[#224264] transition hover:bg-[#2F567E]/12"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#2F567E]" />
              从外贸订单一键生成应付
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white transition hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建应付账单
            </button>
          </div>
        )}
      </div>

      {/* Table & Cards */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载供应商应付台账...
          </div>
        ) : bills.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
            <FileSpreadsheet className="h-9 w-9 text-slate-300" />
            <p className="mt-2.5 text-sm font-medium text-slate-700">暂无供应商应付账单</p>
            <p className="mt-1 text-xs text-slate-400">
              可登记供应商采购/货代运费应付账单，或从外贸订单一键按供应商拆分生成应付台账。
            </p>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-2.5">应付单号</th>
                    <th className="px-3 py-2.5">供应商 / 发票号</th>
                    <th className="px-3 py-2.5">账单 / 到期日</th>
                    <th className="px-3 py-2.5 text-right">应付总额</th>
                    <th className="px-3 py-2.5">已付进度</th>
                    <th className="px-3 py-2.5 text-right">未付余额</th>
                    <th className="px-3 py-2.5">暂扣付款</th>
                    <th className="px-3 py-2.5">状态</th>
                    <th className="px-4 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bills.map((bill) => {
                    const paidPct = Math.min(
                      100,
                      Math.max(0, Math.round(((bill.paid_amount || 0) / Math.max(0.01, bill.total_amount)) * 100)),
                    )
                    return (
                      <tr
                        key={bill.id}
                        onClick={() => {
                          setSelectedId(bill.id)
                          setDetailTab('info')
                        }}
                        className="cursor-pointer transition hover:bg-slate-50/90"
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-[#2F567E]">{bill.bill_no}</div>
                          {bill.trade_order_no && (
                            <span className="mt-0.5 inline-block rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
                              {bill.trade_order_no}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="max-w-[200px] truncate font-medium text-slate-900">
                            {bill.supplier_name || '-'}
                          </div>
                          {bill.supplier_invoice_no && (
                            <div className="font-mono text-[11px] text-slate-400">
                              票号 {bill.supplier_invoice_no}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums text-slate-600">
                          <div>{formatDateShort(bill.bill_date)}</div>
                          <div
                            className={`text-[11px] ${
                              bill.status === 'overdue' ? 'font-semibold text-rose-600' : 'text-slate-400'
                            }`}
                          >
                            止 {formatDateShort(bill.due_date)}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                          <div>{formatMoney(bill.total_amount, bill.currency)}</div>
                          {bill.currency !== 'CNY' && (
                            <div className="text-[10px] font-normal text-slate-400">
                              ≈ {formatMoney(bill.base_total_amount, 'CNY')}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="w-24">
                            <div className="flex justify-between text-[10px] tabular-nums text-slate-500">
                              <span>{paidPct}%</span>
                              <span>{formatMoney(bill.paid_amount, bill.currency)}</span>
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
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(bill.outstanding_amount, bill.currency)}
                        </td>
                        <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            disabled={!canWrite || bill.status === 'paid' || bill.status === 'cancelled'}
                            onClick={() => {
                              setHoldModalBill(bill)
                              setHoldModalReason(bill.hold_reason || '')
                            }}
                            title={bill.on_hold ? `已暂扣：${bill.hold_reason || '点击解除'}` : '点击开启暂扣付款'}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
                              bill.on_hold
                                ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                            }`}
                          >
                            {bill.on_hold ? (
                              <>
                                <Lock className="h-3 w-3" />
                                已暂扣
                              </>
                            ) : (
                              <>
                                <Unlock className="h-3 w-3" />
                                正常
                              </>
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <DocumentStatusBadge
                            docStatus={financeStatusBadgeStatus(bill.status)}
                            customLabel={FINANCE_STATUS_LABELS[bill.status] || bill.status}
                          />
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            {bill.status === 'draft' && canWrite && (
                              <button
                                type="button"
                                onClick={() => void handleSubmitBill(bill.id)}
                                className="rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                              >
                                提交
                              </button>
                            )}
                            {!bill.on_hold &&
                              bill.outstanding_amount > 0 &&
                              ['unpaid', 'partial', 'overdue'].includes(bill.status) &&
                              access.can_manage_payments &&
                              !readOnly && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onStartQuickPayment({
                                      paymentType: 'pay',
                                      partyType: 'supplier',
                                      partyId: bill.supplier_id,
                                      partyName: bill.supplier_name,
                                      currency: bill.currency,
                                      exchangeRate: bill.exchange_rate,
                                      voucherType: 'ap_bill',
                                      voucherId: bill.id,
                                      voucherNo: bill.bill_no,
                                      outstandingAmount: bill.outstanding_amount,
                                    })
                                  }
                                  className="rounded-md bg-[#2F567E]/10 px-2 py-1 text-[11px] font-semibold text-[#2F567E] hover:bg-[#2F567E]/20"
                                >
                                  付款
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(bill.id)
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

            {/* Mobile Cards */}
            <div className="divide-y divide-slate-100 md:hidden">
              {bills.map((bill) => (
                <div
                  key={bill.id}
                  onClick={() => {
                    setSelectedId(bill.id)
                    setDetailTab('info')
                  }}
                  className="space-y-2 p-3.5 active:bg-slate-50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#2F567E]">{bill.bill_no}</span>
                        {bill.on_hold && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            <Lock className="h-2.5 w-2.5" />
                            暂扣
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                        {bill.supplier_name || '-'}
                      </div>
                    </div>
                    <DocumentStatusBadge
                      docStatus={financeStatusBadgeStatus(bill.status)}
                      customLabel={FINANCE_STATUS_LABELS[bill.status] || bill.status}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs">
                    <div>
                      <span className="text-[11px] text-slate-400">应付总额</span>
                      <div className="font-mono font-bold tabular-nums text-slate-900">
                        {formatMoney(bill.total_amount, bill.currency)}
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-[11px] text-slate-400">未付余额</span>
                      <div className="font-mono font-bold tabular-nums text-slate-900">
                        {formatMoney(bill.outstanding_amount, bill.currency)}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">
                <span className="tabular-nums">共 {total} 条应付账单</span>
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

      {/* AP Detail Drawer */}
      <FinanceDrawer
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.bill_no || '加载中...'}
        subtitle={
          detail
            ? `${detail.supplier_name || '-'} · 账单日 ${formatDateShort(detail.bill_date)} · 到期 ${formatDateShort(detail.due_date)}`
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
        hasNext={currentIdx >= 0 && currentIdx < bills.length - 1}
        onPrev={() => {
          if (currentIdx > 0) setSelectedId(bills[currentIdx - 1].id)
        }}
        onNext={() => {
          if (currentIdx >= 0 && currentIdx < bills.length - 1) setSelectedId(bills[currentIdx + 1].id)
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
                    onClick={() => void handleSubmitBill(detail.id)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    提交过账
                  </button>
                </>
              )}
              {canWrite && !['paid', 'cancelled'].includes(detail.status) && (
                <button
                  type="button"
                  onClick={() => {
                    setHoldModalBill(detail)
                    setHoldModalReason(detail.hold_reason || '')
                  }}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold ${
                    detail.on_hold
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {detail.on_hold ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                  {detail.on_hold ? '解除暂扣' : '暂扣付款'}
                </button>
              )}
              {!detail.on_hold &&
                detail.outstanding_amount > 0 &&
                ['unpaid', 'partial', 'overdue'].includes(detail.status) &&
                access.can_manage_payments &&
                !readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      onStartQuickPayment({
                        paymentType: 'pay',
                        partyType: 'supplier',
                        partyId: detail.supplier_id,
                        partyName: detail.supplier_name,
                        currency: detail.currency,
                        exchangeRate: detail.exchange_rate,
                        voucherType: 'ap_bill',
                        voucherId: detail.id,
                        voucherNo: detail.bill_no,
                        outstandingAmount: detail.outstanding_amount,
                      })
                      setSelectedId(null)
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                    立即付款核销
                  </button>
                )}
              {['unpaid', 'overdue', 'on_hold'].includes(detail.status) &&
                detail.paid_amount === 0 &&
                access.can_cancel &&
                !readOnly && (
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => void handleCancelBill(detail.id)}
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
            正在加载应付账单详情...
          </div>
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={detail.status}
              message={
                detail.on_hold
                  ? `该账单当前处于「暂扣付款」状态（原因：${detail.hold_reason || '待复核'}），解除暂扣前无法执行打款核销。`
                  : undefined
              }
            />

            {detail.budget_warnings && detail.budget_warnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  预算执行预警提醒
                </div>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {detail.budget_warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/80 bg-white p-1">
              {(
                [
                  ['info', '账单明细'],
                  ['links', '关联单据'],
                  ['timeline', '操作记录'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDetailTab(id)}
                  className={`h-8 rounded-lg px-3 text-xs font-medium transition ${
                    detailTab === id ? 'bg-[#2F567E] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {detailTab === 'info' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <div className="text-[11px] text-slate-400">应付总额</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                      {formatMoney(detail.total_amount, detail.currency)}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      ≈ {formatMoney(detail.base_total_amount, 'CNY')}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <div className="text-[11px] text-slate-400">已付款金额</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-700">
                      {formatMoney(detail.paid_amount, detail.currency)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200/80 bg-white p-3">
                    <div className="text-[11px] text-slate-400">未付余额</div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-rose-600">
                      {formatMoney(detail.outstanding_amount, detail.currency)}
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
                      ) : (
                        '手工登记'
                      )}
                    </div>
                    {detail.supplier_invoice_no && (
                      <div className="truncate font-mono text-[11px] text-slate-400">
                        票号 {detail.supplier_invoice_no}
                      </div>
                    )}
                  </div>
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                    应付费用与采购明细（{detail.items?.length || 0} 行）
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                          <th className="px-3 py-2 text-left">品名 / 费用项</th>
                          <th className="px-3 py-2 text-left">成本/费用科目</th>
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
                              {item.expense_account_code
                                ? `${item.expense_account_code} ${item.expense_account_name || ''}`
                                : '6401 主营业务成本'}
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
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums">
                              {formatMoney(item.line_amount, detail.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <CustomFieldsSection doctype="ap_bill" value={detail.custom_fields || {}} readOnly />
              </div>
            )}

            {detailTab === 'links' && (
              <DocumentConnectionsBar
                doctype="ap_bill"
                docId={detail.id}
                docNo={detail.bill_no}
                targets={[
                  { doctype: 'trade_order', label: '外贸订单', module_key: 'trade', disableCreate: true },
                  { doctype: 'purchase_order', label: '采购订单 (PO)', module_key: 'procurement', disableCreate: true },
                  {
                    doctype: 'payment',
                    label: '收付款核销单',
                    module_key: 'finance',
                    onCreate:
                      !detail.on_hold &&
                      detail.outstanding_amount > 0 &&
                      access.can_manage_payments &&
                      !readOnly
                        ? () => {
                            onStartQuickPayment({
                              paymentType: 'pay',
                              partyType: 'supplier',
                              partyId: detail.supplier_id,
                              partyName: detail.supplier_name,
                              currency: detail.currency,
                              exchangeRate: detail.exchange_rate,
                              voucherType: 'ap_bill',
                              voucherId: detail.id,
                              voucherNo: detail.bill_no,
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

            {detailTab === 'timeline' && <DocumentTimeline doctype="ap_bill" docId={detail.id} />}
          </div>
        )}
      </FinanceDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="finance"
      />

      {/* Create / Edit AP Bill Modal */}
      <FinanceModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingId ? '编辑应付账单' : '新建供应商应付账单'}
        subtitle="登记供应商采购货款、货代物流费或其他经营服务商应付款"
        maxWidthClass="max-w-4xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveBill()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {editingId ? '保存修改' : '保存应付账单'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">关联供应商</label>
              <select
                value={supplierId}
                onChange={(e) => {
                  setSupplierId(e.target.value)
                  const found = suppliers.find((s) => String(s.id) === e.target.value)
                  if (found) setSupplierName(found.company_name || found.name)
                }}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
              >
                <option value="">手工填写 / 货代服务商</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.company_name || s.name} ({s.supplier_code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                供应商名称 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="供应商/货代/服务商名称"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">供应商发票号</label>
              <input
                type="text"
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                placeholder="对账单号或税票号（选填）"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">账单日期</label>
              <input
                type="date"
                value={billDate}
                onChange={(e) => setBillDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">付款到期日</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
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
              <label className="mb-1 block text-xs font-medium text-slate-700">记账汇率（折 CNY）</label>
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
              <label className="mb-1 block text-xs font-medium text-slate-700">整单折扣</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">应付明细行</span>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, makeEmptyApLine(defaultExpenseAccountId)])}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                新增一行
              </button>
            </div>

            {lines.map((line, idx) => (
              <div
                key={line.key}
                className="grid gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5 sm:grid-cols-12"
              >
                <div className="sm:col-span-3">
                  <label className="mb-0.5 block text-[10px] text-slate-400">品名/费用项 *</label>
                  <input
                    type="text"
                    value={line.item_name}
                    onChange={(e) =>
                      setLines((prev) =>
                        prev.map((l, i) => (i === idx ? { ...l, item_name: e.target.value } : l)),
                      )
                    }
                    placeholder="商品或物流/服务项目"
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
                      value={line.qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, qty: Number(e.target.value) } : l)),
                        )
                      }
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs tabular-nums"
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
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[10px] text-slate-400">税率%</label>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={line.tax_rate}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, tax_rate: Number(e.target.value) } : l)),
                        )
                      }
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>
                <div className="flex items-end gap-2 sm:col-span-3">
                  <div className="min-w-0 flex-1">
                    <label className="mb-0.5 block text-[10px] text-slate-400">借方成本/费用科目</label>
                    <select
                      value={line.expense_account_id ?? ''}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? { ...l, expense_account_id: e.target.value ? Number(e.target.value) : null }
                              : l,
                          ),
                        )
                      }
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-1.5 text-[11px]"
                    >
                      {expenseAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} {acc.name}
                        </option>
                      ))}
                    </select>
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
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-amber-200/80 bg-amber-50/50 p-3 text-xs">
            <label className="flex items-center gap-2 font-medium text-amber-900">
              <input
                type="checkbox"
                checked={onHold}
                onChange={(e) => setOnHold(e.target.checked)}
                className="h-4 w-4 accent-amber-600"
              />
              建单时暂扣付款（on_hold）
            </label>
            {onHold && (
              <input
                type="text"
                value={holdReason}
                onChange={(e) => setHoldReason(e.target.value)}
                placeholder="输入暂扣原因（如质检待确认、对账差异）"
                className="h-8 flex-1 rounded-lg border border-amber-200 bg-white px-2.5 text-xs outline-none"
              />
            )}
          </div>

          <CustomFieldsSection doctype="ap_bill" value={customFields} onChange={setCustomFields} />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2F567E]/20 bg-[#2F567E]/[0.04] px-4 py-3 text-xs">
            <span className="text-slate-600 tabular-nums">
              小计 {formatMoney(formTotals.subtotal, currency)} · 税额 {formatMoney(formTotals.tax, currency)} · 折 CNY{' '}
              {formatMoney(formTotals.baseTotal, 'CNY')}
            </span>
            <span className="font-mono text-sm font-bold tabular-nums text-[#2F567E]">
              应付合计：{formatMoney(formTotals.totalAmt, currency)}
            </span>
          </div>
        </div>
      </FinanceModal>

      {/* Hold Payment Toggle Modal */}
      <FinanceModal
        open={Boolean(holdModalBill)}
        onClose={() => setHoldModalBill(null)}
        title={holdModalBill?.on_hold ? '解除暂扣付款' : '暂扣供应商付款 (On Hold)'}
        subtitle={`单号 ${holdModalBill?.bill_no || ''} · ${holdModalBill?.supplier_name || ''}`}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setHoldModalBill(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={holding}
              onClick={() => void handleConfirmHoldToggle()}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold text-white disabled:opacity-50 ${
                holdModalBill?.on_hold ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              {holding && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {holdModalBill?.on_hold ? '确认解除暂扣' : '确认暂扣付款'}
            </button>
          </>
        }
      >
        {holdModalBill?.on_hold ? (
          <p className="text-xs leading-6 text-slate-600">
            解除暂扣后，该账单将恢复为正常待付款状态，财务人员可继续对其发起付款核销。
          </p>
        ) : (
          <div className="space-y-2">
            <p className="text-xs leading-5 text-slate-600">
              开启暂扣后，系统将拦截针对该应付账单的付款核销，直至质检或对账争议处理完成。
            </p>
            <label className="block text-xs font-medium text-slate-700">暂扣原因</label>
            <textarea
              rows={3}
              value={holdModalReason}
              onChange={(e) => setHoldModalReason(e.target.value)}
              placeholder="例如：部分到货存在不良品待工厂补发 / 供应商报价与实际入库数量不符"
              className="w-full rounded-lg border border-slate-200 p-2.5 text-xs outline-none focus:border-[#2F567E]"
            />
          </div>
        )}
      </FinanceModal>

      {/* Sync AP from Trade Order Modal */}
      <FinanceModal
        open={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
        title="从外贸订单一键生成应付账单"
        subtitle="按外贸订单的采购明细自动按供应商分组生成应付账单，可选纳入货代运费"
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
              一键生成应付账单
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
                placeholder="搜索外贸单号或标题..."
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

          <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
            {loadingOrders ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载外贸订单...
              </div>
            ) : tradeOrders.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">暂无可选外贸订单</div>
            ) : (
              tradeOrders.slice(0, 30).map((ord) => (
                <button
                  key={ord.id}
                  type="button"
                  onClick={() => setSyncOrderId(ord.id)}
                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition ${
                    syncOrderId === ord.id ? 'bg-[#2F567E]/10 text-[#224264]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-[#2F567E]">{ord.order_no}</span>
                    <span className="ml-2 text-slate-600">{ord.title || '外贸采购订单'}</span>
                  </div>
                  <span className="shrink-0 text-[11px] text-slate-400">{ord.stage}</span>
                </button>
              ))
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">账单日期</label>
              <input
                type="date"
                value={syncBillDate}
                onChange={(e) => setSyncBillDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">付款到期日</label>
              <input
                type="date"
                value={syncDueDate}
                onChange={(e) => setSyncDueDate(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                指定单个供应商名称（选填，留空则按单内全部供应商分别生成）
              </label>
              <input
                type="text"
                value={syncSupplierFilter}
                onChange={(e) => setSyncSupplierFilter(e.target.value)}
                placeholder="留空默认全部供应商"
                className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
              />
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={syncIncludeFreight}
                onChange={(e) => setSyncIncludeFreight(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              同时纳入订单国内运费 / 国际货代物流费账单
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={syncAutoSubmit}
                onChange={(e) => setSyncAutoSubmit(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              生成后自动提交过账入应付台账
            </label>
          </div>
        </div>
      </FinanceModal>
    </div>
  )
}

export default ApBillsTab
