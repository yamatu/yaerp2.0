'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Loader2,
  PackageCheck,
  Plus,
  Printer,
  ShoppingCart,
  Trash2,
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
import {
  buyingApi,
  type LookupWarehouse,
  type LookupWmsItem,
} from '@/lib/erp/crmBuyingApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpPoReceiveItemInput,
  ErpPurchaseOrder,
  ErpPurchaseOrderInput,
  ErpPurchaseOrderItemIn,
  ErpPurchaseOrderStatus,
  ErpSupplierGovernance,
} from '@/types/erpCrmBuying'
import {
  DialogModal,
  INPUT_CLS,
  InlineProgressBar,
  PO_STATUS_MAP,
  PaginationBar,
  ScorecardGradeBadge,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  formatDate,
  formatDateTime,
  formatMoney,
  toDateInput,
  todayISODate,
  type ToastNotice,
} from './buyingShared'

interface BuyingPurchaseOrdersSectionProps {
  search: string
  suppliers: ErpSupplierGovernance[]
  warehouses: LookupWarehouse[]
  wmsItems: LookupWmsItem[]
  canCreate: boolean
  canWrite: boolean
  canSubmit: boolean
  canCancel: boolean
  canDelete: boolean
  canPrint: boolean
  canViewCost: boolean
  readOnly: boolean
  openCreateSignal: number
  openPoId?: number | null
  onClearOpenPoId?: () => void
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
}

interface PoLineDraft {
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  unit: string
  unit_price: number
  expected_date: string
  notes: string
}

function emptyPoLine(): PoLineDraft {
  return {
    item_id: null,
    sku: '',
    product_name: '',
    specification: '',
    qty: 1,
    unit: '件',
    unit_price: 0,
    expected_date: addDaysISODate(14),
    notes: '',
  }
}

