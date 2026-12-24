'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  Eye,
  FileOutput,
  ListChecks,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Truck,
  X,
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
import wmsApi from '@/lib/erp/wmsApi'
import type {
  ErpDeliveryNote,
  ErpDeliveryNoteInput,
  ErpDeliveryNoteItemInput,
  ErpItem,
  ErpPickList,
  ErpPickListInput,
  ErpStockReconciliation,
  ErpStockReconciliationInput,
  ErpWarehouse,
  WmsPartyOption,
  WmsReconciliationPurpose,
} from '@/types/erpWms'
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  COMMON_CURRENCIES,
  flattenWarehouses,
  formatDateTime,
  formatMoney,
  formatQty,
  INPUT_CLS,
  parseSerialInput,
  RECONCILIATION_PURPOSE_LABELS,
  SELECT_CLS,
  WmsDrawer,
  WmsEmpty,
  WmsField,
  WmsLoading,
  WmsModal,
  WmsPagination,
  type WmsAccess,
} from './wmsShared'

/* ============================================================================
 * 1. Sales Delivery Notes + Wave Pick Lists Tab
 * ============================================================================ */

export interface WmsDeliveryNotesTabProps {
  access: WmsAccess
  warehousesTree: ErpWarehouse[]
  allItemsBrief: ErpItem[]
  customers: WmsPartyOption[]
  autoOpenNew?: boolean
  autoOpenId?: number | null
  prefillTradeOrderId?: number | null
  initialSubView?: 'deliveries' | 'pick_lists'
  onConsumeDeepLink?: () => void
  onDataChanged: () => void
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', text: string) => void
}

interface DeliveryLineDraft {
  item_id: number
  warehouse_id: number | null
  uom: string
  qty: number
  unit_price: number
  batch_no: string
  serial_text: string
  remarks: string
}

function emptyDeliveryLine(): DeliveryLineDraft {
  return {
    item_id: 0,
    warehouse_id: null,
    uom: '件',
    qty: 1,
    unit_price: 0,
    batch_no: '',
    serial_text: '',
    remarks: '',
  }
}

