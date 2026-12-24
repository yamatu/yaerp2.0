'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Edit3,
  Eye,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Search,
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
  ErpItem,
  ErpStockEntry,
  ErpStockEntryInput,
  ErpStockEntryItemInput,
  ErpWarehouse,
  WmsStockEntryPurpose,
} from '@/types/erpWms'
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  flattenWarehouses,
  formatDateTime,
  formatMoney,
  formatQty,
  INPUT_CLS,
  parseSerialInput,
  SELECT_CLS,
  STOCK_ENTRY_PURPOSE_META,
  WmsDrawer,
  WmsEmpty,
  WmsField,
  WmsLoading,
  WmsModal,
  WmsPagination,
  type WmsAccess,
} from './wmsShared'

export interface WmsStockEntriesTabProps {
  access: WmsAccess
  warehousesTree: ErpWarehouse[]
  allItemsBrief: ErpItem[]
  autoOpenNew?: boolean
  autoOpenId?: number | null
  prefillItem?: { item_id: number; warehouse_id: number; qty: number } | null
  onConsumeDeepLink?: () => void
  onDataChanged: () => void
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', text: string) => void
}

interface EntryLineDraft {
  item_id: number
  from_warehouse_id: number | null
  to_warehouse_id: number | null
  qty: number
  uom: string
  basic_rate: number
  additional_cost: number
  batch_no: string
  serial_text: string
  is_finished_item: boolean
  remarks: string
}

function emptyLine(defaultUom = '件'): EntryLineDraft {
  return {
    item_id: 0,
    from_warehouse_id: null,
    to_warehouse_id: null,
    qty: 1,
    uom: defaultUom,
    basic_rate: 0,
    additional_cost: 0,
    batch_no: '',
    serial_text: '',
    is_finished_item: false,
    remarks: '',
  }
}

