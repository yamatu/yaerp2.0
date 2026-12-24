'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Ban,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Zap,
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
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpMaterialRequest,
  ErpMaterialRequestInput,
  ErpMaterialRequestItemIn,
  ErpMaterialRequestPurpose,
  ErpMaterialRequestStatus,
} from '@/types/erpCrmBuying'
import {
  DialogModal,
  INPUT_CLS,
  InlineProgressBar,
  MR_PURPOSE_MAP,
  MR_STATUS_MAP,
  PaginationBar,
  SlideDrawer,
  TEXTAREA_CLS,
  addDaysISODate,
  formatDate,
  formatDateTime,
  toDateInput,
  type ToastNotice,
} from './buyingShared'

interface BuyingMaterialRequestsSectionProps {
  search: string
  warehouses: LookupWarehouse[]
  wmsItems: LookupWmsItem[]
  canCreate: boolean
  canWrite: boolean
  canSubmit: boolean
  canCancel: boolean
  canDelete: boolean
  readOnly: boolean
  openCreateSignal: number
  openMrId?: number | null
  onClearOpenMrId?: () => void
  onCreateRfqFromMr?: (mr: ErpMaterialRequest) => void
  onChanged: () => void
  onToast: (toast: ToastNotice) => void
}

interface MrLineDraft {
  item_id?: number | null
  sku: string
  product_name: string
  specification: string
  qty: number
  unit: string
  required_date: string
  notes: string
}

function emptyMrLine(): MrLineDraft {
  return {
    item_id: null,
    sku: '',
    product_name: '',
    specification: '',
    qty: 1,
    unit: '件',
    required_date: addDaysISODate(7),
    notes: '',
  }
}