export function BuyingPurchaseOrdersSection({
  search,
  suppliers,
  warehouses,
  wmsItems,
  canCreate,
  canWrite,
  canSubmit,
  canCancel,
  canDelete,
  canPrint,
  canViewCost,
  readOnly,
  openCreateSignal,
  openPoId,
  onClearOpenPoId,
  onChanged,
  onToast,
}: BuyingPurchaseOrdersSectionProps) {
  const [list, setList] = useState<ErpPurchaseOrder[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [supplierFilter, setSupplierFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  // Detail Drawer
  const [selectedPo, setSelectedPo] = useState<ErpPurchaseOrder | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  // Create / Edit PO Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingPo, setEditingPo] = useState<ErpPurchaseOrder | null>(null)
  const [supplierId, setSupplierId] = useState('')
  const [orderDate, setOrderDate] = useState(todayISODate())
  const [expectedDate, setExpectedDate] = useState(addDaysISODate(14))
  const [currency, setCurrency] = useState('CNY')
  const [fxRate, setFxRate] = useState('1')
  const [taxRate, setTaxRate] = useState('0')
  const [paymentTerms, setPaymentTerms] = useState('月结 30 天')
  const [targetWarehouseId, setTargetWarehouseId] = useState('')
  const [isDropShip, setIsDropShip] = useState(false)
  const [isSubcontracted, setIsSubcontracted] = useState(false)
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<PoLineDraft[]>([emptyPoLine()])
  const [saving, setSaving] = useState(false)

  // Receive Stock Modal
  const [receiveTarget, setReceiveTarget] = useState<ErpPurchaseOrder | null>(null)
  const [receiveWarehouseId, setReceiveWarehouseId] = useState('')
  const [receiveNotes, setReceiveNotes] = useState('')
  const [receiveDrafts, setReceiveDrafts] = useState<
    Record<number, { accepted_qty: string; rejected_qty: string; batch_no: string }>
  >({})
  const [receiving, setReceiving] = useState(false)

  const supplierMap = useMemo(() => {
    const map = new Map<number, ErpSupplierGovernance>()
    suppliers.forEach((s) => map.set(s.id, s))
    return map
  }, [suppliers])

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await buyingApi.listPurchaseOrders({
        search: search.trim() || undefined,
        supplier_id: supplierFilter ? Number(supplierFilter) : undefined,
        status: statusFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setList(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      } else {
        onToast({ tone: 'error', message: res.message || '加载采购订单列表失败' })
      }
    } finally {
      setLoading(false)
    }
  }, [onToast, page, search, statusFilter, supplierFilter])

  useEffect(() => {
    setPage(1)
  }, [search, supplierFilter, statusFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openPoDetail = useCallback(
    async (id: number) => {
      setDetailLoading(true)
      try {
        const res = await buyingApi.getPurchaseOrder(id)
        if (res.code === 0 && res.data) {
          setSelectedPo(res.data)
        } else {
          onToast({ tone: 'error', message: res.message || '加载采购订单详情失败' })
        }
      } finally {
        setDetailLoading(false)
      }
    },
    [onToast],
  )

  useEffect(() => {
    if (openPoId && openPoId > 0) {
      void openPoDetail(openPoId)
      onClearOpenPoId?.()
    }
  }, [openPoId, openPoDetail, onClearOpenPoId])

  const openCreateModal = useCallback(() => {
    setEditingPo(null)
    setSupplierId('')
    setOrderDate(todayISODate())
    setExpectedDate(addDaysISODate(14))
    setCurrency('CNY')
    setFxRate('1')
    setTaxRate('0')
    setPaymentTerms('款到发货 / 月结 30 天')
    setTargetWarehouseId('')
    setIsDropShip(false)
    setIsSubcontracted(false)
    setNotes('')
    setCustomFields({})
    setLines([emptyPoLine()])
    setEditorOpen(true)
  }, [])

  useEffect(() => {
    if (openCreateSignal > 0 && canCreate && !readOnly) {
      openCreateModal()
    }
  }, [openCreateSignal, canCreate, readOnly, openCreateModal])

  const openEditModal = (po: ErpPurchaseOrder) => {
    setEditingPo(po)
    setSupplierId(String(po.supplier_id))
    setOrderDate(toDateInput(po.order_date) || todayISODate())
    setExpectedDate(toDateInput(po.expected_date) || addDaysISODate(14))
    setCurrency(po.currency || 'CNY')
    setFxRate(String(po.exchange_rate_cny || 1))
    setTaxRate(String(po.tax_rate || 0))
    setPaymentTerms(po.payment_terms || '')
    setTargetWarehouseId(po.target_warehouse_id ? String(po.target_warehouse_id) : '')
    setIsDropShip(Boolean(po.is_drop_ship))
    setIsSubcontracted(Boolean(po.is_subcontracted))
    setNotes(po.notes || '')
    setCustomFields(po.custom_fields || {})
    setLines(
      po.items && po.items.length > 0
        ? po.items.map((it) => ({
            item_id: it.item_id ?? null,
            sku: it.sku,
            product_name: it.product_name,
            specification: it.specification,
            qty: it.qty,
            unit: it.unit,
            unit_price: it.unit_price,
            expected_date: toDateInput(it.expected_date) || toDateInput(po.expected_date),
            notes: it.notes,
          }))
        : [emptyPoLine()],
    )
    setEditorOpen(true)
  }

  const chosenSupplier = useMemo(
    () => (supplierId ? supplierMap.get(Number(supplierId)) || null : null),
    [supplierId, supplierMap],
  )
  const supplierBlocked = Boolean(chosenSupplier?.prevent_po || chosenSupplier?.is_on_hold)
  const supplierWarned = Boolean(!supplierBlocked && (chosenSupplier?.warn_po || chosenSupplier?.scorecard_grade === 'C'))

  const computedTotals = useMemo(() => {
    const subtotal = lines.reduce(
      (sum, row) => sum + (Number(row.qty) || 0) * (Number(row.unit_price) || 0),
      0,
    )
    const rate = Math.max(0, Number(taxRate) || 0)
    const tax = subtotal * (rate / 100)
    const totalAmt = subtotal + tax
    const fx = Number(fxRate) || 1
    return { subtotal, tax, totalAmt, totalCny: totalAmt * fx }
  }, [fxRate, lines, taxRate])

  const handleSavePo = async () => {
    const supId = Number(supplierId)
    if (!supId) {
      onToast({ tone: 'warning', message: '请选择供应商' })
      return
    }
    if (supplierBlocked) {
      onToast({
        tone: 'error',
        message: `供应商「${chosenSupplier?.name}」当前处于 D 级禁采或冻结状态，禁止创建采购订单`,
      })
      return
    }
    const validItems: ErpPurchaseOrderItemIn[] = lines
      .filter((l) => l.product_name.trim() && Number(l.qty) > 0)
      .map((l) => ({
        item_id: l.item_id ?? null,
        sku: l.sku.trim(),
        product_name: l.product_name.trim(),
        specification: l.specification.trim(),
        qty: Number(l.qty),
        unit: l.unit.trim() || '件',
        unit_price: Math.max(0, Number(l.unit_price) || 0),
        expected_date: l.expected_date || expectedDate,
        warehouse_id: targetWarehouseId ? Number(targetWarehouseId) : null,
        notes: l.notes.trim(),
      }))
    if (validItems.length === 0) {
      onToast({ tone: 'warning', message: '请至少填写一行有效的采购物料明细' })
      return
    }

    setSaving(true)
    try {
      const payload: ErpPurchaseOrderInput = {
        supplier_id: supId,
        order_date: orderDate,
        expected_date: expectedDate || undefined,
        currency,
        exchange_rate_cny: Number(fxRate) || 1,
        tax_rate: Number(taxRate) || 0,
        payment_terms: paymentTerms.trim(),
        is_drop_ship: isDropShip,
        is_subcontracted: isSubcontracted,
        target_warehouse_id: targetWarehouseId ? Number(targetWarehouseId) : null,
        notes: notes.trim(),
        custom_fields: customFields,
        items: validItems,
      }
      const res = editingPo
        ? await buyingApi.updatePurchaseOrder(editingPo.id, payload)
        : await buyingApi.createPurchaseOrder(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存采购订单失败' })
        return
      }
      setEditorOpen(false)
      onToast({
        tone: res.data?.scorecard_warning ? 'warning' : 'success',
        message: res.data?.scorecard_warning
          ? `采购订单已保存（${res.data.scorecard_warning}）`
          : editingPo
            ? '采购订单已更新'
            : '采购订单草稿已创建',
      })
      if (selectedPo && res.data && selectedPo.id === res.data.id) {
        setSelectedPo(res.data)
      }
      await loadList()
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitPo = async (po: ErpPurchaseOrder) => {
    if (readOnly || !canSubmit) return
    setActionBusy(true)
    try {
      const res = await buyingApi.submitPurchaseOrder(po.id)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '提交采购订单失败' })
        return
      }
      onToast({
        tone: 'success',
        message:
          res.data?.doc_status === 'pending_approval'
            ? `采购订单 ${po.po_no} 已进入审批流，请前往「任务与审批」查看进度`
            : `采购订单 ${po.po_no} 已正式提交生效`,
      })
      if (selectedPo?.id === po.id && res.data) setSelectedPo(res.data)
      await loadList()
      onChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleCancelPo = async (po: ErpPurchaseOrder) => {
    if (readOnly || !canCancel) return
    if (!window.confirm(`确定取消采购订单 ${po.po_no} 吗？`)) return
    setActionBusy(true)
    try {
      const res = await buyingApi.cancelPurchaseOrder(po.id)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '取消采购订单失败' })
        return
      }
      onToast({ tone: 'warning', message: `采购订单 ${po.po_no} 已取消` })
      if (selectedPo?.id === po.id && res.data) setSelectedPo(res.data)
      await loadList()
      onChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleDeletePo = async (po: ErpPurchaseOrder) => {
    if (readOnly || !canDelete) return
    if (!window.confirm(`确定删除草稿采购订单 ${po.po_no} 吗？`)) return
    const res = await buyingApi.deletePurchaseOrder(po.id)
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '删除采购订单失败' })
      return
    }
    onToast({ tone: 'success', message: '采购订单已删除' })
    if (selectedPo?.id === po.id) setSelectedPo(null)
    await loadList()
    onChanged()
  }

  const openReceiveModal = async (po: ErpPurchaseOrder) => {
    let fullPo = po
    if (!po.items || po.items.length === 0) {
      const res = await buyingApi.getPurchaseOrder(po.id)
      if (res.code === 0 && res.data) fullPo = res.data
    }
    setReceiveTarget(fullPo)
    setReceiveWarehouseId(fullPo.target_warehouse_id ? String(fullPo.target_warehouse_id) : '')
    setReceiveNotes('')
    const nextDrafts: Record<number, { accepted_qty: string; rejected_qty: string; batch_no: string }> = {}
    for (const item of fullPo.items || []) {
      const remaining = Math.max(0, Number((item.qty - item.received_qty).toFixed(4)))
      nextDrafts[item.id] = {
        accepted_qty: remaining > 0 ? String(remaining) : '0',
        rejected_qty: '0',
        batch_no: '',
      }
    }
    setReceiveDrafts(nextDrafts)
  }

  const handleReceiveSubmit = async () => {
    if (!receiveTarget || readOnly || !canWrite) return
    const itemsPayload: ErpPoReceiveItemInput[] = []
    for (const item of receiveTarget.items || []) {
      const d = receiveDrafts[item.id]
      if (!d) continue
      const acc = Number(d.accepted_qty) || 0
      const rej = Number(d.rejected_qty) || 0
      if (acc <= 0 && rej <= 0) continue
      itemsPayload.push({
        po_item_id: item.id,
        accepted_qty: acc,
        rejected_qty: rej,
        warehouse_id: receiveWarehouseId ? Number(receiveWarehouseId) : item.warehouse_id ?? null,
        batch_no: d.batch_no.trim() || undefined,
      })
    }
    if (itemsPayload.length === 0) {
      onToast({ tone: 'warning', message: '请至少为一行录入大于 0 的实收合格或不良拒收数量' })
      return
    }
    setReceiving(true)
    try {
      const res = await buyingApi.receivePurchaseOrder(receiveTarget.id, {
        warehouse_id: receiveWarehouseId ? Number(receiveWarehouseId) : null,
        items: itemsPayload,
        notes: receiveNotes.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast({ tone: 'error', message: res.message || '采购入库收货失败' })
        return
      }
      const moves = res.data.stock_moves?.length || 0
      setReceiveTarget(null)
      onToast({
        tone: 'success',
        message:
          moves > 0
            ? `收货成功！已同步过账 ${moves} 笔 WMS 库存台账，当前入库进度 ${Math.round(res.data.purchase_order.per_received)}%`
            : `收货登记成功！当前入库进度 ${Math.round(res.data.purchase_order.per_received)}%`,
      })
      if (selectedPo?.id === receiveTarget.id) {
        setSelectedPo(res.data.purchase_order)
      }
      await loadList()
      onChanged()
    } finally {
      setReceiving(false)
    }
  }

  const printableDoc: PrintableDocumentData | null = useMemo(() => {
    if (!selectedPo) return null
    const sup = supplierMap.get(selectedPo.supplier_id)
    return {
      doctype: 'purchase_order',
      docTitle: '采购订单 (PO)',
      docNo: selectedPo.po_no,
      docDate: formatDate(selectedPo.order_date),
      dueDate: formatDate(selectedPo.expected_date),
      statusLabel: (PO_STATUS_MAP[selectedPo.status] || PO_STATUS_MAP.draft).label,
      currency: selectedPo.currency,
      partyLabel: '供应商',
      partyName: selectedPo.supplier_name || sup?.name || `供应商 #${selectedPo.supplier_id}`,
      partyContact: [sup?.contact_name, sup?.phone, sup?.email].filter(Boolean).join(' / '),
      metaFields: [
        { label: '付款条款', value: selectedPo.payment_terms || '-' },
        { label: '入库进度', value: `${Math.round(selectedPo.per_received)}%` },
      ],
      items: (selectedPo.items || []).map((it) => ({
        code: it.sku,
        name: it.product_name,
        spec: it.specification,
        uom: it.unit,
        qty: it.qty,
        unitPrice: it.unit_price,
        amount: it.amount,
        remark: it.notes,
      })),
      subtotal: selectedPo.subtotal_amount,
      taxAmount: selectedPo.tax_amount,
      grandTotal: selectedPo.total_amount,
      remark: selectedPo.notes,
      preparedBy: formatUserDisplayName(selectedPo.created_by_name),
    }
  }, [selectedPo, supplierMap])

  return (
    <div className="space-y-3">
      {/* Filter Strip */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-white p-3">
        <select
          value={supplierFilter}
          onChange={(e) => setSupplierFilter(e.target.value)}
          className="h-9 max-w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
        >
          <option value="">全部供应商</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.scorecard_grade ? ` [${s.scorecard_grade}级]` : ''}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
        >
          <option value="">全部订单状态</option>
          {(Object.keys(PO_STATUS_MAP) as ErpPurchaseOrderStatus[]).map((k) => (
            <option key={k} value={k}>
              {PO_STATUS_MAP[k].label}
            </option>
          ))}
        </select>
      </div>

      {/* PO Table & Mobile Cards */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载采购订单...
          </div>
        ) : list.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <ShoppingCart className="mx-auto mb-2.5 h-8 w-8 text-slate-300" />
            <div className="text-sm font-semibold text-slate-700">暂无标准采购订单 (PO)</div>
            <p className="mt-1 text-xs text-slate-400">
              可新建正式采购订单，或由询比价单 (RFQ) 定标 / 外贸采购工作台合并生成
            </p>
            {canCreate && !readOnly && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                新建采购订单
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-3">采购单号 / 日期</th>
                    <th className="px-3 py-3">供应商与评分卡</th>
                    <th className="px-3 py-3">状态</th>
                    <th className="px-3 py-3">已入库% / 已开票%</th>
                    {canViewCost && <th className="px-3 py-3 text-right">采购总额</th>}
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((po) => {
                    const sup = supplierMap.get(po.supplier_id)
                    const canReceive =
                      po.doc_status === 'submitted' && po.per_received < 100 && canWrite && !readOnly
                    return (
                      <tr key={po.id} className="transition hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void openPoDetail(po.id)}
                            className="group text-left"
                          >
                            <div className="font-mono text-xs font-bold text-[#2F567E] group-hover:underline">
                              {po.po_no}
                            </div>
                            <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                              下单 {formatDate(po.order_date)} · 预计交货 {formatDate(po.expected_date)}
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-slate-900">
                            {po.supplier_name || sup?.name || `供应商 #${po.supplier_id}`}
                          </div>
                          <div className="mt-1">
                            <ScorecardGradeBadge
                              grade={po.scorecard_grade || sup?.scorecard_grade}
                              warnPO={Boolean(po.scorecard_warning || sup?.warn_po)}
                              preventPO={Boolean(sup?.prevent_po)}
                              compact
                            />
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <DocumentStatusBadge docStatus={po.doc_status} businessStatus={po.status} />
                          {po.scorecard_warning && (
                            <div
                              title={po.scorecard_warning}
                              className="mt-1 flex max-w-[160px] items-center gap-1 truncate text-[10px] text-amber-700"
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span className="truncate">{po.scorecard_warning}</span>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            <InlineProgressBar label="已入库" percent={po.per_received} tone="emerald" />
                            <InlineProgressBar label="已开票" percent={po.per_billed} tone="indigo" />
                          </div>
                        </td>
                        {canViewCost && (
                          <td className="px-3 py-3 text-right font-mono tabular-nums">
                            <div className="font-bold text-slate-900">
                              {formatMoney(po.total_amount, po.currency)}
                            </div>
                            {po.currency !== 'CNY' && (
                              <div className="text-[10px] text-slate-400">
                                折合 {formatMoney(po.total_amount_cny, 'CNY')}
                              </div>
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {po.doc_status === 'draft' && canSubmit && !readOnly && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => void handleSubmitPo(po)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                提交
                              </button>
                            )}
                            {canReceive && (
                              <button
                                type="button"
                                onClick={() => void openReceiveModal(po)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566]"
                              >
                                <PackageCheck className="h-3 w-3" />
                                入库收货
                              </button>
                            )}
                            {po.doc_status === 'draft' && canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const full = await buyingApi.getPurchaseOrder(po.id)
                                  openEditModal(full.code === 0 && full.data ? full.data : po)
                                }}
                                aria-label="编辑采购订单"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {po.doc_status === 'draft' && canDelete && !readOnly && (
                              <button
                                type="button"
                                onClick={() => void handleDeletePo(po)}
                                aria-label="删除采购订单"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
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

            {/* Mobile Cards */}
            <div className="divide-y divide-slate-100 lg:hidden">
              {list.map((po) => {
                const sup = supplierMap.get(po.supplier_id)
                const canReceive =
                  po.doc_status === 'submitted' && po.per_received < 100 && canWrite && !readOnly
                return (
                  <div key={po.id} className="space-y-2.5 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void openPoDetail(po.id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="font-mono text-xs font-bold text-[#2F567E]">{po.po_no}</div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {po.supplier_name || sup?.name}
                        </div>
                      </button>
                      <DocumentStatusBadge docStatus={po.doc_status} businessStatus={po.status} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <ScorecardGradeBadge
                        grade={po.scorecard_grade || sup?.scorecard_grade}
                        warnPO={Boolean(po.scorecard_warning || sup?.warn_po)}
                        preventPO={Boolean(sup?.prevent_po)}
                        compact
                      />
                      {canViewCost && (
                        <span className="font-mono font-bold text-slate-900">
                          {formatMoney(po.total_amount, po.currency)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <InlineProgressBar label="已入库" percent={po.per_received} tone="emerald" />
                      <InlineProgressBar label="已开票" percent={po.per_billed} tone="indigo" />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void openPoDetail(po.id)}
                        className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700"
                      >
                        查看详情
                      </button>
                      {po.doc_status === 'draft' && canSubmit && !readOnly && (
                        <button
                          type="button"
                          onClick={() => void handleSubmitPo(po)}
                          className="inline-flex h-9 items-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                        >
                          提交
                        </button>
                      )}
                      {canReceive && (
                        <button
                          type="button"
                          onClick={() => void openReceiveModal(po)}
                          className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                        >
                          <PackageCheck className="h-3.5 w-3.5" />
                          一键入库收货
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            <PaginationBar page={page} size={20} total={total} onPageChange={setPage} />
          </>
        )}
      </div>

      {/* PO Detail Slide-Over Drawer */}
      <SlideDrawer
        open={Boolean(selectedPo)}
        onClose={() => setSelectedPo(null)}
        title={selectedPo?.po_no || ''}
        subtitle={
          selectedPo
            ? `供应商：${selectedPo.supplier_name || `#${selectedPo.supplier_id}`} · 下单日期：${formatDate(selectedPo.order_date)} · 承诺交期：${formatDate(selectedPo.expected_date)}`
            : ''
        }
        widthClass="max-w-4xl"
        headerBadge={
          selectedPo && (
            <DocumentStatusBadge
              docStatus={selectedPo.doc_status}
              businessStatus={selectedPo.status}
              size="md"
            />
          )
        }
        headerActions={
          selectedPo && (
            <>
              {canPrint && (
                <button
                  type="button"
                  onClick={() => setPrintOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="h-3.5 w-3.5" />
                  打印采购单
                </button>
              )}
              {!readOnly && selectedPo.doc_status === 'draft' && canSubmit && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleSubmitPo(selectedPo)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交生效
                </button>
              )}
              {!readOnly &&
                selectedPo.doc_status === 'submitted' &&
                selectedPo.per_received < 100 &&
                canWrite && (
                  <button
                    type="button"
                    onClick={() => void openReceiveModal(selectedPo)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
                  >
                    <PackageCheck className="h-3.5 w-3.5" />
                    一键按入库收货
                  </button>
                )}
              {!readOnly && selectedPo.doc_status === 'submitted' && canCancel && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleCancelPo(selectedPo)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Ban className="h-3.5 w-3.5" />
                  取消订单
                </button>
              )}
            </>
          )
        }
      >
        {detailLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载采购订单详情...
          </div>
        ) : (
          selectedPo && (
            <>
              <DocumentNextActionBanner docStatus={selectedPo.doc_status} />

              {selectedPo.scorecard_warning && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-300/80 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    <strong className="font-semibold">供应商评分卡预警：</strong>
                    {selectedPo.scorecard_warning}
                  </span>
                </div>
              )}

              <DocumentConnectionsBar
                doctype="purchase_order"
                docId={selectedPo.id}
                docNo={selectedPo.po_no}
                targets={[
                  {
                    doctype: 'purchase_receipt',
                    label: '采购入库单',
                    module_key: 'wms',
                    onCreate:
                      selectedPo.doc_status === 'submitted' && selectedPo.per_received < 100
                        ? () => void openReceiveModal(selectedPo)
                        : undefined,
                    disableCreate:
                      selectedPo.doc_status !== 'submitted' || selectedPo.per_received >= 100,
                  },
                  {
                    doctype: 'ap_bill',
                    label: '应付账单 (AP)',
                    module_key: 'finance',
                    createHref: `/erp/finance?tab=ap&action=new&po_id=${selectedPo.id}`,
                    disableCreate: selectedPo.doc_status !== 'submitted',
                  },
                  {
                    doctype: 'rfq',
                    label: '来源询比价单',
                    module_key: 'procurement',
                    disableCreate: true,
                  },
                  {
                    doctype: 'trade_order',
                    label: '关联外贸订单',
                    module_key: 'trade',
                    disableCreate: true,
                  },
                ]}
              />

              {/* PO Summary + Dual Progress Bars */}
              <section className="rounded-xl border border-slate-200/80 bg-white p-4 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <InlineProgressBar
                    label="入库收货进度"
                    percent={selectedPo.per_received}
                    tone="emerald"
                  />
                  <InlineProgressBar
                    label="对账开票进度"
                    percent={selectedPo.per_billed}
                    tone="indigo"
                  />
                </div>
                <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-400">供应商评分</dt>
                    <dd className="mt-0.5">
                      <ScorecardGradeBadge
                        grade={
                          selectedPo.scorecard_grade ||
                          supplierMap.get(selectedPo.supplier_id)?.scorecard_grade
                        }
                        warnPO={Boolean(selectedPo.scorecard_warning)}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">付款条款</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">
                      {selectedPo.payment_terms || '-'}
                    </dd>
                  </div>
                  {canViewCost && (
                    <>
                      <div>
                        <dt className="text-slate-400">含税总额（原币）</dt>
                        <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                          {formatMoney(selectedPo.total_amount, selectedPo.currency)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">折合人民币 (CNY)</dt>
                        <dd className="mt-0.5 font-mono text-sm font-bold text-[#2F567E]">
                          {formatMoney(selectedPo.total_amount_cny, 'CNY')}
                        </dd>
                      </div>
                    </>
                  )}
                  <div>
                    <dt className="text-slate-400">制单人</dt>
                    <dd className="mt-0.5 text-slate-700">
                      {formatUserDisplayName(selectedPo.created_by_name) || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">提交时间</dt>
                    <dd className="mt-0.5 text-slate-700 tabular-nums">
                      {formatDateTime(selectedPo.submitted_at)}
                    </dd>
                  </div>
                </dl>
              </section>

              {/* PO Line Items */}
              <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                  采购明细行（{selectedPo.items?.length || 0} 行）
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">SKU / 品名规格</th>
                        <th className="px-3 py-2 text-right">订购量</th>
                        <th className="px-3 py-2 text-right">已收 (合格/拒收)</th>
                        {canViewCost && (
                          <>
                            <th className="px-3 py-2 text-right">单价</th>
                            <th className="px-3 py-2 text-right">金额</th>
                          </>
                        )}
                        <th className="px-3 py-2">关联外贸单</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(selectedPo.items || []).map((it, idx) => (
                        <tr key={it.id || idx}>
                          <td className="px-3 py-2 text-slate-400">{it.line_no || idx + 1}</td>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">
                              {it.sku ? `[${it.sku}] ` : ''}
                              {it.product_name}
                            </div>
                            {it.specification && (
                              <div className="text-[11px] text-slate-500">{it.specification}</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                            {it.qty} {it.unit}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            <span className="font-semibold text-emerald-700">{it.accepted_qty}</span>
                            {it.rejected_qty > 0 && (
                              <span className="ml-1 text-rose-600">/ 拒 {it.rejected_qty}</span>
                            )}
                          </td>
                          {canViewCost && (
                            <>
                              <td className="px-3 py-2 text-right font-mono tabular-nums">
                                {formatMoney(it.unit_price, selectedPo.currency)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                                {formatMoney(it.amount, selectedPo.currency)}
                              </td>
                            </>
                          )}
                          <td className="px-3 py-2">
                            {it.trade_order_id ? (
                              <Link
                                href={`/trade?view=orders&orderId=${it.trade_order_id}`}
                                className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-indigo-700 hover:underline"
                              >
                                {it.trade_order_no || `#${it.trade_order_id}`}
                                <ExternalLink className="h-3 w-3" />
                              </Link>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <CustomFieldsSection
                doctype="purchase_order"
                value={selectedPo.custom_fields}
                readOnly
              />

              <DocumentTimeline doctype="purchase_order" docId={selectedPo.id} />
            </>
          )
        )}
      </SlideDrawer>

      {/* Create / Edit PO Modal (with C-level Warning & D-level Block) */}
      <DialogModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingPo ? `编辑采购订单 · ${editingPo.po_no}` : '新建标准采购订单 (PO)'}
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
              disabled={saving || supplierBlocked}
              onClick={() => void handleSavePo()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存采购订单
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">
                供应商 <span className="text-rose-500">*</span>
              </span>
              <select
                value={supplierId}
                onChange={(e) => {
                  const id = e.target.value
                  setSupplierId(id)
                  const sup = supplierMap.get(Number(id))
                  if (sup?.default_currency) {
                    setCurrency(sup.default_currency)
                    setFxRate(sup.default_currency === 'USD' ? '7.2' : '1')
                  }
                }}
                className={INPUT_CLS}
              >
                <option value="">请选择供应商...</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.supplier_code ? `[${s.supplier_code}] ` : ''}
                    {s.name}
                    {s.scorecard_grade ? ` · ${s.scorecard_grade}级 (${s.scorecard_score.toFixed(0)}分)` : ''}
                    {s.prevent_po || s.is_on_hold ? ' 【已禁采】' : s.warn_po ? ' 【预警】' : ''}
                  </option>
                ))}
              </select>
            </label>

            {supplierBlocked && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 sm:col-span-2">
                <Ban className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div>
                  <strong className="font-semibold">D 级禁采拦截：</strong>
                  供应商「{chosenSupplier?.name}」当前评分等级为 D 级或处于冻结状态，系统禁止向其下达新采购订单。请先改善绩效重算评分或更换合格供应商。
                </div>
              </div>
            )}

            {supplierWarned && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 sm:col-span-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <strong className="font-semibold">C 级供应商采购预警：</strong>
                  供应商「{chosenSupplier?.name}」绩效评级为 C 级（{chosenSupplier?.scorecard_score.toFixed(1)} 分），存在交期或来料波动风险，下单前请重点复核交期与质检条款。
                </div>
              </div>
            )}

            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">下单日期</span>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">承诺交期</span>
              <input
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">币种</span>
                <select
                  value={currency}
                  onChange={(e) => {
                    setCurrency(e.target.value)
                    setFxRate(e.target.value === 'USD' ? '7.2' : e.target.value === 'EUR' ? '7.8' : '1')
                  }}
                  className={INPUT_CLS}
                >
                  <option value="CNY">CNY</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">汇率</span>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={fxRate}
                  onChange={(e) => setFxRate(e.target.value)}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-700">税率 (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="1"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">目标收货仓（选填）</span>
              <select
                value={targetWarehouseId}
                onChange={(e) => setTargetWarehouseId(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="">默认主仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    [{w.code}] {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-700">付款条款</span>
              <input
                type="text"
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <div className="flex flex-wrap gap-4 sm:col-span-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={isDropShip}
                  onChange={(e) => setIsDropShip(e.target.checked)}
                  className="h-4 w-4 accent-[#2F567E]"
                />
                <span>供应商直发客户 (Drop Ship)</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={isSubcontracted}
                  onChange={(e) => setIsSubcontracted(e.target.checked)}
                  className="h-4 w-4 accent-[#2F567E]"
                />
                <span>委外加工采购订单</span>
              </label>
            </div>
          </div>

          {/* PO Lines */}
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">采购物料明细</span>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyPoLine()])}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#2F567E]"
              >
                <Plus className="h-3 w-3" />
                新增一行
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
                                  unit_price: found.standard_cost ?? found.valuation_rate ?? it.unit_price,
                                }
                              : it,
                          ),
                        )
                      }
                    }}
                    className="h-8 rounded-md border border-slate-200 px-2 text-xs sm:col-span-12"
                  >
                    <option value="">从物料主档快速带入（选填）...</option>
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
                  placeholder="物料品名 *"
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
                  placeholder="数量"
                  className="h-8 rounded-md border border-slate-200 px-2 text-right text-xs tabular-nums sm:col-span-2"
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={row.unit_price}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((it, i) =>
                        i === idx ? { ...it, unit_price: Number(e.target.value) || 0 } : it,
                      ),
                    )
                  }
                  placeholder="单价"
                  className="h-8 rounded-md border border-slate-200 px-2 text-right text-xs tabular-nums sm:col-span-2"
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

            <div className="flex flex-wrap justify-end gap-4 pt-2 text-xs text-slate-600 tabular-nums">
              <span>小计：{formatMoney(computedTotals.subtotal, currency)}</span>
              {computedTotals.tax > 0 && <span>税额：{formatMoney(computedTotals.tax, currency)}</span>}
              <span className="font-bold text-slate-900">
                含税合计：{formatMoney(computedTotals.totalAmt, currency)}
              </span>
              {currency !== 'CNY' && (
                <span className="font-semibold text-[#2F567E]">
                  折合：{formatMoney(computedTotals.totalCny, 'CNY')}
                </span>
              )}
            </div>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">订单备注</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={TEXTAREA_CLS}
            />
          </label>

          <CustomFieldsSection
            doctype="purchase_order"
            value={customFields}
            onChange={setCustomFields}
          />
        </div>
      </DialogModal>

      {/* One-Click Receive Stock Modal */}
      <DialogModal
        open={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title={`一键按入库收货 · ${receiveTarget?.po_no || ''}`}
        subtitle="登记合格实收量与不良拒收量，启用 WMS 时将自动事务过账库存台账并同步回写 PO 入库进度"
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setReceiveTarget(null)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={receiving}
              onClick={() => void handleReceiveSubmit()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {receiving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PackageCheck className="h-3.5 w-3.5" />
              )}
              确认入库收货
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          {warehouses.length > 0 && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">入库目标仓库</span>
              <select
                value={receiveWarehouseId}
                onChange={(e) => setReceiveWarehouseId(e.target.value)}
                className={INPUT_CLS}
              >
                <option value="">按订单默认仓库入库</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    [{w.code}] {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="space-y-2">
            {(receiveTarget?.items || []).map((item) => {
              const remaining = Math.max(0, Number((item.qty - item.received_qty).toFixed(4)))
              const d = receiveDrafts[item.id] || {
                accepted_qty: String(remaining),
                rejected_qty: '0',
                batch_no: '',
              }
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
                    <span className="font-mono text-slate-500 tabular-nums">
                      订购 {item.qty} · 已收 {item.received_qty} · 剩余待收{' '}
                      <strong className="text-[#2F567E]">{remaining}</strong> {item.unit}
                    </span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="block">
                      <span className="mb-0.5 block text-[10px] text-emerald-700 font-medium">
                        本次合格实收量
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={d.accepted_qty}
                        onChange={(e) =>
                          setReceiveDrafts((prev) => ({
                            ...prev,
                            [item.id]: { ...d, accepted_qty: e.target.value },
                          }))
                        }
                        className={`${INPUT_CLS} tabular-nums`}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-0.5 block text-[10px] text-rose-700 font-medium">
                        本次不良拒收量
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={d.rejected_qty}
                        onChange={(e) =>
                          setReceiveDrafts((prev) => ({
                            ...prev,
                            [item.id]: { ...d, rejected_qty: e.target.value },
                          }))
                        }
                        className={`${INPUT_CLS} tabular-nums`}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-0.5 block text-[10px] text-slate-500">批次号（选填）</span>
                      <input
                        type="text"
                        value={d.batch_no}
                        onChange={(e) =>
                          setReceiveDrafts((prev) => ({
                            ...prev,
                            [item.id]: { ...d, batch_no: e.target.value },
                          }))
                        }
                        placeholder="如 BATCH-202604"
                        className={INPUT_CLS}
                      />
                    </label>
                  </div>
                </div>
              )
            })}
          </div>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">收货验收备注</span>
            <textarea
              rows={2}
              value={receiveNotes}
              onChange={(e) => setReceiveNotes(e.target.value)}
              placeholder="选填，如物流运单号或包装验收情况"
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>

      {/* Enterprise Print Preview Modal */}
      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="procurement"
        allowPrices={canViewCost}
      />
    </div>
  )
}