export function WmsStockEntriesTab({
  access,
  warehousesTree,
  allItemsBrief,
  autoOpenNew,
  autoOpenId,
  prefillItem,
  onConsumeDeepLink,
  onDataChanged,
  onNotify,
}: WmsStockEntriesTabProps) {
  const [entries, setEntries] = useState<ErpStockEntry[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [purposeFilter, setPurposeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [warehouseFilter, setWarehouseFilter] = useState('')
  const [q, setQ] = useState('')

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [purpose, setPurpose] = useState<WmsStockEntryPurpose>('material_receipt')
  const [fromWhId, setFromWhId] = useState<number | null>(null)
  const [toWhId, setToWhId] = useState<number | null>(null)
  const [addToTransit, setAddToTransit] = useState(false)
  const [additionalCost, setAdditionalCost] = useState(0)
  const [remarks, setRemarks] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<EntryLineDraft[]>([emptyLine()])
  const [saving, setSaving] = useState(false)

  // Detail drawer state
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerLoading, setDrawerLoading] = useState(false)
  const [selectedEntry, setSelectedEntry] = useState<ErpStockEntry | null>(null)
  const [drawerTab, setDrawerTab] = useState<'detail' | 'links' | 'timeline'>('detail')
  const [actionBusy, setActionBusy] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)

  // Complete Transit modal
  const [transitTargetEntry, setTransitTargetEntry] = useState<ErpStockEntry | null>(null)
  const [transitToWhId, setTransitToWhId] = useState<number | null>(null)
  const [transitRemarks, setTransitRemarks] = useState('')

  const leafWarehouses = useMemo(
    () => flattenWarehouses(warehousesTree).filter((w) => !w.is_group),
    [warehousesTree],
  )
  const defaultMainWhId = useMemo(
    () => leafWarehouses.find((w) => w.warehouse_type === 'standard')?.id ?? leafWarehouses[0]?.id ?? null,
    [leafWarehouses],
  )
  const defaultTransitWhId = useMemo(
    () => leafWarehouses.find((w) => w.warehouse_type === 'transit')?.id ?? null,
    [leafWarehouses],
  )

  const loadEntries = useCallback(async () => {
    setLoading(true)
    try {
      const res = await wmsApi.listStockEntries({
        purpose: purposeFilter || undefined,
        doc_status: statusFilter || undefined,
        warehouse_id: warehouseFilter ? Number(warehouseFilter) : undefined,
        q: q.trim() || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setEntries(res.data.list || [])
        setTotal(res.data.total || 0)
      } else {
        onNotify('error', res.message || '加载出入库作业单失败')
      }
    } catch {
      onNotify('error', '加载出入库作业单失败')
    } finally {
      setLoading(false)
    }
  }, [onNotify, page, purposeFilter, q, statusFilter, warehouseFilter])

  useEffect(() => {
    void loadEntries()
  }, [loadEntries])

  const openDetail = useCallback(
    async (id: number) => {
      setDrawerOpen(true)
      setDrawerLoading(true)
      setDrawerTab('detail')
      try {
        const res = await wmsApi.getStockEntry(id)
        if (res.code === 0 && res.data) {
          setSelectedEntry(res.data)
        } else {
          onNotify('error', res.message || '加载作业单详情失败')
          setDrawerOpen(false)
        }
      } finally {
        setDrawerLoading(false)
      }
    },
    [onNotify],
  )

  const openCreateModal = useCallback(
    (initPurpose: WmsStockEntryPurpose = 'material_receipt', prefill?: { item_id: number; warehouse_id: number; qty: number }) => {
      setEditingId(null)
      setPurpose(initPurpose)
      const meta = STOCK_ENTRY_PURPOSE_META[initPurpose]
      setFromWhId(meta.needsFrom ? defaultMainWhId : null)
      setToWhId(
        initPurpose === 'in_transit_transfer'
          ? defaultTransitWhId || defaultMainWhId
          : meta.needsTo
            ? prefill?.warehouse_id || defaultMainWhId
            : null,
      )
      setAddToTransit(initPurpose === 'in_transit_transfer')
      setAdditionalCost(0)
      setRemarks(prefill ? '低库存预警快捷补货入库' : '')
      setCustomFields({})
      if (prefill) {
        const hit = allItemsBrief.find((x) => x.id === prefill.item_id)
        setLines([
          {
            ...emptyLine(hit?.stock_uom || '件'),
            item_id: prefill.item_id,
            to_warehouse_id: prefill.warehouse_id,
            qty: Math.max(1, prefill.qty),
            basic_rate: access.canViewCost ? hit?.valuation_rate || hit?.standard_cost || 0 : 0,
          },
        ])
      } else {
        setLines([emptyLine()])
      }
      setModalOpen(true)
    },
    [access.canViewCost, allItemsBrief, defaultMainWhId, defaultTransitWhId],
  )

  useEffect(() => {
    if (prefillItem && access.canCreate) {
      openCreateModal('material_receipt', prefillItem)
      onConsumeDeepLink?.()
    } else if (autoOpenNew && access.canCreate) {
      openCreateModal('material_receipt')
      onConsumeDeepLink?.()
    } else if (autoOpenId && autoOpenId > 0) {
      void openDetail(autoOpenId)
      onConsumeDeepLink?.()
    }
  }, [access.canCreate, autoOpenId, autoOpenNew, onConsumeDeepLink, openCreateModal, openDetail, prefillItem])

  const openEditModal = (entry: ErpStockEntry) => {
    setEditingId(entry.id)
    setPurpose((entry.purpose as WmsStockEntryPurpose) || 'material_receipt')
    setFromWhId(entry.from_warehouse_id ?? null)
    setToWhId(entry.to_warehouse_id ?? null)
    setAddToTransit(entry.add_to_transit)
    setAdditionalCost(entry.additional_cost || 0)
    setRemarks(entry.remarks || '')
    setCustomFields(entry.custom_fields || {})
    setLines(
      (entry.items || []).map((it) => ({
        item_id: it.item_id,
        from_warehouse_id: it.from_warehouse_id ?? null,
        to_warehouse_id: it.to_warehouse_id ?? null,
        qty: it.qty,
        uom: it.uom || '件',
        basic_rate: it.basic_rate || 0,
        additional_cost: it.additional_cost || 0,
        batch_no: it.batch_no || '',
        serial_text: (it.serial_nos || []).join(', '),
        is_finished_item: it.is_finished_item,
        remarks: it.remarks || '',
      })),
    )
    setModalOpen(true)
  }

  const handleSave = async () => {
    const validLines = lines.filter((l) => l.item_id > 0 && l.qty > 0)
    if (validLines.length === 0) {
      onNotify('warning', '请至少添加 1 行有效物料与数量')
      return
    }
    const meta = STOCK_ENTRY_PURPOSE_META[purpose]
    const payloadItems: ErpStockEntryItemInput[] = validLines.map((l) => {
      const serials = parseSerialInput(l.serial_text)
      return {
        item_id: l.item_id,
        from_warehouse_id:
          purpose === 'repack'
            ? l.is_finished_item
              ? null
              : l.from_warehouse_id ?? fromWhId
            : meta.needsFrom
              ? l.from_warehouse_id ?? fromWhId
              : null,
        to_warehouse_id:
          purpose === 'repack'
            ? l.is_finished_item
              ? l.to_warehouse_id ?? toWhId
              : null
            : meta.needsTo
              ? l.to_warehouse_id ?? toWhId
              : null,
        qty: l.qty,
        uom: l.uom || '件',
        conversion_factor: 1,
        basic_rate: access.canViewCost ? l.basic_rate : 0,
        additional_cost: access.canViewCost ? l.additional_cost : 0,
        batch_no: l.batch_no.trim(),
        serial_nos: serials,
        is_finished_item: purpose === 'repack' ? l.is_finished_item : false,
        remarks: l.remarks.trim(),
      }
    })

    const payload: ErpStockEntryInput = {
      purpose,
      from_warehouse_id: meta.needsFrom ? fromWhId : null,
      to_warehouse_id: meta.needsTo ? toWhId : null,
      add_to_transit: purpose === 'in_transit_transfer' || addToTransit,
      additional_cost: access.canViewCost ? additionalCost : 0,
      remarks: remarks.trim(),
      custom_fields: customFields,
      items: payloadItems,
    }

    setSaving(true)
    try {
      const res = editingId
        ? await wmsApi.updateStockEntry(editingId, payload)
        : await wmsApi.createStockEntry(payload)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '保存库存作业单失败')
        return
      }
      onNotify('success', editingId ? '作业单草稿已更新' : `作业单 ${res.data.entry_no} 已创建（草稿）`)
      setModalOpen(false)
      void loadEntries()
      onDataChanged()
      if (drawerOpen && selectedEntry?.id === res.data.id) {
        setSelectedEntry(res.data)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitEntry = async (entry: ErpStockEntry) => {
    setActionBusy(true)
    try {
      const res = await wmsApi.submitStockEntry(entry.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '提交过账失败')
        return
      }
      onNotify('success', `作业单 ${entry.entry_no} 已正式提交并写入不可变库存台账`)
      setSelectedEntry(res.data)
      void loadEntries()
      onDataChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleCancelEntry = async (entry: ErpStockEntry) => {
    if (
      !window.confirm(
        `确认取消作业单「${entry.entry_no}」？系统将自动追加反向红字冲销分录恢复库存余额，绝不物理删除原台账记录。`,
      )
    ) {
      return
    }
    setActionBusy(true)
    try {
      const res = await wmsApi.cancelStockEntry(entry.id)
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '取消冲销失败')
        return
      }
      onNotify('success', `作业单 ${entry.entry_no} 已取消并完成反向冲销`)
      setSelectedEntry(res.data)
      void loadEntries()
      onDataChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleCompleteTransit = async () => {
    if (!transitTargetEntry || !transitToWhId) {
      onNotify('warning', '请选择最终入库目标仓')
      return
    }
    setActionBusy(true)
    try {
      const res = await wmsApi.completeTransitTransfer(transitTargetEntry.id, {
        to_warehouse_id: transitToWhId,
        remarks: transitRemarks.trim(),
      })
      if (res.code !== 0 || !res.data) {
        onNotify('error', res.message || '确认在途调拨到达失败')
        return
      }
      onNotify('success', `已生成在途到达入库单 ${res.data.entry_no} 并自动入目标仓`)
      setTransitTargetEntry(null)
      void loadEntries()
      onDataChanged()
      if (drawerOpen && selectedEntry?.id === transitTargetEntry.id) {
        void openDetail(transitTargetEntry.id)
      }
    } finally {
      setActionBusy(false)
    }
  }

  const printableDoc = useMemo<PrintableDocumentData | null>(() => {
    if (!selectedEntry) return null
    const meta =
      STOCK_ENTRY_PURPOSE_META[selectedEntry.purpose as WmsStockEntryPurpose] ||
      STOCK_ENTRY_PURPOSE_META.material_receipt
    return {
      doctype: 'stock_entry',
      docTitle: `库存作业单 · ${meta.label}`,
      docNo: selectedEntry.entry_no,
      docDate: formatDateTime(selectedEntry.posting_at),
      statusLabel:
        selectedEntry.doc_status === 'submitted'
          ? '已提交'
          : selectedEntry.doc_status === 'cancelled'
            ? '已取消'
            : '草稿',
      currency: 'CNY',
      metaFields: [
        { label: '作业类型', value: meta.label },
        ...(selectedEntry.from_warehouse_name
          ? [{ label: '源仓库', value: selectedEntry.from_warehouse_name }]
          : []),
        ...(selectedEntry.to_warehouse_name
          ? [{ label: '目标仓库', value: selectedEntry.to_warehouse_name }]
          : []),
      ],
      items: (selectedEntry.items || []).map((it) => ({
        code: it.item_code,
        name: it.item_name || `物料#${it.item_id}`,
        uom: it.uom || '件',
        qty: it.qty,
        unitPrice: access.canViewCost && !selectedEntry.cost_redacted ? it.valuation_rate || it.basic_rate : undefined,
        amount: access.canViewCost && !selectedEntry.cost_redacted ? it.amount : undefined,
        remark: [it.batch_no ? `批号:${it.batch_no}` : '', it.remarks].filter(Boolean).join(' · '),
      })),
      grandTotal:
        access.canViewCost && !selectedEntry.cost_redacted
          ? Math.max(selectedEntry.total_incoming_value, selectedEntry.total_outgoing_value)
          : undefined,
      remark: selectedEntry.remarks,
    }
  }, [access.canViewCost, selectedEntry])

  const selectedIndex = selectedEntry ? entries.findIndex((e) => e.id === selectedEntry.id) : -1
  const currentPurposeMeta = STOCK_ENTRY_PURPOSE_META[purpose]

  return (
    <div className="space-y-3.5">
      {/* Toolbar */}
      <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] md:flex-row md:flex-wrap md:items-center">
        <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white md:w-60">
          <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setPage(1)
            }}
            placeholder="搜索单号、备注..."
            className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-slate-800 outline-none"
          />
          {q && (
            <button type="button" onClick={() => setQ('')} className="mr-1.5 text-slate-400">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <select
          value={purposeFilter}
          onChange={(e) => {
            setPurposeFilter(e.target.value)
            setPage(1)
          }}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="">全部作业类型</option>
          {(Object.keys(STOCK_ENTRY_PURPOSE_META) as WmsStockEntryPurpose[]).map((p) => (
            <option key={p} value={p}>
              {STOCK_ENTRY_PURPOSE_META[p].label}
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
          <option value="">全部单据状态</option>
          <option value="draft">草稿</option>
          <option value="submitted">已提交</option>
          <option value="cancelled">已取消</option>
        </select>

        <select
          value={warehouseFilter}
          onChange={(e) => {
            setWarehouseFilter(e.target.value)
            setPage(1)
          }}
          className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="">全部仓库</option>
          {leafWarehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>

        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <button type="button" onClick={() => void loadEntries()} className={BTN_SECONDARY}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </button>
          <button
            type="button"
            disabled={!access.canCreate}
            onClick={() => openCreateModal('material_receipt')}
            className={BTN_PRIMARY}
          >
            <Plus className="h-3.5 w-3.5" />
            新建出入库 / 调拨单
          </button>
        </div>
      </div>

      {/* Quick shortcut bar for common entry purposes */}
      {access.canCreate && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-slate-400">快捷建单：</span>
          {(
            [
              ['material_receipt', '+ 其他入库'],
              ['material_issue', '+ 其他出库'],
              ['material_transfer', '+ 仓库调拨'],
              ['in_transit_transfer', '+ 两步在途调拨'],
              ['repack', '+ 组装/拆包'],
            ] as Array<[WmsStockEntryPurpose, string]>
          ).map(([p, label]) => (
            <button
              key={p}
              type="button"
              onClick={() => openCreateModal(p)}
              className="rounded-lg border border-slate-200/90 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-[#2F567E]/40 hover:bg-sky-50/60 hover:text-[#2F567E]"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* List */}
      {loading ? (
        <WmsLoading />
      ) : entries.length === 0 ? (
        <WmsEmpty
          title="暂无出入库与调拨单"
          description="支持其他入库、其他出库、直拨调拨、两步在途调拨（适合发往海外仓/货代仓）以及组装拆包作业。"
        />
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-3.5 py-2.5">单据编号 / 时间</th>
                    <th className="px-3 py-2.5">作业类型</th>
                    <th className="px-3 py-2.5">仓库流向</th>
                    <th className="px-3 py-2.5">状态</th>
                    {access.canViewCost && <th className="px-3 py-2.5 text-right">过账金额 (CNY)</th>}
                    <th className="px-3 py-2.5">备注</th>
                    <th className="px-3.5 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {entries.map((entry) => {
                    const meta =
                      STOCK_ENTRY_PURPOSE_META[entry.purpose as WmsStockEntryPurpose] ||
                      STOCK_ENTRY_PURPOSE_META.material_receipt
                    const pendingTransit =
                      entry.doc_status === 'submitted' &&
                      (entry.add_to_transit || entry.purpose === 'in_transit_transfer') &&
                      !entry.transit_completed &&
                      !entry.outgoing_entry_id
                    const showCost = access.canViewCost && !entry.cost_redacted
                    return (
                      <tr key={entry.id} className="hover:bg-slate-50/70">
                        <td className="px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() => void openDetail(entry.id)}
                            className="font-mono font-semibold text-[#2F567E] hover:underline"
                          >
                            {entry.entry_no}
                          </button>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {formatDateTime(entry.posting_at)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.toneClass}`}>
                            {meta.label}
                          </span>
                          {pendingTransit && (
                            <span className="ml-1.5 inline-flex items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              <Truck className="h-3 w-3" />
                              在途待到达
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">
                          <div className="flex items-center gap-1.5">
                            <span>{entry.from_warehouse_name || '—'}</span>
                            <ArrowRight className="h-3 w-3 text-slate-400" />
                            <span className="font-medium text-slate-900">{entry.to_warehouse_name || '—'}</span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <DocumentStatusBadge docStatus={entry.doc_status} />
                        </td>
                        {access.canViewCost && (
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-800">
                            {showCost
                              ? formatMoney(Math.max(entry.total_incoming_value, entry.total_outgoing_value), 'CNY')
                              : '-'}
                          </td>
                        )}
                        <td className="max-w-[200px] truncate px-3 py-2.5 text-slate-500">
                          {entry.remarks || '-'}
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void openDetail(entry.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Eye className="h-3 w-3" />
                              详情
                            </button>
                            {entry.doc_status === 'draft' && access.canSubmit && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => void handleSubmitEntry(entry)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                提交
                              </button>
                            )}
                            {pendingTransit && access.canSubmit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTransitTargetEntry(entry)
                                  setTransitToWhId(
                                    leafWarehouses.find(
                                      (w) => w.id !== entry.from_warehouse_id && w.warehouse_type !== 'transit',
                                    )?.id ?? null,
                                  )
                                  setTransitRemarks('')
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-amber-600 px-2 text-[11px] font-semibold text-white hover:bg-amber-700"
                              >
                                <Truck className="h-3 w-3" />
                                确认到达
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

          {/* Mobile Cards */}
          <div className="grid gap-2.5 lg:hidden">
            {entries.map((entry) => {
              const meta =
                STOCK_ENTRY_PURPOSE_META[entry.purpose as WmsStockEntryPurpose] ||
                STOCK_ENTRY_PURPOSE_META.material_receipt
              const pendingTransit =
                entry.doc_status === 'submitted' &&
                (entry.add_to_transit || entry.purpose === 'in_transit_transfer') &&
                !entry.transit_completed &&
                !entry.outgoing_entry_id
              return (
                <article
                  key={entry.id}
                  className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => void openDetail(entry.id)}
                        className="font-mono text-xs font-semibold text-[#2F567E]"
                      >
                        {entry.entry_no}
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${meta.toneClass}`}>
                          {meta.label}
                        </span>
                        <DocumentStatusBadge docStatus={entry.doc_status} />
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-400 tabular-nums">
                      {formatDateTime(entry.posting_at)}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                    <span className="truncate">{entry.from_warehouse_name || '—'}</span>
                    <ArrowRight className="h-3 w-3 shrink-0 text-slate-400" />
                    <span className="truncate font-semibold text-slate-900">{entry.to_warehouse_name || '—'}</span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => void openDetail(entry.id)}
                      className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700"
                    >
                      查看详情
                    </button>
                    {entry.doc_status === 'draft' && access.canSubmit && (
                      <button
                        type="button"
                        onClick={() => void handleSubmitEntry(entry)}
                        className="inline-flex h-8 items-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                      >
                        提交
                      </button>
                    )}
                    {pendingTransit && access.canSubmit && (
                      <button
                        type="button"
                        onClick={() => {
                          setTransitTargetEntry(entry)
                          setTransitToWhId(
                            leafWarehouses.find(
                              (w) => w.id !== entry.from_warehouse_id && w.warehouse_type !== 'transit',
                            )?.id ?? null,
                          )
                          setTransitRemarks('')
                        }}
                        className="inline-flex h-8 items-center rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white"
                      >
                        确认到达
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

      {/* ========================== MODAL: CREATE / EDIT STOCK ENTRY ========================== */}
      <WmsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? '编辑库存作业单（草稿）' : '新建出入库与调拨作业单'}
        subtitle="支持入库、出库、直拨调拨、在途两步调拨与组装拆包；保存后可在抽屉确认无误再提交过账"
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button type="button" disabled={saving} onClick={() => void handleSave()} className={BTN_PRIMARY}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存为草稿
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <WmsField label="作业用途" required>
              <select
                value={purpose}
                onChange={(e) => {
                  const next = e.target.value as WmsStockEntryPurpose
                  setPurpose(next)
                  setAddToTransit(next === 'in_transit_transfer')
                  if (next === 'in_transit_transfer' && defaultTransitWhId) {
                    setToWhId(defaultTransitWhId)
                  }
                }}
                className={SELECT_CLS}
              >
                {(Object.keys(STOCK_ENTRY_PURPOSE_META) as WmsStockEntryPurpose[]).map((p) => (
                  <option key={p} value={p}>
                    {STOCK_ENTRY_PURPOSE_META[p].label}
                  </option>
                ))}
              </select>
            </WmsField>

            {currentPurposeMeta.needsFrom && (
              <WmsField label={purpose === 'repack' ? '消耗原料默认仓' : '默认出库仓'} required>
                <select
                  value={fromWhId ?? ''}
                  onChange={(e) => setFromWhId(e.target.value ? Number(e.target.value) : null)}
                  className={SELECT_CLS}
                >
                  <option value="">请选择源仓库</option>
                  {leafWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
                </select>
              </WmsField>
            )}

            {currentPurposeMeta.needsTo && (
              <WmsField
                label={
                  purpose === 'in_transit_transfer' || addToTransit
                    ? '中转在途仓'
                    : purpose === 'repack'
                      ? '产成品默认入库仓'
                      : '默认入库仓'
                }
                required
              >
                <select
                  value={toWhId ?? ''}
                  onChange={(e) => setToWhId(e.target.value ? Number(e.target.value) : null)}
                  className={SELECT_CLS}
                >
                  <option value="">请选择目标仓库</option>
                  {leafWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code})
                    </option>
                  ))}
                </select>
              </WmsField>
            )}
          </div>

          {purpose === 'material_transfer' && (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs text-amber-900">
              <input
                type="checkbox"
                checked={addToTransit}
                onChange={(e) => {
                  setAddToTransit(e.target.checked)
                  if (e.target.checked && defaultTransitWhId) setToWhId(defaultTransitWhId)
                }}
                className="h-3.5 w-3.5 accent-amber-600"
              />
              启用两步在途调拨（先转入「在途仓」，目标仓实收后再点「确认到达」完成入库）
            </label>
          )}

          {purpose === 'repack' && (
            <div className="rounded-lg border border-violet-200 bg-violet-50/70 px-3 py-2 text-xs text-violet-900">
              <strong>组装 / 拆包说明：</strong>未勾选「产成品行」的明细将从源仓扣减消耗；勾选「产成品行」的明细将按总消耗成本 + 附加费入目标仓。
            </div>
          )}

          {/* Line Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-800">作业物料明细（{lines.length} 行）</h4>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyLine()])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F567E] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                添加明细行
              </button>
            </div>

            <div className="space-y-2.5">
              {lines.map((row, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3"
                >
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
                                    basic_rate:
                                      access.canViewCost && hit
                                        ? hit.valuation_rate || hit.standard_cost || l.basic_rate
                                        : l.basic_rate,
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
                    {access.canViewCost && (
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] font-medium text-slate-500">入库单价 (CNY)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.basic_rate}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, basic_rate: Number(e.target.value) || 0 } : l)),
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
                        aria-label="移除明细行"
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
                        setLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, serial_text: e.target.value } : l)),
                        )
                      }
                      placeholder="序列号，逗号分隔（选填）"
                      className={`${INPUT_CLS} font-mono`}
                    />
                    {purpose === 'repack' ? (
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-violet-200 bg-white px-3 text-xs text-violet-800">
                        <input
                          type="checkbox"
                          checked={row.is_finished_item}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l, i) => (i === idx ? { ...l, is_finished_item: e.target.checked } : l)),
                            )
                          }
                          className="h-3.5 w-3.5 accent-violet-600"
                        />
                        标记为组装/拆包产成品行
                      </label>
                    ) : (
                      <input
                        type="text"
                        value={row.remarks}
                        onChange={(e) =>
                          setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, remarks: e.target.value } : l)))
                        }
                        placeholder="行备注（选填）"
                        className={INPUT_CLS}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {access.canViewCost && (
              <WmsField label="单据附加费用 (CNY)" hint="如加工/包装杂费">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={additionalCost}
                  onChange={(e) => setAdditionalCost(Number(e.target.value) || 0)}
                  className={`${INPUT_CLS} font-mono`}
                />
              </WmsField>
            )}
            <WmsField label="单据备注" className={access.canViewCost ? '' : 'sm:col-span-2'}>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="如 调拨至美国海外仓第一批"
                className={INPUT_CLS}
              />
            </WmsField>
          </div>

          <CustomFieldsSection
            doctype="stock_entry"
            value={customFields}
            onChange={setCustomFields}
            readOnly={access.readOnly}
          />
        </div>
      </WmsModal>

      {/* ========================== MODAL: COMPLETE IN-TRANSIT ========================== */}
      <WmsModal
        open={Boolean(transitTargetEntry)}
        onClose={() => setTransitTargetEntry(null)}
        title="确认在途调拨到达目标仓"
        subtitle={transitTargetEntry ? `原调出单：${transitTargetEntry.entry_no}` : ''}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setTransitTargetEntry(null)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={actionBusy || !transitToWhId}
              onClick={() => void handleCompleteTransit()}
              className={BTN_PRIMARY}
            >
              {actionBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              确认到达并入库
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <WmsField label="实际收货目标仓库" required>
            <select
              value={transitToWhId ?? ''}
              onChange={(e) => setTransitToWhId(e.target.value ? Number(e.target.value) : null)}
              className={SELECT_CLS}
            >
              <option value="">请选择目标仓库</option>
              {leafWarehouses
                .filter((w) => w.warehouse_type !== 'transit')
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.code})
                  </option>
                ))}
            </select>
          </WmsField>
          <WmsField label="到达验收备注">
            <input
              type="text"
              value={transitRemarks}
              onChange={(e) => setTransitRemarks(e.target.value)}
              placeholder="如 海外仓已清点签收"
              className={INPUT_CLS}
            />
          </WmsField>
        </div>
      </WmsModal>

      {/* ========================== DRAWER: STOCK ENTRY DETAIL ========================== */}
      <WmsDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={selectedEntry ? selectedEntry.entry_no : '作业单详情'}
        subtitle={
          selectedEntry
            ? `${
                (
                  STOCK_ENTRY_PURPOSE_META[selectedEntry.purpose as WmsStockEntryPurpose] ||
                  STOCK_ENTRY_PURPOSE_META.material_receipt
                ).label
              } · 过账时间 ${formatDateTime(selectedEntry.posting_at)}`
            : ''
        }
        badge={selectedEntry && <DocumentStatusBadge docStatus={selectedEntry.doc_status} size="md" />}
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < entries.length - 1}
        onPrev={() => selectedIndex > 0 && void openDetail(entries[selectedIndex - 1].id)}
        onNext={() =>
          selectedIndex >= 0 && selectedIndex < entries.length - 1 && void openDetail(entries[selectedIndex + 1].id)
        }
        actions={
          selectedEntry && (
            <>
              {selectedEntry.doc_status === 'draft' && access.canWrite && (
                <button type="button" onClick={() => openEditModal(selectedEntry)} className={BTN_SECONDARY}>
                  <Edit3 className="h-3.5 w-3.5" />
                  编辑草稿
                </button>
              )}
              {selectedEntry.doc_status === 'draft' && access.canSubmit && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleSubmitEntry(selectedEntry)}
                  className={BTN_PRIMARY}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交过账
                </button>
              )}
              {selectedEntry.doc_status === 'submitted' &&
                (selectedEntry.add_to_transit || selectedEntry.purpose === 'in_transit_transfer') &&
                !selectedEntry.transit_completed &&
                !selectedEntry.outgoing_entry_id &&
                access.canSubmit && (
                  <button
                    type="button"
                    onClick={() => {
                      setTransitTargetEntry(selectedEntry)
                      setTransitToWhId(
                        leafWarehouses.find(
                          (w) => w.id !== selectedEntry.from_warehouse_id && w.warehouse_type !== 'transit',
                        )?.id ?? null,
                      )
                      setTransitRemarks('')
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    <Truck className="h-3.5 w-3.5" />
                    确认到达目标仓
                  </button>
                )}
              {selectedEntry.doc_status === 'submitted' && access.canCancel && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleCancelEntry(selectedEntry)}
                  className={BTN_DANGER}
                >
                  <XCircle className="h-3.5 w-3.5" />
                  取消并红字冲销
                </button>
              )}
              {access.canPrint && (
                <button type="button" onClick={() => setPrintOpen(true)} className={BTN_SECONDARY}>
                  <Printer className="h-3.5 w-3.5" />
                  打印预览
                </button>
              )}
            </>
          )
        }
      >
        {drawerLoading || !selectedEntry ? (
          <WmsLoading label="正在加载作业单详情..." />
        ) : (
          <div className="space-y-4">
            <DocumentNextActionBanner
              docStatus={selectedEntry.doc_status}
              action={
                selectedEntry.doc_status === 'draft' && access.canSubmit ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleSubmitEntry(selectedEntry)}
                    className="rounded-lg bg-[#2F567E] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#254566]"
                  >
                    立即提交
                  </button>
                ) : undefined
              }
            />

            <DocumentConnectionsBar
              doctype="stock_entry"
              docId={selectedEntry.id}
              docNo={selectedEntry.entry_no}
              compact
            />

            <div className="flex items-center gap-1 rounded-xl border border-slate-200/80 bg-white p-1 text-xs">
              {(
                [
                  ['detail', '详细信息'],
                  ['links', '关联单据'],
                  ['timeline', '操作记录'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDrawerTab(key)}
                  className={`flex-1 rounded-lg py-1.5 font-medium transition ${
                    drawerTab === key ? 'bg-[#2F567E] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {drawerTab === 'detail' && (
              <>
                <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                  <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                    <div>
                      <dt className="text-[11px] text-slate-400">源仓库</dt>
                      <dd className="mt-0.5 font-medium text-slate-800">{selectedEntry.from_warehouse_name || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">目标仓库</dt>
                      <dd className="mt-0.5 font-medium text-slate-800">{selectedEntry.to_warehouse_name || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400">在途调拨状态</dt>
                      <dd className="mt-0.5 font-medium text-slate-800">
                        {selectedEntry.add_to_transit || selectedEntry.purpose === 'in_transit_transfer'
                          ? selectedEntry.transit_completed
                            ? '已到达完结'
                            : '在途运输中'
                          : '一步直达'}
                      </dd>
                    </div>
                    {access.canViewCost && !selectedEntry.cost_redacted && (
                      <>
                        <div>
                          <dt className="text-[11px] text-slate-400">入库总值 (CNY)</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-emerald-700">
                            {formatMoney(selectedEntry.total_incoming_value, 'CNY')}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[11px] text-slate-400">出库总值 (CNY)</dt>
                          <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                            {formatMoney(selectedEntry.total_outgoing_value, 'CNY')}
                          </dd>
                        </div>
                      </>
                    )}
                    <div className="col-span-2 sm:col-span-3">
                      <dt className="text-[11px] text-slate-400">单据备注</dt>
                      <dd className="mt-0.5 text-slate-700">{selectedEntry.remarks || '—'}</dd>
                    </div>
                  </dl>
                </section>

                <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                    作业明细行（{(selectedEntry.items || []).length}）
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                          <th className="px-3.5 py-2">物料 SKU</th>
                          <th className="px-3 py-2">源仓 → 目标仓</th>
                          <th className="px-3 py-2 text-right">数量</th>
                          {access.canViewCost && !selectedEntry.cost_redacted && (
                            <>
                              <th className="px-3 py-2 text-right">估值单价</th>
                              <th className="px-3 py-2 text-right">金额</th>
                            </>
                          )}
                          <th className="px-3 py-2">批次 / 序列号</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedEntry.items || []).map((it) => (
                          <tr key={it.id}>
                            <td className="px-3.5 py-2">
                              <div className="font-mono font-semibold text-[#2F567E]">{it.item_code}</div>
                              <div className="text-slate-700">{it.item_name}</div>
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {it.from_warehouse_name || '—'} → {it.to_warehouse_name || '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {formatQty(it.qty)} {it.uom}
                            </td>
                            {access.canViewCost && !selectedEntry.cost_redacted && (
                              <>
                                <td className="px-3 py-2 text-right font-mono tabular-nums">
                                  {formatMoney(it.valuation_rate || it.basic_rate, 'CNY')}
                                </td>
                                <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                                  {formatMoney(it.amount, 'CNY')}
                                </td>
                              </>
                            )}
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                              {it.batch_no || '-'}
                              {it.serial_nos && it.serial_nos.length > 0 && ` (${it.serial_nos.length} SN)`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <CustomFieldsSection doctype="stock_entry" value={selectedEntry.custom_fields} readOnly />
              </>
            )}

            {drawerTab === 'links' && (
              <DocumentConnectionsBar
                doctype="stock_entry"
                docId={selectedEntry.id}
                docNo={selectedEntry.entry_no}
              />
            )}

            {drawerTab === 'timeline' && (
              <DocumentTimeline doctype="stock_entry" docId={selectedEntry.id} />
            )}
          </div>
        )}
      </WmsDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="wms"
        allowPrices={access.canViewCost && !selectedEntry?.cost_redacted}
      />
    </div>
  )
}

export default WmsStockEntriesTab
