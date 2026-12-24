'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Award,
  Ban,
  Check,
  CheckCircle2,
  Clock3,
  Edit3,
  FileSpreadsheet,
  Loader2,
  Plus,
  Scale,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
} from '@/components/platform'
import {
  buyingApi,
  type LookupWarehouse,
  type LookupWmsItem,
} from '@/lib/erp/crmBuyingApi'
import type {
  ErpMaterialRequest,
  ErpRfq,
  ErpRfqComparisonMatrix,
  ErpRfqInput,
  ErpRfqItemIn,
  ErpRfqQuoteInput,
  ErpRfqStatus,
  ErpSupplierGovernance,
} from '@/types/erpCrmBuying'
import {
  DialogModal,
  INPUT_CLS,
  PaginationBar,
  RFQ_STATUS_MAP,
  ScorecardGradeBadge,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  formatDate,
  formatMoney,
  toDateInput,
  type ToastNotice,
} from './buyingShared'

interface BuyingRfqsSectionProps {
  search: string
  suppliers: ErpSupplierGovernance[]
  warehouses: LookupWarehouse[]
  wmsItems: LookupWmsItem[]
  canCreate: boolean
  canWrite: boolean
  canSubmit: boolean
  canDelete: boolean
  readOnly: boolean
  openCreateSignal: number
  prefillFromMr?: ErpMaterialRequest | null
  onClearPrefillMr?: () => void
  openRfqId?: number | null
  onClearOpenRfqId?: () => void
  onJumpToPo?: (poId: number) => void
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
}

interface RfqLineDraft {
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  unit: string
  material_request_item_id?: number | null
  trade_order_id?: number | null
  trade_order_item_id?: number | null
  notes: string
}

interface QuoteCellDraft {
  unit_price: string
  currency: string
  exchange_rate_cny: string
  moq: string
  lead_time_days: string
  valid_until: string
  supplier_part_no: string
  notes: string
}

function emptyRfqLine(): RfqLineDraft {
  return {
    item_id: null,
    sku: '',
    product_name: '',
    specification: '',
    qty: 1,
    unit: '件',
    notes: '',
  }
}

