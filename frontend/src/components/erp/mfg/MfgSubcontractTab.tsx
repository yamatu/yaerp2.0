'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Eye,
  Loader2,
  PackageCheck,
  PencilLine,
  Plus,
  Printer,
  Send,
  Trash2,
  Truck,
} from 'lucide-react'
import {
  DocumentConnectionsBar,
  DocumentNextActionBanner,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import { mfgApi } from '@/lib/erp/mfgQcApi'
import type {
  ErpBom,
  ErpSubcontractOrder,
  ErpSubcontractOrderInput,
  ErpSubcontractOrderItemInput,
  ErpSubcontractReceipt,
  ErpSubcontractReceiptInput,
  LookupItemOption,
  LookupSupplierOption,
  LookupWarehouseOption,
  SubcontractIssueItemInput,
} from '@/types/erpMfgQc'
import {
  BTN_DANGER,
  BTN_EMERALD,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CostAmount,
  EmptyBox,
  fmtDate,
  fmtDateTime,
  fmtNum,
  FormModal,
  InlineBanner,
  INPUT_CLS,
  LABEL_CLS,
  SELECT_CLS,
  SlideDrawer,
  SUBCONTRACT_STATUS_LABELS,
  TEXTAREA_CLS,
  todayIsoDate,
} from './mfgShared'

export interface MfgSubcontractTabProps {
  search: string
  statusFilter: string
  items: LookupItemOption[]
  warehouses: LookupWarehouseOption[]
  suppliers: LookupSupplierOption[]
  canCreate: boolean
  canWrite: boolean
  canDelete: boolean
  canSubmit: boolean
  canViewCost: boolean
  readOnly: boolean
  autoCreateSignal?: number
  openDocId?: number | null
  onClearOpenDoc?: () => void
  onChanged?: () => void
}

type SubView = 'orders' | 'receipts'

export function MfgSubcontractTab({
  search,
  statusFilter,
  items,
  warehouses,
  suppliers,
  canCreate,
  canWrite,
  canDelete,
  canSubmit,
  canViewCost,
  readOnly,
  autoCreateSignal,
  openDocId,
  onClearOpenDoc,
  onChanged,
}: MfgSubcontractTabProps) {
  const [subView, setSubView] = useState<SubView>('orders')
  const [orders, setOrders] = useState<ErpSubcontractOrder[]>([])
  const [receipts, setReceipts] = useState<ErpSubcontractReceipt[]>([])
  const [boms, setBoms] = useState<ErpBom[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyAction, setBusyAction] = useState('')

  // Order Detail Drawer
  const [selectedOrder, setSelectedOrder] = useState<ErpSubcontractOrder | null>(null)
  const [drawerTab, setDrawerTab] = useState<'detail' | 'connections' | 'timeline'>('detail')
  const [printOpen, setPrintOpen] = useState(false)

  // Receipt Detail Drawer
  const [selectedReceipt, setSelectedReceipt] = useState<ErpSubcontractReceipt | null>(null)

  // Create / Edit Subcontract Order Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<ErpSubcontractOrderInput>({
    supplier_id: null,
    supplier_name: '',
    source_warehouse_id: null,
    supplier_warehouse_id: null,
    target_warehouse_id: null,
    order_date: todayIsoDate(),
    required_date: null,
    additional_cost: 0,
    notes: '',
    items: [],
  })

  // Issue Materials to Subcontractor Warehouse Modal
  const [issueOpen, setIssueOpen] = useState(false)
  const [issueTargetOrder, setIssueTargetOrder] = useState<ErpSubcontractOrder | null>(null)
  const [issueItems, setIssueItems] = useState<SubcontractIssueItemInput[]>([])
  const [issueSourceWh, setIssueSourceWh] = useState<number | null>(null)
  const [issueSupplierWh, setIssueSupplierWh] = useState<number | null>(null)
  const [issueAllowNeg, setIssueAllowNeg] = useState(false)

  // Create Subcontract Receipt Modal
  const [receiptModalOpen, setReceiptModalOpen] = useState(false)
  const [receiptForm, setReceiptForm] = useState<ErpSubcontractReceiptInput>({
    subcontract_order_id: 0,
    supplier_warehouse_id: null,
    target_warehouse_id: null,
    rejected_warehouse_id: null,
    additional_cost: 0,
    allow_negative: false,
    auto_submit: true,
    notes: '',
    items: [],
  })

  const canMutateCreate = canCreate && !readOnly
  const canMutateWrite = canWrite && !readOnly
  const canMutateDelete = canDelete && !readOnly
  const canMutateSubmit = canSubmit && !readOnly

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [ordRes, rcpRes, bomRes] = await Promise.all([
        mfgApi.listSubcontractOrders({ search: search || undefined, status: statusFilter || undefined }),
        mfgApi.listSubcontractReceipts(),
        mfgApi.listBoms({ active: true }),
      ])
      if (ordRes.code !== 0) {
        setError(ordRes.message || '加载委外加工单失败')
        return
      }
      setOrders(Array.isArray(ordRes.data) ? ordRes.data : [])
      if (rcpRes.code === 0 && Array.isArray(rcpRes.data)) setReceipts(rcpRes.data)
      if (bomRes.code === 0 && Array.isArray(bomRes.data)) setBoms(bomRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载委外加工数据失败')
    } finally {
      setLoading(false)
    }
  }, [search, statusFilter])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const openOrderDetail = useCallback(async (id: number) => {
    setDrawerTab('detail')
    const res = await mfgApi.getSubcontractOrder(id)
    if (res.code === 0 && res.data) {
      setSelectedOrder(res.data)
    } else {
      setError(res.message || '获取委外加工单详情失败')
    }
  }, [])

  useEffect(() => {
    if (openDocId && openDocId > 0) {
      void openOrderDetail(openDocId)
      onClearOpenDoc?.()
    }
  }, [onClearOpenDoc, openDocId, openOrderDetail])

  const subcontractorWarehouses = useMemo(
    () => warehouses.filter((w) => w.warehouse_type === 'subcontractor'),
    [warehouses],
  )
  const warehouseName = (id?: number | null) =>
    id ? warehouses.find((w) => w.id === id)?.name || `仓库 #${id}` : '-'

  const openOrderEditor = useCallback((order?: ErpSubcontractOrder) => {
    if (order) {
      setEditingId(order.id)
      setForm({
        supplier_id: order.supplier_id ?? null,
        supplier_name: order.supplier_name,
        purchase_order_id: order.purchase_order_id ?? null,
        trade_order_id: order.trade_order_id ?? null,
        source_warehouse_id: order.source_warehouse_id ?? null,
        supplier_warehouse_id: order.supplier_warehouse_id ?? null,
        target_warehouse_id: order.target_warehouse_id ?? null,
        order_date: fmtDate(order.order_date) === '-' ? todayIsoDate() : fmtDate(order.order_date),
        required_date: order.required_date ? fmtDate(order.required_date) : null,
        additional_cost: order.additional_cost || 0,
        notes: order.notes || '',
        items: (order.items || []).map((it, idx) => ({
          line_no: idx + 1,
          item_id: it.item_id,
          item_sku: it.item_sku,
          item_name: it.item_name,
          bom_id: it.bom_id ?? null,
          qty: it.qty,
          uom: it.uom || '件',
          service_unit_cost: it.service_unit_cost || 0,
        })),
      })
    } else {
      setEditingId(null)
      const defWh = warehouses[0]?.id ?? null
      const subWh = subcontractorWarehouses[0]?.id ?? defWh
      setForm({
        supplier_id: suppliers[0]?.id ?? null,
        supplier_name: suppliers[0]?.name || '',
        source_warehouse_id: defWh,
        supplier_warehouse_id: subWh,
        target_warehouse_id: defWh,
        order_date: todayIsoDate(),
        required_date: null,
        additional_cost: 0,
        notes: '',
        items: [
          {
            line_no: 1,
            item_id: boms[0]?.item_id || 0,
            item_sku: boms[0]?.item_sku || '',
            item_name: boms[0]?.item_name || '',
            bom_id: boms[0]?.id ?? null,
            qty: 100,
            uom: boms[0]?.uom || '件',
            service_unit_cost: 15,
          },
        ],
      })
    }
    setEditorOpen(true)
  }, [boms, subcontractorWarehouses, suppliers, warehouses])

  useEffect(() => {
    if (autoCreateSignal && autoCreateSignal > 0 && canMutateCreate) {
      openOrderEditor()
    }
  }, [autoCreateSignal, canMutateCreate, openOrderEditor])

  const updateOrderItem = (idx: number, patch: Partial<ErpSubcontractOrderItemInput>) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((row, i) => (i === idx ? { ...row, ...patch } : row)),
    }))
  }

  const saveOrder = async () => {
    if (!form.supplier_name.trim()) {
      setError('请选择或填写委外加工商名称')
      return
    }
    const validItems = form.items.filter((it) => it.item_sku.trim() || it.bom_id)
    if (validItems.length === 0) {
      setError('请至少维护 1 条委外加工成品明细')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload: ErpSubcontractOrderInput = {
        ...form,
        supplier_name: form.supplier_name.trim(),
        items: validItems.map((it, idx) => ({
          ...it,
          line_no: idx + 1,
          qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
        })),
      }
      const res = editingId
        ? await mfgApi.updateSubcontractOrder(editingId, payload)
        : await mfgApi.createSubcontractOrder(payload)
      if (res.code !== 0) {
        setError(res.message || '保存委外加工单失败')
        return
      }
      setEditorOpen(false)
      setNotice(editingId ? '委外加工单已更新' : '委外加工单已创建')
      await loadAll()
      if (res.data) setSelectedOrder(res.data)
      onChanged?.()
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitOrder = async (order: ErpSubcontractOrder) => {
    setBusyAction('submit-order')
    setError('')
    try {
      const res = await mfgApi.submitSubcontractOrder(order.id)
      if (res.code !== 0) {
        setError(res.message || '提交委外加工单失败')
        return
      }
      setNotice(`委外加工单 ${order.sco_no} 已提交下达`)
      if (res.data) setSelectedOrder(res.data)
      await loadAll()
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const openIssueModal = (order: ErpSubcontractOrder) => {
    setIssueTargetOrder(order)
    setIssueSourceWh(order.source_warehouse_id ?? warehouses[0]?.id ?? null)
    setIssueSupplierWh(order.supplier_warehouse_id ?? subcontractorWarehouses[0]?.id ?? warehouses[0]?.id ?? null)
    setIssueAllowNeg(false)
    setIssueItems(
      (order.supplied_items || []).map((si) => ({
        supplied_item_id: si.id,
        rm_item_id: si.rm_item_id,
        qty: Math.max(0, Number((si.required_qty - si.supplied_qty).toFixed(4))),
        source_warehouse_id: si.source_warehouse_id ?? order.source_warehouse_id ?? null,
      })),
    )
    setIssueOpen(true)
  }

  const submitIssue = async () => {
    if (!issueTargetOrder) return
    setBusyAction('issue-sub')
    setError('')
    try {
      const res = await mfgApi.issueSubcontractMaterials(issueTargetOrder.id, {
        source_warehouse_id: issueSourceWh,
        supplier_warehouse_id: issueSupplierWh,
        allow_negative: issueAllowNeg,
        items: issueItems.filter((it) => it.qty > 0),
      })
      if (res.code !== 0) {
        setError(res.message || '发料至委外仓失败')
        return
      }
      setIssueOpen(false)
      setNotice(`已将原料发料至委外仓（${issueTargetOrder.sco_no}）`)
      if (res.data) setSelectedOrder(res.data)
      await loadAll()
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const openCreateReceiptModal = (order: ErpSubcontractOrder) => {
    const rejectedWh = warehouses.find((w) => w.warehouse_type === 'rejected')?.id ?? null
    setReceiptForm({
      subcontract_order_id: order.id,
      supplier_warehouse_id: order.supplier_warehouse_id ?? null,
      target_warehouse_id: order.target_warehouse_id ?? warehouses[0]?.id ?? null,
      rejected_warehouse_id: rejectedWh,
      additional_cost: order.additional_cost || 0,
      allow_negative: false,
      auto_submit: true,
      notes: '',
      items: (order.items || []).map((it) => ({
        subcontract_order_item_id: it.id,
        item_id: it.item_id,
        item_sku: it.item_sku,
        item_name: it.item_name,
        bom_id: it.bom_id ?? null,
        accepted_qty: Math.max(0, Number((it.qty - it.received_qty).toFixed(4))),
        rejected_qty: 0,
        process_loss_qty: 0,
        service_unit_cost: it.service_unit_cost || 0,
      })),
    })
    setReceiptModalOpen(true)
  }

  const submitCreateReceipt = async () => {
    if (!receiptForm.subcontract_order_id) return
    const validItems = receiptForm.items.filter((it) => it.accepted_qty > 0 || it.rejected_qty > 0)
    if (validItems.length === 0) {
      setError('请录入至少 1 条大于 0 的收货数量')
      return
    }
    setBusyAction('create-receipt')
    setError('')
    try {
      const res = await mfgApi.createSubcontractReceipt({
        ...receiptForm,
        items: validItems,
      })
      if (res.code !== 0) {
        setError(res.message || '委外完工入库失败')
        return
      }
      setReceiptModalOpen(false)
      setNotice(
        receiptForm.auto_submit
          ? '委外入库单已提交：已自动倒冲委外仓原料并按「原料 + 加工费 + 附加费」归集成品入库成本'
          : '已保存委外入库单草稿',
      )
      await loadAll()
      if (selectedOrder) await openOrderDetail(selectedOrder.id)
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleSubmitReceipt = async (rcp: ErpSubcontractReceipt) => {
    setBusyAction('submit-receipt')
    setError('')
    try {
      const res = await mfgApi.submitSubcontractReceipt(rcp.id, { allow_negative: false })
      if (res.code !== 0) {
        setError(res.message || '提交委外入库单失败')
        return
      }
      setNotice(`委外入库单 ${rcp.receipt_no} 已提交入库并自动倒冲原料`)
      if (res.data) setSelectedReceipt(res.data)
      await loadAll()
      onChanged?.()
    } finally {
      setBusyAction('')
    }
  }

  const handleDeleteOrder = async (order: ErpSubcontractOrder) => {
    if (!window.confirm(`确认删除委外加工单 ${order.sco_no}？`)) return
    const res = await mfgApi.deleteSubcontractOrder(order.id)
    if (res.code !== 0) {
      setError(res.message || '删除委外加工单失败')
      return
    }
    if (selectedOrder?.id === order.id) setSelectedOrder(null)
    setNotice(`已删除委外加工单 ${order.sco_no}`)
    await loadAll()
    onChanged?.()
  }

  const printableOrder = useMemo<PrintableDocumentData | null>(() => {
    if (!selectedOrder) return null
    return {
      doctype: 'subcontract_order',
      docTitle: '委外加工单',
      docNo: selectedOrder.sco_no,
      docDate: fmtDate(selectedOrder.order_date),
      statusLabel: SUBCONTRACT_STATUS_LABELS[selectedOrder.status] || selectedOrder.status,
      currency: 'CNY',
      partyLabel: '委外加工商',
      partyName: selectedOrder.supplier_name,
      metaFields: [
        { label: '发料原料仓', value: warehouseName(selectedOrder.source_warehouse_id) },
        { label: '委外虚拟仓', value: warehouseName(selectedOrder.supplier_warehouse_id) },
        { label: '成品回仓', value: warehouseName(selectedOrder.target_warehouse_id) },
        { label: '要求交期', value: fmtDate(selectedOrder.required_date) },
      ],
      items: (selectedOrder.items || []).map((it) => ({
        code: it.item_sku,
        name: it.item_name,
        spec: it.bom_no ? `BOM: ${it.bom_no}` : undefined,
        uom: it.uom,
        qty: it.qty,
        unitPrice: canViewCost && !selectedOrder.cost_hidden ? it.service_unit_cost : undefined,
        amount: canViewCost && !selectedOrder.cost_hidden ? it.total_unit_cost * it.qty : undefined,
      })),
      grandTotal: canViewCost && !selectedOrder.cost_hidden ? selectedOrder.total_cost : undefined,
      remark: selectedOrder.notes,
    }
  }, [canViewCost, selectedOrder, warehouses])

  return (
    <div className="space-y-3.5">
      {error && <InlineBanner tone="error" message={error} onClose={() => setError('')} />}
      {notice && <InlineBanner tone="success" message={notice} onClose={() => setNotice('')} />}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1">
          <button
            type="button"
            onClick={() => setSubView('orders')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition ${
              subView === 'orders'
                ? 'bg-[#2F567E] text-white shadow-2xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <Truck className="h-3.5 w-3.5" />
            委外加工单 ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('receipts')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium transition ${
              subView === 'receipts'
                ? 'bg-[#2F567E] text-white shadow-2xs'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            <PackageCheck className="h-3.5 w-3.5" />
            委外入库单 ({receipts.length})
          </button>
        </div>

        {canMutateCreate && subView === 'orders' && (
          <button type="button" onClick={() => openOrderEditor()} className={BTN_PRIMARY}>
            <Plus className="h-3.5 w-3.5" />
            新建委外加工单
          </button>
        )}
      </div>

      {/* Subcontract Orders */}
      {subView === 'orders' && (
        <>
          {!loading && orders.length === 0 ? (
            <EmptyBox
              title="暂无委外加工单"
              description="向委外工厂发料至委外虚拟仓，成品回仓时自动倒冲委外仓原料并归集「料 + 工 + 附加费」真实成本。"
              action={
                canMutateCreate && (
                  <button type="button" onClick={() => openOrderEditor()} className={BTN_PRIMARY}>
                    <Plus className="h-3.5 w-3.5" />
                    新建委外加工单
                  </button>
                )
              }
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="px-4 py-3">委外单号 / 日期</th>
                      <th className="px-3 py-3">委外加工商</th>
                      <th className="px-3 py-3">委外虚拟仓</th>
                      <th className="px-3 py-3">状态</th>
                      {canViewCost && <th className="px-3 py-3 text-right">原料 + 加工 + 附加</th>}
                      {canViewCost && <th className="px-3 py-3 text-right">总成本</th>}
                      <th className="px-4 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {orders.map((ord) => (
                      <tr
                        key={ord.id}
                        className="cursor-pointer transition hover:bg-slate-50/70"
                        onClick={() => void openOrderDetail(ord.id)}
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-[#2F567E]">{ord.sco_no}</div>
                          <div className="text-[11px] text-slate-400">{fmtDate(ord.order_date)}</div>
                        </td>
                        <td className="px-3 py-3 font-medium text-slate-900">{ord.supplier_name}</td>
                        <td className="px-3 py-3 text-slate-600">{warehouseName(ord.supplier_warehouse_id)}</td>
                        <td className="px-3 py-3">
                          <DocumentStatusBadge
                            businessStatus={ord.status}
                            customLabel={SUBCONTRACT_STATUS_LABELS[ord.status] || ord.status}
                          />
                        </td>
                        {canViewCost && (
                          <td className="px-3 py-3 text-right text-[11px] text-slate-500">
                            <CostAmount value={ord.total_rm_cost} canViewCost={canViewCost} costHidden={ord.cost_hidden} />
                            {' + '}
                            <CostAmount value={ord.total_service_cost} canViewCost={canViewCost} costHidden={ord.cost_hidden} />
                            {ord.additional_cost > 0 && (
                              <>
                                {' + '}
                                <CostAmount value={ord.additional_cost} canViewCost={canViewCost} costHidden={ord.cost_hidden} />
                              </>
                            )}
                          </td>
                        )}
                        {canViewCost && (
                          <td className="px-3 py-3 text-right font-semibold text-slate-900">
                            <CostAmount value={ord.total_cost} canViewCost={canViewCost} costHidden={ord.cost_hidden} />
                          </td>
                        )}
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            {canMutateWrite && ord.status !== 'draft' && ord.status !== 'completed' && ord.status !== 'cancelled' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openIssueModal(ord)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                                >
                                  <Send className="h-3 w-3" />
                                  发料
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openCreateReceiptModal(ord)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <PackageCheck className="h-3 w-3" />
                                  入库
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => void openOrderDetail(ord.id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                              title="查看详情"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="divide-y divide-slate-100 md:hidden">
                {orders.map((ord) => (
                  <div key={ord.id} className="space-y-2 p-3.5" onClick={() => void openOrderDetail(ord.id)}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-bold text-[#2F567E]">{ord.sco_no}</div>
                        <div className="truncate text-sm font-semibold text-slate-900">{ord.supplier_name}</div>
                        <div className="text-[11px] text-slate-400">
                          下单：{fmtDate(ord.order_date)} · 委外仓：{warehouseName(ord.supplier_warehouse_id)}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={ord.status}
                        customLabel={SUBCONTRACT_STATUS_LABELS[ord.status] || ord.status}
                      />
                    </div>
                    {canViewCost && (
                      <div className="rounded-lg bg-slate-50 px-2.5 py-2 text-xs">
                        <span className="text-slate-400">总成本（料+工+附加）：</span>
                        <CostAmount value={ord.total_cost} canViewCost={canViewCost} costHidden={ord.cost_hidden} className="font-semibold text-slate-900" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Subcontract Receipts */}
      {subView === 'receipts' && (
        <>
          {!loading && receipts.length === 0 ? (
            <EmptyBox
              title="暂无委外入库单"
              description="在委外加工单中点击「委外完工入库」即可自动生成并倒冲原料。"
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="px-4 py-3">入库单号 / 委外单</th>
                      <th className="px-3 py-3">加工商</th>
                      <th className="px-3 py-3">入库时间</th>
                      <th className="px-3 py-3">状态</th>
                      {canViewCost && <th className="px-3 py-3 text-right">倒冲料费</th>}
                      {canViewCost && <th className="px-3 py-3 text-right">加工费 + 附加</th>}
                      {canViewCost && <th className="px-3 py-3 text-right">成品入库总值</th>}
                      <th className="px-4 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receipts.map((rcp) => (
                      <tr
                        key={rcp.id}
                        className="cursor-pointer hover:bg-slate-50/70"
                        onClick={async () => {
                          const res = await mfgApi.getSubcontractReceipt(rcp.id)
                          if (res.code === 0 && res.data) setSelectedReceipt(res.data)
                        }}
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-[#2F567E]">{rcp.receipt_no}</div>
                          <div className="font-mono text-[11px] text-slate-400">{rcp.sco_no || `SCO #${rcp.subcontract_order_id}`}</div>
                        </td>
                        <td className="px-3 py-3 font-medium text-slate-900">{rcp.supplier_name}</td>
                        <td className="px-3 py-3 font-mono text-slate-500">{fmtDateTime(rcp.posting_at)}</td>
                        <td className="px-3 py-3">
                          <DocumentStatusBadge docStatus={rcp.status} />
                        </td>
                        {canViewCost && (
                          <td className="px-3 py-3 text-right">
                            <CostAmount value={rcp.total_rm_cost} canViewCost={canViewCost} costHidden={rcp.cost_hidden} />
                          </td>
                        )}
                        {canViewCost && (
                          <td className="px-3 py-3 text-right">
                            <CostAmount
                              value={rcp.total_service_cost + rcp.additional_cost}
                              canViewCost={canViewCost}
                              costHidden={rcp.cost_hidden}
                            />
                          </td>
                        )}
                        {canViewCost && (
                          <td className="px-3 py-3 text-right font-semibold text-[#2F567E]">
                            <CostAmount value={rcp.total_fg_value} canViewCost={canViewCost} costHidden={rcp.cost_hidden} />
                          </td>
                        )}
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          {rcp.status === 'draft' && canMutateSubmit && (
                            <button
                              type="button"
                              onClick={() => void handleSubmitReceipt(rcp)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                            >
                              提交倒冲
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="divide-y divide-slate-100 md:hidden">
                {receipts.map((rcp) => (
                  <div
                    key={rcp.id}
                    className="space-y-1.5 p-3.5"
                    onClick={async () => {
                      const res = await mfgApi.getSubcontractReceipt(rcp.id)
                      if (res.code === 0 && res.data) setSelectedReceipt(res.data)
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-bold text-[#2F567E]">{rcp.receipt_no}</div>
                        <div className="text-sm font-semibold text-slate-900">{rcp.supplier_name}</div>
                      </div>
                      <DocumentStatusBadge docStatus={rcp.status} />
                    </div>
                    {canViewCost && (
                      <div className="text-xs text-slate-600">
                        成品总值：<CostAmount value={rcp.total_fg_value} canViewCost={canViewCost} costHidden={rcp.cost_hidden} className="font-semibold text-[#2F567E]" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Subcontract Order Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        title={selectedOrder ? `${selectedOrder.sco_no} · ${selectedOrder.supplier_name}` : '委外加工单详情'}
        subtitle={selectedOrder ? `下单日期 ${fmtDate(selectedOrder.order_date)}` : ''}
        badge={
          selectedOrder && (
            <DocumentStatusBadge
              businessStatus={selectedOrder.status}
              customLabel={SUBCONTRACT_STATUS_LABELS[selectedOrder.status] || selectedOrder.status}
            />
          )
        }
        headerActions={
          selectedOrder && (
            <>
              <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                <Printer className="h-3.5 w-3.5" />
                打印
              </button>
              {selectedOrder.status === 'draft' && canMutateWrite && (
                <button type="button" onClick={() => openOrderEditor(selectedOrder)} className={BTN_SECONDARY}>
                  <PencilLine className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}
              {selectedOrder.status === 'draft' && canMutateSubmit && (
                <button
                  type="button"
                  disabled={busyAction === 'submit-order'}
                  onClick={() => void handleSubmitOrder(selectedOrder)}
                  className={BTN_PRIMARY}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交下达
                </button>
              )}
              {canMutateWrite &&
                selectedOrder.status !== 'draft' &&
                selectedOrder.status !== 'completed' &&
                selectedOrder.status !== 'cancelled' && (
                  <>
                    <button type="button" onClick={() => openIssueModal(selectedOrder)} className={BTN_SECONDARY}>
                      <Send className="h-3.5 w-3.5" />
                      发料至委外仓
                    </button>
                    <button type="button" onClick={() => openCreateReceiptModal(selectedOrder)} className={BTN_EMERALD}>
                      <PackageCheck className="h-3.5 w-3.5" />
                      委外完工入库
                    </button>
                  </>
                )}
              {selectedOrder.status === 'draft' && canMutateDelete && (
                <button type="button" onClick={() => void handleDeleteOrder(selectedOrder)} className={BTN_DANGER}>
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </button>
              )}
            </>
          )
        }
      >
        {selectedOrder && (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={selectedOrder.status}
              message={
                selectedOrder.status === 'draft'
                  ? '提交委外加工单后，请先点击「发料至委外仓」将原料调拨给加工商，成品收回时再点击「委外完工入库」自动倒冲原料。'
                  : undefined
              }
            />

            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-xs">
              {(
                [
                  ['detail', '加工明细与发料跟踪'],
                  ['connections', '关联单据'],
                  ['timeline', '操作记录'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDrawerTab(k)}
                  className={`rounded-md px-3 py-1.5 font-medium transition ${
                    drawerTab === k ? 'bg-[#2F567E] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {drawerTab === 'detail' && (
              <div className="space-y-4">
                {canViewCost && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl border border-slate-200/80 bg-white p-3 text-xs">
                      <div className="text-slate-400">原料成本 (RM)</div>
                      <div className="mt-1 text-sm font-bold text-slate-900">
                        <CostAmount value={selectedOrder.total_rm_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 bg-white p-3 text-xs">
                      <div className="text-slate-400">委外加工费</div>
                      <div className="mt-1 text-sm font-bold text-slate-900">
                        <CostAmount value={selectedOrder.total_service_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 bg-white p-3 text-xs">
                      <div className="text-slate-400">运杂/附加费</div>
                      <div className="mt-1 text-sm font-bold text-slate-900">
                        <CostAmount value={selectedOrder.additional_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.06] p-3 text-xs">
                      <div className="text-[#2F567E]">成品总归集成本</div>
                      <div className="mt-1 text-sm font-bold text-[#2F567E]">
                        <CostAmount value={selectedOrder.total_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                      </div>
                    </div>
                  </div>
                )}

                {/* FG Items */}
                <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-900">
                    委外成品明细
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-3 py-2">成品 SKU / 名称</th>
                          <th className="px-3 py-2 text-right">委托量 / 已回仓</th>
                          {canViewCost && <th className="px-3 py-2 text-right">原料单价</th>}
                          {canViewCost && <th className="px-3 py-2 text-right">加工单价</th>}
                          {canViewCost && <th className="px-3 py-2 text-right">综合单位成本</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedOrder.items || []).map((it) => (
                          <tr key={it.id}>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">{it.item_name}</div>
                              <div className="font-mono text-[11px] text-slate-400">
                                {it.item_sku} {it.bom_no ? `· ${it.bom_no}` : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fmtNum(it.qty)} / <strong className="text-emerald-700">{fmtNum(it.received_qty)}</strong> {it.uom}
                            </td>
                            {canViewCost && (
                              <td className="px-3 py-2 text-right">
                                <CostAmount value={it.rm_unit_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                              </td>
                            )}
                            {canViewCost && (
                              <td className="px-3 py-2 text-right">
                                <CostAmount value={it.service_unit_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                              </td>
                            )}
                            {canViewCost && (
                              <td className="px-3 py-2 text-right font-semibold text-[#2F567E]">
                                <CostAmount value={it.total_unit_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Supplied RM Items */}
                <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-900">
                    委外供料与倒冲消耗明细（委外仓：{warehouseName(selectedOrder.supplier_warehouse_id)}）
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-3 py-2">原料 SKU / 名称</th>
                          <th className="px-3 py-2 text-right">需发料</th>
                          <th className="px-3 py-2 text-right">已发至委外仓</th>
                          <th className="px-3 py-2 text-right">已倒冲消耗</th>
                          {canViewCost && <th className="px-3 py-2 text-right">原料单价</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedOrder.supplied_items || []).map((si) => (
                          <tr key={si.id}>
                            <td className="px-3 py-2">
                              <div className="font-medium text-slate-900">{si.rm_item_name}</div>
                              <div className="font-mono text-[11px] text-slate-400">{si.rm_item_sku}</div>
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {fmtNum(si.required_qty, 4)} {si.uom}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-sky-700">
                              {fmtNum(si.supplied_qty, 4)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                              {fmtNum(si.consumed_qty, 4)}
                            </td>
                            {canViewCost && (
                              <td className="px-3 py-2 text-right">
                                <CostAmount value={si.unit_cost} canViewCost={canViewCost} costHidden={selectedOrder.cost_hidden} />
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}

            {drawerTab === 'connections' && (
              <DocumentConnectionsBar
                doctype="subcontract_order"
                docId={selectedOrder.id}
                docNo={selectedOrder.sco_no}
                targets={[
                  { doctype: 'stock_entry', label: '发料/回仓流水', module_key: 'wms' },
                  { doctype: 'quality_inspection', label: '来料质检单', module_key: 'quality' },
                ]}
              />
            )}

            {drawerTab === 'timeline' && (
              <DocumentTimeline doctype="subcontract_order" docId={selectedOrder.id} />
            )}
          </div>
        )}
      </SlideDrawer>

      {/* Receipt Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedReceipt)}
        onClose={() => setSelectedReceipt(null)}
        title={selectedReceipt ? `委外入库单 ${selectedReceipt.receipt_no}` : '委外入库详情'}
        subtitle={selectedReceipt ? `加工商：${selectedReceipt.supplier_name}` : ''}
        badge={selectedReceipt && <DocumentStatusBadge docStatus={selectedReceipt.status} />}
        headerActions={
          selectedReceipt && selectedReceipt.status === 'draft' && canMutateSubmit && (
            <button
              type="button"
              disabled={busyAction === 'submit-receipt'}
              onClick={() => void handleSubmitReceipt(selectedReceipt)}
              className={BTN_EMERALD}
            >
              提交并自动倒冲原料
            </button>
          )
        }
      >
        {selectedReceipt && (
          <div className="space-y-4">
            {canViewCost && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                  <div className="text-slate-400">倒冲原料成本</div>
                  <div className="mt-1 font-bold text-slate-900">
                    <CostAmount value={selectedReceipt.total_rm_cost} canViewCost={canViewCost} costHidden={selectedReceipt.cost_hidden} />
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                  <div className="text-slate-400">委外加工费</div>
                  <div className="mt-1 font-bold text-slate-900">
                    <CostAmount value={selectedReceipt.total_service_cost} canViewCost={canViewCost} costHidden={selectedReceipt.cost_hidden} />
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                  <div className="text-slate-400">附加运杂费</div>
                  <div className="mt-1 font-bold text-slate-900">
                    <CostAmount value={selectedReceipt.additional_cost} canViewCost={canViewCost} costHidden={selectedReceipt.cost_hidden} />
                  </div>
                </div>
                <div className="rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.06] p-3 text-xs">
                  <div className="text-[#2F567E]">入库成品总值</div>
                  <div className="mt-1 font-bold text-[#2F567E]">
                    <CostAmount value={selectedReceipt.total_fg_value} canViewCost={canViewCost} costHidden={selectedReceipt.cost_hidden} />
                  </div>
                </div>
              </div>
            )}

            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-900">
                入库成品与单位成本构成
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="px-3 py-2">成品</th>
                      <th className="px-3 py-2 text-right">合格入库</th>
                      <th className="px-3 py-2 text-right">不良拒收</th>
                      {canViewCost && <th className="px-3 py-2 text-right">料/工/附单价</th>}
                      {canViewCost && <th className="px-3 py-2 text-right">成品入库单价</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedReceipt.items || []).map((it) => (
                      <tr key={it.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{it.item_name}</div>
                          <div className="font-mono text-[11px] text-slate-400">{it.item_sku}</div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700">{fmtNum(it.accepted_qty)}</td>
                        <td className="px-3 py-2 text-right font-mono text-rose-600">{fmtNum(it.rejected_qty)}</td>
                        {canViewCost && (
                          <td className="px-3 py-2 text-right font-mono text-[11px] text-slate-500">
                            {fmtNum(it.rm_unit_cost)} / {fmtNum(it.service_unit_cost)} / {fmtNum(it.additional_unit_cost)}
                          </td>
                        )}
                        {canViewCost && (
                          <td className="px-3 py-2 text-right font-semibold text-[#2F567E]">
                            <CostAmount value={it.total_unit_cost} canViewCost={canViewCost} costHidden={selectedReceipt.cost_hidden} />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </SlideDrawer>

      {/* Create / Edit Subcontract Order Modal */}
      <FormModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? '编辑委外加工单' : '新建委外加工单'}
        subtitle="选择成品 BOM 后系统自动推算需发给加工商的原材料清单"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setEditorOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void saveOrder()} className={BTN_PRIMARY}>
              {saving ? '保存中...' : '保存委外加工单'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {suppliers.length > 0 && (
              <div className="sm:col-span-2">
                <label className={LABEL_CLS}>选择委外加工商（供应商）</label>
                <select
                  value={form.supplier_id ?? ''}
                  onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : null
                    const found = suppliers.find((s) => s.id === id)
                    setForm((f) => ({ ...f, supplier_id: id, supplier_name: found?.name || f.supplier_name }))
                  }}
                  className={SELECT_CLS}
                >
                  <option value="">选择供应商或右侧手工输入...</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className={suppliers.length > 0 ? 'sm:col-span-2' : 'sm:col-span-4'}>
              <label className={LABEL_CLS}>委外加工商名称 *</label>
              <input
                type="text"
                value={form.supplier_name}
                onChange={(e) => setForm((f) => ({ ...f, supplier_name: e.target.value }))}
                placeholder="如 深圳精工电子组装厂"
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>下单日期</label>
              <input
                type="date"
                value={form.order_date}
                onChange={(e) => setForm((f) => ({ ...f, order_date: e.target.value }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>要求交期（选填）</label>
              <input
                type="date"
                value={form.required_date || ''}
                onChange={(e) => setForm((f) => ({ ...f, required_date: e.target.value || null }))}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>发料原料仓</label>
              <select
                value={form.source_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, source_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">默认主仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>委外商虚拟仓</label>
              <select
                value={form.supplier_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, supplier_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">选择委外仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                    {w.warehouse_type === 'subcontractor' ? ' [委外仓]' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>成品回仓</label>
              <select
                value={form.target_warehouse_id ?? ''}
                onChange={(e) =>
                  setForm((f) => ({ ...f, target_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">默认成品仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            {canViewCost && (
              <div>
                <label className={LABEL_CLS}>附加物流/包装费 (CNY)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.additional_cost}
                  onChange={(e) => setForm((f) => ({ ...f, additional_cost: Number(e.target.value) || 0 }))}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">委托加工成品行</span>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    items: [
                      ...prev.items,
                      {
                        line_no: prev.items.length + 1,
                        item_id: 0,
                        item_sku: '',
                        item_name: '',
                        bom_id: null,
                        qty: 50,
                        uom: '件',
                        service_unit_cost: 0,
                      },
                    ],
                  }))
                }
                className={BTN_SECONDARY}
              >
                <Plus className="h-3.5 w-3.5" />
                添加成品行
              </button>
            </div>

            {form.items.map((row, idx) => (
              <div
                key={idx}
                className="grid gap-2 rounded-lg border border-slate-200/80 bg-slate-50/40 p-2.5 sm:grid-cols-12 sm:items-end"
              >
                <div className="sm:col-span-4">
                  <label className={LABEL_CLS}>对应 BOM（自动展开发料原料）</label>
                  <select
                    value={row.bom_id ?? ''}
                    onChange={(e) => {
                      const bomId = e.target.value ? Number(e.target.value) : null
                      const found = boms.find((b) => b.id === bomId)
                      updateOrderItem(idx, {
                        bom_id: bomId,
                        item_id: found?.item_id ?? row.item_id,
                        item_sku: found?.item_sku || row.item_sku,
                        item_name: found?.item_name || row.item_name,
                        uom: found?.uom || row.uom,
                      })
                    }}
                    className={SELECT_CLS}
                  >
                    <option value="">选择成品 BOM...</option>
                    {boms.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bom_no} · [{b.item_sku}] {b.item_name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className={LABEL_CLS}>成品 SKU</label>
                  <input
                    type="text"
                    value={row.item_sku}
                    onChange={(e) => {
                      const sku = e.target.value
                      const found = items.find((i) => i.item_code === sku)
                      updateOrderItem(idx, {
                        item_sku: sku,
                        item_id: found?.id ?? row.item_id,
                        item_name: found?.item_name || row.item_name,
                      })
                    }}
                    className={INPUT_CLS}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={LABEL_CLS}>成品名</label>
                  <input
                    type="text"
                    value={row.item_name}
                    onChange={(e) => updateOrderItem(idx, { item_name: e.target.value })}
                    className={INPUT_CLS}
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className={LABEL_CLS}>数量</label>
                  <input
                    type="number"
                    min="1"
                    value={row.qty}
                    onChange={(e) => updateOrderItem(idx, { qty: Number(e.target.value) || 0 })}
                    className={`${INPUT_CLS} tabular-nums`}
                  />
                </div>
                {canViewCost && (
                  <div className="sm:col-span-2">
                    <label className={LABEL_CLS}>加工费单价</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={row.service_unit_cost}
                      onChange={(e) => updateOrderItem(idx, { service_unit_cost: Number(e.target.value) || 0 })}
                      className={`${INPUT_CLS} tabular-nums`}
                    />
                  </div>
                )}
                <div className="flex items-end justify-end sm:col-span-1">
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        items: prev.items.filter((_, i) => i !== idx),
                      }))
                    }
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                    aria-label="删除行"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className={LABEL_CLS}>委外加工要求与备注（选填）</label>
            <textarea
              rows={2}
              value={form.notes || ''}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              className={TEXTAREA_CLS}
            />
          </div>
        </div>
      </FormModal>

      {/* Issue Raw Materials to Subcontractor Warehouse Modal */}
      <FormModal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        title={`原料发料至委外仓 · ${issueTargetOrder?.sco_no || ''}`}
        subtitle="将原材料调拨至供应商委外虚拟仓，后续成品入库时按 BOM 自动倒冲"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setIssueOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={busyAction === 'issue-sub'}
              onClick={() => void submitIssue()}
              className={BTN_PRIMARY}
            >
              {busyAction === 'issue-sub' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              确认发料调拨
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>发出原料仓</label>
              <select
                value={issueSourceWh ?? ''}
                onChange={(e) => setIssueSourceWh(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">按委外单默认</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>目标委外虚拟仓</label>
              <select
                value={issueSupplierWh ?? ''}
                onChange={(e) => setIssueSupplierWh(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">按委外单默认</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="px-3 py-2">原料</th>
                  <th className="px-3 py-2 text-right">剩余待发</th>
                  <th className="px-3 py-2 text-right">本次发料量</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(issueTargetOrder?.supplied_items || []).map((si, idx) => (
                  <tr key={si.id}>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-800">{si.rm_item_name}</div>
                      <div className="font-mono text-[11px] text-slate-400">{si.rm_item_sku}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">
                      {fmtNum(Math.max(0, si.required_qty - si.supplied_qty), 4)} {si.uom}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={issueItems[idx]?.qty ?? 0}
                        onChange={(e) => {
                          const val = Number(e.target.value) || 0
                          setIssueItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, qty: val } : x)),
                          )
                        }}
                        className="h-8 w-28 rounded-lg border border-slate-200 px-2 text-right font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={issueAllowNeg}
              onChange={(e) => setIssueAllowNeg(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            原料账面不足时允许负库存发料
          </label>
        </div>
      </FormModal>

      {/* Create Subcontract Receipt Modal */}
      <FormModal
        open={receiptModalOpen}
        onClose={() => setReceiptModalOpen(false)}
        title="委外完工入库（自动倒冲原料 + 料工费汇总）"
        subtitle="提交入库时自动从委外仓倒冲原材料，并按「原料 + 加工费 + 附加费」归集成品入库成本"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setReceiptModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={busyAction === 'create-receipt'}
              onClick={() => void submitCreateReceipt()}
              className={BTN_EMERALD}
            >
              {busyAction === 'create-receipt' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PackageCheck className="h-3.5 w-3.5" />}
              确认委外入库
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={LABEL_CLS}>良品入库仓</label>
              <select
                value={receiptForm.target_warehouse_id ?? ''}
                onChange={(e) =>
                  setReceiptForm((f) => ({ ...f, target_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">默认成品仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>不良品拒收仓</label>
              <select
                value={receiptForm.rejected_warehouse_id ?? ''}
                onChange={(e) =>
                  setReceiptForm((f) => ({ ...f, rejected_warehouse_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">无拒收仓</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            {canViewCost && (
              <div>
                <label className={LABEL_CLS}>本批附加费 (CNY)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={receiptForm.additional_cost}
                  onChange={(e) => setReceiptForm((f) => ({ ...f, additional_cost: Number(e.target.value) || 0 }))}
                  className={`${INPUT_CLS} tabular-nums`}
                />
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="px-3 py-2">成品</th>
                  <th className="px-3 py-2 text-right">合格入库数</th>
                  <th className="px-3 py-2 text-right">不良拒收数</th>
                  <th className="px-3 py-2 text-right">制程损耗</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {receiptForm.items.map((it, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-900">{it.item_name}</div>
                      <div className="font-mono text-[11px] text-slate-400">{it.item_sku}</div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={it.accepted_qty}
                        onChange={(e) =>
                          setReceiptForm((f) => ({
                            ...f,
                            items: f.items.map((x, i) =>
                              i === idx ? { ...x, accepted_qty: Number(e.target.value) || 0 } : x,
                            ),
                          }))
                        }
                        className="h-8 w-24 rounded-lg border border-slate-200 px-2 text-right font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={it.rejected_qty}
                        onChange={(e) =>
                          setReceiptForm((f) => ({
                            ...f,
                            items: f.items.map((x, i) =>
                              i === idx ? { ...x, rejected_qty: Number(e.target.value) || 0 } : x,
                            ),
                          }))
                        }
                        className="h-8 w-24 rounded-lg border border-slate-200 px-2 text-right font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={it.process_loss_qty}
                        onChange={(e) =>
                          setReceiptForm((f) => ({
                            ...f,
                            items: f.items.map((x, i) =>
                              i === idx ? { ...x, process_loss_qty: Number(e.target.value) || 0 } : x,
                            ),
                          }))
                        }
                        className="h-8 w-24 rounded-lg border border-slate-200 px-2 text-right font-mono text-xs tabular-nums outline-none focus:border-[#2F567E]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-600">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(receiptForm.auto_submit)}
                onChange={(e) => setReceiptForm((f) => ({ ...f, auto_submit: e.target.checked }))}
                className="h-4 w-4 accent-[#2F567E]"
              />
              保存后立即提交并倒冲委外仓原料
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(receiptForm.allow_negative)}
                onChange={(e) => setReceiptForm((f) => ({ ...f, allow_negative: e.target.checked }))}
                className="h-4 w-4 accent-[#2F567E]"
              />
              允许委外仓负库存倒冲
            </label>
          </div>
        </div>
      </FormModal>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableOrder}
        moduleKey="manufacturing"
        allowPrices={canViewCost}
      />
    </div>
  )
}
