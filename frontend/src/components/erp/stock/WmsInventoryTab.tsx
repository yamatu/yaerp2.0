'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  Calculator,
  ChevronDown,
  ChevronRight,
  Edit3,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  Trash2,
  Unlock,
  Warehouse,
  X,
} from 'lucide-react'
import { StockAvailabilityDot } from '@/components/platform'
import wmsApi from '@/lib/erp/wmsApi'
import type {
  ErpItem,
  ErpStockBin,
  ErpStockReservation,
  ErpStockReservationInput,
  ErpWarehouse,
  ErpWarehouseInput,
  WmsPartyOption,
  WmsReorderAlert,
  WmsWarehouseType,
} from '@/types/erpWms'
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  flattenWarehouses,
  formatDateTime,
  formatMoney,
  formatQty,
  INPUT_CLS,
  SELECT_CLS,
  WAREHOUSE_TYPE_META,
  WmsEmpty,
  WmsField,
  WmsLoading,
  WmsModal,
  WmsPagination,
  type WmsAccess,
} from './wmsShared'

export type InventorySubView = 'bins' | 'alerts' | 'reservations'

export interface WmsInventoryTabProps {
  access: WmsAccess
  warehousesTree: ErpWarehouse[]
  allItemsBrief: ErpItem[]
  suppliers: WmsPartyOption[]
  initialSubView?: InventorySubView
  onQuickReceiptForAlert?: (alert: WmsReorderAlert) => void
  onDataChanged: () => void
  onNotify: (tone: 'success' | 'error' | 'info' | 'warning', text: string) => void
}

function defaultWarehouseForm(): ErpWarehouseInput {
  return {
    code: '',
    name: '',
    parent_id: null,
    is_group: false,
    warehouse_type: 'standard',
    is_rejected_warehouse: false,
    default_transit_warehouse_id: null,
    supplier_id: null,
    branch_id: null,
    address: '',
    contact_name: '',
    phone: '',
    manager_user_id: null,
    is_active: true,
    notes: '',
  }
}