export function BuyingRfqsSection({
  search,
  suppliers,
  warehouses,
  wmsItems,
  canCreate,
  canWrite,
  canSubmit,
  canDelete,
  readOnly,
  openCreateSignal,
  prefillFromMr,
  onClearPrefillMr,
  openRfqId,
  onClearOpenRfqId,
  onJumpToPo,
  onChanged,
  onToast,
}: BuyingRfqsSectionProps) {
  const [list, setList] = useState<ErpRfq[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')

  // Detail & Comparison Workbench Drawer
  const [selectedRfq, setSelectedRfq] = useState<ErpRfq | null>(null)
  const [comparison, setComparison] = useState<ErpRfqComparisonMatrix | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'matrix' | 'quotes' | 'details' | 'timeline'>('matrix')
  const [selectedWinnerQuotes, setSelectedWinnerQuotes] = useState<Record<number, number>>({})
  const [submittingRfq, setSubmittingRfq] = useState(false)

  // Quote Entry State
  const [quoteSupplierId, setQuoteSupplierId] = useState<string>('')
  const [quoteDrafts, setQuoteDrafts] = useState<Record<number, QuoteCellDraft>>({})
  const [savingQuotes, setSavingQuotes] = useState(false)

  // Award Modal
  const [awardModalOpen, setAwardModalOpen] = useState(false)
  const [awardCreatePo, setAwardCreatePo] = useState(true)
  const [awardAutoSubmitPo, setAwardAutoSubmitPo] = useState(false)
  const [awardSyncTradeQuotes, setAwardSyncTradeQuotes] = useState(false)
  const [awardWarehouseId, setAwardWarehouseId] = useState('')
  const [awardNotes, setAwardNotes] = useState('')
  const [awarding, setAwarding] = useState(false)

  // Create / Edit RFQ Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingRfq, setEditingRfq] = useState<ErpRfq | null>(null)
  const [title, setTitle] = useState('')
  const [mrId, setMrId] = useState<number | null>(null)
  const [currency, setCurrency] = useState('CNY')
  const [deadline, setDeadline] = useState(addDaysISODate(5))
  const [messageForSupplier, setMessageForSupplier] = useState('')
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [selectedSupplierIds, setSelectedSupplierIds] = useState<number[]>([])
  const [lines, setLines] = useState<RfqLineDraft[]>([emptyRfqLine()])
  const [saving, setSaving] = useState(false)

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await buyingApi.listRfqs({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setList(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      } else {
        onToast({ tone: 'error', message: res.message || '加载询比价单列表失败' })
      }
    } finally {
      setLoading(false)
    }
  }, [onToast, page, search, statusFilter])

  useEffect(() => {
    setPage(1)
  }, [search, statusFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const hydrateQuoteDrafts = useCallback((rfq: ErpRfq, supplierId: number) => {
    const next: Record<number, QuoteCellDraft> = {}
    for (const item of rfq.items || []) {
      const existing = (rfq.quotes || []).find(
        (q) => q.rfq_item_id === item.id && q.supplier_id === supplierId,
      )
      next[item.id] = {
        unit_price: existing ? String(existing.unit_price) : '',
        currency: existing?.currency || rfq.currency || 'CNY',
        exchange_rate_cny: String(existing?.exchange_rate_cny || (rfq.currency === 'USD' ? 7.2 : 1)),
        moq: String(existing?.moq || item.qty || 1),
        lead_time_days: String(existing?.lead_time_days ?? 7),
        valid_until: toDateInput(existing?.valid_until) || addDaysISODate(30),
        supplier_part_no: existing?.supplier_part_no || '',
        notes: existing?.notes || '',
      }
    }
    setQuoteDrafts(next)
  }, [])

  const openRfqDetail = useCallback(
    async (id: number, targetTab?: 'matrix' | 'quotes' | 'details' | 'timeline') => {
      setDetailLoading(true)
      try {
        const [rfqRes, cmpRes] = await Promise.all([
          buyingApi.getRfq(id),
          buyingApi.getRfqComparison(id),
        ])
        if (rfqRes.code === 0 && rfqRes.data) {
          const rfq = rfqRes.data
          setSelectedRfq(rfq)
          const firstSup = rfq.suppliers?.[0]?.supplier_id
          if (firstSup) {
            setQuoteSupplierId(String(firstSup))
            hydrateQuoteDrafts(rfq, firstSup)
          }
          if (cmpRes.code === 0 && cmpRes.data) {
            setComparison(cmpRes.data)
            // Pre-select existing winners or lowest-price bids
            const winners: Record<number, number> = {}
            for (const row of cmpRes.data.rows || []) {
              const won = row.bids.find((b) => b.is_winner)
              if (won) winners[row.rfq_item_id] = won.quote_id
              else if (row.lowest_quote_id) winners[row.rfq_item_id] = row.lowest_quote_id
            }
            setSelectedWinnerQuotes(winners)
          }
          setDrawerTab(
            targetTab ||
              (rfq.quotes && rfq.quotes.length > 0 ? 'matrix' : 'quotes'),
          )
        } else {
          onToast({ tone: 'error', message: rfqRes.message || '加载询比价单失败' })
        }
      } finally {
        setDetailLoading(false)
      }
    },
    [hydrateQuoteDrafts, onToast],
  )

  useEffect(() => {
    if (openRfqId && openRfqId > 0) {
      void openRfqDetail(openRfqId)
      onClearOpenRfqId?.()
    }
  }, [openRfqId, openRfqDetail, onClearOpenRfqId])

  const openCreateModal = useCallback(
    (fromMr?: ErpMaterialRequest | null) => {
      setEditingRfq(null)
      setMrId(fromMr?.id ?? null)
      setTitle(fromMr ? `请购单 ${fromMr.mr_no} 多家询比价` : '')
      setCurrency('CNY')
      setDeadline(addDaysISODate(5))
      setMessageForSupplier('请按明细提供含税单价、最小起订量 (MOQ) 及最快交期，谢谢！')
      setNotes(fromMr?.notes || '')
      setCustomFields({})
      setSelectedSupplierIds([])
      setLines(
        fromMr?.items && fromMr.items.length > 0
          ? fromMr.items.map((it) => ({
              item_id: it.item_id ?? null,
              sku: it.sku || '',
              product_name: it.product_name,
              specification: it.specification || '',
              qty: Math.max(0.01, it.qty - (it.ordered_qty || 0)),
              unit: it.unit || '件',
              material_request_item_id: it.id,
              trade_order_id: it.trade_order_id ?? null,
              trade_order_item_id: it.trade_order_item_id ?? null,
              notes: it.notes || '',
            }))
          : [emptyRfqLine()],
      )
      setEditorOpen(true)
    },
    [],
  )

  useEffect(() => {
    if (prefillFromMr && canCreate && !readOnly) {
      openCreateModal(prefillFromMr)
      onClearPrefillMr?.()
    }
  }, [prefillFromMr, canCreate, readOnly, openCreateModal, onClearPrefillMr])

  useEffect(() => {
    if (openCreateSignal > 0 && canCreate && !readOnly) {
      openCreateModal(null)
    }
  }, [openCreateSignal, canCreate, readOnly, openCreateModal])

  const openEditModal = (rfq: ErpRfq) => {
    setEditingRfq(rfq)
    setMrId(rfq.material_request_id ?? null)
    setTitle(rfq.title)
    setCurrency(rfq.currency || 'CNY')
    setDeadline(toDateInput(rfq.deadline) || addDaysISODate(5))
    setMessageForSupplier(rfq.message_for_supplier || '')
    setNotes(rfq.notes || '')
    setCustomFields(rfq.custom_fields || {})
    setSelectedSupplierIds((rfq.suppliers || []).map((s) => s.supplier_id))
    setLines(
      rfq.items && rfq.items.length > 0
        ? rfq.items.map((it) => ({
            item_id: it.item_id ?? null,
            sku: it.sku,
            product_name: it.product_name,
            specification: it.specification,
            qty: it.qty,
            unit: it.unit,
            material_request_item_id: it.material_request_item_id ?? null,
            trade_order_id: it.trade_order_id ?? null,
            trade_order_item_id: it.trade_order_item_id ?? null,
            notes: it.notes,
          }))
        : [emptyRfqLine()],
    )
    setEditorOpen(true)
  }

  const toggleSupplierSelection = (sup: ErpSupplierGovernance) => {
    if (sup.prevent_po || sup.is_on_hold) {
      onToast({
        tone: 'error',
        message: `供应商「${sup.name}」为 D 级禁采或冻结状态，禁止加入询比价名单`,
      })
      return
    }
    setSelectedSupplierIds((prev) =>
      prev.includes(sup.id) ? prev.filter((id) => id !== sup.id) : [...prev, sup.id],
    )
  }

  const handleSaveRfq = async () => {
    if (!title.trim()) {
      onToast({ tone: 'warning', message: '请填写询比价单标题' })
      return
    }
    if (selectedSupplierIds.length === 0) {
      onToast({ tone: 'warning', message: '请至少选择 1 家（建议 2 家以上）参与比价的供应商' })
      return
    }
    const validItems: ErpRfqItemIn[] = lines
      .filter((l) => l.product_name.trim() && Number(l.qty) > 0)
      .map((l) => ({
        item_id: l.item_id ?? null,
        sku: l.sku.trim(),
        product_name: l.product_name.trim(),
        specification: l.specification.trim(),
        qty: Number(l.qty),
        unit: l.unit.trim() || '件',
        material_request_item_id: l.material_request_item_id ?? null,
        trade_order_id: l.trade_order_id ?? null,
        trade_order_item_id: l.trade_order_item_id ?? null,
        notes: l.notes.trim(),
      }))
    if (validItems.length === 0) {
      onToast({ tone: 'warning', message: '请至少填写一行有效的询价物料明细' })
      return
    }

    setSaving(true)
    try {
      const payload: ErpRfqInput = {
        title: title.trim(),
        material_request_id: mrId,
        currency,
        deadline: deadline || undefined,
        message_for_supplier: messageForSupplier.trim(),
        notes: notes.trim(),
        custom_fields: customFields,
        supplier_ids: selectedSupplierIds,
        items: validItems,
      }
      const res = editingRfq
        ? await buyingApi.updateRfq(editingRfq.id, payload)
        : await buyingApi.createRfq(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存询比价单失败' })
        return
      }
      setEditorOpen(false)
      const warnings = res.data?.warnings || []
      onToast({
        tone: warnings.length > 0 ? 'warning' : 'success',
        message:
          warnings.length > 0
            ? `询比价单已保存（预警提示：${warnings.join('；')}）`
            : editingRfq
              ? '询比价单已更新'
              : '询比价单已创建',
      })
      await loadList()
      onChanged()
      if (res.data) {
        void openRfqDetail(res.data.id, 'quotes')
      }
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitRfq = async (rfq: ErpRfq) => {
    if (readOnly || !canSubmit) return
    setSubmittingRfq(true)
    try {
      const res = await buyingApi.submitRfq(rfq.id)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '提交询比价单失败' })
        return
      }
      onToast({ tone: 'success', message: `询比价单 ${rfq.rfq_no} 已提交发询，现在可录入各家报价` })
      await openRfqDetail(rfq.id, 'quotes')
      await loadList()
      onChanged()
    } finally {
      setSubmittingRfq(false)
    }
  }

  const handleSaveSupplierQuotes = async () => {
    if (!selectedRfq || !quoteSupplierId || readOnly || !canWrite) return
    const supId = Number(quoteSupplierId)
    const quotes: ErpRfqQuoteInput[] = []
    for (const item of selectedRfq.items || []) {
      const cell = quoteDrafts[item.id]
      if (!cell || !cell.unit_price.trim()) continue
      const price = Number(cell.unit_price)
      if (!Number.isFinite(price) || price <= 0) continue
      quotes.push({
        supplier_id: supId,
        rfq_item_id: item.id,
        currency: cell.currency || selectedRfq.currency || 'CNY',
        unit_price: price,
        exchange_rate_cny: Number(cell.exchange_rate_cny) || (cell.currency === 'USD' ? 7.2 : 1),
        moq: Number(cell.moq) || 1,
        lead_time_days: Number(cell.lead_time_days) || 0,
        valid_until: cell.valid_until || undefined,
        supplier_part_no: cell.supplier_part_no.trim() || undefined,
        notes: cell.notes.trim() || undefined,
      })
    }
    if (quotes.length === 0) {
      onToast({ tone: 'warning', message: '请至少为一个物料行填写大于 0 的报价单价' })
      return
    }
    setSavingQuotes(true)
    try {
      const res = await buyingApi.recordRfqQuotes(selectedRfq.id, { quotes })
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '录入供应商报价失败' })
        return
      }
      onToast({ tone: 'success', message: `已保存 ${quotes.length} 条报价，比价矩阵已自动刷新` })
      await openRfqDetail(selectedRfq.id, 'matrix')
      await loadList()
      onChanged()
    } finally {
      setSavingQuotes(false)
    }
  }

  const selectAllLowestPrice = () => {
    if (!comparison) return
    const next: Record<number, number> = {}
    for (const row of comparison.rows || []) {
      if (row.lowest_quote_id) next[row.rfq_item_id] = row.lowest_quote_id
    }
    setSelectedWinnerQuotes(next)
  }

  const selectAllFastestLead = () => {
    if (!comparison) return
    const next: Record<number, number> = {}
    for (const row of comparison.rows || []) {
      if (row.fastest_quote_id) next[row.rfq_item_id] = row.fastest_quote_id
    }
    setSelectedWinnerQuotes(next)
  }

  const selectedQuoteIds = useMemo(
    () => Object.values(selectedWinnerQuotes).filter((id) => id > 0),
    [selectedWinnerQuotes],
  )

  const handleAward = async () => {
    if (!selectedRfq || selectedQuoteIds.length === 0 || readOnly || !canWrite) return
    setAwarding(true)
    try {
      const res = await buyingApi.awardRfq(selectedRfq.id, {
        quote_ids: selectedQuoteIds,
        create_purchase_orders: awardCreatePo,
        auto_submit_po: awardAutoSubmitPo,
        sync_to_trade_quotes: awardSyncTradeQuotes,
        target_warehouse_id: awardWarehouseId ? Number(awardWarehouseId) : null,
        notes: awardNotes.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast({ tone: 'error', message: res.message || '定标生成采购订单失败' })
        return
      }
      const pos = res.data.purchase_orders || []
      const warnings = res.data.warnings || []
      setAwardModalOpen(false)
      onToast({
        tone: warnings.length > 0 ? 'warning' : 'success',
        message:
          pos.length > 0
            ? `定标成功！已自动生成 ${pos.length} 张正式采购订单（${pos.map((p) => p.po_no).join('、')}）${warnings.length > 0 ? `；提示：${warnings.join('；')}` : ''}`
            : '定标完成！',
      })
      await openRfqDetail(selectedRfq.id, 'matrix')
      await loadList()
      onChanged()
      if (pos.length === 1 && onJumpToPo) {
        setSelectedRfq(null)
        onJumpToPo(pos[0].id)
      }
    } finally {
      setAwarding(false)
    }
  }

  const handleDeleteRfq = async (rfq: ErpRfq) => {
    if (readOnly || !canDelete) return
    if (!window.confirm(`确定删除询比价单 ${rfq.rfq_no} 吗？`)) return
    const res = await buyingApi.deleteRfq(rfq.id)
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '删除询比价单失败' })
      return
    }
    onToast({ tone: 'success', message: '询比价单已删除' })
    if (selectedRfq?.id === rfq.id) setSelectedRfq(null)
    await loadList()
    onChanged()
  }

  return (
    <div className="space-y-3">
      {/* Status Filter */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-white p-3">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
        >
          <option value="">全部询比价状态</option>
          {(Object.keys(RFQ_STATUS_MAP) as ErpRfqStatus[]).map((k) => (
            <option key={k} value={k}>
              {RFQ_STATUS_MAP[k].label}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-400">
          支持多家供应商同时询价、录入报价与交期、横向比价矩阵自动标绿最低价与最短交期，并一键中标生成正式 PO
        </span>
      </div>

      {/* RFQ List */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载询比价单列表...
          </div>
        ) : list.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <Scale className="mx-auto mb-2.5 h-8 w-8 text-slate-300" />
            <div className="text-sm font-semibold text-slate-700">暂无多供应商询比价单 (RFQ)</div>
            <p className="mt-1 text-xs text-slate-400">
              创建询比价单选择多家候选供应商，横向对比含税单价与交期后一键中标转采购订单
            </p>
            {canCreate && !readOnly && (
              <button
                type="button"
                onClick={() => openCreateModal(null)}
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                新建询比价单
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-3">询价单号 / 主题</th>
                    <th className="px-3 py-3">报价进度</th>
                    <th className="px-3 py-3">币种 / 截止日</th>
                    <th className="px-3 py-3">状态</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((rfq) => (
                    <tr key={rfq.id} className="transition hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => void openRfqDetail(rfq.id)}
                          className="group text-left"
                        >
                          <div className="font-mono text-xs font-bold text-[#2F567E] group-hover:underline">
                            {rfq.rfq_no}
                          </div>
                          <div className="mt-0.5 max-w-[280px] truncate text-sm font-semibold text-slate-900">
                            {rfq.title}
                          </div>
                        </button>
                      </td>
                      <td className="px-3 py-3 tabular-nums">
                        <span className="font-semibold text-slate-800">
                          已报价 {rfq.responded_count ?? 0} / {rfq.supplier_count ?? 0} 家
                        </span>
                        <div className="text-[11px] text-slate-400">
                          共 {rfq.item_count ?? 0} 项物料
                        </div>
                      </td>
                      <td className="px-3 py-3 tabular-nums text-slate-700">
                        <div className="font-medium">{rfq.currency}</div>
                        <div className="text-[11px] text-slate-400">
                          截止：{formatDate(rfq.deadline)}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <DocumentStatusBadge docStatus={rfq.doc_status} businessStatus={rfq.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openRfqDetail(rfq.id, 'matrix')}
                            className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566]"
                          >
                            <FileSpreadsheet className="h-3 w-3" />
                            比价矩阵 / 录价
                          </button>
                          {rfq.doc_status === 'draft' && canSubmit && !readOnly && (
                            <button
                              type="button"
                              onClick={() => void handleSubmitRfq(rfq)}
                              className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              提交发询
                            </button>
                          )}
                          {rfq.doc_status === 'draft' && canDelete && !readOnly && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteRfq(rfq)}
                              aria-label="删除询比价单"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-slate-100 lg:hidden">
              {list.map((rfq) => (
                <div key={rfq.id} className="space-y-2 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void openRfqDetail(rfq.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="font-mono text-xs font-bold text-[#2F567E]">{rfq.rfq_no}</div>
                      <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                        {rfq.title}
                      </div>
                    </button>
                    <DocumentStatusBadge docStatus={rfq.doc_status} businessStatus={rfq.status} />
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>
                      已报价 {rfq.responded_count ?? 0}/{rfq.supplier_count ?? 0} 家 · {rfq.item_count ?? 0} 项
                    </span>
                    <span>截止 {formatDate(rfq.deadline)}</span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void openRfqDetail(rfq.id, 'matrix')}
                      className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                    >
                      比价矩阵 / 录价
                    </button>
                    {rfq.doc_status === 'draft' && canSubmit && !readOnly && (
                      <button
                        type="button"
                        onClick={() => void handleSubmitRfq(rfq)}
                        className="inline-flex h-9 items-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                      >
                        提交
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <PaginationBar page={page} size={20} total={total} onPageChange={setPage} />
          </>
        )}
      </div>

      {/* RFQ Detail & Horizontal Comparison Matrix Drawer */}
      <SlideDrawer
        open={Boolean(selectedRfq)}
        onClose={() => setSelectedRfq(null)}
        title={selectedRfq ? `${selectedRfq.rfq_no} · ${selectedRfq.title}` : ''}
        subtitle={
          selectedRfq
            ? `基准币种：${selectedRfq.currency} · 报价截止：${formatDate(selectedRfq.deadline)} · 已邀供应商 ${selectedRfq.suppliers?.length || 0} 家`
            : ''
        }
        widthClass="max-w-5xl"
        headerBadge={
          selectedRfq && (
            <DocumentStatusBadge
              docStatus={selectedRfq.doc_status}
              businessStatus={selectedRfq.status}
              size="md"
            />
          )
        }
        headerActions={
          selectedRfq &&
          !readOnly && (
            <>
              {selectedRfq.doc_status === 'draft' && canSubmit && (
                <button
                  type="button"
                  disabled={submittingRfq}
                  onClick={() => void handleSubmitRfq(selectedRfq)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Send className="h-3.5 w-3.5" />
                  提交发起询价
                </button>
              )}
              {selectedRfq.doc_status === 'draft' && canWrite && (
                <button
                  type="button"
                  onClick={() => openEditModal(selectedRfq)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}
              {selectedRfq.doc_status === 'submitted' &&
                canWrite &&
                selectedQuoteIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAwardModalOpen(true)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
                  >
                    <Award className="h-3.5 w-3.5" />
                    中标并一键生成 PO ({selectedQuoteIds.length})
                  </button>
                )}
            </>
          )
        }
      >
        {detailLoading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载询比价矩阵...
          </div>
        ) : (
          selectedRfq && (
            <>
              <DocumentNextActionBanner
                docStatus={selectedRfq.doc_status}
                message={
                  selectedRfq.doc_status === 'draft'
                    ? '确认物料明细与候选供应商名单后，点击「提交发起询价」正式生效并录入各家报价。'
                    : undefined
                }
              />

              {selectedRfq.warnings && selectedRfq.warnings.length > 0 && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>{selectedRfq.warnings.join('；')}</div>
                </div>
              )}

              <DocumentConnectionsBar
                doctype="rfq"
                docId={selectedRfq.id}
                docNo={selectedRfq.rfq_no}
                targets={[
                  {
                    doctype: 'material_request',
                    label: '来源请购单',
                    module_key: 'procurement',
                    disableCreate: true,
                  },
                  {
                    doctype: 'purchase_order',
                    label: '已生成采购订单 (PO)',
                    module_key: 'procurement',
                    disableCreate: true,
                  },
                ]}
              />

              {/* Sub-tabs inside RFQ Drawer */}
              <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 pb-2">
                {(
                  [
                    ['matrix', '横向比价矩阵'],
                    ['quotes', '录入供应商报价'],
                    ['details', `询价明细与供应商 (${selectedRfq.suppliers?.length || 0})`],
                    ['timeline', '操作记录与评论'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDrawerTab(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      drawerTab === key
                        ? 'bg-[#2F567E] text-white'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* TAB 1: Horizontal Comparison Matrix */}
              {drawerTab === 'matrix' && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                        <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                        绿色高亮 = 折合人民币最低价
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-sky-700">
                        <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" />
                        蓝色徽章 = 最短交期
                      </span>
                    </div>
                    {canWrite && !readOnly && (comparison?.rows || []).some((r) => r.bids.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={selectAllLowestPrice}
                          className="h-7 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                        >
                          一键全选最低价
                        </button>
                        <button
                          type="button"
                          onClick={selectAllFastestLead}
                          className="h-7 rounded-md border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                        >
                          一键全选最短交期
                        </button>
                      </div>
                    )}
                  </div>

                  {!comparison ||
                  comparison.rows.every((row) => !row.bids || row.bids.length === 0) ? (
                    <div className="rounded-xl border border-slate-200/80 bg-white py-12 text-center">
                      <FileSpreadsheet className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                      <div className="text-sm font-semibold text-slate-700">
                        尚未录入供应商报价
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        请切换至「录入供应商报价」录入各家单价与交期，系统将自动生成横向比价矩阵
                      </p>
                      <button
                        type="button"
                        onClick={() => setDrawerTab('quotes')}
                        className="mt-3 inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white"
                      >
                        去录入各家报价
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Desktop Horizontal Matrix Table */}
                      <div className="hidden overflow-x-auto rounded-xl border border-slate-200/80 bg-white lg:block">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold text-slate-600">
                              <th className="min-w-[200px] px-3.5 py-3">询价物料 / 需求量</th>
                              {(selectedRfq.suppliers || []).map((sup) => (
                                <th key={sup.supplier_id} className="min-w-[200px] border-l border-slate-200/70 px-3 py-3">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <span className="truncate text-slate-900">
                                      {sup.supplier_name || `供应商 #${sup.supplier_id}`}
                                    </span>
                                    <ScorecardGradeBadge
                                      grade={sup.scorecard_grade}
                                      warnPO={sup.warn_po}
                                      preventPO={sup.prevent_po}
                                      compact
                                    />
                                  </div>
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {comparison.rows.map((row) => (
                              <tr key={row.rfq_item_id}>
                                <td className="px-3.5 py-3 align-top">
                                  <div className="font-semibold text-slate-900">
                                    {row.sku ? `[${row.sku}] ` : ''}
                                    {row.product_name}
                                  </div>
                                  <div className="mt-1 text-[11px] tabular-nums text-slate-500">
                                    需求量：
                                    <strong className="text-slate-800">
                                      {row.qty} {row.unit}
                                    </strong>
                                  </div>
                                  {row.lowest_price_cny > 0 && (
                                    <div className="mt-1 text-[10px] text-emerald-700 tabular-nums">
                                      最低折合 {formatMoney(row.lowest_price_cny, 'CNY')} · 最快{' '}
                                      {row.fastest_lead_days} 天
                                    </div>
                                  )}
                                </td>
                                {(selectedRfq.suppliers || []).map((sup) => {
                                  const bid = row.bids.find((b) => b.supplier_id === sup.supplier_id)
                                  if (!bid) {
                                    return (
                                      <td
                                        key={sup.supplier_id}
                                        className="border-l border-slate-100 px-3 py-3 text-center text-[11px] text-slate-300"
                                      >
                                        未报价
                                      </td>
                                    )
                                  }
                                  const picked = selectedWinnerQuotes[row.rfq_item_id] === bid.quote_id
                                  return (
                                    <td
                                      key={sup.supplier_id}
                                      className={`border-l border-slate-100 p-2.5 align-top transition ${
                                        bid.is_lowest_price
                                          ? 'bg-emerald-50/55'
                                          : picked
                                            ? 'bg-sky-50/50'
                                            : ''
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        disabled={readOnly || !canWrite}
                                        onClick={() =>
                                          setSelectedWinnerQuotes((prev) => ({
                                            ...prev,
                                            [row.rfq_item_id]:
                                              prev[row.rfq_item_id] === bid.quote_id
                                                ? 0
                                                : bid.quote_id,
                                          }))
                                        }
                                        className={`block w-full rounded-lg border p-2.5 text-left transition ${
                                          picked
                                            ? 'border-[#2F567E] bg-white ring-2 ring-[#2F567E]/25'
                                            : bid.is_lowest_price
                                              ? 'border-emerald-300/80 bg-white/80 hover:border-emerald-400'
                                              : 'border-slate-200/80 bg-white hover:border-slate-300'
                                        }`}
                                      >
                                        <div className="flex items-start justify-between gap-1">
                                          <div>
                                            <div className="font-mono text-sm font-bold tabular-nums text-slate-900">
                                              {formatMoney(bid.unit_price, bid.currency)}
                                            </div>
                                            {bid.currency !== 'CNY' && (
                                              <div className="text-[10px] tabular-nums text-slate-400">
                                                折合 {formatMoney(bid.unit_price_cny, 'CNY')}
                                              </div>
                                            )}
                                          </div>
                                          <span
                                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                              picked
                                                ? 'border-[#2F567E] bg-[#2F567E] text-white'
                                                : 'border-slate-300 bg-white text-transparent'
                                            }`}
                                          >
                                            <Check className="h-3 w-3" />
                                          </span>
                                        </div>

                                        <div className="mt-1.5 flex flex-wrap gap-1">
                                          {bid.is_lowest_price && (
                                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                              <Sparkles className="h-2.5 w-2.5" />
                                              最低价
                                            </span>
                                          )}
                                          {bid.is_fastest_lead_time && (
                                            <span className="inline-flex items-center gap-0.5 rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                              <Clock3 className="h-2.5 w-2.5" />
                                              最短交期
                                            </span>
                                          )}
                                          {!bid.is_lowest_price && bid.price_diff_percent > 0 && (
                                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-slate-500">
                                              +{bid.price_diff_percent.toFixed(1)}%
                                            </span>
                                          )}
                                          {bid.is_winner && (
                                            <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                                              已中标
                                            </span>
                                          )}
                                        </div>

                                        <div className="mt-2 space-y-0.5 text-[11px] tabular-nums text-slate-500">
                                          <div>交期：{bid.lead_time_days} 天 · MOQ {bid.moq}</div>
                                          <div className="font-mono text-slate-700">
                                            行小计：{formatMoney(bid.line_total_cny, 'CNY')}
                                          </div>
                                        </div>
                                      </button>
                                    </td>
                                  )
                                })}
                              </tr>
                            ))}
                          </tbody>
                          {/* Supplier Summary Footer */}
                          {comparison.supplier_summary && comparison.supplier_summary.length > 0 && (
                            <tfoot>
                              <tr className="border-t-2 border-slate-200 bg-slate-50/90 text-xs font-semibold">
                                <td className="px-3.5 py-3 text-slate-700">各供应商汇总对比</td>
                                {(selectedRfq.suppliers || []).map((sup) => {
                                  const sum = comparison.supplier_summary.find(
                                    (s) => s.supplier_id === sup.supplier_id,
                                  )
                                  return (
                                    <td
                                      key={sup.supplier_id}
                                      className="border-l border-slate-200/70 px-3 py-3 tabular-nums"
                                    >
                                      {sum ? (
                                        <div className="space-y-0.5">
                                          <div className="font-mono text-sm font-bold text-[#2F567E]">
                                            {formatMoney(sum.total_amount_cny, 'CNY')}
                                          </div>
                                          <div className="text-[11px] font-normal text-slate-500">
                                            已报 {sum.quoted_items}/{sum.total_items} 项 · 均交期{' '}
                                            {sum.avg_lead_days.toFixed(1)} 天 · 最低价 {sum.lowest_wins} 项
                                          </div>
                                        </div>
                                      ) : (
                                        <span className="text-slate-400">暂无报价</span>
                                      )}
                                    </td>
                                  )
                                })}
                              </tr>
                            </tfoot>
                          )}
                        </table>
                      </div>

                      {/* Mobile Per-Item Comparison Cards */}
                      <div className="space-y-3 lg:hidden">
                        {comparison.rows.map((row) => (
                          <div
                            key={row.rfq_item_id}
                            className="rounded-xl border border-slate-200/80 bg-white p-3.5 space-y-2.5"
                          >
                            <div>
                              <div className="text-sm font-semibold text-slate-900">
                                {row.sku ? `[${row.sku}] ` : ''}
                                {row.product_name}
                              </div>
                              <div className="text-xs text-slate-500">
                                需求量：{row.qty} {row.unit}
                              </div>
                            </div>
                            <div className="space-y-2">
                              {row.bids.map((bid) => {
                                const picked =
                                  selectedWinnerQuotes[row.rfq_item_id] === bid.quote_id
                                return (
                                  <button
                                    key={bid.quote_id}
                                    type="button"
                                    disabled={readOnly || !canWrite}
                                    onClick={() =>
                                      setSelectedWinnerQuotes((prev) => ({
                                        ...prev,
                                        [row.rfq_item_id]: bid.quote_id,
                                      }))
                                    }
                                    className={`block w-full rounded-lg border p-3 text-left text-xs ${
                                      picked
                                        ? 'border-[#2F567E] bg-[#2F567E]/5 ring-1 ring-[#2F567E]'
                                        : bid.is_lowest_price
                                          ? 'border-emerald-300 bg-emerald-50/50'
                                          : 'border-slate-200 bg-white'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-slate-900">
                                        {bid.supplier_name}
                                      </span>
                                      <span className="font-mono font-bold text-slate-900">
                                        {formatMoney(bid.unit_price, bid.currency)}
                                      </span>
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      {bid.is_lowest_price && (
                                        <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                          最低价
                                        </span>
                                      )}
                                      {bid.is_fastest_lead_time && (
                                        <span className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                          最短交期
                                        </span>
                                      )}
                                      <span className="text-[11px] text-slate-500">
                                        交期 {bid.lead_time_days} 天 · MOQ {bid.moq}
                                      </span>
                                    </div>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              )}

              {/* TAB 2: Record Supplier Quotes */}
              {drawerTab === 'quotes' && (
                <section className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-700">选择报价供应商：</span>
                      <select
                        value={quoteSupplierId}
                        onChange={(e) => {
                          setQuoteSupplierId(e.target.value)
                          const id = Number(e.target.value)
                          if (id > 0) hydrateQuoteDrafts(selectedRfq, id)
                        }}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 outline-none focus:border-[#2F567E]"
                      >
                        {(selectedRfq.suppliers || []).map((sup) => (
                          <option key={sup.supplier_id} value={sup.supplier_id}>
                            {sup.supplier_name || `供应商 #${sup.supplier_id}`}（
                            {sup.quote_status === 'received' ? '已报价' : '待报价'}）
                          </option>
                        ))}
                      </select>
                    </div>
                    {canWrite && !readOnly && (
                      <button
                        type="button"
                        disabled={savingQuotes}
                        onClick={() => void handleSaveSupplierQuotes()}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                      >
                        {savingQuotes && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        保存该供应商报价
                      </button>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {(selectedRfq.items || []).map((item) => {
                      const draft = quoteDrafts[item.id] || {
                        unit_price: '',
                        currency: selectedRfq.currency || 'CNY',
                        exchange_rate_cny: '1',
                        moq: String(item.qty || 1),
                        lead_time_days: '7',
                        valid_until: addDaysISODate(30),
                        supplier_part_no: '',
                        notes: '',
                      }
                      const updateCell = (patch: Partial<QuoteCellDraft>) =>
                        setQuoteDrafts((prev) => ({
                          ...prev,
                          [item.id]: { ...draft, ...patch },
                        }))

                      return (
                        <div
                          key={item.id}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-900">
                              {item.sku ? `[${item.sku}] ` : ''}
                              {item.product_name}
                            </span>
                            <span className="font-mono text-slate-500">
                              询价数量：{item.qty} {item.unit}
                            </span>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-6">
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] text-slate-500">报价单价 *</span>
                              <input
                                type="number"
                                min={0}
                                step="0.0001"
                                value={draft.unit_price}
                                onChange={(e) => updateCell({ unit_price: e.target.value })}
                                placeholder="0.00"
                                className={`${INPUT_CLS} tabular-nums`}
                              />
                            </label>
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] text-slate-500">币种</span>
                              <select
                                value={draft.currency}
                                onChange={(e) =>
                                  updateCell({
                                    currency: e.target.value,
                                    exchange_rate_cny: e.target.value === 'USD' ? '7.2' : e.target.value === 'EUR' ? '7.8' : '1',
                                  })
                                }
                                className={INPUT_CLS}
                              >
                                <option value="CNY">CNY</option>
                                <option value="USD">USD</option>
                                <option value="EUR">EUR</option>
                              </select>
                            </label>
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] text-slate-500">折合汇率</span>
                              <input
                                type="number"
                                min={0.01}
                                step="0.01"
                                value={draft.exchange_rate_cny}
                                onChange={(e) => updateCell({ exchange_rate_cny: e.target.value })}
                                className={`${INPUT_CLS} tabular-nums`}
                              />
                            </label>
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] text-slate-500">交期 (天)</span>
                              <input
                                type="number"
                                min={0}
                                value={draft.lead_time_days}
                                onChange={(e) => updateCell({ lead_time_days: e.target.value })}
                                className={`${INPUT_CLS} tabular-nums`}
                              />
                            </label>
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] text-slate-500">起订量 MOQ</span>
                              <input
                                type="number"
                                min={1}
                                value={draft.moq}
                                onChange={(e) => updateCell({ moq: e.target.value })}
                                className={`${INPUT_CLS} tabular-nums`}
                              />
                            </label>
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] text-slate-500">报价有效期</span>
                              <input
                                type="date"
                                value={draft.valid_until}
                                onChange={(e) => updateCell({ valid_until: e.target.value })}
                                className={INPUT_CLS}
                              />
                            </label>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {/* TAB 3: Details & Invited Suppliers */}
              {drawerTab === 'details' && (
                <div className="space-y-4">
                  <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                    <h3 className="mb-3 text-xs font-semibold text-slate-800">
                      受邀供应商名单（{selectedRfq.suppliers?.length || 0} 家）
                    </h3>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {(selectedRfq.suppliers || []).map((sup) => (
                        <div
                          key={sup.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/50 p-3 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900">
                                {sup.supplier_name}
                              </span>
                              <ScorecardGradeBadge
                                grade={sup.scorecard_grade}
                                warnPO={sup.warn_po}
                                preventPO={sup.prevent_po}
                                compact
                              />
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {sup.contact_email || '未维护邮箱'}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                              sup.quote_status === 'received'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {sup.quote_status === 'received' ? '已回复报价' : '等待报价'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>

                  <CustomFieldsSection doctype="rfq" value={selectedRfq.custom_fields} readOnly />
                </div>
              )}

              {drawerTab === 'timeline' && (
                <DocumentTimeline doctype="rfq" docId={selectedRfq.id} />
              )}
            </>
          )
        )}
      </SlideDrawer>

      {/* Create / Edit RFQ Modal */}
      <DialogModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingRfq ? `编辑询比价单 · ${editingRfq.rfq_no}` : '新建多供应商询比价单 (RFQ)'}
        subtitle="同时选择多家候选供应商询价；D 级禁采供应商已自动禁止勾选，C 级预警供应商将显示警示标"
        maxWidthClass="max-w-3xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveRfq()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存询比价单
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block sm:col-span-3">
              <span className="mb-1 block text-xs font-medium text-slate-700">
                询比价单标题 <span className="text-rose-500">*</span>
              </span>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：2026 Q2 铝壳组件多家供应商比价"
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">基准币种</span>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="CNY">CNY (人民币)</option>
                <option value="USD">USD (美元)</option>
                <option value="EUR">EUR (欧元)</option>
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">报价截止日期</span>
              <input
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
          </div>

          {/* Multi-Supplier Selector with Scorecard Governance Indicators */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">
                选择受邀比价供应商（已选 {selectedSupplierIds.length} 家）
                <span className="text-rose-500"> *</span>
              </span>
              <span className="text-[11px] text-slate-400">建议勾选 2–5 家进行横向比价</span>
            </div>
            {suppliers.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">
                暂无可选供应商档案，请先在供应商档案中维护合作工厂
              </div>
            ) : (
              <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">
                {suppliers.map((sup) => {
                  const checked = selectedSupplierIds.includes(sup.id)
                  const blocked = sup.prevent_po || sup.is_on_hold
                  return (
                    <button
                      key={sup.id}
                      type="button"
                      disabled={blocked}
                      onClick={() => toggleSupplierSelection(sup)}
                      className={`flex items-start justify-between gap-2 rounded-lg border p-2.5 text-left text-xs transition ${
                        blocked
                          ? 'cursor-not-allowed border-rose-200 bg-rose-50/50 opacity-70'
                          : checked
                            ? 'border-[#2F567E] bg-[#2F567E]/8 ring-1 ring-[#2F567E]/25'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-slate-900">{sup.name}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <ScorecardGradeBadge
                            grade={sup.scorecard_grade}
                            score={sup.scorecard_score}
                            warnPO={sup.warn_po}
                            preventPO={sup.prevent_po}
                            compact
                          />
                          {blocked && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700">
                              <Ban className="h-3 w-3" />
                              禁止询价
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                          checked
                            ? 'border-[#2F567E] bg-[#2F567E] text-white'
                            : 'border-slate-300 bg-white text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* RFQ Line Items */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">询价物料明细行</span>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyRfqLine()])}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#2F567E]"
              >
                <Plus className="h-3 w-3" />
                新增物料行
              </button>
            </div>
            {lines.map((row, idx) => (
              <div
                key={idx}
                className="grid gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-12"
              >
                {wmsItems.length > 0 && (
                  <select
                    value={row.item_id ? String(row.item_id) : ''}
                    onChange={(e) => {
                      const found = wmsItems.find((w) => String(w.id) === e.target.value)
                      if (found) {
                        setLines((prev) =>
                          prev.map((it, i) =>
                            i === idx
                              ? {
                                  ...it,
                                  item_id: found.id,
                                  sku: found.item_code,
                                  product_name: found.item_name,
                                  specification: found.specification || it.specification,
                                  unit: found.stock_uom || it.unit,
                                }
                              : it,
                          ),
                        )
                      }
                    }}
                    className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-12"
                  >
                    <option value="">从物料主档带入（选填）...</option>
                    {wmsItems.map((w) => (
                      <option key={w.id} value={w.id}>
                        [{w.item_code}] {w.item_name}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={row.sku}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((it, i) => (i === idx ? { ...it, sku: e.target.value } : it)),
                    )
                  }
                  placeholder="SKU"
                  className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-3"
                />
                <input
                  type="text"
                  value={row.product_name}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((it, i) =>
                        i === idx ? { ...it, product_name: e.target.value } : it,
                      ),
                    )
                  }
                  placeholder="物料名称 *"
                  className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-4"
                />
                <input
                  type="number"
                  min={0.01}
                  value={row.qty}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((it, i) =>
                        i === idx ? { ...it, qty: Number(e.target.value) || 0 } : it,
                      ),
                    )
                  }
                  placeholder="询价数量 *"
                  className="h-8 rounded-md border border-slate-200 px-2 text-right text-xs tabular-nums sm:col-span-2"
                />
                <input
                  type="text"
                  value={row.unit}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((it, i) => (i === idx ? { ...it, unit: e.target.value } : it)),
                    )
                  }
                  placeholder="单位"
                  className="h-8 rounded-md border border-slate-200 px-2 text-center text-xs sm:col-span-2"
                />
                <button
                  type="button"
                  disabled={lines.length <= 1}
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label="删除行"
                  className="inline-flex h-8 items-center justify-center rounded-md text-slate-400 hover:text-rose-600 disabled:opacity-30 sm:col-span-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">给供应商的询价要求</span>
            <textarea
              rows={2}
              value={messageForSupplier}
              onChange={(e) => setMessageForSupplier(e.target.value)}
              className={TEXTAREA_CLS}
            />
          </label>

          <CustomFieldsSection doctype="rfq" value={customFields} onChange={setCustomFields} />
        </div>
      </DialogModal>

      {/* Award & Generate Official PO Modal */}
      <DialogModal
        open={awardModalOpen}
        onClose={() => setAwardModalOpen(false)}
        title="确认中标并一键生成正式采购订单 (PO)"
        subtitle={`已选定 ${selectedQuoteIds.length} 条中标报价，系统将按中标供应商自动分组创建正式 PO`}
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setAwardModalOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={awarding}
              onClick={() => void handleAward()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {awarding ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              确认定标并生成 PO
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={awardCreatePo}
              onChange={(e) => setAwardCreatePo(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            <span>按中标供应商自动分组生成正式采购订单 (PO)</span>
          </label>
          {awardCreatePo && (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={awardAutoSubmitPo}
                onChange={(e) => setAwardAutoSubmitPo(e.target.checked)}
                className="h-4 w-4 accent-[#2F567E]"
              />
              <span>生成的采购订单直接提交生效（不经草稿）</span>
            </label>
          )}
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={awardSyncTradeQuotes}
              onChange={(e) => setAwardSyncTradeQuotes(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            <span>若关联了外贸订单，同步回写中标价至外贸供应商报价库</span>
          </label>
          {warehouses.length > 0 && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">默认收货仓库（选填）</span>
              <select
                value={awardWarehouseId}
                onChange={(e) => setAwardWarehouseId(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="">使用默认主仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    [{w.code}] {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">定标说明（选填）</span>
            <textarea
              rows={2}
              value={awardNotes}
              onChange={(e) => setAwardNotes(e.target.value)}
              placeholder="例如：综合单价与交期最优，选定中标"
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>
    </div>
  )
}
