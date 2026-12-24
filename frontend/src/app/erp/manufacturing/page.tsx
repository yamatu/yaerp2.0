'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Activity,
  CalendarRange,
  CheckCircle2,
  Cog,
  Factory,
  Layers,
  Plus,
  Truck,
  Wallet,
} from 'lucide-react'
import {
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
  type ErpModuleTab,
} from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import {
  fetchLookupItems,
  fetchLookupSuppliers,
  fetchLookupTradeOrders,
  fetchLookupUsers,
  fetchLookupWarehouses,
  mfgApi,
} from '@/lib/erp/mfgQcApi'
import { MfgBomTab } from '@/components/erp/mfg/MfgBomTab'
import { MfgMastersTab } from '@/components/erp/mfg/MfgMastersTab'
import { MfgMrpTab } from '@/components/erp/mfg/MfgMrpTab'
import { MfgSubcontractTab } from '@/components/erp/mfg/MfgSubcontractTab'
import { MfgWorkOrdersTab } from '@/components/erp/mfg/MfgWorkOrdersTab'
import {
  BTN_PRIMARY,
  fmtMoney,
  fmtNum,
  fmtPct,
  SELECT_CLS,
  WORKSTATION_STATUS_LABELS,
} from '@/components/erp/mfg/mfgShared'
import type {
  ErpMfgDashboard,
  LookupItemOption,
  LookupSupplierOption,
  LookupTradeOrderOption,
  LookupUserOption,
  LookupWarehouseOption,
} from '@/types/erpMfgQc'

type MfgTabId = 'work_orders' | 'boms' | 'plans' | 'subcontracting' | 'masters'

const VALID_TABS: MfgTabId[] = ['work_orders', 'boms', 'plans', 'subcontracting', 'masters']

function ManufacturingPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { can, canViewCost, isAdmin, isModuleEnabled } = usePlatform()

  const initialTab = (searchParams.get('tab') as MfgTabId) || 'work_orders'
  const [activeTab, setActiveTab] = useState<MfgTabId>(
    VALID_TABS.includes(initialTab) ? initialTab : 'work_orders',
  )
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [dashboard, setDashboard] = useState<ErpMfgDashboard | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNonce, setRefreshNonce] = useState(0)

  // Deep-link triggers (`?action=new` or `?id=123`)
  const [autoCreateWoSignal, setAutoCreateWoSignal] = useState(0)
  const [autoCreateBomSignal, setAutoCreateBomSignal] = useState(0)
  const [autoCreateSubSignal, setAutoCreateSubSignal] = useState(0)
  const [deepLinkDocId, setDeepLinkDocId] = useState<number | null>(null)
  const [prefillTradeOrder, setPrefillTradeOrder] = useState<{ id: number; orderNo?: string } | null>(null)

  // Cross-module optional lookup lists
  const [items, setItems] = useState<LookupItemOption[]>([])
  const [warehouses, setWarehouses] = useState<LookupWarehouseOption[]>([])
  const [suppliers, setSuppliers] = useState<LookupSupplierOption[]>([])
  const [tradeOrders, setTradeOrders] = useState<LookupTradeOrderOption[]>([])
  const [users, setUsers] = useState<LookupUserOption[]>([])

  const readOnly = isReadOnlyImpersonation()
  const canCreate = isAdmin || can('manufacturing', 'create')
  const canWrite = isAdmin || can('manufacturing', 'write')
  const canDelete = isAdmin || can('manufacturing', 'delete')
  const canSubmit = isAdmin || can('manufacturing', 'submit')
  const allowCost = isAdmin || canViewCost('manufacturing')

  // Sync URL query params (`?tab=&action=&id=`)
  useEffect(() => {
    const t = searchParams.get('tab') as MfgTabId | null
    if (t && VALID_TABS.includes(t)) {
      setActiveTab(t)
    }
    const idParam = Number(searchParams.get('id') || '0')
    if (Number.isFinite(idParam) && idParam > 0) {
      setDeepLinkDocId(idParam)
    }
    const tradeOrderIdParam = Number(searchParams.get('trade_order_id') || '0')
    const tradeOrderNoParam = searchParams.get('trade_order_no') || searchParams.get('from_no') || ''
    if (Number.isFinite(tradeOrderIdParam) && tradeOrderIdParam > 0) {
      setPrefillTradeOrder({ id: tradeOrderIdParam, orderNo: tradeOrderNoParam || undefined })
      if (!t) setActiveTab('work_orders')
    }
    if (searchParams.get('action') === 'new') {
      if (t === 'boms') setAutoCreateBomSignal((s) => s + 1)
      else if (t === 'subcontracting') setAutoCreateSubSignal((s) => s + 1)
      else setAutoCreateWoSignal((s) => s + 1)
    }
  }, [searchParams])

  const loadDashboard = useCallback(async () => {
    if (!isModuleEnabled('manufacturing')) return
    setRefreshing(true)
    try {
      const res = await mfgApi.getDashboard()
      if (res.code === 0 && res.data) {
        setDashboard(res.data)
      }
    } finally {
      setRefreshing(false)
    }
  }, [isModuleEnabled])

  const loadLookups = useCallback(async () => {
    const [itemList, whList, supList, orderList, userList] = await Promise.all([
      isModuleEnabled('wms') ? fetchLookupItems() : Promise.resolve([]),
      isModuleEnabled('wms') ? fetchLookupWarehouses() : Promise.resolve([]),
      fetchLookupSuppliers(),
      fetchLookupTradeOrders(),
      fetchLookupUsers(),
    ])
    setItems(itemList)
    setWarehouses(whList)
    setSuppliers(supList)
    setTradeOrders(orderList)
    setUsers(userList)
  }, [isModuleEnabled])

  useEffect(() => {
    void loadDashboard()
    void loadLookups()
  }, [loadDashboard, loadLookups])

  const handleTabChange = (nextTab: string) => {
    const tab = (VALID_TABS.includes(nextTab as MfgTabId) ? nextTab : 'work_orders') as MfgTabId
    setActiveTab(tab)
    setStatusFilter('')
    setSearch('')
    router.replace(`/erp/manufacturing?tab=${tab}`, { scroll: false })
  }

  const handleRefresh = () => {
    void loadDashboard()
    setRefreshNonce((n) => n + 1)
  }

  const tabs: ErpModuleTab[] = useMemo(
    () => [
      {
        id: 'work_orders',
        label: '生产工单与报工',
        count: dashboard?.active_work_orders,
        icon: Factory,
      },
      {
        id: 'boms',
        label: '物料清单 (BOM)',
        count: dashboard?.active_boms,
        icon: Layers,
      },
      {
        id: 'plans',
        label: '主生产计划 (MRP)',
        icon: CalendarRange,
      },
      {
        id: 'subcontracting',
        label: '委外加工',
        count: dashboard?.open_subcontract_orders,
        icon: Truck,
      },
      {
        id: 'masters',
        label: '工站与工艺路线',
        icon: Cog,
      },
    ],
    [dashboard],
  )

  const kpiCards: ErpKpiCard[] = useMemo(() => {
    const cards: ErpKpiCard[] = [
      {
        id: 'active_wo',
        label: '在产生产工单',
        value: dashboard ? fmtNum(dashboard.active_work_orders, 0) : '-',
        hint: dashboard ? `本月已完工 ${dashboard.completed_work_orders_month} 单` : '实时车间在产',
        tone: 'sky',
        icon: Factory,
        onClick: () => handleTabChange('work_orders'),
      },
      {
        id: 'on_time',
        label: '按期完工率',
        value: dashboard ? fmtPct(dashboard.on_time_completion_pct) : '-',
        hint: dashboard ? `活跃报工单 ${dashboard.active_job_cards} 张` : '车间准交指标',
        tone: 'emerald',
        icon: CheckCircle2,
      },
      {
        id: 'subcontract',
        label: '进行中委外加工单',
        value: dashboard ? fmtNum(dashboard.open_subcontract_orders, 0) : '-',
        hint: dashboard ? `生效 BOM ${dashboard.active_boms} 套` : '委外在途跟踪',
        tone: 'indigo',
        icon: Truck,
        onClick: () => handleTabChange('subcontracting'),
      },
    ]

    if (allowCost && (dashboard?.cost_visible ?? true)) {
      cards.push({
        id: 'wip_value',
        label: '车间在制品总值 (WIP)',
        value: dashboard ? fmtMoney(dashboard.wip_value) : '-',
        hint: '仅授权成本权限可见',
        tone: 'amber',
        icon: Wallet,
      })
    } else {
      cards.push({
        id: 'active_boms',
        label: '生效物料清单 (BOM)',
        value: dashboard ? fmtNum(dashboard.active_boms, 0) : '-',
        hint: '多级配方标准库',
        tone: 'amber',
        icon: Layers,
        onClick: () => handleTabChange('boms'),
      })
    }
    return cards
  }, [allowCost, dashboard])

  const statusOptions = useMemo(() => {
    if (activeTab === 'work_orders') {
      return [
        { value: '', label: '全部工单状态' },
        { value: 'draft', label: '草稿' },
        { value: 'not_started', label: '待开工' },
        { value: 'in_process', label: '生产中' },
        { value: 'completed', label: '已完工' },
        { value: 'stopped', label: '已暂停' },
        { value: 'cancelled', label: '已取消' },
      ]
    }
    if (activeTab === 'boms') {
      return [
        { value: '', label: '全部 BOM 状态' },
        { value: 'draft', label: '草稿' },
        { value: 'submitted', label: '已提交生效' },
        { value: 'obsolete', label: '已停用' },
      ]
    }
    if (activeTab === 'plans') {
      return [
        { value: '', label: '全部计划状态' },
        { value: 'draft', label: '草稿' },
        { value: 'computed', label: '已核算缺口' },
        { value: 'generated', label: '已下发单据' },
      ]
    }
    if (activeTab === 'subcontracting') {
      return [
        { value: '', label: '全部委外状态' },
        { value: 'draft', label: '草稿' },
        { value: 'submitted', label: '已下达' },
        { value: 'materials_issued', label: '已发料委外' },
        { value: 'partially_received', label: '部分入库' },
        { value: 'completed', label: '已完工入库' },
      ]
    }
    return []
  }, [activeTab])

  const headerAction = useMemo(() => {
    if (!canCreate || readOnly) return null
    if (activeTab === 'boms') {
      return (
        <button
          type="button"
          onClick={() => setAutoCreateBomSignal((s) => s + 1)}
          className={BTN_PRIMARY}
        >
          <Plus className="h-3.5 w-3.5" />
          新建 BOM
        </button>
      )
    }
    if (activeTab === 'work_orders') {
      return (
        <button
          type="button"
          onClick={() => setAutoCreateWoSignal((s) => s + 1)}
          className={BTN_PRIMARY}
        >
          <Plus className="h-3.5 w-3.5" />
          新建工单
        </button>
      )
    }
    return null
  }, [activeTab, canCreate, readOnly])

  return (
    <ErpModuleShell
      moduleKey="manufacturing"
      title="生产制造与委外加工"
      description="多级 BOM 配方与成本卷积、生产工单领料完工、简易 MRP 物料缺口演算、委外倒冲与车间工序报工"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      kpiCards={kpiCards}
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={
        activeTab === 'boms'
          ? '搜索 BOM 编号、成品 SKU 或名称...'
          : activeTab === 'work_orders'
            ? '搜索工单号、成品 SKU、关联外贸单号...'
            : activeTab === 'subcontracting'
              ? '搜索委外单号或委外加工商名称...'
              : '搜索编号、名称或关键词...'
      }
      filters={
        statusOptions.length > 0 ? (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="状态筛选"
            className={`${SELECT_CLS} w-36`}
          >
            {statusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : undefined
      }
      actions={headerAction}
      savedViewDoctype={
        activeTab === 'boms'
          ? 'bom'
          : activeTab === 'work_orders'
            ? 'work_order'
            : activeTab === 'subcontracting'
              ? 'subcontract_order'
              : undefined
      }
      currentFilters={{ search, status: statusFilter }}
      onApplySavedView={(view) => {
        const f = view.filters_json || {}
        if (typeof f.search === 'string') setSearch(f.search)
        if (typeof f.status === 'string') setStatusFilter(f.status)
      }}
      onRefresh={handleRefresh}
      refreshing={refreshing}
    >
      {readOnly && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-800">
          当前处于只读附着视角，仅可查阅生产制造单据，所有新建、编辑、领料、完工与提交操作均已禁用。
        </div>
      )}

      {/* Compact Workstation Load Bar */}
      {dashboard && dashboard.workstation_loads && dashboard.workstation_loads.length > 0 && activeTab === 'work_orders' && (
        <section className="mb-3.5 rounded-xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
              <Activity className="h-3.5 w-3.5 text-[#2F567E]" />
              车间工作中心实时负荷
            </span>
            <button
              type="button"
              onClick={() => handleTabChange('masters')}
              className="text-[11px] font-medium text-[#2F567E] hover:underline"
            >
              管理工站与工艺 →
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {dashboard.workstation_loads.slice(0, 4).map((ws) => {
              const st = WORKSTATION_STATUS_LABELS[ws.status] || WORKSTATION_STATUS_LABELS.active
              const util = ws.capacity_per_day > 0 ? Math.min(100, (ws.logged_hours / ws.capacity_per_day) * 100) : 0
              return (
                <div key={ws.workstation_id} className="rounded-lg border border-slate-200/70 bg-slate-50/60 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-slate-800">{ws.workstation_name}</span>
                    <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${st.cls}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                    <span>在制报工 {ws.active_job_cards} 单</span>
                    <span>
                      {fmtNum(ws.logged_hours, 1)} / {fmtNum(ws.capacity_per_day, 1)} h
                    </span>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full rounded-full bg-[#2F567E]" style={{ width: `${util}%` }} />
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {activeTab === 'work_orders' && (
        <MfgWorkOrdersTab
          key={`wo-${refreshNonce}`}
          search={search}
          statusFilter={statusFilter}
          items={items}
          warehouses={warehouses}
          tradeOrders={tradeOrders}
          users={users}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          canSubmit={canSubmit}
          canViewCost={allowCost}
          readOnly={readOnly}
          autoCreateSignal={autoCreateWoSignal}
          prefillTradeOrder={prefillTradeOrder}
          openDocId={deepLinkDocId}
          onClearOpenDoc={() => setDeepLinkDocId(null)}
          onChanged={() => void loadDashboard()}
        />
      )}

      {activeTab === 'boms' && (
        <MfgBomTab
          key={`bom-${refreshNonce}`}
          search={search}
          statusFilter={statusFilter}
          items={items}
          warehouses={warehouses}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          canSubmit={canSubmit}
          canViewCost={allowCost}
          readOnly={readOnly}
          autoCreateSignal={autoCreateBomSignal}
          openDocId={deepLinkDocId}
          onClearOpenDoc={() => setDeepLinkDocId(null)}
          onChanged={() => void loadDashboard()}
        />
      )}

      {activeTab === 'plans' && (
        <MfgMrpTab
          key={`mrp-${refreshNonce}`}
          search={search}
          statusFilter={statusFilter}
          items={items}
          warehouses={warehouses}
          tradeOrders={tradeOrders}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          canSubmit={canSubmit}
          canViewCost={allowCost}
          readOnly={readOnly}
          onChanged={() => void loadDashboard()}
          onNavigateWorkOrders={() => handleTabChange('work_orders')}
        />
      )}

      {activeTab === 'subcontracting' && (
        <MfgSubcontractTab
          key={`sub-${refreshNonce}`}
          search={search}
          statusFilter={statusFilter}
          items={items}
          warehouses={warehouses}
          suppliers={suppliers}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          canSubmit={canSubmit}
          canViewCost={allowCost}
          readOnly={readOnly}
          autoCreateSignal={autoCreateSubSignal}
          openDocId={deepLinkDocId}
          onClearOpenDoc={() => setDeepLinkDocId(null)}
          onChanged={() => void loadDashboard()}
        />
      )}

      {activeTab === 'masters' && (
        <MfgMastersTab
          key={`masters-${refreshNonce}`}
          search={search}
          warehouses={warehouses}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          canViewCost={allowCost}
          readOnly={readOnly}
          onChanged={() => void loadDashboard()}
        />
      )}
    </ErpModuleShell>
  )
}

export default function ManufacturingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8F9FB]" />}>
      <ManufacturingPageInner />
    </Suspense>
  )
}