export function BuyingMaterialRequestsSection({
  search,
  warehouses,
  wmsItems,
  canCreate,
  canWrite,
  canSubmit,
  canCancel,
  canDelete,
  readOnly,
  openCreateSignal,
  openMrId,
  onClearOpenMrId,
  onCreateRfqFromMr,
  onChanged,
  onToast,
}: BuyingMaterialRequestsSectionProps) {
  const [list, setList] = useState<ErpMaterialRequest[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [purposeFilter, setPurposeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')

  // Detail Drawer
  const [selectedMr, setSelectedMr] = useState<ErpMaterialRequest | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)

  // Create / Edit MR Modal
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingMr, setEditingMr] = useState<ErpMaterialRequest | null>(null)
  const [purpose, setPurpose] = useState<ErpMaterialRequestPurpose>('purchase')
  const [targetWarehouseId, setTargetWarehouseId] = useState('')
  const [requiredDate, setRequiredDate] = useState(addDaysISODate(7))
  const [notes, setNotes] = useState('')
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [lines, setLines] = useState<MrLineDraft[]>([emptyMrLine()])
  const [saving, setSaving] = useState(false)

  // Low-stock Auto Reorder Modal
  const [lowStockOpen, setLowStockOpen] = useState(false)
  const [lowStockWhId, setLowStockWhId] = useState('')
  const [lowStockDate, setLowStockDate] = useState(addDaysISODate(7))
  const [lowStockAutoSubmit, setLowStockAutoSubmit] = useState(false)
  const [lowStockNotes, setLowStockNotes] = useState('')
  const [pullingLowStock, setPullingLowStock] = useState(false)

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await buyingApi.listMaterialRequests({
        search: search.trim() || undefined,
        purpose: purposeFilter || undefined,
        status: statusFilter || undefined,
        page,
        size: 20,
      })
      if (res.code === 0 && res.data) {
        setList(Array.isArray(res.data.list) ? res.data.list : [])
        setTotal(res.data.total || 0)
      } else {
        onToast({ tone: 'error', message: res.message || '加载请购单列表失败' })
      }
    } finally {
      setLoading(false)
    }
  }, [onToast, page, purposeFilter, search, statusFilter])

  useEffect(() => {
    setPage(1)
  }, [search, purposeFilter, statusFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openMrDetail = useCallback(
    async (id: number) => {
      setDetailLoading(true)
      try {
        const res = await buyingApi.getMaterialRequest(id)
        if (res.code === 0 && res.data) {
          setSelectedMr(res.data)
        } else {
          onToast({ tone: 'error', message: res.message || '加载请购单详情失败' })
        }
      } finally {
        setDetailLoading(false)
      }
    },
    [onToast],
  )

  useEffect(() => {
    if (openMrId && openMrId > 0) {
      void openMrDetail(openMrId)
      onClearOpenMrId?.()
    }
  }, [openMrId, openMrDetail, onClearOpenMrId])

  const openCreateModal = useCallback(() => {
    setEditingMr(null)
    setPurpose('purchase')
    setTargetWarehouseId('')
    setRequiredDate(addDaysISODate(7))
    setNotes('')
    setCustomFields({})
    setLines([emptyMrLine()])
    setEditorOpen(true)
  }, [])

  useEffect(() => {
    if (openCreateSignal > 0 && canCreate && !readOnly) {
      openCreateModal()
    }
  }, [openCreateSignal, canCreate, readOnly, openCreateModal])

  const openEditModal = (mr: ErpMaterialRequest) => {
    setEditingMr(mr)
    setPurpose(mr.purpose || 'purchase')
    setTargetWarehouseId(mr.target_warehouse_id ? String(mr.target_warehouse_id) : '')
    setRequiredDate(toDateInput(mr.required_date) || addDaysISODate(7))
    setNotes(mr.notes || '')
    setCustomFields(mr.custom_fields || {})
    setLines(
      mr.items && mr.items.length > 0
        ? mr.items.map((it) => ({
            item_id: it.item_id ?? null,
            sku: it.sku || '',
            product_name: it.product_name,
            specification: it.specification || '',
            qty: it.qty,
            unit: it.unit || '件',
            required_date: toDateInput(it.required_date) || toDateInput(mr.required_date),
            notes: it.notes || '',
          }))
        : [emptyMrLine()],
    )
    setEditorOpen(true)
  }

  const handleSave = async () => {
    const validItems: ErpMaterialRequestItemIn[] = lines
      .filter((l) => l.product_name.trim() && Number(l.qty) > 0)
      .map((l) => ({
        item_id: l.item_id ?? null,
        sku: l.sku.trim(),
        product_name: l.product_name.trim(),
        specification: l.specification.trim(),
        qty: Number(l.qty),
        unit: l.unit.trim() || '件',
        warehouse_id: targetWarehouseId ? Number(targetWarehouseId) : null,
        required_date: l.required_date || requiredDate,
        notes: l.notes.trim(),
      }))

    if (validItems.length === 0) {
      onToast({ tone: 'warning', message: '请至少填写一行有效的请购物料明细与数量' })
      return
    }
    setSaving(true)
    try {
      const payload: ErpMaterialRequestInput = {
        purpose,
        target_warehouse_id: targetWarehouseId ? Number(targetWarehouseId) : null,
        required_date: requiredDate,
        notes: notes.trim(),
        custom_fields: customFields,
        items: validItems,
      }
      const res = editingMr
        ? await buyingApi.updateMaterialRequest(editingMr.id, payload)
        : await buyingApi.createMaterialRequest(payload)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '保存请购单失败' })
        return
      }
      setEditorOpen(false)
      onToast({ tone: 'success', message: editingMr ? '请购单已更新' : '请购单已创建（草稿）' })
      if (selectedMr && res.data && selectedMr.id === res.data.id) {
        setSelectedMr(res.data)
      }
      await loadList()
      onChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitMr = async (mr: ErpMaterialRequest) => {
    if (readOnly || !canSubmit) return
    setActionBusy(true)
    try {
      const res = await buyingApi.submitMaterialRequest(mr.id)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '提交请购单失败' })
        return
      }
      onToast({ tone: 'success', message: `请购单 ${mr.mr_no} 已提交生效` })
      if (selectedMr?.id === mr.id && res.data) setSelectedMr(res.data)
      await loadList()
      onChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleCancelMr = async (mr: ErpMaterialRequest) => {
    if (readOnly || !canCancel) return
    if (!window.confirm(`确定取消请购单 ${mr.mr_no} 吗？`)) return
    setActionBusy(true)
    try {
      const res = await buyingApi.cancelMaterialRequest(mr.id)
      if (res.code !== 0) {
        onToast({ tone: 'error', message: res.message || '取消请购单失败' })
        return
      }
      onToast({ tone: 'warning', message: `请购单 ${mr.mr_no} 已取消` })
      if (selectedMr?.id === mr.id && res.data) setSelectedMr(res.data)
      await loadList()
      onChanged()
    } finally {
      setActionBusy(false)
    }
  }

  const handleDeleteMr = async (mr: ErpMaterialRequest) => {
    if (readOnly || !canDelete) return
    if (!window.confirm(`确定删除草稿请购单 ${mr.mr_no} 吗？`)) return
    const res = await buyingApi.deleteMaterialRequest(mr.id)
    if (res.code !== 0) {
      onToast({ tone: 'error', message: res.message || '删除请购单失败' })
      return
    }
    onToast({ tone: 'success', message: '请购单已删除' })
    if (selectedMr?.id === mr.id) setSelectedMr(null)
    await loadList()
    onChanged()
  }

  const handlePullLowStock = async () => {
    if (readOnly || !canCreate) return
    setPullingLowStock(true)
    try {
      const res = await buyingApi.generateMRFromLowStock({
        warehouse_id: lowStockWhId ? Number(lowStockWhId) : null,
        required_date: lowStockDate || undefined,
        auto_submit: lowStockAutoSubmit,
        notes: lowStockNotes.trim() || undefined,
      })
      if (res.code !== 0 || !res.data) {
        onToast({ tone: 'error', message: res.message || '拉取低库存补货请购失败' })
        return
      }
      setLowStockOpen(false)
      if (res.data.material_request) {
        onToast({
          tone: 'success',
          message: `已拉取 ${res.data.alert_item_count} 项低库存物料，生成补货请购单 ${res.data.material_request.mr_no}`,
        })
        await loadList()
        onChanged()
        setSelectedMr(res.data.material_request)
      } else {
        onToast({
          tone: 'info',
          message: res.data.message || '当前所有仓库物料均高于安全库存，无需生成补货请购单',
        })
      }
    } finally {
      setPullingLowStock(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* Toolbar: Filters + 1-Click Pull Low Stock Button */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={purposeFilter}
            onChange={(e) => setPurposeFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部需求用途</option>
            {(Object.keys(MR_PURPOSE_MAP) as ErpMaterialRequestPurpose[]).map((k) => (
              <option key={k} value={k}>
                {MR_PURPOSE_MAP[k].label}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value="">全部执行状态</option>
            {(Object.keys(MR_STATUS_MAP) as ErpMaterialRequestStatus[]).map((k) => (
              <option key={k} value={k}>
                {MR_STATUS_MAP[k].label}
              </option>
            ))}
          </select>
        </div>

        {canCreate && !readOnly && (
          <button
            type="button"
            onClick={() => setLowStockOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300/90 bg-amber-50 px-3 text-xs font-semibold text-amber-900 shadow-2xs transition hover:bg-amber-100"
          >
            <Zap className="h-3.5 w-3.5 text-amber-600" />
            一键拉取低库存补货请购
          </button>
        )}
      </div>

      {/* Table & Mobile Cards */}
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载请购与物料需求单...
          </div>
        ) : list.length === 0 ? (
          <div className="px-4 py-14 text-center">
            <ClipboardList className="mx-auto mb-2.5 h-8 w-8 text-slate-300" />
            <div className="text-sm font-semibold text-slate-700">暂无请购单</div>
            <p className="mt-1 text-xs text-slate-400">
              可手工新建请购单，或点击「一键拉取低库存补货请购」按仓储安全库存自动汇集缺口
            </p>
            {canCreate && !readOnly && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新建请购单
                </button>
                <button
                  type="button"
                  onClick={() => setLowStockOpen(true)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-4 text-xs font-semibold text-amber-900"
                >
                  <Zap className="h-3.5 w-3.5 text-amber-600" />
                  一键拉取低库存补货请购
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-3">请购单号 / 来源</th>
                    <th className="px-3 py-3">需求用途</th>
                    <th className="px-3 py-3">需求交期</th>
                    <th className="px-3 py-3">状态</th>
                    <th className="px-3 py-3">已下单 / 已入库进度</th>
                    <th className="px-3 py-3">申请人</th>
                    <th className="px-4 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {list.map((mr) => {
                    const pMeta = MR_PURPOSE_MAP[mr.purpose] || MR_PURPOSE_MAP.purchase
                    return (
                      <tr key={mr.id} className="transition hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => void openMrDetail(mr.id)}
                            className="group text-left"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-bold text-[#2F567E] group-hover:underline">
                                {mr.mr_no}
                              </span>
                              {mr.auto_created_via_reorder && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  <Sparkles className="h-2.5 w-2.5" />
                                  自动补货
                                </span>
                              )}
                            </div>
                            {mr.notes && (
                              <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-slate-400">
                                {mr.notes}
                              </div>
                            )}
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${pMeta.cls}`}>
                            {pMeta.label}
                          </span>
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums text-slate-700">
                          {formatDate(mr.required_date)}
                        </td>
                        <td className="px-3 py-3">
                          <DocumentStatusBadge
                            docStatus={mr.doc_status}
                            businessStatus={mr.status}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            <InlineProgressBar label="已下单" percent={mr.per_ordered} tone="indigo" />
                            <InlineProgressBar label="已入库" percent={mr.per_received} tone="emerald" />
                          </div>
                        </td>
                        <td className="px-3 py-3 text-slate-600">
                          <div>{formatUserDisplayName(mr.created_by_name) || '-'}</div>
                          <div className="text-[10px] text-slate-400 tabular-nums">
                            {formatDate(mr.created_at)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {mr.doc_status === 'draft' && canSubmit && !readOnly && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => void handleSubmitMr(mr)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                提交
                              </button>
                            )}
                            {mr.doc_status === 'submitted' &&
                              canCreate &&
                              !readOnly &&
                              onCreateRfqFromMr && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const full = await buyingApi.getMaterialRequest(mr.id)
                                    onCreateRfqFromMr(full.code === 0 && full.data ? full.data : mr)
                                  }}
                                  className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566]"
                                >
                                  <Send className="h-3 w-3" />
                                  发起询比价
                                </button>
                              )}
                            {mr.doc_status === 'draft' && canWrite && !readOnly && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const full = await buyingApi.getMaterialRequest(mr.id)
                                  openEditModal(full.code === 0 && full.data ? full.data : mr)
                                }}
                                aria-label="编辑请购单"
                                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {mr.doc_status === 'draft' && canDelete && !readOnly && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMr(mr)}
                                aria-label="删除请购单"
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
              {list.map((mr) => (
                <div key={mr.id} className="space-y-2.5 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void openMrDetail(mr.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#2F567E]">
                          {mr.mr_no}
                        </span>
                        {mr.auto_created_via_reorder && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            低库存补货
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {(MR_PURPOSE_MAP[mr.purpose] || MR_PURPOSE_MAP.purchase).label} · 需求日期{' '}
                        {formatDate(mr.required_date)}
                      </div>
                    </button>
                    <DocumentStatusBadge docStatus={mr.doc_status} businessStatus={mr.status} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <InlineProgressBar label="已下单" percent={mr.per_ordered} tone="indigo" />
                    <InlineProgressBar label="已入库" percent={mr.per_received} tone="emerald" />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void openMrDetail(mr.id)}
                      className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700"
                    >
                      查看详情
                    </button>
                    {mr.doc_status === 'draft' && canSubmit && !readOnly && (
                      <button
                        type="button"
                        onClick={() => void handleSubmitMr(mr)}
                        className="inline-flex h-9 items-center rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white"
                      >
                        提交生效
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

      {/* MR Detail Drawer */}
      <SlideDrawer
        open={Boolean(selectedMr)}
        onClose={() => setSelectedMr(null)}
        title={selectedMr?.mr_no || ''}
        subtitle={
          selectedMr
            ? `${(MR_PURPOSE_MAP[selectedMr.purpose] || MR_PURPOSE_MAP.purchase).label} · 需求日期：${formatDate(selectedMr.required_date)}`
            : ''
        }
        headerBadge={
          selectedMr && (
            <DocumentStatusBadge
              docStatus={selectedMr.doc_status}
              businessStatus={selectedMr.status}
              size="md"
            />
          )
        }
        headerActions={
          selectedMr &&
          !readOnly && (
            <>
              {selectedMr.doc_status === 'draft' && canSubmit && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleSubmitMr(selectedMr)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  提交请购单
                </button>
              )}
              {selectedMr.doc_status === 'draft' && canWrite && (
                <button
                  type="button"
                  onClick={() => openEditModal(selectedMr)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}
              {selectedMr.doc_status === 'submitted' && canCreate && onCreateRfqFromMr && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedMr
                    setSelectedMr(null)
                    onCreateRfqFromMr(target)
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
                >
                  <Send className="h-3.5 w-3.5" />
                  转发起询比价 RFQ
                </button>
              )}
              {selectedMr.doc_status === 'submitted' && canCancel && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleCancelMr(selectedMr)}
                  className="inline-flex h-9 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Ban className="h-3.5 w-3.5" />
                  取消单据
                </button>
              )}
            </>
          )
        }
      >
        {detailLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在加载请购单详情...
          </div>
        ) : (
          selectedMr && (
            <>
              <DocumentNextActionBanner
                docStatus={selectedMr.doc_status}
                message={
                  selectedMr.doc_status === 'draft'
                    ? '当前为草稿请购单，核对需求数量与期望到货日后点击「提交请购单」正式流转至采购询价。'
                    : undefined
                }
              />

              <DocumentConnectionsBar
                doctype="material_request"
                docId={selectedMr.id}
                docNo={selectedMr.mr_no}
                targets={[
                  {
                    doctype: 'rfq',
                    label: '询比价单 (RFQ)',
                    module_key: 'procurement',
                    onCreate:
                      selectedMr.doc_status === 'submitted' && onCreateRfqFromMr
                        ? () => {
                            const target = selectedMr
                            setSelectedMr(null)
                            onCreateRfqFromMr(target)
                          }
                        : undefined,
                    disableCreate: selectedMr.doc_status !== 'submitted',
                  },
                  {
                    doctype: 'purchase_order',
                    label: '采购订单 (PO)',
                    module_key: 'procurement',
                    disableCreate: true,
                  },
                ]}
              />

              <section className="rounded-xl border border-slate-200/80 bg-white p-4">
                <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-400">需求用途</dt>
                    <dd className="mt-0.5 font-semibold text-slate-900">
                      {(MR_PURPOSE_MAP[selectedMr.purpose] || MR_PURPOSE_MAP.purchase).label}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">期望到货日</dt>
                    <dd className="mt-0.5 font-mono font-semibold text-slate-800">
                      {formatDate(selectedMr.required_date)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">申请人</dt>
                    <dd className="mt-0.5 font-medium text-slate-800">
                      {formatUserDisplayName(selectedMr.created_by_name) || '-'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">提交时间</dt>
                    <dd className="mt-0.5 text-slate-700 tabular-nums">
                      {formatDateTime(selectedMr.submitted_at)}
                    </dd>
                  </div>
                </dl>
                {selectedMr.notes && (
                  <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
                    备注：{selectedMr.notes}
                  </div>
                )}
              </section>

              <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                  请购物料明细（{selectedMr.items?.length || 0} 行）
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">SKU / 物料名称</th>
                        <th className="px-3 py-2 text-right">请购量</th>
                        <th className="px-3 py-2 text-right">已下单</th>
                        <th className="px-3 py-2 text-right">已入库</th>
                        <th className="px-3 py-2">需求日期</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(selectedMr.items || []).map((it, idx) => (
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
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-indigo-700">
                            {it.ordered_qty}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                            {it.received_qty}
                          </td>
                          <td className="px-3 py-2 font-mono tabular-nums text-slate-600">
                            {formatDate(it.required_date || selectedMr.required_date)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <CustomFieldsSection
                doctype="material_request"
                value={selectedMr.custom_fields}
                readOnly
              />

              <DocumentTimeline doctype="material_request" docId={selectedMr.id} />
            </>
          )
        )}
      </SlideDrawer>

      {/* Create / Edit MR Modal */}
      <DialogModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingMr ? `编辑请购单 · ${editingMr.mr_no}` : '新建请购与物料需求单 (MR)'}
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
              onClick={() => void handleSave()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存草稿
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">需求用途</span>
              <select
                value={purpose}
                onChange={(e) => setPurpose(e.target.value as ErpMaterialRequestPurpose)}
                className={INPUT_CLS}
              >
                {(Object.keys(MR_PURPOSE_MAP) as ErpMaterialRequestPurpose[]).map((k) => (
                  <option key={k} value={k}>
                    {MR_PURPOSE_MAP[k].label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">需求交期</span>
              <input
                type="date"
                value={requiredDate}
                onChange={(e) => setRequiredDate(e.target.value)}
                className={INPUT_CLS}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">目标收货仓库（选填）</span>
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
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">请购物料明细行</span>
              <button
                type="button"
                onClick={() => setLines((prev) => [...prev, emptyMrLine()])}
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
                  placeholder="数量 *"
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
            <span className="mb-1 block text-xs font-medium text-slate-700">请购备注说明</span>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="说明急采原因、用途项目或包装要求..."
              className={TEXTAREA_CLS}
            />
          </label>

          <CustomFieldsSection
            doctype="material_request"
            value={customFields}
            onChange={setCustomFields}
          />
        </div>
      </DialogModal>

      {/* 1-Click Pull Low Stock Auto Reorder Modal */}
      <DialogModal
        open={lowStockOpen}
        onClose={() => setLowStockOpen(false)}
        title="一键拉取低库存补货请购"
        subtitle="自动扫描 WMS 实时库存（projected_qty <= reorder_level / safety_stock），按建议补货量汇总生成请购单"
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setLowStockOpen(false)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={pullingLowStock}
              onClick={() => void handlePullLowStock()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {pullingLowStock ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5" />
              )}
              立即拉取生成请购单
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">筛选仓库（不选则扫描全部仓库）</span>
            <select
              value={lowStockWhId}
              onChange={(e) => setLowStockWhId(e.target.value)}
              className={INPUT_CLS}
            >
              <option value="">全部仓库低库存物料</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  [{w.code}] {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">期望补货到货日期</span>
            <input
              type="date"
              value={lowStockDate}
              onChange={(e) => setLowStockDate(e.target.value)}
              className={INPUT_CLS}
            />
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={lowStockAutoSubmit}
              onChange={(e) => setLowStockAutoSubmit(e.target.checked)}
              className="h-4 w-4 accent-[#2F567E]"
            />
            <span>生成后自动提交请购单（无需停留在草稿）</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-700">补货说明（选填）</span>
            <textarea
              rows={2}
              value={lowStockNotes}
              onChange={(e) => setLowStockNotes(e.target.value)}
              placeholder="例如：本周例行安全库存补货"
              className={TEXTAREA_CLS}
            />
          </label>
        </div>
      </DialogModal>
    </div>
  )
}