export function WmsDeliveryNotesTab({
  access,
  warehousesTree,
  allItemsBrief,
  customers,
  autoOpenNew,
  autoOpenId,
  prefillTradeOrderId,
  initialSubView = 'deliveries',
  onConsumeDeepLink,
  onDataChanged,
  onNotify,
}: WmsDeliveryNotesTabProps) {
  const [subView, setSubView] = useState<'deliveries' | 'pick_lists'>(initialSubView)
  useEffect(() => {
    setSubView(initialSubView)
  }, [initialSubView])

  // Delivery Notes list
  const [notes, setNotes] = useState<ErpDeliveryNote[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')
  const [returnFilter, setReturnFilter] = useState<'all' | 'delivery' | 'return'>('all')
  const [q, setQ] = useState('')

  // Delivery Note modal
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [customerId, setCustomerId] = useState<number | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [tradeOrderId, setTradeOrderId] = useState('')
  const [isReturn, setIsReturn] = useState(false)
  const [sourceWhId, setSourceWhId] = useState<number | null>(null)
  const [currency, setCurrency] = useState('USD')
  const [exchangeRate, setExchangeRate] = useState(7.2)
  const [carrier, setCarrier] = useState('')
  const [trackingNo, setTrackingNo] = useState('')
  const [shippingAddress, setShippingAddress] = useState('')
  const [printWithoutAmount, setPrintWithoutAmount] = useState(true)
  const [remarks, setRemarks] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<DeliveryLineDraft[]>([emptyDeliveryLine()])
  const [saving, setSaving] = useState(false)

  // Delivery Note drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerLoading, setDrawerLoading] = useState(false)
  const [selected, setSelected] = useState<ErpDeliveryNote | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  // Pick Lists state
  const [picks, setPicks] = useState<ErpPickList[]>([])
  const [picksTotal, setPicksTotal] = useState(0)
  const [picksPage, setPicksPage] = useState(1)
  const [picksLoading, setPicksLoading] = useState(false)
  const [pickModalOpen, setPickModalOpen] = useState(false)
  const [pickForm, setPickForm] = useState<ErpPickListInput>({
    purpose: 'delivery',
    customer_id: null,
    trade_order_id: null,
    remarks: '',
    items: [{ item_id: 0, warehouse_id: 0, uom: '件', required_qty: 1, picked_qty: 1 }],
  })
  const [savingPick, setSavingPick] = useState(false)

  const leafWarehouses = useMemo(
    () => flattenWarehouses(warehousesTree).filter((w) => !w.is_group),
    [warehousesTree],
  )
  const defaultMainWh = useMemo(
    () => leafWarehouses.find((w) => w.warehouse_type === 'standard')?.id ?? leafWarehouses[0]?.id ?? null,
    [leafWarehouses],
  )

  const loadNotes = useCallback(async () => {
    setLoading(true)
    try {
      const res = await wmsApi.listDeliveryNotes({
        doc_status: statusFilter || undefined,
        is_return: returnFilter === 'all' ? undefined : returnFilter === 'return',
        q: q.trim() || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setNotes(res.data.list || [])
        setTotal(res.data.total || 0)
      }
    } finally {
      setLoading(false)
    }
  }, [page, q, returnFilter, statusFilter])

  const loadPicks = useCallback(async () => {
    setPicksLoading(true)
    try {
      const res = await wmsApi.listPickLists({ page: picksPage, size: 20 })
      if (res.code === 0 && res.data) {
        setPicks(res.data.list || [])
        setPicksTotal(res.data.total || 0)
      }
    } finally {
      setPicksLoading(false)
    }
  }, [picksPage])

  useEffect(() => {
    if (subView === 'deliveries') void loadNotes()
    else void loadPicks()
  }, [loadNotes, loadPicks, subView])

  const openDetail = useCallback(
    async (id: number) => {
      setDrawerOpen(true)
      setDrawerLoading(true)
      try {
        const res = await wmsApi.getDeliveryNote(id)
        if (res.code === 0 && res.data) {
          setSelected(res.data)
        } else {
          onNotify('error', res.message || '加载销售出库单详情失败')
          setDrawerOpen(false)
        }
      } finally {
        setDrawerLoading(false)
      }
    },
    [onNotify],
  )

  const openCreate = useCallback(
    (returnMode = false, initTradeOrderId?: number | null) => {
      setEditingId(null)
      setCustomerId(null)
      setCustomerName('')
      setTradeOrderId(initTradeOrderId && initTradeOrderId > 0 ? String(initTradeOrderId) : '')
      setIsReturn(returnMode)
      setSourceWhId(defaultMainWh)
      setCurrency('USD')
      setExchangeRate(7.2)
      setCarrier('')
      setTrackingNo('')
      setShippingAddress('')
      setPrintWithoutAmount(!access.canViewPrice)
      setRemarks('')
      setCustomFields({})
      setLines([emptyDeliveryLine()])
      setModalOpen(true)
    },
    [access.canViewPrice, defaultMainWh],
  )

  useEffect(() => {
    if (prefillTradeOrderId && prefillTradeOrderId > 0 && access.canCreate) {
      setSubView('deliveries')
      openCreate(false, prefillTradeOrderId)
      onConsumeDeepLink?.()
    } else if (autoOpenNew && access.canCreate) {
      setSubView('deliveries')
      openCreate(false)
      onConsumeDeepLink?.()
    } else if (autoOpenId && autoOpenId > 0) {
      setSubView('deliveries')
      void openDetail(autoOpenId)
      onConsumeDeepLink?.()
    }
  }, [access.canCreate, autoOpenId, autoOpenNew, onConsumeDeepLink, openCreate, openDetail, prefillTradeOrderId])

  const openEdit = (doc: ErpDeliveryNote) => {
    setEditingId(doc.id)
    setCustomerId(doc.customer_id ?? null)
    setCustomerName(doc.customer_name || '')
    setTradeOrderId(doc.trade_order_id ? String(doc.trade_order_id) : '')
    setIsReturn(doc.is_return)
    setSourceWhId(doc.source_warehouse_id ?? defaultMainWh)
    setCurrency(doc.currency || 'USD')
    setExchangeRate(doc.exchange_rate_cny || 7.2)
    setCarrier(doc.carrier || '')
    setTrackingNo(doc.tracking_no || '')
    setShippingAddress(doc.shipping_address || '')
    setPrintWithoutAmount(doc.print_without_amount)
    setRemarks(doc.remarks || '')
    setCustomFields(doc.custom_fields || {})
    setLines(
      (doc.items || []).map((it) => ({
        item_id: it.item_id,
        warehouse_id: it.warehouse_id ?? null,
        uom: it.uom || '件',
        qty: it.qty,
        unit_price: it.unit_price || 0,
        batch_no: it.batch_no || '',
        serial_text: (it.serial_nos || []).join(', '),
        remarks: it.remarks || '',
      })),
    )
    setModalOpen(true)
  }

  const handleSave = async () => {
    const valid = lines.filter((l) => l.item_id > 0 && l.qty > 0)
    if (valid.length === 0) {
      onNotify('warning', '请至少添加 1 行有效出库物料与数量')
      return
    }
    const itemsPayload: ErpDeliveryNoteItemInput[] = valid.map((l) => ({
      item_id: l.item_id,
      warehouse_id: l.warehouse_id ?? sourceWhId,
      uom: l.uom || '件',
      qty: l.qty,
      unit_price: access.canViewPrice ? l.unit_price : 0,
      batch_no: l.batch_no.trim(),
      serial_nos: parseSerialInput(l.serial_text),
      remarks: l.remarks.trim(),
    }))
    const payload: ErpDeliveryNoteInput = {
      customer_id: customerId,
      customer_name: customerName.trim(),
      trade_order_id: tradeOrderId ? Number(tradeOrderId) : null,
      is_return: isReturn,
      source_warehouse_id: sourceWhId,
      currency,
      exchange_rate_cny: exchangeRate || 1,
      carrier: carrier.trim(),
      tracking_no: trackingNo.trim(),
      shipping_address: shippingAddress.trim(),
      print_without_amount: !access.canViewPrice ? true : printWithoutAmount,
      remarks: remarks.trim(),
      custom_fields: customFields,
      items: itemsPayload,
    }
    setSaving(true)
    try {
      const res = editingId
        ? await wmsApi.updateDeliveryNote(editingId, payload)
        : await wmsApi.createDeliveryNote(payload)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '保存销售出库单失败')
        return
      }
      onNotify('success', editingId ? '销售出库单已更新' : `销售出库单 ${res.data.dn_no} 已创建`)
      setModalOpen(false)
      void loadNotes()
      onDataChanged()
      if (drawerOpen && selected?.id === res.data.id) setSelected(res.data)
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = async (doc: ErpDeliveryNote) => {
    setActionBusy(true)
    try {
      const res = await wmsApi.submitDeliveryNote(doc.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '提交出库单失败')
        return
      }
      onNotify('success', `销售出库单 ${doc.dn_no} 已提交并写入库存台账`)
      setSelected(res.data)
      void loadNotes()
      onDataChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleCancel = async (doc: ErpDeliveryNote) => {
    if (!window.confirm(`确认取消销售出库单「${doc.dn_no}」？系统将自动冲销库存并恢复仓存。`)) return
    setActionBusy(true)
    try {
      const res = await wmsApi.cancelDeliveryNote(doc.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '取消出库单失败')
        return
      }
      onNotify('success', `销售出库单 ${doc.dn_no} 已取消并完成反向冲销`)
      setSelected(res.data)
      void loadNotes()
      onDataChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleCreatePick = async () => {
    const valid = pickForm.items.filter((i) => i.item_id > 0 && i.warehouse_id > 0 && i.required_qty > 0)
    if (valid.length === 0) {
      onNotify('warning', '请至少添加 1 行有效拣货物料与仓库')
      return
    }
    setSavingPick(true)
    try {
      const res = await wmsApi.createPickList({ ...pickForm, items: valid })
      if (res.code !== 0) {
        onNotify('error', res.message || '创建波次拣货单失败')
        return
      }
      onNotify('success', '波次拣货单已创建')
      setPickModalOpen(false)
      void loadPicks()
    } finally {
      setSavingPick(false)
    }
  }

  const handleCompletePick = async (pick: ErpPickList) => {
    const res = await wmsApi.completePickList(pick.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '标记拣货完成失败')
      return
    }
    onNotify('success', `拣货单 ${pick.pick_no} 已标记完成`)
    void loadPicks()
  }

  const handlePickToDeliveryNote = async (pick: ErpPickList) => {
    const res = await wmsApi.convertPickListToDeliveryNote(pick.id)
    if (res.code !== 0 || !res.data) {
      onNotify('error', res.message || '转生成销售出库单失败')
      return
    }
    onNotify('success', `已一键生成销售出库单 ${res.data.dn_no}（草稿）`)
    setSubView('deliveries')
    void loadNotes()
    void openDetail(res.data.id)
  }

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!selected) return null
    const allowShowAmount =
      access.canViewPrice && !selected.price_redacted && !selected.print_without_amount
    return {
      doctype: 'delivery_note',
      docTitle: selected.is_return
        ? '销售退货入库单'
        : selected.print_without_amount
          ? '送货单（无金额）'
          : '销售出库 / 送货单',
      docNo: selected.dn_no,
      docDate: formatDateTime(selected.posting_at),
      currency: selected.currency || 'USD',
      partyLabel: '收货客户',
      partyName: selected.customer_name || '—',
      partyAddress: selected.shipping_address || undefined,
      metaFields: [
        { label: '出库仓库', value: selected.source_warehouse_name || '—' },
        ...(selected.carrier ? [{ label: '承运物流', value: selected.carrier }] : []),
        ...(selected.tracking_no ? [{ label: '物流单号', value: selected.tracking_no }] : []),
      ],
      items: (selected.items || []).map((it) => ({
        code: it.item_code,
        name: it.item_name || `物料#${it.item_id}`,
        uom: it.uom || '件',
        qty: it.qty,
        unitPrice: allowShowAmount ? it.unit_price : undefined,
        amount: allowShowAmount ? it.amount : undefined,
        remark: [it.batch_no ? `批号:${it.batch_no}` : '', it.remarks].filter(Boolean).join(' · '),
      })),
      grandTotal: allowShowAmount ? selected.total_amount : undefined,
      remark: selected.remarks,
    }
  }, [access.canViewPrice, selected])

  const selectedIdx = selected ? notes.findIndex((x) => x.id === selected.id) : -1

  return (
    <div className="space-y-3.5">
      {/* Sub-view Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubView('deliveries')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
              subView === 'deliveries'
                ? 'bg-[#2F567E]/12 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Truck className="h-3.5 w-3.5" />
            销售出库单
          </button>
          <button
            type="button"
            onClick={() => setSubView('pick_lists')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
              subView === 'pick_lists'
                ? 'bg-[#2F567E]/12 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            波次拣货单
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'deliveries' && access.canCreate && (
            <>
              <button type="button" onClick={() => openCreate(true)} className={BTN_SECONDARY}>
                <RotateCcw className="h-3.5 w-3.5 text-amber-600" />
                销售退货回仓
              </button>
              <button type="button" onClick={() => openCreate(false)} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建销售出库单
              </button>
            </>
          )}
          {subView === 'pick_lists' && access.canCreate && (
            <button
              type="button"
              onClick={() => {
                setPickForm({
                  purpose: 'delivery',
                  customer_id: null,
                  trade_order_id: null,
                  remarks: '',
                  items: [
                    {
                      item_id: allItemsBrief[0]?.id || 0,
                      warehouse_id: defaultMainWh || 0,
                      uom: '件',
                      required_qty: 1,
                      picked_qty: 1,
                    },
                  ],
                })
                setPickModalOpen(true)
              }}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              新建波次拣货单
            </button>
          )}
        </div>
      </div>

      {/* ---------- SUB-VIEW: DELIVERY NOTES ---------- */}
      {subView === 'deliveries' && (
        <>
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 md:flex-row md:flex-wrap md:items-center">
            <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white md:w-64">
              <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                type="text"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  setPage(1)
                }}
                placeholder="搜索出库单号、客户或运单号..."
                className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-slate-800 outline-none"
              />
              {q && (
                <button type="button" onClick={() => setQ('')} className="mr-1.5 text-slate-400">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <select
              value={returnFilter}
              onChange={(e) => {
                setReturnFilter(e.target.value as typeof returnFilter)
                setPage(1)
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="all">全部出库类型</option>
              <option value="delivery">销售出库</option>
              <option value="return">销售退货回仓</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="">全部状态</option>
              <option value="draft">草稿</option>
              <option value="submitted">已提交</option>
              <option value="cancelled">已取消</option>
            </select>
            <button type="button" onClick={() => void loadNotes()} className={`${BTN_SECONDARY} md:ml-auto`}>
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>
          </div>

          {loading ? (
            <WmsLoading />
          ) : notes.length === 0 ? (
            <WmsEmpty
              title="暂无销售出库单"
              description="支持分批出库、退货回仓、打印无金额送货单，并自动联动外贸订单与库存台账。"
            />
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white lg:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-3.5 py-2.5">出库单号 / 时间</th>
                        <th className="px-3 py-2.5">收货客户</th>
                        <th className="px-3 py-2.5">发货仓库 / 物流</th>
                        <th className="px-3 py-2.5 text-right">总数量</th>
                        {access.canViewPrice && <th className="px-3 py-2.5 text-right">出库金额</th>}
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-3.5 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {notes.map((doc) => {
                        const showPrice = access.canViewPrice && !doc.price_redacted
                        return (
                          <tr key={doc.id} className="hover:bg-slate-50/70">
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void openDetail(doc.id)}
                                  className="font-mono font-semibold text-[#2F567E] hover:underline"
                                >
                                  {doc.dn_no}
                                </button>
                                {doc.is_return && (
                                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                    退货回仓
                                  </span>
                                )}
                                {doc.print_without_amount && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                    无金额单
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-400 tabular-nums">
                                {formatDateTime(doc.posting_at)}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 font-medium text-slate-800">{doc.customer_name || '—'}</td>
                            <td className="px-3 py-2.5 text-slate-600">
                              <div>{doc.source_warehouse_name || '—'}</div>
                              {(doc.carrier || doc.tracking_no) && (
                                <div className="font-mono text-[11px] text-slate-400">
                                  {doc.carrier} {doc.tracking_no}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {formatQty(doc.total_qty)}
                            </td>
                            {access.canViewPrice && (
                              <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                                {showPrice ? formatMoney(doc.total_amount, doc.currency || 'USD') : '已脱敏'}
                              </td>
                            )}
                            <td className="px-3 py-2.5">
                              <DocumentStatusBadge docStatus={doc.doc_status} />
                            </td>
                            <td className="px-3.5 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void openDetail(doc.id)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Eye className="h-3 w-3" />
                                  详情
                                </button>
                                {doc.doc_status === 'draft' && access.canSubmit && (
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => void handleSubmit(doc)}
                                    className="inline-flex h-7 items-center rounded-md bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                  >
                                    提交
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid gap-2.5 lg:hidden">
                {notes.map((doc) => (
                  <article key={doc.id} className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => void openDetail(doc.id)}
                          className="font-mono text-xs font-semibold text-[#2F567E]"
                        >
                          {doc.dn_no}
                        </button>
                        <div className="mt-0.5 text-sm font-semibold text-slate-900">{doc.customer_name || '散客/未指定'}</div>
                      </div>
                      <DocumentStatusBadge docStatus={doc.doc_status} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
                      <span>仓库：{doc.source_warehouse_name || '—'}</span>
                      <span className="font-mono font-semibold text-slate-900">数量 {formatQty(doc.total_qty)}</span>
                    </div>
                    <div className="mt-2.5 flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void openDetail(doc.id)}
                        className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700"
                      >
                        详情 / 送货单
                      </button>
                      {doc.doc_status === 'draft' && access.canSubmit && (
                        <button
                          type="button"
                          onClick={() => void handleSubmit(doc)}
                          className="inline-flex h-8 items-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                        >
                          提交
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>

              <WmsPagination page={page} size={20} total={total} onChange={setPage} />
            </>
          )}
        </>
      )}

      {/* ---------- SUB-VIEW: PICK LISTS ---------- */}
      {subView === 'pick_lists' && (
        <>
          {picksLoading ? (
            <WmsLoading />
          ) : picks.length === 0 ? (
            <WmsEmpty
              title="暂无波次拣货单"
              description="仓库可先创建波次拣货单核对出库货位与数量，拣货完成后一键转为销售出库单。"
            />
          ) : (
            <div className="space-y-2.5">
              {picks.map((pick) => (
                <article
                  key={pick.id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#2F567E]">{pick.pick_no}</span>
                      <DocumentStatusBadge docStatus={pick.doc_status} />
                      {pick.customer_name && <span className="text-xs font-medium text-slate-700">{pick.customer_name}</span>}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      共 {(pick.items || []).length} 行待拣物料 · 创建于 {formatDateTime(pick.created_at)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {pick.doc_status === 'draft' && access.canSubmit && (
                      <button
                        type="button"
                        onClick={() => void handleCompletePick(pick)}
                        className={BTN_SECONDARY}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        标记拣货完成
                      </button>
                    )}
                    {pick.doc_status !== 'cancelled' && access.canCreate && (
                      <button
                        type="button"
                        onClick={() => void handlePickToDeliveryNote(pick)}
                        className={BTN_PRIMARY}
                      >
                        <FileOutput className="h-3.5 w-3.5" />
                        一键转销售出库单
                      </button>
                    )}
                  </div>
                </article>
              ))}
              <WmsPagination page={picksPage} size={20} total={picksTotal} onChange={setPicksPage} />
            </div>
          )}
        </>
      )}

      {/* Modal: Create / Edit Delivery Note */}
      <WmsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? '编辑销售出库单' : isReturn ? '新建销售退货回仓单' : '新建销售出库单'}
        subtitle="支持分批发货、退货回仓，以及勾选「打印无金额送货单」随箱发给收货方或货代"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void handleSave()} className={BTN_PRIMARY}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存草稿
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <WmsField label="收货客户">
              <select
                value={customerId ?? ''}
                onChange={(e) => {
                  const id = e.target.value ? Number(e.target.value) : null
                  setCustomerId(id)
                  const hit = customers.find((c) => c.id === id)
                  if (hit) setCustomerName(hit.name)
                }}
                className={SELECT_CLS}
              >
                <option value="">选择客户或手工填写</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="客户名称">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="客户 / 收件公司名"
                className={INPUT_CLS}
              />
            </WmsField>
            <WmsField label={isReturn ? '退货入库仓库' : '发货仓库'} required>
              <select
                value={sourceWhId ?? ''}
                onChange={(e) => setSourceWhId(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">请选择仓库</option>
                {leafWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="承运物流">
              <input
                type="text"
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
                placeholder="如 DHL / 顺丰 / 德邦"
                className={INPUT_CLS}
              />
            </WmsField>
            <WmsField label="物流运单号">
              <input
                type="text"
                value={trackingNo}
                onChange={(e) => setTrackingNo(e.target.value)}
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
            <WmsField label="关联外贸订单 ID">
              <input
                type="number"
                value={tradeOrderId}
                onChange={(e) => setTradeOrderId(e.target.value)}
                placeholder="选填"
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
            {access.canViewPrice && (
              <WmsField label="币种 / 汇率">
                <div className="flex gap-2">
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className={`${SELECT_CLS} w-24`}
                  >
                    {COMMON_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.0001"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(Number(e.target.value) || 1)}
                    className={`${INPUT_CLS} flex-1 font-mono`}
                  />
                </div>
              </WmsField>
            )}
            <WmsField label="收货地址" className={access.canViewPrice ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <input
                type="text"
                value={shippingAddress}
                onChange={(e) => setShippingAddress(e.target.value)}
                className={INPUT_CLS}
              />
            </WmsField>
          </div>

          <div className="flex flex-wrap gap-3 text-xs">
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-slate-700">
              <input
                type="checkbox"
                checked={!access.canViewPrice ? true : printWithoutAmount}
                disabled={!access.canViewPrice}
                onChange={(e) => setPrintWithoutAmount(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#2F567E]"
              />
              默认打印「无金额送货单」（隐藏单价与合计，适用于仓库/货代随箱单）
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2 text-amber-900">
              <input
                type="checkbox"
                checked={isReturn}
                onChange={(e) => setIsReturn(e.target.checked)}
                className="h-3.5 w-3.5 accent-amber-600"
              />
              销售退货回仓（提交时增加仓库库存）
            </label>
          </div>

          {/* Lines */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-800">出库明细行（{lines.length}）</h4>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyDeliveryLine()])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F567E] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                添加明细行
              </button>
            </div>
            {lines.map((row, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3">
                <div className="grid gap-2 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">物料 SKU *</label>
                    <select
                      value={row.item_id || ''}
                      onChange={(e) => {
                        const id = Number(e.target.value) || 0
                        const hit = allItemsBrief.find((x) => x.id === id)
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? {
                                  ...l,
                                  item_id: id,
                                  uom: hit?.stock_uom || l.uom,
                                  unit_price: access.canViewPrice && hit ? hit.default_sell_price || 0 : 0,
                                }
                              : l,
                          ),
                        )
                      }}
                      className={SELECT_CLS}
                    >
                      <option value="">请选择物料</option>
                      {allItemsBrief.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.item_code} - {it.item_name} (现存 {formatQty(it.total_actual_qty)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">数量 *</label>
                    <input
                      type="number"
                      min="0.0001"
                      step="1"
                      value={row.qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, qty: Number(e.target.value) || 0 } : l)),
                        )
                      }
                      className={`${INPUT_CLS} font-mono`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">单位</label>
                    <input
                      type="text"
                      value={row.uom}
                      onChange={(e) =>
                        setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, uom: e.target.value } : l)))
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                  {access.canViewPrice && (
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-500">销售单价</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.unit_price}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, unit_price: Number(e.target.value) || 0 } : l)),
                          )
                        }
                        className={`${INPUT_CLS} font-mono`}
                      />
                    </div>
                  )}
                  <div className="flex items-end justify-end sm:col-span-1">
                    <button
                      type="button"
                      disabled={lines.length <= 1}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={row.batch_no}
                    onChange={(e) =>
                      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, batch_no: e.target.value } : l)))
                    }
                    placeholder="批次号（选填）"
                    className={`${INPUT_CLS} font-mono`}
                  />
                  <input
                    type="text"
                    value={row.serial_text}
                    onChange={(e) =>
                      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, serial_text: e.target.value } : l)))
                    }
                    placeholder="序列号，逗号分隔（选填）"
                    className={`${INPUT_CLS} font-mono`}
                  />
                  <input
                    type="text"
                    value={row.remarks}
                    onChange={(e) =>
                      setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, remarks: e.target.value } : l)))
                    }
                    placeholder="行备注"
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            ))}
          </div>

          <WmsField label="单据备注">
            <input type="text" value={remarks} onChange={(e) => setRemarks(e.target.value)} className={INPUT_CLS} />
          </WmsField>

          <CustomFieldsSection
            doctype="delivery_note"
            value={customFields}
            onChange={setCustomFields}
            readOnly={access.readOnly}
          />
        </div>
      </WmsModal>

      {/* Modal: Create Pick List */}
      <WmsModal
        open={pickModalOpen}
        onClose={() => setPickModalOpen(false)}
        title="新建波次拣货单"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setPickModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingPick}
              onClick={() => void handleCreatePick()}
              className={BTN_PRIMARY}
            >
              {savingPick && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              创建拣货单
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <WmsField label="关联客户">
              <select
                value={pickForm.customer_id ?? ''}
                onChange={(e) =>
                  setPickForm((f) => ({ ...f, customer_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">不指定</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="备注">
              <input
                type="text"
                value={pickForm.remarks || ''}
                onChange={(e) => setPickForm((f) => ({ ...f, remarks: e.target.value }))}
                className={INPUT_CLS}
              />
            </WmsField>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">待拣物料明细</span>
              <button
                type="button"
                onClick={() =>
                  setPickForm((f) => ({
                    ...f,
                    items: [
                      ...f.items,
                      { item_id: 0, warehouse_id: defaultMainWh || 0, uom: '件', required_qty: 1, picked_qty: 1 },
                    ],
                  }))
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F567E] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                添加行
              </button>
            </div>
            {pickForm.items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2">
                <select
                  value={it.item_id || ''}
                  onChange={(e) => {
                    const id = Number(e.target.value) || 0
                    setPickForm((f) => ({
                      ...f,
                      items: f.items.map((r, i) => (i === idx ? { ...r, item_id: id } : r)),
                    }))
                  }}
                  className={`${SELECT_CLS} col-span-5`}
                >
                  <option value="">选择物料</option>
                  {allItemsBrief.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.item_code} - {x.item_name}
                    </option>
                  ))}
                </select>
                <select
                  value={it.warehouse_id || ''}
                  onChange={(e) => {
                    const id = Number(e.target.value) || 0
                    setPickForm((f) => ({
                      ...f,
                      items: f.items.map((r, i) => (i === idx ? { ...r, warehouse_id: id } : r)),
                    }))
                  }}
                  className={`${SELECT_CLS} col-span-4`}
                >
                  <option value="">选择仓库</option>
                  {leafWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  value={it.required_qty}
                  onChange={(e) => {
                    const v = Number(e.target.value) || 1
                    setPickForm((f) => ({
                      ...f,
                      items: f.items.map((r, i) => (i === idx ? { ...r, required_qty: v, picked_qty: v } : r)),
                    }))
                  }}
                  className={`${INPUT_CLS} col-span-2 font-mono`}
                />
                <button
                  type="button"
                  disabled={pickForm.items.length <= 1}
                  onClick={() =>
                    setPickForm((f) => ({ ...f, items: f.items.filter((_, i) => i !== idx) }))
                  }
                  className="col-span-1 inline-flex h-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </WmsModal>

      {/* Drawer: Delivery Note Detail */}
      <WmsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={selected ? selected.dn_no : '销售出库单详情'}
        subtitle={
          selected
            ? `${selected.is_return ? '销售退货回仓单' : '销售出库单'} · ${formatDateTime(selected.posting_at)}`
            : ''
        }
        badge={selected && <DocumentStatusBadge docStatus={selected.doc_status} size="md" />}
        hasPrev={selectedIdx > 0}
        hasNext={selectedIdx >= 0 && selectedIdx < notes.length - 1}
        onPrev={() => selectedIdx > 0 && void openDetail(notes[selectedIdx - 1].id)}
        onNext={() => selectedIdx >= 0 && selectedIdx < notes.length - 1 && void openDetail(notes[selectedIdx + 1].id)}
        actions={
          selected && (
            <>
              {selected.doc_status === 'draft' && access.canWrite && (
                <button type="button" onClick={() => openEdit(selected)} className={BTN_SECONDARY}>
                  <Edit3 className="h-3.5 w-3.5" />
                  编辑草稿
                </button>
              )}
              {selected.doc_status === 'draft' && access.canSubmit && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleSubmit(selected)}
                  className={BTN_PRIMARY}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交出库过账
                </button>
              )}
              {selected.doc_status === 'submitted' && access.canCancel && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleCancel(selected)}
                  className={BTN_DANGER}
                >
                  <XCircle className="h-3.5 w-3.5" />
                  取消并冲销
                </button>
              )}
              {access.canPrint && (
                <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                  <Printer className="h-3.5 w-3.5" />
                  {selected.print_without_amount ? '打印无金额送货单' : '打印送货单'}
                </button>
              )}
            </>
          )
        }
      >
        {drawerLoading || !selected ? (
          <WmsLoading />
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={selected.doc_status}
              action={
                selected.doc_status === 'draft' && access.canSubmit ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleSubmit(selected)}
                    className="rounded-lg bg-[#2F567E] px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    立即提交
                  </button>
                ) : undefined
              }
            />

            <DocumentConnectionsBar
              doctype="delivery_note"
              docId={selected.id}
              docNo={selected.dn_no}
              targets={[
                { doctype: 'ar_invoice', label: '应收发票 (AR)' },
                { doctype: 'quality_inspection', label: '出货质检 (OQC)' },
              ]}
              compact
            />

            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-[11px] text-slate-400">收货客户</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">{selected.customer_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-400">出库仓库</dt>
                  <dd className="mt-0.5 font-medium text-slate-800">{selected.source_warehouse_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-400">物流 / 运单号</dt>
                  <dd className="mt-0.5 font-mono text-slate-700">
                    {[selected.carrier, selected.tracking_no].filter(Boolean).join(' · ') || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-400">出库总件数</dt>
                  <dd className="mt-0.5 font-mono font-semibold text-slate-900">{formatQty(selected.total_qty)}</dd>
                </div>
                {access.canViewPrice && !selected.price_redacted && (
                  <div>
                    <dt className="text-[11px] text-slate-400">销售出库总额</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-[#2F567E]">
                      {formatMoney(selected.total_amount, selected.currency || 'USD')}
                    </dd>
                  </div>
                )}
                {access.canViewCost && !selected.cost_redacted && (
                  <div>
                    <dt className="text-[11px] text-slate-400">出库成本总额 (CNY)</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-slate-700">
                      {formatMoney(selected.total_cost_cny, 'CNY')}
                    </dd>
                  </div>
                )}
              </dl>
            </section>

            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                出库商品明细（{(selected.items || []).length} 行）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                      <th className="px-3.5 py-2">SKU</th>
                      <th className="px-3 py-2 text-right">数量</th>
                      {access.canViewPrice && !selected.price_redacted && (
                        <>
                          <th className="px-3 py-2 text-right">单价</th>
                          <th className="px-3 py-2 text-right">金额</th>
                        </>
                      )}
                      {access.canViewCost && !selected.cost_redacted && (
                        <th className="px-3 py-2 text-right">结转成本 (CNY)</th>
                      )}
                      <th className="px-3 py-2">批次</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selected.items || []).map((it) => (
                      <tr key={it.id}>
                        <td className="px-3.5 py-2">
                          <div className="font-mono font-semibold text-[#2F567E]">{it.item_code}</div>
                          <div className="text-slate-700">{it.item_name}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">
                          {formatQty(it.qty)} {it.uom}
                        </td>
                        {access.canViewPrice && !selected.price_redacted && (
                          <>
                            <td className="px-3 py-2 text-right font-mono">
                              {formatMoney(it.unit_price, selected.currency || 'USD')}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">
                              {formatMoney(it.amount, selected.currency || 'USD')}
                            </td>
                          </>
                        )}
                        {access.canViewCost && !selected.cost_redacted && (
                          <td className="px-3 py-2 text-right font-mono text-slate-600">
                            {formatMoney(it.cost_amount_cny, 'CNY')}
                          </td>
                        )}
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-500">{it.batch_no || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <CustomFieldsSection doctype="delivery_note" value={selected.custom_fields} readOnly />
            <DocumentTimeline doctype="delivery_note" docId={selected.id} />
          </div>
        )}
      </WmsDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="wms"
        allowPrices={
          access.canViewPrice && !selected?.price_redacted && !selected?.print_without_amount
        }
      />
    </div>
  )
}

/* ============================================================================
 * 2. Stock Reconciliation (Opening Stock & Cycle Count) Tab
 * ============================================================================ */

export interface WmsReconciliationTabProps {
  access: WmsAccess
  warehousesTree: ErpWarehouse[]
  allItemsBrief: ErpItem[]
  autoOpenNew?: boolean
  autoOpenId?: number | null
  onConsumeDeepLink?: () => void
  onDataChanged: () => void
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', text: string) => void
}

interface RecoLineDraft {
  item_id: number
  warehouse_id: number
  current_qty: number
  counted_qty: number
  valuation_rate: number
  batch_no: string
  remarks: string
}

export function WmsReconciliationTab({
  access,
  warehousesTree,
  allItemsBrief,
  autoOpenNew,
  autoOpenId,
  onConsumeDeepLink,
  onDataChanged,
  onNotify,
}: WmsReconciliationTabProps) {
  const [list, setList] = useState<ErpStockReconciliation[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [purpose, setPurpose] = useState<WmsReconciliationPurpose>('stock_reconciliation')
  const [warehouseId, setWarehouseId] = useState<number | null>(null)
  const [remarks, setRemarks] = useState('')
  const [lines, setLines] = useState<RecoLineDraft[]>([])
  const [loadingBinsFill, setLoadingBinsFill] = useState(false)
  const [saving, setSaving] = useState(false)

  // Detail drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerLoading, setDrawerLoading] = useState(false)
  const [selected, setSelected] = useState<ErpStockReconciliation | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  const leafWarehouses = useMemo(
    () => flattenWarehouses(warehousesTree).filter((w) => !w.is_group),
    [warehousesTree],
  )
  const defaultMainWh = useMemo(
    () => leafWarehouses.find((w) => w.warehouse_type === 'standard')?.id ?? leafWarehouses[0]?.id ?? null,
    [leafWarehouses],
  )

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await wmsApi.listReconciliations({
        doc_status: statusFilter || undefined,
        warehouse_id: warehouseFilter ? Number(warehouseFilter) : undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setList(res.data.list || [])
        setTotal(res.data.total || 0)
      }
    } finally {
      setLoading(false)
    }
  }, [page, statusFilter, warehouseFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openDetail = useCallback(
    async (id: number) => {
      setDrawerOpen(true)
      setDrawerLoading(true)
      try {
        const res = await wmsApi.getReconciliation(id)
        if (res.code === 0 && res.data) setSelected(res.data)
        else {
          onNotify('error', res.message || '加载盘点单失败')
          setDrawerOpen(false)
        }
      } finally {
        setDrawerLoading(false)
      }
    },
    [onNotify],
  )

  const openCreate = useCallback(
    (initPurpose: WmsReconciliationPurpose = 'stock_reconciliation') => {
      setEditingId(null)
      setPurpose(initPurpose)
      setWarehouseId(defaultMainWh)
      setRemarks('')
      setLines([
        {
          item_id: 0,
          warehouse_id: defaultMainWh || 0,
          current_qty: 0,
          counted_qty: 0,
          valuation_rate: 0,
          batch_no: '',
          remarks: '',
        },
      ])
      setModalOpen(true)
    },
    [defaultMainWh],
  )

  useEffect(() => {
    if (autoOpenNew && access.canCreate) {
      openCreate('stock_reconciliation')
      onConsumeDeepLink?.()
    } else if (autoOpenId && autoOpenId > 0) {
      void openDetail(autoOpenId)
      onConsumeDeepLink?.()
    }
  }, [access.canCreate, autoOpenId, autoOpenNew, onConsumeDeepLink, openCreate, openDetail])

  const fillFromCurrentBins = async () => {
    if (!warehouseId) {
      onNotify('warning', '请先选择盘点仓库')
      return
    }
    setLoadingBinsFill(true)
    try {
      const res = await wmsApi.listBins({ warehouse_id: warehouseId, page: 1, size: 100 })
      if (res.code === 0 && res.data && res.data.list.length > 0) {
        setLines(
          res.data.list.map((b) => ({
            item_id: b.item_id,
            warehouse_id: b.warehouse_id,
            current_qty: b.actual_qty,
            counted_qty: b.actual_qty,
            valuation_rate: access.canViewCost && !b.cost_redacted ? b.valuation_rate : 0,
            batch_no: '',
            remarks: '',
          })),
        )
        onNotify('success', `已带入该仓库 ${res.data.list.length} 条当前账面库存`)
      } else {
        onNotify('info', '该仓库当前无账面库存，您可直接手工录入期初实盘数')
      }
    } finally {
      setLoadingBinsFill(false)
    }
  }

  const handleSave = async () => {
    const valid = lines.filter((l) => l.item_id > 0 && l.counted_qty >= 0)
    if (valid.length === 0) {
      onNotify('warning', '请至少添加 1 行有效盘点物料')
      return
    }
    const payload: ErpStockReconciliationInput = {
      purpose,
      warehouse_id: warehouseId,
      remarks: remarks.trim(),
      items: valid.map((l) => ({
        item_id: l.item_id,
        warehouse_id: l.warehouse_id || warehouseId || 0,
        counted_qty: l.counted_qty,
        valuation_rate: access.canViewCost ? l.valuation_rate : 0,
        batch_no: l.batch_no.trim(),
        remarks: l.remarks.trim(),
      })),
    }
    setSaving(true)
    try {
      const res = editingId
        ? await wmsApi.updateReconciliation(editingId, payload)
        : await wmsApi.createReconciliation(payload)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '保存盘点单失败')
        return
      }
      onNotify('success', editingId ? '盘点单草稿已更新' : `盘点调账单 ${res.data.reco_no} 已保存`)
      setModalOpen(false)
      void loadList()
      onDataChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = async (doc: ErpStockReconciliation) => {
    setActionBusy(true)
    try {
      const res = await wmsApi.submitReconciliation(doc.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '提交盘点调账失败')
        return
      }
      onNotify('success', `盘点单 ${doc.reco_no} 已提交，盘盈/盘亏差异已过账写入台账`)
      setSelected(res.data)
      void loadList()
      onDataChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!selected) return null
    const showCost = access.canViewCost && !selected.cost_redacted
    return {
      doctype: 'stock_reconciliation',
      docTitle:
        RECONCILIATION_PURPOSE_LABELS[selected.purpose as WmsReconciliationPurpose] || '库存盘点调账单',
      docNo: selected.reco_no,
      docDate: formatDateTime(selected.posting_at),
      currency: 'CNY',
      metaFields: [{ label: '盘点仓库', value: selected.warehouse_name || '多仓' }],
      items: (selected.items || []).map((it) => ({
        code: it.item_code,
        name: it.item_name || `物料#${it.item_id}`,
        uom: '件',
        qty: it.counted_qty,
        unitPrice: showCost ? it.valuation_rate : undefined,
        amount: showCost ? it.value_diff : undefined,
        remark: `账面 ${formatQty(it.current_qty)} → 实盘 ${formatQty(it.counted_qty)}（差异 ${it.qty_diff >= 0 ? '+' : ''}${formatQty(it.qty_diff)}）`,
      })),
      grandTotal: showCost ? selected.total_value_diff : undefined,
      remark: selected.remarks,
    }
  }, [access.canViewCost, selected])

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={warehouseFilter}
            onChange={(e) => {
              setWarehouseFilter(e.target.value)
              setPage(1)
            }}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          >
            <option value="">全部盘点仓库</option>
            {leafWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
          >
            <option value="">全部状态</option>
            <option value="draft">草稿</option>
            <option value="submitted">已提交</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void loadList()} className={BTN_SECONDARY}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </button>
          {access.canCreate && (
            <>
              <button type="button" onClick={() => openCreate('opening_stock')} className={BTN_SECONDARY}>
                <Sparkles className="h-3.5 w-3.5 text-[#2F567E]" />
                期初库存建账
              </button>
              <button type="button" onClick={() => openCreate('stock_reconciliation')} className={BTN_PRIMARY}>
                <ClipboardCheck className="h-3.5 w-3.5" />
                新建库存盘点单
              </button>
            </>
          )}
        </div>
      </div>

      {loading ? (
        <WmsLoading />
      ) : list.length === 0 ? (
        <WmsEmpty
          title="暂无库存盘点与期初建账单"
          description="支持期初库存快速导入与日常周期盘点，系统自动计算账面量与实盘量的盘盈/盘亏差异。"
        />
      ) : (
        <>
          <div className="space-y-2.5">
            {list.map((doc) => {
              const showCost = access.canViewCost && !doc.cost_redacted
              return (
                <article
                  key={doc.id}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void openDetail(doc.id)}
                        className="font-mono text-xs font-semibold text-[#2F567E] hover:underline"
                      >
                        {doc.reco_no}
                      </button>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        {RECONCILIATION_PURPOSE_LABELS[doc.purpose as WmsReconciliationPurpose] || doc.purpose}
                      </span>
                      <DocumentStatusBadge docStatus={doc.doc_status} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                      <span>仓库：{doc.warehouse_name || '多仓'}</span>
                      <span>
                        盈亏数量差：
                        <strong
                          className={`font-mono ${
                            doc.total_qty_diff > 0
                              ? 'text-emerald-700'
                              : doc.total_qty_diff < 0
                                ? 'text-rose-600'
                                : 'text-slate-700'
                          }`}
                        >
                          {doc.total_qty_diff > 0 ? '+' : ''}
                          {formatQty(doc.total_qty_diff)}
                        </strong>
                      </span>
                      {showCost && (
                        <span>
                          盈亏金额差：
                          <strong className="font-mono text-slate-900">
                            {formatMoney(doc.total_value_diff, 'CNY')}
                          </strong>
                        </span>
                      )}
                      <span className="text-slate-400">{formatDateTime(doc.posting_at)}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" onClick={() => void openDetail(doc.id)} className={BTN_SECONDARY}>
                      <Eye className="h-3.5 w-3.5" />
                      详情
                    </button>
                    {doc.doc_status === 'draft' && access.canSubmit && (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleSubmit(doc)}
                        className={BTN_PRIMARY}
                      >
                        提交调账
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
          <WmsPagination page={page} size={20} total={total} onChange={setPage} />
        </>
      )}

      {/* Create / Edit Modal */}
      <WmsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? '编辑库存盘点单' : RECONCILIATION_PURPOSE_LABELS[purpose]}
        subtitle="点击「带入当前仓账面库存」可快速加载账面结存并逐行填写实盘数量"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void handleSave()} className={BTN_PRIMARY}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存草稿
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <WmsField label="盘点类型" required>
              <select
                value={purpose}
                onChange={(e) => setPurpose(e.target.value as WmsReconciliationPurpose)}
                className={SELECT_CLS}
              >
                <option value="stock_reconciliation">日常盘点调账</option>
                <option value="opening_stock">期初库存建账</option>
              </select>
            </WmsField>
            <WmsField label="盘点仓库" required>
              <select
                value={warehouseId ?? ''}
                onChange={(e) => setWarehouseId(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">请选择仓库</option>
                {leafWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </WmsField>
            <div className="flex items-end">
              <button
                type="button"
                disabled={loadingBinsFill || !warehouseId}
                onClick={() => void fillFromCurrentBins()}
                className={`${BTN_SECONDARY} w-full`}
              >
                {loadingBinsFill ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[#2F567E]" />
                )}
                带入当前仓账面库存
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">盘点明细行（{lines.length}）</span>
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    {
                      item_id: 0,
                      warehouse_id: warehouseId || 0,
                      current_qty: 0,
                      counted_qty: 0,
                      valuation_rate: 0,
                      batch_no: '',
                      remarks: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F567E] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                添加盘点行
              </button>
            </div>
            {lines.map((row, idx) => {
              const diff = row.counted_qty - row.current_qty
              return (
                <div key={idx} className="grid gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 sm:grid-cols-12">
                  <div className="sm:col-span-4">
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">物料 SKU *</label>
                    <select
                      value={row.item_id || ''}
                      onChange={(e) => {
                        const id = Number(e.target.value) || 0
                        const hit = allItemsBrief.find((x) => x.id === id)
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? {
                                  ...l,
                                  item_id: id,
                                  warehouse_id: l.warehouse_id || warehouseId || 0,
                                  valuation_rate:
                                    access.canViewCost && hit
                                      ? hit.valuation_rate || hit.standard_cost || l.valuation_rate
                                      : 0,
                                }
                              : l,
                          ),
                        )
                      }}
                      className={SELECT_CLS}
                    >
                      <option value="">请选择物料</option>
                      {allItemsBrief.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.item_code} - {it.item_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">账面参考</label>
                    <div className="flex h-9 items-center rounded-lg bg-slate-100 px-2.5 font-mono text-xs text-slate-600">
                      {formatQty(row.current_qty)}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-slate-700">实盘数量 *</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={row.counted_qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, counted_qty: Number(e.target.value) || 0 } : l)),
                        )
                      }
                      className={`${INPUT_CLS} font-mono`}
                    />
                  </div>
                  {access.canViewCost && (
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-500">估值单价</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={row.valuation_rate}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l, i) => (i === idx ? { ...l, valuation_rate: Number(e.target.value) || 0 } : l)),
                          )
                        }
                        className={`${INPUT_CLS} font-mono`}
                      />
                    </div>
                  )}
                  <div className="flex items-end justify-between gap-1 sm:col-span-2">
                    <span
                      className={`font-mono text-xs font-semibold ${
                        diff > 0 ? 'text-emerald-700' : diff < 0 ? 'text-rose-600' : 'text-slate-400'
                      }`}
                    >
                      差 {diff > 0 ? '+' : ''}
                      {formatQty(diff)}
                    </span>
                    <button
                      type="button"
                      disabled={lines.length <= 1}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          <WmsField label="盘点备注">
            <input type="text" value={remarks} onChange={(e) => setRemarks(e.target.value)} className={INPUT_CLS} />
          </WmsField>
        </div>
      </WmsModal>

      {/* Detail Drawer */}
      <WmsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={selected ? selected.reco_no : '盘点单详情'}
        subtitle={
          selected
            ? `${RECONCILIATION_PURPOSE_LABELS[selected.purpose as WmsReconciliationPurpose] || selected.purpose} · ${formatDateTime(selected.posting_at)}`
            : ''
        }
        badge={selected && <DocumentStatusBadge docStatus={selected.doc_status} size="md" />}
        actions={
          selected && (
            <>
              {selected.doc_status === 'draft' && access.canSubmit && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleSubmit(selected)}
                  className={BTN_PRIMARY}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交盘点调账
                </button>
              )}
              {access.canPrint && (
                <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                  <Printer className="h-3.5 w-3.5" />
                  打印盘点单
                </button>
              )}
            </>
          )
        }
      >
        {drawerLoading || !selected ? (
          <WmsLoading />
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={selected.doc_status}
              action={
                selected.doc_status === 'draft' && access.canSubmit ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleSubmit(selected)}
                    className="rounded-lg bg-[#2F567E] px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    立即提交
                  </button>
                ) : undefined
              }
            />

            <DocumentConnectionsBar
              doctype="stock_reconciliation"
              docId={selected.id}
              docNo={selected.reco_no}
              compact
            />

            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                盘点盈亏明细（{(selected.items || []).length} 行）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                      <th className="px-3.5 py-2">SKU</th>
                      <th className="px-3 py-2">仓库</th>
                      <th className="px-3 py-2 text-right">账面 → 实盘</th>
                      <th className="px-3 py-2 text-right">盈亏差</th>
                      {access.canViewCost && !selected.cost_redacted && (
                        <th className="px-3 py-2 text-right">金额差 (CNY)</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selected.items || []).map((it) => (
                      <tr key={it.id}>
                        <td className="px-3.5 py-2">
                          <div className="font-mono font-semibold text-[#2F567E]">{it.item_code}</div>
                          <div className="text-slate-700">{it.item_name}</div>
                        </td>
                        <td className="px-3 py-2 text-slate-600">{it.warehouse_name}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatQty(it.current_qty)} <ArrowRight className="inline h-3 w-3 text-slate-400" />{' '}
                          <strong>{formatQty(it.counted_qty)}</strong>
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                            it.qty_diff > 0
                              ? 'text-emerald-700'
                              : it.qty_diff < 0
                                ? 'text-rose-600'
                                : 'text-slate-500'
                          }`}
                        >
                          {it.qty_diff > 0 ? '+' : ''}
                          {formatQty(it.qty_diff)}
                        </td>
                        {access.canViewCost && !selected.cost_redacted && (
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {formatMoney(it.value_diff, 'CNY')}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <DocumentTimeline doctype="stock_reconciliation" docId={selected.id} />
          </div>
        )}
      </WmsDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="wms"
        allowPrices={access.canViewCost && !selected?.cost_redacted}
      />
    </div>
  )
}
