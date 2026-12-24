'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Edit3,
  Eye,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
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
  ErpItem,
  ErpPurchaseReceipt,
  ErpPurchaseReceiptInput,
  ErpPurchaseReceiptItemInput,
  ErpWarehouse,
  WmsPartyOption,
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
  SELECT_CLS,
  WmsDrawer,
  WmsEmpty,
  WmsField,
  WmsLoading,
  WmsModal,
  WmsPagination,
  type WmsAccess,
} from './wmsShared'

export interface WmsPurchaseReceiptsTabProps {
  access: WmsAccess
  warehousesTree: ErpWarehouse[]
  allItemsBrief: ErpItem[]
  suppliers: WmsPartyOption[]
  autoOpenNew?: boolean
  autoOpenId?: number | null
  onConsumeDeepLink?: () => void
  onDataChanged: () => void
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', text: string) => void
}

interface ReceiptLineDraft {
  item_id: number
  uom: string
  accepted_qty: number
  rejected_qty: number
  accepted_warehouse_id: number | null
  rejected_warehouse_id: number | null
  unit_price: number
  batch_no: string
  serial_text: string
  trade_order_item_id: string
  remarks: string
}

function emptyReceiptLine(): ReceiptLineDraft {
  return {
    item_id: 0,
    uom: '件',
    accepted_qty: 1,
    rejected_qty: 0,
    accepted_warehouse_id: null,
    rejected_warehouse_id: null,
    unit_price: 0,
    batch_no: '',
    serial_text: '',
    trade_order_item_id: '',
    remarks: '',
  }
}