export function WmsInventoryTab({
  access,
  warehousesTree,
  allItemsBrief,
  suppliers,
  initialSubView = 'bins',
  onQuickReceiptForAlert,
  onDataChanged,
  onNotify,
}: WmsInventoryTabProps) {
  const router = useRouter()
  const [subView, setSubView] = useState<InventorySubView>(initialSubView)

  useEffect(() => {
    setSubView(initialSubView)
  }, [initialSubView])

  // Warehouse tree selection & expand state
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number | null>(null)
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(new Set())

  // Bins state
  const [bins, setBins] = useState<ErpStockBin[]>([])
  const [binsTotal, setBinsTotal] = useState(0)
  const [binsPage, setBinsPage] = useState(1)
  const [binsLoading, setBinsLoading] = useState(true)
  const [q, setQ] = useState('')
  const [onlyInStock, setOnlyInStock] = useState(false)
  const [lowStockOnly, setLowStockOnly] = useState(false)
  const [formulaBin, setFormulaBin] = useState<ErpStockBin | null>(null)

  // Alerts state
  const [alerts, setAlerts] = useState<WmsReorderAlert[]>([])
  const [alertsLoading, setAlertsLoading] = useState(false)

  // Reservations state
  const [reservations, setReservations] = useState<ErpStockReservation[]>([])
  const [resLoading, setResLoading] = useState(false)
  const [resStatusFilter, setResStatusFilter] = useState('active')
  const [resModalOpen, setResModalOpen] = useState(false)
  const [resForm, setResForm] = useState<ErpStockReservationInput>({
    item_id: 0,
    warehouse_id: 0,
    voucher_type: 'trade_order',
    voucher_id: 1,
    reserved_qty: 1,
    notes: '',
  })
  const [savingRes, setSavingRes] = useState(false)

  // Warehouse modal state
  const [whModalOpen, setWhModalOpen] = useState(false)
  const [editingWhId, setEditingWhId] = useState<number | null>(null)
  const [whForm, setWhForm] = useState<ErpWarehouseInput>(() => defaultWarehouseForm())
  const [savingWh, setSavingWh] = useState(false)

  const flatAllWarehouses = useMemo(() => flattenWarehouses(warehousesTree), [warehousesTree])
  const leafWarehouses = useMemo(() => flatAllWarehouses.filter((w) => !w.is_group), [flatAllWarehouses])
  const transitWarehouses = useMemo(
    () => leafWarehouses.filter((w) => w.warehouse_type === 'transit'),
    [leafWarehouses],
  )

  const loadBins = useCallback(async () => {
    setBinsLoading(true)
    try {
      const res = await wmsApi.listBins({
        warehouse_id: selectedWarehouseId,
        q: q.trim() || undefined,
        only_in_stock: onlyInStock,
        low_stock_only: lowStockOnly,
        page: binsPage,
        size: 50,
      })
      if (res.code === 0 && res.data) {
        setBins(res.data.list || [])
        setBinsTotal(res.data.total || 0)
      } else {
        onNotify('error', res.message || '加载实时库存余额失败')
      }
    } catch {
      onNotify('error', '加载实时库存余额失败')
    } finally {
      setBinsLoading(false)
    }
  }, [binsPage, lowStockOnly, onNotify, onlyInStock, q, selectedWarehouseId])

  const loadAlerts = useCallback(async () => {
    setAlertsLoading(true)
    try {
      const res = await wmsApi.listReorderAlerts(selectedWarehouseId)
      if (res.code === 0 && Array.isArray(res.data)) {
        setAlerts(res.data)
      }
    } finally {
      setAlertsLoading(false)
    }
  }, [selectedWarehouseId])

  const loadReservations = useCallback(async () => {
    setResLoading(true)
    try {
      const res = await wmsApi.listReservations({
        warehouse_id: selectedWarehouseId,
        status: resStatusFilter || undefined,
      })
      if (res.code === 0 && Array.isArray(res.data)) {
        setReservations(res.data)
      }
    } finally {
      setResLoading(false)
    }
  }, [resStatusFilter, selectedWarehouseId])

  useEffect(() => {
    if (subView === 'bins') void loadBins()
    else if (subView === 'alerts') void loadAlerts()
    else if (subView === 'reservations') void loadReservations()
  }, [loadAlerts, loadBins, loadReservations, subView])

  const openCreateWarehouse = (parentId: number | null = null) => {
    setEditingWhId(null)
    setWhForm({ ...defaultWarehouseForm(), parent_id: parentId })
    setWhModalOpen(true)
  }

  const openEditWarehouse = (w: ErpWarehouse) => {
    setEditingWhId(w.id)
    setWhForm({
      code: w.code,
      name: w.name,
      parent_id: w.parent_id ?? null,
      is_group: w.is_group,
      warehouse_type: (w.warehouse_type as WmsWarehouseType) || 'standard',
      is_rejected_warehouse: w.is_rejected_warehouse,
      default_transit_warehouse_id: w.default_transit_warehouse_id ?? null,
      supplier_id: w.supplier_id ?? null,
      branch_id: w.branch_id ?? null,
      address: w.address || '',
      contact_name: w.contact_name || '',
      phone: w.phone || '',
      manager_user_id: w.manager_user_id ?? null,
      is_active: w.is_active,
      notes: w.notes || '',
    })
    setWhModalOpen(true)
  }

  const handleSaveWarehouse = async () => {
    if (!whForm.code.trim() || !whForm.name.trim()) {
      onNotify('warning', '请填写仓库编码与名称')
      return
    }
    setSavingWh(true)
    try {
      const payload: ErpWarehouseInput = {
        ...whForm,
        code: whForm.code.trim(),
        name: whForm.name.trim(),
        is_rejected_warehouse: whForm.warehouse_type === 'rejected' || whForm.is_rejected_warehouse,
      }
      const res = editingWhId
        ? await wmsApi.updateWarehouse(editingWhId, payload)
        : await wmsApi.createWarehouse(payload)
      if (res.code !== 0) {
        onNotify('error', res.message || '保存仓库失败')
        return
      }
      onNotify('success', editingWhId ? '仓库信息已更新' : '新仓库已创建')
      setWhModalOpen(false)
      onDataChanged()
    } finally {
      setSavingWh(false)
    }
  }

  const handleDeleteWarehouse = async (w: ErpWarehouse) => {
    if (!window.confirm(`确认删除仓库「${w.name}」？若仓库内仍有库存或历史台账，系统将拒绝删除。`)) {
      return
    }
    const res = await wmsApi.deleteWarehouse(w.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '删除仓库失败')
      return
    }
    if (selectedWarehouseId === w.id) setSelectedWarehouseId(null)
    onNotify('success', '仓库已删除')
    onDataChanged()
  }

  const handleCreateReservation = async () => {
    if (!resForm.item_id || !resForm.warehouse_id || resForm.reserved_qty <= 0) {
      onNotify('warning', '请选择物料、仓库并填写有效预留数量')
      return
    }
    setSavingRes(true)
    try {
      const res = await wmsApi.createReservation(resForm)
      if (res.code !== 0) {
        onNotify('error', res.message || '创建库存硬预留失败')
        return
      }
      onNotify('success', '库存硬预留已锁定')
      setResModalOpen(false)
      void loadReservations()
      onDataChanged()
    } finally {
      setSavingRes(false)
    }
  }

  const handleReleaseReservation = async (r: ErpStockReservation) => {
    const res = await wmsApi.releaseReservation(r.id)
    if (res.code !== 0) {
      onNotify('error', res.message || '释放预留失败')
      return
    }
    onNotify('success', '已释放该笔库存硬预留')
    void loadReservations()
    onDataChanged()
  }

  const handleGeneratePurchaseRequest = (alert: WmsReorderAlert) => {
    if (access.hasProcurement) {
      const params = new URLSearchParams({
        tab: 'material_requests',
        action: 'new',
        item_id: String(alert.item_id),
        warehouse_id: String(alert.warehouse_id),
        qty: String(alert.suggested_qty || alert.reorder_qty || 1),
      })
      router.push(`/erp/buying?${params.toString()}`)
      return
    }
    if (onQuickReceiptForAlert) {
      onQuickReceiptForAlert(alert)
      return
    }
    onNotify('info', '采购供应链模块未开启，管理员可在「企业配置中心」一键启用，或直接新建采购入库单补货。')
  }

  const toggleCollapse = (id: number) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const renderWarehouseTree = (nodes: ErpWarehouse[], depth = 0): React.ReactNode => {
    return nodes.map((w) => {
      const hasChildren = Array.isArray(w.children) && w.children.length > 0
      const collapsed = collapsedIds.has(w.id)
      const selected = selectedWarehouseId === w.id
      const typeMeta = WAREHOUSE_TYPE_META[w.warehouse_type as WmsWarehouseType] || WAREHOUSE_TYPE_META.standard
      return (
        <div key={w.id}>
          <div
            className={`group flex items-center gap-1.5 rounded-lg border px-2 py-2 text-xs transition ${
              selected
                ? 'border-[#2F567E] bg-[#2F567E]/[0.07] text-[#224264]'
                : 'border-transparent hover:bg-slate-50'
            }`}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
          >
            <button
              type="button"
              onClick={() => hasChildren && toggleCollapse(w.id)}
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 ${
                hasChildren ? 'hover:bg-slate-200/70' : 'opacity-0 pointer-events-none'
              }`}
              aria-label="展开或折叠子仓库"
            >
              {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedWarehouseId(selected ? null : w.id)
                setBinsPage(1)
              }}
              className="min-w-0 flex-1 text-left"
            >
              <div className="flex items-center gap-1.5">
                <span className="truncate font-semibold text-slate-800">{w.name}</span>
                {!w.is_active && (
                  <span className="rounded bg-slate-200 px-1 py-0.5 text-[10px] text-slate-500">停用</span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                <span className={`rounded border px-1.5 py-0.5 font-medium leading-none ${typeMeta.badgeClass}`}>
                  {typeMeta.label}
                </span>
                <span className="font-mono text-slate-400">{w.code}</span>
                <span className="font-mono tabular-nums text-slate-500">
                  {formatQty(w.total_actual_qty || 0)} 件
                </span>
                {access.canViewCost && typeof w.total_stock_value === 'number' && w.total_stock_value > 0 && (
                  <span className="font-mono tabular-nums text-emerald-700">
                    {formatMoney(w.total_stock_value, 'CNY')}
                  </span>
                )}
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
              {access.canWrite && (
                <button
                  type="button"
                  onClick={() => openEditWarehouse(w)}
                  aria-label={`编辑仓库 ${w.name}`}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                >
                  <Edit3 className="h-3 w-3" />
                </button>
              )}
              {access.canDelete && (
                <button
                  type="button"
                  onClick={() => void handleDeleteWarehouse(w)}
                  aria-label={`删除仓库 ${w.name}`}
                  className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
          {hasChildren && !collapsed && (
            <div className="mt-0.5 space-y-0.5">{renderWarehouseTree(w.children!, depth + 1)}</div>
          )}
        </div>
      )
    })
  }

  return (
    <div className="space-y-3.5">
      {/* Sub-view switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['bins', '实时库存与树形仓库', Warehouse],
              ['alerts', '低库存预警与补货', AlertTriangle],
              ['reservations', '库存硬预留管理', Lock],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubView(id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition ${
                subView === id
                  ? 'bg-[#2F567E]/12 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subView === 'bins' && (
            <button
              type="button"
              disabled={!access.canCreate}
              onClick={() => openCreateWarehouse(null)}
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" />
              新建仓库
            </button>
          )}
          {subView === 'reservations' && (
            <button
              type="button"
              disabled={!access.canCreate}
              onClick={() => {
                setResForm({
                  item_id: allItemsBrief[0]?.id || 0,
                  warehouse_id: selectedWarehouseId || leafWarehouses[0]?.id || 0,
                  voucher_type: 'trade_order',
                  voucher_id: 1,
                  reserved_qty: 1,
                  notes: '',
                })
                setResModalOpen(true)
              }}
              className={BTN_PRIMARY}
            >
              <Lock className="h-3.5 w-3.5" />
              新增库存硬预留
            </button>
          )}
        </div>
      </div>

      {/* Main Split Layout: Warehouse Tree (left) + Active Sub-View (right) */}
      <div className="grid gap-3.5 xl:grid-cols-12">
        {/* Tree Warehouses Rail */}
        <section className="rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] xl:col-span-3">
          <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Building2 className="h-3.5 w-3.5 text-[#2F567E]" />
              树形仓库结构
            </div>
            {access.canCreate && (
              <button
                type="button"
                onClick={() => openCreateWarehouse(null)}
                className="text-[11px] font-semibold text-[#2F567E] hover:underline"
              >
                + 新增
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedWarehouseId(null)
              setBinsPage(1)
            }}
            className={`mb-1.5 flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
              selectedWarehouseId === null
                ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#224264]'
                : 'border-slate-200/70 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>全部仓库汇总</span>
            <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600">
              {flatAllWarehouses.length}
            </span>
          </button>

          <div className="max-h-[460px] space-y-0.5 overflow-y-auto">
            {warehousesTree.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">暂无仓库</div>
            ) : (
              renderWarehouseTree(warehousesTree)
            )}
          </div>
        </section>

        {/* Right Main Panel */}
        <div className="min-w-0 space-y-3 xl:col-span-9">
          {!access.canViewCost && (
            <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2 text-xs text-[#224264]">
              当前岗位仅展示库存数量与预计可用量，估值成本单价与库存金额已自动脱敏隐藏。
            </div>
          )}

          {/* ---------- SUB-VIEW: REAL-TIME BINS ---------- */}
          {subView === 'bins' && (
            <>
              <div className="flex flex-col gap-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] md:flex-row md:flex-wrap md:items-center">
                <div className="relative flex h-9 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white md:w-64">
                  <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value)
                      setBinsPage(1)
                    }}
                    placeholder="按 SKU / 品名 / 仓库检索..."
                    className="h-full min-w-0 flex-1 bg-transparent px-2 text-xs text-slate-800 outline-none"
                  />
                  {q && (
                    <button type="button" onClick={() => setQ('')} className="mr-1.5 text-slate-400">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-700 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={onlyInStock}
                    onChange={(e) => {
                      setOnlyInStock(e.target.checked)
                      setBinsPage(1)
                    }}
                    className="h-3.5 w-3.5 accent-[#2F567E]"
                  />
                  仅看有库存
                </label>

                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/50 px-2.5 text-xs font-medium text-amber-800 hover:bg-amber-50">
                  <input
                    type="checkbox"
                    checked={lowStockOnly}
                    onChange={(e) => {
                      setLowStockOnly(e.target.checked)
                      setBinsPage(1)
                    }}
                    className="h-3.5 w-3.5 accent-amber-600"
                  />
                  低库存预警筛选
                </label>

                <button type="button" onClick={() => void loadBins()} className={`${BTN_SECONDARY} md:ml-auto`}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  刷新余额
                </button>
              </div>

              {binsLoading ? (
                <WmsLoading label="正在查询实时库存余额..." />
              ) : bins.length === 0 ? (
                <WmsEmpty
                  title="暂无库存余额记录"
                  description="提交采购入库单、其他入库单或期初库存盘点单后，系统将实时生成分仓余额与 8 项预计可用量。"
                />
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:block">
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                            <th className="px-3.5 py-2.5">物料 SKU</th>
                            <th className="px-3 py-2.5">仓库</th>
                            <th className="px-3 py-2.5 text-right">现存量</th>
                            <th className="px-3 py-2.5 text-right">自由可用</th>
                            <th className="px-3 py-2.5 text-right">预留量</th>
                            <th className="px-3 py-2.5 text-right">在途采购 / 请购</th>
                            <th className="px-3 py-2.5 text-right">计划生产</th>
                            <th className="px-3 py-2.5 text-right">8项预计可用量</th>
                            {access.canViewCost && <th className="px-3 py-2.5 text-right">估值单价 / 库存金额</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {bins.map((bin) => {
                            const showCost = access.canViewCost && !bin.cost_redacted
                            const isLow =
                              (bin.reorder_level || 0) > 0 && bin.projected_qty <= (bin.reorder_level || 0)
                            const totalReserved =
                              (bin.reserved_qty || 0) +
                              (bin.reserved_stock || 0) +
                              (bin.reserved_for_production || 0) +
                              (bin.reserved_for_subcontract || 0) +
                              (bin.reserved_for_production_plan || 0)
                            return (
                              <tr key={bin.id} className={`hover:bg-slate-50/70 ${isLow ? 'bg-amber-50/25' : ''}`}>
                                <td className="px-3.5 py-2.5">
                                  <div className="flex items-center gap-1.5">
                                    <StockAvailabilityDot
                                      availableQty={bin.projected_qty}
                                      requiredQty={Math.max(1, bin.reorder_level || bin.safety_stock || 1)}
                                    />
                                    <span className="font-mono font-semibold text-[#2F567E]">
                                      {bin.item_code}
                                    </span>
                                  </div>
                                  <div className="max-w-[220px] truncate text-slate-800">{bin.item_name}</div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="font-medium text-slate-800">{bin.warehouse_name}</div>
                                  <div className="font-mono text-[10px] text-slate-400">{bin.warehouse_code}</div>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                                  {formatQty(bin.actual_qty)}
                                  <span className="ml-1 font-sans text-[10px] font-normal text-slate-400">
                                    {bin.stock_uom || '件'}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                                  {formatQty(bin.free_qty)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">
                                  {formatQty(totalReserved)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-sky-700">
                                  {formatQty(bin.ordered_qty)} / {formatQty(bin.indented_qty)}
                                </td>
                                <td className="px-3 py-2.5 text-right font-mono tabular-nums text-indigo-700">
                                  {formatQty(bin.planned_qty)}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setFormulaBin(bin)}
                                    title="点击查看 8 项预计可用量详细构成"
                                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono font-bold tabular-nums transition ${
                                      bin.projected_qty <= 0
                                        ? 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                                        : isLow
                                          ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                                          : 'bg-[#2F567E]/10 text-[#2F567E] hover:bg-[#2F567E]/20'
                                    }`}
                                  >
                                    {formatQty(bin.projected_qty)}
                                    <Calculator className="h-3 w-3 opacity-70" />
                                  </button>
                                </td>
                                {access.canViewCost && (
                                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                    {showCost ? (
                                      <>
                                        <div className="text-slate-700">{formatMoney(bin.valuation_rate, 'CNY')}</div>
                                        <div className="text-[11px] font-semibold text-slate-900">
                                          {formatMoney(bin.stock_value, 'CNY')}
                                        </div>
                                      </>
                                    ) : (
                                      <span className="text-slate-400">-</span>
                                    )}
                                  </td>
                                )}
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Mobile Compact Cards */}
                  <div className="grid gap-2.5 lg:hidden">
                    {bins.map((bin) => {
                      const showCost = access.canViewCost && !bin.cost_redacted
                      return (
                        <article
                          key={bin.id}
                          className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <StockAvailabilityDot
                                  availableQty={bin.projected_qty}
                                  requiredQty={Math.max(1, bin.reorder_level || bin.safety_stock || 1)}
                                />
                                <span className="font-mono text-xs font-semibold text-[#2F567E]">{bin.item_code}</span>
                              </div>
                              <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">{bin.item_name}</div>
                              <div className="text-xs text-slate-500">{bin.warehouse_name}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setFormulaBin(bin)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#2F567E]/10 px-2 py-1 font-mono text-xs font-bold text-[#2F567E]"
                            >
                              预计 {formatQty(bin.projected_qty)}
                            </button>
                          </div>

                          <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2 text-xs">
                            <div>
                              <div className="text-[10px] text-slate-400">现存量</div>
                              <div className="font-mono font-semibold text-slate-900">{formatQty(bin.actual_qty)}</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-400">自由可用</div>
                              <div className="font-mono font-semibold text-emerald-700">{formatQty(bin.free_qty)}</div>
                            </div>
                            <div>
                              <div className="text-[10px] text-slate-400">在途采购</div>
                              <div className="font-mono font-semibold text-sky-700">{formatQty(bin.ordered_qty)}</div>
                            </div>
                          </div>

                          {showCost && (
                            <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
                              <span className="text-slate-500">
                                估值单价：<span className="font-mono text-slate-800">{formatMoney(bin.valuation_rate, 'CNY')}</span>
                              </span>
                              <span className="font-mono font-semibold text-slate-900">
                                金额 {formatMoney(bin.stock_value, 'CNY')}
                              </span>
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>

                  <WmsPagination page={binsPage} size={50} total={binsTotal} onChange={setBinsPage} />
                </>
              )}
            </>
          )}

          {/* ---------- SUB-VIEW: LOW STOCK ALERTS ---------- */}
          {subView === 'alerts' && (
            <>
              {alertsLoading ? (
                <WmsLoading label="正在核算低库存预警..." />
              ) : alerts.length === 0 ? (
                <WmsEmpty
                  title="当前无低库存预警"
                  description="所有已配置安全库存或补货点的 SKU 预计可用量均处于健康水位。"
                />
              ) : (
                <div className="space-y-2.5">
                  {alerts.map((al) => {
                    const critical = al.severity === 'critical'
                    const showCost = access.canViewCost && !al.cost_redacted
                    return (
                      <article
                        key={`${al.item_id}-${al.warehouse_id}`}
                        className={`flex flex-col gap-3 rounded-xl border bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between ${
                          critical ? 'border-rose-200' : 'border-amber-200'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                critical
                                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                                  : 'border-amber-200 bg-amber-50 text-amber-700'
                              }`}
                            >
                              {critical ? '紧急缺货' : '低于补货点'}
                            </span>
                            <span className="font-mono text-xs font-semibold text-[#2F567E]">{al.item_code}</span>
                            <span className="truncate text-sm font-semibold text-slate-900">{al.item_name}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                            <span>仓库：{al.warehouse_name}</span>
                            <span>
                              现存 <strong className="font-mono text-slate-900">{formatQty(al.actual_qty)}</strong>
                            </span>
                            <span>
                              预计可用 <strong className="font-mono text-rose-700">{formatQty(al.projected_qty)}</strong>
                            </span>
                            <span>
                              安全库存 {formatQty(al.safety_stock)} / 补货点 {formatQty(al.reorder_level)}
                            </span>
                            <span>
                              建议补货{' '}
                              <strong className="font-mono text-[#2F567E]">
                                {formatQty(al.suggested_qty)} {al.stock_uom}
                              </strong>
                            </span>
                            {showCost && al.estimated_cost_cny > 0 && (
                              <span>
                                预计采购额{' '}
                                <strong className="font-mono text-slate-900">
                                  {formatMoney(al.estimated_cost_cny, 'CNY')}
                                </strong>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={access.readOnly}
                            onClick={() => handleGeneratePurchaseRequest(al)}
                            className={BTN_PRIMARY}
                          >
                            <ShoppingCart className="h-3.5 w-3.5" />
                            {access.hasProcurement ? '一键生成请购' : '一键发起补货入库'}
                          </button>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </>
          )}

          {/* ---------- SUB-VIEW: HARD RESERVATIONS ---------- */}
          {subView === 'reservations' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-slate-500">预留状态：</span>
                  <select
                    value={resStatusFilter}
                    onChange={(e) => setResStatusFilter(e.target.value)}
                    className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs"
                  >
                    <option value="">全部</option>
                    <option value="active">生效锁定中</option>
                    <option value="released">已释放</option>
                    <option value="delivered">已出库核销</option>
                  </select>
                </div>
                <button type="button" onClick={() => void loadReservations()} className={BTN_SECONDARY}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  刷新
                </button>
              </div>

              {resLoading ? (
                <WmsLoading label="正在加载库存硬预留..." />
              ) : reservations.length === 0 ? (
                <WmsEmpty
                  title="暂无库存硬预留记录"
                  description="锁定特定订单或生产任务的现货库存，防止多业务员同时抢占同一批现货造成超卖。"
                />
              ) : (
                <div className="space-y-2">
                  {reservations.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[#2F567E]">{r.item_code}</span>
                          <span className="font-semibold text-slate-900">{r.item_name}</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            {r.warehouse_name}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              r.status === 'active'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {r.status === 'active' ? '锁定中' : r.status === 'released' ? '已释放' : r.status}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-500 tabular-nums">
                          <span>来源单据：{r.voucher_type} #{r.voucher_id}</span>
                          <span>预留量：{formatQty(r.reserved_qty)}</span>
                          <span>已交付：{formatQty(r.delivered_qty)}</span>
                          <span>创建时间：{formatDateTime(r.created_at)}</span>
                        </div>
                      </div>
                      {r.status === 'active' && access.canWrite && (
                        <button
                          type="button"
                          onClick={() => void handleReleaseReservation(r)}
                          className={BTN_SECONDARY}
                        >
                          <Unlock className="h-3.5 w-3.5 text-amber-600" />
                          释放预留
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* ========================== MODAL: 8-TERM PROJECTED QTY BREAKDOWN ========================== */}
      <WmsModal
        open={Boolean(formulaBin)}
        onClose={() => setFormulaBin(null)}
        title={formulaBin ? `8 项预计可用量构成 · ${formulaBin.item_code}` : '预计可用量构成'}
        subtitle={formulaBin ? `${formulaBin.item_name} · ${formulaBin.warehouse_name}` : ''}
        size="md"
        footer={
          <button type="button" onClick={() => setFormulaBin(null)} className={BTN_PRIMARY}>
            知道了
          </button>
        }
      >
        {formulaBin && (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 p-3 text-[#224264]">
              <strong>计算公式：</strong>预计可用量 = 现存量 + 采购在途 + 已请购 + 计划完工 − 销售预留 − 生产领料预留 − 委外发料预留 − 生产计划预留
            </div>
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
              {[
                { label: '现存实际库存 (actual_qty)', val: formulaBin.actual_qty, sign: '+', tone: 'text-slate-900' },
                { label: '采购在途数量 (ordered_qty)', val: formulaBin.ordered_qty, sign: '+', tone: 'text-emerald-700' },
                { label: '已提请购数量 (indented_qty)', val: formulaBin.indented_qty, sign: '+', tone: 'text-emerald-700' },
                { label: '计划生产完工 (planned_qty)', val: formulaBin.planned_qty, sign: '+', tone: 'text-emerald-700' },
                { label: '销售订单预留 (reserved_qty)', val: formulaBin.reserved_qty, sign: '−', tone: 'text-rose-700' },
                { label: '生产领料预留 (reserved_for_production)', val: formulaBin.reserved_for_production, sign: '−', tone: 'text-rose-700' },
                { label: '委外发料预留 (reserved_for_subcontract)', val: formulaBin.reserved_for_subcontract, sign: '−', tone: 'text-rose-700' },
                { label: '生产计划预留 (reserved_for_production_plan)', val: formulaBin.reserved_for_production_plan, sign: '−', tone: 'text-rose-700' },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between px-3.5 py-2">
                  <span className="text-slate-600">{row.label}</span>
                  <span className={`font-mono font-semibold tabular-nums ${row.tone}`}>
                    {row.sign} {formatQty(row.val)}
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between bg-slate-50 px-3.5 py-2.5 text-sm font-bold">
                <span className="text-slate-900">预计可用量 (projected_qty)</span>
                <span className="font-mono tabular-nums text-[#2F567E]">
                  {formatQty(formulaBin.projected_qty)} {formulaBin.stock_uom || '件'}
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-slate-600">
              <span>现货硬预留量：{formatQty(formulaBin.reserved_stock)}</span>
              <span>
                当前自由可售量：<strong className="font-mono text-emerald-700">{formatQty(formulaBin.free_qty)}</strong>
              </span>
            </div>
          </div>
        )}
      </WmsModal>

      {/* ========================== MODAL: WAREHOUSE CRUD ========================== */}
      <WmsModal
        open={whModalOpen}
        onClose={() => setWhModalOpen(false)}
        title={editingWhId ? '编辑仓库档案' : '新建仓库档案'}
        subtitle="支持主仓、在途仓、不良品拒收仓、海外仓与委外虚拟仓树形管理"
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setWhModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingWh}
              onClick={() => void handleSaveWarehouse()}
              className={BTN_PRIMARY}
            >
              {savingWh && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存仓库
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <WmsField label="仓库编码" required>
            <input
              type="text"
              value={whForm.code}
              onChange={(e) => setWhForm((f) => ({ ...f, code: e.target.value }))}
              placeholder="如 WH-SZ-01"
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="仓库名称" required>
            <input
              type="text"
              value={whForm.name}
              onChange={(e) => setWhForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="如 深圳总仓 / 美国海外仓"
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="仓库类型" required>
            <select
              value={whForm.warehouse_type}
              onChange={(e) =>
                setWhForm((f) => ({
                  ...f,
                  warehouse_type: e.target.value as WmsWarehouseType,
                  is_rejected_warehouse: e.target.value === 'rejected',
                }))
              }
              className={SELECT_CLS}
            >
              <option value="standard">标准主仓</option>
              <option value="transit">在途仓</option>
              <option value="rejected">拒收不良仓</option>
              <option value="overseas">海外仓</option>
              <option value="subcontractor">委外虚拟仓</option>
            </select>
          </WmsField>
          <WmsField label="上级仓库">
            <select
              value={whForm.parent_id ?? ''}
              onChange={(e) =>
                setWhForm((f) => ({ ...f, parent_id: e.target.value ? Number(e.target.value) : null }))
              }
              className={SELECT_CLS}
            >
              <option value="">顶级仓库</option>
              {flatAllWarehouses
                .filter((w) => w.id !== editingWhId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {'　'.repeat(w.depth)}
                    {w.name}
                  </option>
                ))}
            </select>
          </WmsField>
          <WmsField label="默认关联在途仓">
            <select
              value={whForm.default_transit_warehouse_id ?? ''}
              onChange={(e) =>
                setWhForm((f) => ({
                  ...f,
                  default_transit_warehouse_id: e.target.value ? Number(e.target.value) : null,
                }))
              }
              className={SELECT_CLS}
            >
              <option value="">自动匹配系统在途仓</option>
              {transitWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({w.code})
                </option>
              ))}
            </select>
          </WmsField>
          {whForm.warehouse_type === 'subcontractor' && access.canViewCost && (
            <WmsField label="关联委外供应商">
              <select
                value={whForm.supplier_id ?? ''}
                onChange={(e) =>
                  setWhForm((f) => ({ ...f, supplier_id: e.target.value ? Number(e.target.value) : null }))
                }
                className={SELECT_CLS}
              >
                <option value="">请选择委外商</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </WmsField>
          )}
          <WmsField label="联系人">
            <input
              type="text"
              value={whForm.contact_name || ''}
              onChange={(e) => setWhForm((f) => ({ ...f, contact_name: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="联系电话">
            <input
              type="text"
              value={whForm.phone || ''}
              onChange={(e) => setWhForm((f) => ({ ...f, phone: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <WmsField label="仓库地址" className="sm:col-span-2">
            <input
              type="text"
              value={whForm.address || ''}
              onChange={(e) => setWhForm((f) => ({ ...f, address: e.target.value }))}
              className={INPUT_CLS}
            />
          </WmsField>
          <div className="flex flex-wrap gap-4 text-xs sm:col-span-2">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={whForm.is_group}
                onChange={(e) => setWhForm((f) => ({ ...f, is_group: e.target.checked }))}
                className="h-3.5 w-3.5 accent-[#2F567E]"
              />
              设为父级仓库组
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={whForm.is_rejected_warehouse}
                onChange={(e) => setWhForm((f) => ({ ...f, is_rejected_warehouse: e.target.checked }))}
                className="h-3.5 w-3.5 accent-[#2F567E]"
              />
              标记为不良品拒收仓（不计入可售）
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={whForm.is_active !== false}
                onChange={(e) => setWhForm((f) => ({ ...f, is_active: e.target.checked }))}
                className="h-3.5 w-3.5 accent-[#2F567E]"
              />
              启用该仓库
            </label>
          </div>
        </div>
      </WmsModal>

      {/* ========================== MODAL: CREATE RESERVATION ========================== */}
      <WmsModal
        open={resModalOpen}
        onClose={() => setResModalOpen(false)}
        title="新增库存硬预留"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setResModalOpen(false)} className={BTN_SECONDARY}>
              取消
            </button>
            <button
              type="button"
              disabled={savingRes}
              onClick={() => void handleCreateReservation()}
              className={BTN_PRIMARY}
            >
              {savingRes && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              锁定库存
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <WmsField label="物料 SKU" required>
            <select
              value={resForm.item_id || ''}
              onChange={(e) => setResForm((f) => ({ ...f, item_id: Number(e.target.value) || 0 }))}
              className={SELECT_CLS}
            >
              <option value="">请选择物料</option>
              {allItemsBrief.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.item_code} - {it.item_name}
                </option>
              ))}
            </select>
          </WmsField>
          <WmsField label="锁定仓库" required>
            <select
              value={resForm.warehouse_id || ''}
              onChange={(e) => setResForm((f) => ({ ...f, warehouse_id: Number(e.target.value) || 0 }))}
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
          <div className="grid grid-cols-2 gap-3">
            <WmsField label="来源单据类型" required>
              <select
                value={resForm.voucher_type}
                onChange={(e) => setResForm((f) => ({ ...f, voucher_type: e.target.value }))}
                className={SELECT_CLS}
              >
                <option value="trade_order">外贸订单</option>
                <option value="work_order">生产工单</option>
                <option value="delivery_note">销售出库单</option>
              </select>
            </WmsField>
            <WmsField label="来源单据 ID" required>
              <input
                type="number"
                min="1"
                value={resForm.voucher_id}
                onChange={(e) => setResForm((f) => ({ ...f, voucher_id: Number(e.target.value) || 1 }))}
                className={`${INPUT_CLS} font-mono`}
              />
            </WmsField>
          </div>
          <WmsField label="预留锁定数量" required>
            <input
              type="number"
              min="0.0001"
              step="1"
              value={resForm.reserved_qty}
              onChange={(e) => setResForm((f) => ({ ...f, reserved_qty: Number(e.target.value) || 0 }))}
              className={`${INPUT_CLS} font-mono`}
            />
          </WmsField>
          <WmsField label="备注">
            <input
              type="text"
              value={resForm.notes || ''}
              onChange={(e) => setResForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="如 为 VIP 客户锁货"
              className={INPUT_CLS}
            />
          </WmsField>
        </div>
      </WmsModal>
    </div>
  )
}

export default WmsInventoryTab