export function WmsPurchaseReceiptsTab({
  access,
  warehousesTree,
  allItemsBrief,
  suppliers,
  autoOpenNew,
  autoOpenId,
  onConsumeDeepLink,
  onDataChanged,
  onNotify,
}: WmsPurchaseReceiptsTabProps) {
  const [list, setList] = useState<ErpPurchaseReceipt[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('')
  const [returnFilter, setReturnFilter] = useState<'all' | 'receipt' | 'return'>('all')
  const [q, setQ] = useState('')

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [supplierId, setSupplierId] = useState<number | null>(null)
  const [supplierName, setSupplierName] = useState('')
  const [isReturn, setIsReturn] = useState(false)
  const [acceptedWhId, setAcceptedWhId] = useState<number | null>(null)
  const [rejectedWhId, setRejectedWhId] = useState<number | null>(null)
  const [currency, setCurrency] = useState('CNY')
  const [exchangeRate, setExchangeRate] = useState(1)
  const [tradeOrderId, setTradeOrderId] = useState('')
  const [remarks, setRemarks] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<ReceiptLineDraft[]>([emptyReceiptLine()])
  const [saving, setSaving] = useState(false)

  // Detail drawer state
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerLoading, setDrawerLoading] = useState(false)
  const [selected, setSelected] = useState<ErpPurchaseReceipt | null>(null)
  const [actionBusy, setActionBusy] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  const leafWarehouses = useMemo(
    () => flattenWarehouses(warehousesTree).filter((w) => !w.is_group),
    [warehousesTree],
  )
  const defaultAcceptedWh = useMemo(
    () => leafWarehouses.find((w) => w.warehouse_type === 'standard')?.id ?? leafWarehouses[0]?.id ?? null,
    [leafWarehouses],
  )
  const defaultRejectedWh = useMemo(
    () =>
      leafWarehouses.find((w) => w.is_rejected_warehouse || w.warehouse_type === 'rejected')?.id ?? null,
    [leafWarehouses],
  )

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await wmsApi.listPurchaseReceipts({
        doc_status: statusFilter || undefined,
        is_return: returnFilter === 'all' ? undefined : returnFilter === 'return',
        q: q.trim() || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setList(res.data.list || [])
        setTotal(res.data.total || 0)
      } else {
        onNotify('error', res.message || '加载采购入库单失败')
      }
    } finally {
      setLoading(false)
    }
  }, [onNotify, page, q, returnFilter, statusFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openDetail = useCallback(
    async (id: number) => {
      setDrawerOpen(true)
      setDrawerLoading(true)
      try {
        const res = await wmsApi.getPurchaseReceipt(id)
        if (res.code === 0 && res.data) {
          setSelected(res.data)
        } else {
          onNotify('error', res.message || '加载采购入库单详情失败')
          setDrawerOpen(false)
        }
      } finally {
        setDrawerLoading(false)
      }
    },
    [onNotify],
  )

  const openCreate = useCallback(
    (returnMode = false) => {
      setEditingId(null)
      setSupplierId(null)
      setSupplierName('')
      setIsReturn(returnMode)
      setAcceptedWhId(defaultAcceptedWh)
      setRejectedWhId(defaultRejectedWh)
      setCurrency('CNY')
      setExchangeRate(1)
      setTradeOrderId('')
      setRemarks('')
      setCustomFields({})
      setLines([emptyReceiptLine()])
      setModalOpen(true)
    },
    [defaultAcceptedWh, defaultRejectedWh],
  )

  useEffect(() => {
    if (autoOpenNew && access.canCreate) {
      openCreate(false)
      onConsumeDeepLink?.()
    } else if (autoOpenId && autoOpenId > 0) {
      void openDetail(autoOpenId)
      onConsumeDeepLink?.()
    }
  }, [access.canCreate, autoOpenId, autoOpenNew, onConsumeDeepLink, openCreate, openDetail])

  const openEdit = (doc: ErpPurchaseReceipt) => {
    setEditingId(doc.id)
    setSupplierId(doc.supplier_id ?? null)
    setSupplierName(doc.supplier_name || '')
    setIsReturn(doc.is_return)
    setAcceptedWhId(doc.accepted_warehouse_id ?? defaultAcceptedWh)
    setRejectedWhId(doc.rejected_warehouse_id ?? defaultRejectedWh)
    setCurrency(doc.currency || 'CNY')
    setExchangeRate(doc.exchange_rate_cny || 1)
    setTradeOrderId(doc.trade_order_id ? String(doc.trade_order_id) : '')
    setRemarks(doc.remarks || '')
    setCustomFields(doc.custom_fields || {})
    setLines(
      (doc.items || []).map((it) => ({
        item_id: it.item_id,
        uom: it.uom || '件',
        accepted_qty: it.accepted_qty,
        rejected_qty: it.rejected_qty,
        accepted_warehouse_id: it.accepted_warehouse_id ?? null,
        rejected_warehouse_id: it.rejected_warehouse_id ?? null,
        unit_price: it.unit_price || 0,
        batch_no: it.batch_no || '',
        serial_text: (it.serial_nos || []).join(', '),
        trade_order_item_id: it.trade_order_item_id ? String(it.trade_order_item_id) : '',
        remarks: it.remarks || '',
      })),
    )
    setModalOpen(true)
  }

  const handleSave = async () => {
    const valid = lines.filter((l) => l.item_id > 0 && (l.accepted_qty > 0 || l.rejected_qty > 0))
    if (valid.length === 0) {
      onNotify('warning', '请至少添加 1 行有效验收物料（合格量或拒收量需大于 0）')
      return
    }
    const itemsPayload: ErpPurchaseReceiptItemInput[] = valid.map((l) => ({
      item_id: l.item_id,
      uom: l.uom || '件',
      received_qty: l.accepted_qty + l.rejected_qty,
      accepted_qty: l.accepted_qty,
      rejected_qty: l.rejected_qty,
      accepted_warehouse_id: l.accepted_warehouse_id ?? acceptedWhId,
      rejected_warehouse_id: l.rejected_qty > 0 ? l.rejected_warehouse_id ?? rejectedWhId : null,
      unit_price: access.canViewCost ? l.unit_price : 0,
      batch_no: l.batch_no.trim(),
      serial_nos: parseSerialInput(l.serial_text),
      trade_order_item_id: l.trade_order_item_id ? Number(l.trade_order_item_id) : null,
      remarks: l.remarks.trim(),
    }))
    const payload: ErpPurchaseReceiptInput = {
      supplier_id: access.canViewCost ? supplierId : null,
      supplier_name: access.canViewCost ? supplierName.trim() : '',
      trade_order_id: tradeOrderId ? Number(tradeOrderId) : null,
      is_return: isReturn,
      accepted_warehouse_id: acceptedWhId,
      rejected_warehouse_id: rejectedWhId,
      currency,
      exchange_rate_cny: exchangeRate || 1,
      remarks: remarks.trim(),
      custom_fields: customFields,
      items: itemsPayload,
    }
    setSaving(true)
    try {
      const res = editingId
        ? await wmsApi.updatePurchaseReceipt(editingId, payload)
        : await wmsApi.createPurchaseReceipt(payload)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '保存采购入库单失败')
        return
      }
      onNotify('success', editingId ? '采购入库单已更新' : `采购入库单 ${res.data.receipt_no} 已保存`)
      setModalOpen(false)
      void loadList()
      onDataChanged()
      if (drawerOpen && selected?.id === res.data.id) setSelected(res.data)
    } finally {
      setSaving(false)
    }
  }

  const handleSubmit = async (doc: ErpPurchaseReceipt) => {
    setActionBusy(true)
    try {
      const res = await wmsApi.submitPurchaseReceipt(doc.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '提交入库单失败')
        return
      }
      onNotify('success', `采购入库单 ${doc.receipt_no} 已提交过账（合格入良品仓、拒收入不良仓）`)
      setSelected(res.data)
      void loadList()
      onDataChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleCancel = async (doc: ErpPurchaseReceipt) => {
    if (!window.confirm(`确认取消采购入库单「${doc.receipt_no}」？系统将追加反向冲销台账。`)) return
    setActionBusy(true)
    try {
      const res = await wmsApi.cancelPurchaseReceipt(doc.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '取消入库单失败')
        return
      }
      onNotify('success', `采购入库单 ${doc.receipt_no} 已取消并冲销库存`)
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
      doctype: 'purchase_receipt',
      docTitle: selected.is_return ? '采购退货单' : '采购到货验收单',
      docNo: selected.receipt_no,
      docDate: formatDateTime(selected.posting_at),
      currency: selected.currency || 'CNY',
      partyLabel: '供应商',
      partyName: showCost ? selected.supplier_name || '—' : undefined,
      metaFields: [
        { label: '合格良品仓', value: selected.accepted_warehouse_name || '—' },
        ...(selected.rejected_warehouse_name
          ? [{ label: '不良拒收仓', value: selected.rejected_warehouse_name }]
          : []),
      ],
      items: (selected.items || []).map((it) => ({
        code: it.item_code,
        name: it.item_name || `物料#${it.item_id}`,
        uom: it.uom || '件',
        qty: it.accepted_qty,
        unitPrice: showCost ? it.unit_price : undefined,
        amount: showCost ? it.amount : undefined,
        remark: [
          it.rejected_qty > 0 ? `拒收 ${formatQty(it.rejected_qty)}` : '',
          it.batch_no ? `批次 ${it.batch_no}` : '',
          it.remarks,
        ]
          .filter(Boolean)
          .join(' · '),
      })),
      grandTotal: showCost ? selected.total_amount : undefined,
      remark: selected.remarks,
    }
  }, [access.canViewCost, selected])

  const selectedIdx = selected ? list.findIndex((x) => x.id === selected.id) : -1

  return (
    <div className="space-y-3.5">
      {/* Toolbar */}
      <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] md:flex-row md:flex-wrap md:items-center">
        <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white md:w-64">
          <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setPage(1)
            }}
            placeholder="搜索入库单号、供应商或备注..."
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
          <option value="all">全部单据类型</option>
          <option value="receipt">采购到货验收</option>
          <option value="return">采购退货单</option>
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

        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <button type="button" onClick={() => void loadList()} className={BTN_SECONDARY}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </button>
          {access.canCreate && (
            <>
              <button type="button" onClick={() => openCreate(true)} className={BTN_SECONDARY}>
                <RotateCcw className="h-3.5 w-3.5 text-amber-600" />
                采购退货
              </button>
              <button type="button" onClick={() => openCreate(false)} className={BTN_PRIMARY}>
                <Plus className="h-3.5 w-3.5" />
                新建采购入库单
              </button>
            </>
          )}
        </div>
      </div>

      {loading ? (
        <WmsLoading />
      ) : list.length === 0 ? (
        <WmsEmpty
          title="暂无采购入库单"
          description="支持合格品入良品仓、不良品分流至拒收仓、采购退货以及自动反写外贸订单收货进度。"
        />
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-3.5 py-2.5">入库单号 / 时间</th>
                    {access.canViewCost && <th className="px-3 py-2.5">供应商</th>}
                    <th className="px-3 py-2.5">良品仓 / 拒收仓</th>
                    <th className="px-3 py-2.5 text-right">合格量 / 拒收量</th>
                    {access.canViewCost && <th className="px-3 py-2.5 text-right">验收总额 (CNY)</th>}
                    <th className="px-3 py-2.5">状态</th>
                    <th className="px-3.5 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((doc) => {
                    const showCost = access.canViewCost && !doc.cost_redacted
                    return (
                      <tr key={doc.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void openDetail(doc.id)}
                              className="font-mono font-semibold text-[#2F567E] hover:underline"
                            >
                              {doc.receipt_no}
                            </button>
                            {doc.is_return && (
                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                采退
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {formatDateTime(doc.posting_at)}
                          </div>
                        </td>
                        {access.canViewCost && (
                          <td className="px-3 py-2.5 font-medium text-slate-800">
                            {showCost ? doc.supplier_name || '—' : '—'}
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-slate-600">
                          <div>{doc.accepted_warehouse_name || '—'}</div>
                          {doc.total_rejected_qty > 0 && (
                            <div className="text-[11px] text-rose-600">
                              拒收仓：{doc.rejected_warehouse_name || '默认拒收仓'}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          <span className="font-semibold text-emerald-700">{formatQty(doc.total_qty)}</span>
                          {doc.total_rejected_qty > 0 && (
                            <span className="ml-1.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              拒收 {formatQty(doc.total_rejected_qty)}
                            </span>
                          )}
                        </td>
                        {access.canViewCost && (
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {showCost ? formatMoney(doc.total_amount_cny, 'CNY') : '-'}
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
            {list.map((doc) => (
              <article
                key={doc.id}
                className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <button
                      type="button"
                      onClick={() => void openDetail(doc.id)}
                      className="font-mono text-xs font-semibold text-[#2F567E]"
                    >
                      {doc.receipt_no}
                    </button>
                    <div className="mt-1 flex items-center gap-1.5">
                      <DocumentStatusBadge docStatus={doc.doc_status} />
                      {doc.is_return && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                          采购退货
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-400">{formatDateTime(doc.posting_at)}</span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-400">合格 / 拒收</div>
                    <div className="font-mono font-semibold">
                      <span className="text-emerald-700">{formatQty(doc.total_qty)}</span>
                      {doc.total_rejected_qty > 0 && (
                        <span className="text-rose-600"> / 拒 {formatQty(doc.total_rejected_qty)}</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">良品仓</div>
                    <div className="truncate font-medium text-slate-800">{doc.accepted_warehouse_name || '—'}</div>
                  </div>
                </div>
                <div className="mt-2.5 flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => void openDetail(doc.id)}
                    className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700"
                  >
                    查看详情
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

      {/* Create / Edit Modal */}
      <WmsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingId
            ? '编辑采购入库单'
            : isReturn
              ? '新建采购退货单'
              : '新建采购到货验收单'
        }
        subtitle="同一明细行可同步拆分为「合格入良品仓」与「不良品入拒收仓」"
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
            {access.canViewCost && (
              <>
                <WmsField label="供应商">
                  <select
                    value={supplierId ?? ''}
                    onChange={(e) => {
                      const id = e.target.value ? Number(e.target.value) : null
                      setSupplierId(id)
                      const hit = suppliers.find((s) => s.id === id)
                      if (hit) setSupplierName(hit.name)
                    }}
                    className={SELECT_CLS}
                  >
                    <option value="">选择供应商或手工填写</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </WmsField>
                <WmsField label="供应商名称">
                  <input
                    type="text"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    placeholder="工厂 / 供应商名称"
                    className={INPUT_CLS}
                  />
                </WmsField>
              </>
            )}
            <WmsField label="合格良品仓" required>
              <select
                value={acceptedWhId ?? ''}
                onChange={(e) => setAcceptedWhId(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">请选择良品仓</option>
                {leafWarehouses
                  .filter((w) => !w.is_rejected_warehouse)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
              </select>
            </WmsField>
            <WmsField label="不良品拒收仓">
              <select
                value={rejectedWhId ?? ''}
                onChange={(e) => setRejectedWhId(e.target.value ? Number(e.target.value) : null)}
                className={SELECT_CLS}
              >
                <option value="">自动使用默认拒收仓</option>
                {leafWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </WmsField>
            <WmsField label="结算币种 / 对 CNY 汇率">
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
                  min="0.0001"
                  value={exchangeRate}
                  onChange={(e) => setExchangeRate(Number(e.target.value) || 1)}
                  className={`${INPUT_CLS} flex-1 font-mono`}
                />
              </div>
            </WmsField>
            <WmsField label="关联外贸订单 ID">
              <input
                type="number"
                value={tradeOrderId}
                onChange={(e) => setTradeOrderId(e.target.value)}
                placeholder="选填，自动记录单据关联"
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/50 px-3 py-2 text-xs text-amber-900">
            <input
              type="checkbox"
              checked={isReturn}
              onChange={(e) => setIsReturn(e.target.checked)}
              className="h-3.5 w-3.5 accent-amber-600"
            />
            此单据为「采购退货单」（提交时将反向扣减仓库库存）
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-800">到货验收明细（{lines.length} 行）</h4>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyReceiptLine()])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F567E] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                添加验收行
              </button>
            </div>
            {lines.map((row, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3">
                <div className="grid gap-2 sm:grid-cols-12">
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
                                  uom: hit?.stock_uom || l.uom,
                                  unit_price: access.canViewCost && hit ? hit.standard_cost || hit.valuation_rate || 0 : 0,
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
                    <label className="mb-1 block text-[11px] font-medium text-emerald-700">合格良品数 *</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={row.accepted_qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, accepted_qty: Number(e.target.value) || 0 } : l)),
                        )
                      }
                      className={`${INPUT_CLS} font-mono`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-medium text-rose-700">拒收不良数</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={row.rejected_qty}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, rejected_qty: Number(e.target.value) || 0 } : l)),
                        )
                      }
                      className={`${INPUT_CLS} font-mono`}
                    />
                  </div>
                  {access.canViewCost && (
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-medium text-slate-500">采购单价</label>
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
                  <div className="sm:col-span-1">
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
                    placeholder="验收备注（如 不良原因）"
                    className={INPUT_CLS}
                  />
                </div>
              </div>
            ))}
          </div>

          <WmsField label="单据备注">
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className={INPUT_CLS}
            />
          </WmsField>

          <CustomFieldsSection
            doctype="purchase_receipt"
            value={customFields}
            onChange={setCustomFields}
            readOnly={access.readOnly}
          />
        </div>
      </WmsModal>

      {/* Detail Drawer */}
      <WmsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={selected ? selected.receipt_no : '采购入库单详情'}
        subtitle={
          selected
            ? `${selected.is_return ? '采购退货单' : '采购到货验收单'} · ${formatDateTime(selected.posting_at)}`
            : ''
        }
        badge={selected && <DocumentStatusBadge docStatus={selected.doc_status} size="md" />}
        hasPrev={selectedIdx > 0}
        hasNext={selectedIdx >= 0 && selectedIdx < list.length - 1}
        onPrev={() => selectedIdx > 0 && void openDetail(list[selectedIdx - 1].id)}
        onNext={() => selectedIdx >= 0 && selectedIdx < list.length - 1 && void openDetail(list[selectedIdx + 1].id)}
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
                  提交验收过账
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
                  打印验收单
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
              doctype="purchase_receipt"
              docId={selected.id}
              docNo={selected.receipt_no}
              targets={[
                { doctype: 'quality_inspection', label: '来料质检单 (IQC)' },
                { doctype: 'ap_bill', label: '应付账单 (AP)' },
              ]}
              compact
            />

            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                {access.canViewCost && !selected.cost_redacted && (
                  <div>
                    <dt className="text-[11px] text-slate-400">供应商</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">{selected.supplier_name || '—'}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] text-slate-400">合格良品仓</dt>
                  <dd className="mt-0.5 font-medium text-emerald-700">{selected.accepted_warehouse_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-400">不良品拒收仓</dt>
                  <dd className="mt-0.5 font-medium text-rose-700">{selected.rejected_warehouse_name || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-400">合格总量 / 拒收总量</dt>
                  <dd className="mt-0.5 font-mono font-semibold tabular-nums">
                    <span className="text-emerald-700">{formatQty(selected.total_qty)}</span> /{' '}
                    <span className="text-rose-600">{formatQty(selected.total_rejected_qty)}</span>
                  </dd>
                </div>
                {access.canViewCost && !selected.cost_redacted && (
                  <>
                    <div>
                      <dt className="text-[11px] text-slate-400">入库货值 (CNY)</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                        {formatMoney(selected.total_amount_cny, 'CNY')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">已分摊到岸成本</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-[#2F567E]">
                        {formatMoney(selected.landed_cost_total_cny, 'CNY')}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
            </section>

            <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                到货分流明细（{(selected.items || []).length} 行）
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                      <th className="px-3.5 py-2">SKU</th>
                      <th className="px-3 py-2 text-right">合格良品</th>
                      <th className="px-3 py-2 text-right">不良拒收</th>
                      {access.canViewCost && !selected.cost_redacted && (
                        <>
                          <th className="px-3 py-2 text-right">单位成本 (CNY)</th>
                          <th className="px-3 py-2 text-right">到岸分摊</th>
                          <th className="px-3 py-2 text-right">金额 (CNY)</th>
                        </>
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
                        <td className="px-3 py-2 text-right font-mono font-semibold text-emerald-700">
                          {formatQty(it.accepted_qty)} {it.uom}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-rose-600">
                          {formatQty(it.rejected_qty)}
                        </td>
                        {access.canViewCost && !selected.cost_redacted && (
                          <>
                            <td className="px-3 py-2 text-right font-mono">{formatMoney(it.unit_cost_cny, 'CNY')}</td>
                            <td className="px-3 py-2 text-right font-mono text-[#2F567E]">
                              {formatMoney(it.landed_cost_cny, 'CNY')}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">
                              {formatMoney(it.amount_cny, 'CNY')}
                            </td>
                          </>
                        )}
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-500">{it.batch_no || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <CustomFieldsSection doctype="purchase_receipt" value={selected.custom_fields} readOnly />
            <DocumentTimeline doctype="purchase_receipt" docId={selected.id} />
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

export default WmsPurchaseReceiptsTab
