'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  BarChart3,
  CalendarClock,
  Clock3,
  Plus,
  ShieldCheck,
  Target,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react'
import {
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
  type ErpModuleTab,
  type ExtendedViewMode,
} from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import {
  crmApi,
  crmBuyingLookups,
  type LookupWmsItem,
} from '@/lib/erp/crmBuyingApi'
import type { TradeCustomer } from '@/types'
import type { ErpCrmDashboard, ErpCrmSalesStage } from '@/types/erpCrmBuying'
import { CrmFollowupsSection } from '@/components/erp/crm/CrmFollowupsSection'
import { CrmGovernanceSection } from '@/components/erp/crm/CrmGovernanceSection'
import { CrmLeadsSection } from '@/components/erp/crm/CrmLeadsSection'
import { CrmOpportunitiesSection } from '@/components/erp/crm/CrmOpportunitiesSection'
import {
  AccessDeniedCard,
  InlineToast,
  ReadOnlyBanner,
  formatCompactCny,
  formatMinutesText,
  type ToastNotice,
} from '@/components/erp/crm/crmShared'

type CrmTabId = 'opportunities' | 'leads' | 'pool' | 'followups' | 'governance' | 'analytics'

const VALID_TABS: CrmTabId[] = [
  'opportunities',
  'leads',
  'pool',
  'followups',
  'governance',
  'analytics',
]

function ErpCrmWorkspaceInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { can, loaded: platformLoaded, isModuleEnabled } = usePlatform()

  const initialTabParam = searchParams.get('tab') as CrmTabId | null
  const [activeTab, setActiveTab] = useState<CrmTabId>(
    initialTabParam && VALID_TABS.includes(initialTabParam) ? initialTabParam : 'opportunities',
  )
  const [viewMode, setViewMode] = useState<ExtendedViewMode>('kanban')
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [toast, setToast] = useState<ToastNotice | null>(null)

  // Shared metadata
  const [dashboard, setDashboard] = useState<ErpCrmDashboard | null>(null)
  const [stages, setStages] = useState<ErpCrmSalesStage[]>([])
  const [customers, setCustomers] = useState<TradeCustomer[]>([])
  const [wmsItems, setWmsItems] = useState<LookupWmsItem[]>([])
  const [accessBlocked, setAccessBlocked] = useState(false)

  // Action signals from URL or header button
  const [createLeadSig, setCreateLeadSig] = useState(0)
  const [createOppSig, setCreateOppSig] = useState(0)
  const [createFollowupSig, setCreateFollowupSig] = useState(0)
  const [openLeadId, setOpenLeadId] = useState<number | null>(null)
  const [openOppId, setOpenOppId] = useState<number | null>(null)

  const readOnly = isReadOnlyImpersonation()
  const canRead = can('crm', 'read')
  const canCreate = can('crm', 'create') && !readOnly
  const canWrite = can('crm', 'write') && !readOnly
  const canDelete = can('crm', 'delete') && !readOnly

  const showToast = useCallback((next: ToastNotice) => {
    setToast(next)
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), toast.tone === 'error' ? 6000 : 3800)
    return () => window.clearTimeout(timer)
  }, [toast])

  // Sync URL query params (tab, action=new, id)
  useEffect(() => {
    const tabParam = searchParams.get('tab') as CrmTabId | null
    if (tabParam && VALID_TABS.includes(tabParam)) {
      setActiveTab(tabParam)
    }
    const idParam = Number(searchParams.get('id') || 0)
    if (idParam > 0) {
      if (tabParam === 'leads' || tabParam === 'pool') setOpenLeadId(idParam)
      else setOpenOppId(idParam)
    }
    if (searchParams.get('action') === 'new' && canCreate) {
      if (tabParam === 'leads' || tabParam === 'pool') setCreateLeadSig((s) => s + 1)
      else if (tabParam === 'followups') setCreateFollowupSig((s) => s + 1)
      else setCreateOppSig((s) => s + 1)
    }
  }, [canCreate, searchParams])

  const loadMeta = useCallback(async () => {
    if (!canRead) return
    setRefreshing(true)
    try {
      const [dashRes, stageRes, custList] = await Promise.all([
        crmApi.getDashboard(),
        crmApi.listStages(),
        crmBuyingLookups.listCustomers(),
      ])
      if (dashRes.code === 403 || stageRes.code === 403) {
        setAccessBlocked(true)
        return
      }
      setAccessBlocked(false)
      if (dashRes.code === 0 && dashRes.data) setDashboard(dashRes.data)
      if (stageRes.code === 0 && Array.isArray(stageRes.data)) setStages(stageRes.data)
      setCustomers(custList)
      if (isModuleEnabled('wms')) {
        const items = await crmBuyingLookups.listWmsItems()
        setWmsItems(items)
      }
    } finally {
      setRefreshing(false)
    }
  }, [canRead, isModuleEnabled])

  useEffect(() => {
    if (platformLoaded && canRead) {
      void loadMeta()
    }
  }, [canRead, loadMeta, platformLoaded])

  const handleTabChange = (nextId: string) => {
    const next = (VALID_TABS.includes(nextId as CrmTabId) ? nextId : 'opportunities') as CrmTabId
    setActiveTab(next)
    if (next === 'analytics') setViewMode('report')
    else if (next === 'opportunities' && viewMode === 'report') setViewMode('kanban')
    router.replace(`/erp/crm?tab=${next}`, { scroll: false })
  }

  const tabs: ErpModuleTab[] = useMemo(
    () => [
      {
        id: 'opportunities',
        label: '商机管道',
        icon: Target,
        count: dashboard?.open_opportunities_count,
      },
      {
        id: 'leads',
        label: '销售线索',
        icon: UserPlus,
        count: dashboard?.total_leads,
      },
      {
        id: 'pool',
        label: '公海线索池',
        icon: Users,
        count: dashboard?.pool_leads_count,
      },
      {
        id: 'followups',
        label: '跟进计划与待办',
        icon: CalendarClock,
        count: (dashboard?.due_today_count || 0) + (dashboard?.overdue_followups_count || 0),
      },
      {
        id: 'governance',
        label: '授信风控与框架协议',
        icon: ShieldCheck,
        count: dashboard?.credit_on_hold_count,
      },
      {
        id: 'analytics',
        label: '漏斗分析',
        icon: BarChart3,
      },
    ],
    [dashboard],
  )

  const kpiCards: ErpKpiCard[] = useMemo(
    () => [
      {
        id: 'weighted-forecast',
        label: '加权预测成交额 (CNY)',
        value: formatCompactCny(dashboard?.weighted_forecast_cny),
        hint: `在手商机 ${dashboard?.open_opportunities_count ?? 0} 笔 · 原额 ${formatCompactCny(dashboard?.open_pipeline_amount_cny)}`,
        tone: 'indigo',
        icon: TrendingUp,
        onClick: () => handleTabChange('opportunities'),
      },
      {
        id: 'leads-pool',
        label: '线索总数 / 公海待领',
        value: `${dashboard?.total_leads ?? 0} / ${dashboard?.pool_leads_count ?? 0}`,
        hint: `本月新增 ${dashboard?.new_leads_this_month ?? 0} · 转化率 ${(dashboard?.lead_conversion_rate ?? 0).toFixed(1)}%`,
        tone: 'sky',
        icon: Users,
        onClick: () => handleTabChange('leads'),
      },
      {
        id: 'due-followups',
        label: '今日待跟进 / 逾期',
        value: `${dashboard?.due_today_count ?? 0} / ${dashboard?.overdue_followups_count ?? 0}`,
        hint: '按计划时间自动汇聚线索与商机待办',
        tone: (dashboard?.overdue_followups_count || 0) > 0 ? 'rose' : 'amber',
        icon: CalendarClock,
        onClick: () => handleTabChange('followups'),
      },
      {
        id: 'first-response',
        label: '平均首次响应 / 赢单率',
        value: `${formatMinutesText(dashboard?.avg_first_response_minutes)}`,
        hint: `赢单率 ${(dashboard?.win_rate ?? 0).toFixed(1)}% · 授信冻结 ${dashboard?.credit_on_hold_count ?? 0} 家`,
        tone: 'emerald',
        icon: Clock3,
        onClick: () => handleTabChange('analytics'),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dashboard],
  )

  const headerPrimaryAction = () => {
    if (!canCreate && !(activeTab === 'followups' && canWrite)) return null
    if (activeTab === 'leads' || activeTab === 'pool') {
      return (
        <button
          type="button"
          onClick={() => setCreateLeadSig((s) => s + 1)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建线索
        </button>
      )
    }
    if (activeTab === 'followups') {
      return (
        <button
          type="button"
          onClick={() => setCreateFollowupSig((s) => s + 1)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
        >
          <Plus className="h-3.5 w-3.5" />
          登记跟进
        </button>
      )
    }
    if (activeTab === 'opportunities') {
      return (
        <button
          type="button"
          onClick={() => setCreateOppSig((s) => s + 1)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
        >
          <Plus className="h-3.5 w-3.5" />
          新建商机
        </button>
      )
    }
    return null
  }

  return (
    <ErpModuleShell
      moduleKey="crm"
      title="客户关系 CRM"
      description="销售线索公海池、商机管道看板、跟进 SLA 提醒与 B2B 客户授信风控"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      kpiCards={!accessBlocked && canRead ? kpiCards : undefined}
      search={
        activeTab === 'opportunities' ||
        activeTab === 'leads' ||
        activeTab === 'pool' ||
        activeTab === 'governance'
          ? search
          : undefined
      }
      onSearchChange={
        activeTab === 'opportunities' ||
        activeTab === 'leads' ||
        activeTab === 'pool' ||
        activeTab === 'governance'
          ? setSearch
          : undefined
      }
      searchPlaceholder={
        activeTab === 'leads' || activeTab === 'pool'
          ? '搜索线索号、公司、联系人或邮箱...'
          : activeTab === 'governance'
            ? '搜索客户名称、协议号或渠道伙伴...'
            : '搜索商机号、标题或客户...'
      }
      viewModes={activeTab === 'opportunities' ? ['kanban', 'list', 'report'] : undefined}
      activeViewMode={activeTab === 'analytics' ? 'report' : viewMode}
      onViewModeChange={(nextMode) => setViewMode(nextMode)}
      savedViewDoctype={
        activeTab === 'opportunities'
          ? 'crm_opportunity'
          : activeTab === 'leads'
            ? 'crm_lead'
            : undefined
      }
      currentFilters={{ search, tab: activeTab, viewMode }}
      onApplySavedView={(view) => {
        const filters = view.filters_json || {}
        if (typeof filters.search === 'string') setSearch(filters.search)
        if (view.view_mode === 'kanban' || view.view_mode === 'list') {
          setViewMode(view.view_mode)
        }
      }}
      actions={headerPrimaryAction()}
      onRefresh={() => void loadMeta()}
      refreshing={refreshing}
    >
      {platformLoaded && (!canRead || accessBlocked) ? (
        <AccessDeniedCard
          title="无权访问客户关系 CRM 模块"
          description="根据企业岗位权限隔离规范，纯采购岗（sourcing / purchasing）不可查看销售线索、客户档案、商机报价与授信信息。如需授权，请联系管理员。"
        />
      ) : (
        <div className="space-y-3">
          <ReadOnlyBanner visible={readOnly || (platformLoaded && !canWrite)} />
          <InlineToast toast={toast} onClose={() => setToast(null)} />

          {(activeTab === 'opportunities' || activeTab === 'analytics') && (
            <CrmOpportunitiesSection
              viewMode={activeTab === 'analytics' ? 'report' : viewMode}
              search={search}
              stages={stages}
              customers={customers}
              wmsItems={wmsItems}
              dashboard={dashboard}
              canCreate={canCreate}
              canWrite={canWrite}
              canDelete={canDelete}
              readOnly={readOnly}
              openCreateSignal={createOppSig}
              openOppId={openOppId}
              onClearOpenOppId={() => setOpenOppId(null)}
              onChanged={() => void loadMeta()}
              onToast={showToast}
            />
          )}

          {(activeTab === 'leads' || activeTab === 'pool') && (
            <CrmLeadsSection
              mode={activeTab === 'pool' ? 'pool' : 'all'}
              search={search}
              stages={stages}
              customers={customers}
              canCreate={canCreate}
              canWrite={canWrite}
              canDelete={canDelete}
              readOnly={readOnly}
              openCreateSignal={createLeadSig}
              openLeadId={openLeadId}
              onClearOpenLeadId={() => setOpenLeadId(null)}
              onChanged={() => void loadMeta()}
              onToast={showToast}
              onJumpToOpportunity={(oppId) => {
                setActiveTab('opportunities')
                setOpenOppId(oppId)
                router.replace(`/erp/crm?tab=opportunities&id=${oppId}`, { scroll: false })
              }}
            />
          )}

          {activeTab === 'followups' && (
            <CrmFollowupsSection
              customers={customers}
              canWrite={canWrite}
              canDelete={canDelete}
              readOnly={readOnly}
              openCreateSignal={createFollowupSig}
              onChanged={() => void loadMeta()}
              onToast={showToast}
              onOpenLead={(leadId) => {
                setActiveTab('leads')
                setOpenLeadId(leadId)
              }}
              onOpenOpportunity={(oppId) => {
                setActiveTab('opportunities')
                setOpenOppId(oppId)
              }}
            />
          )}

          {activeTab === 'governance' && (
            <CrmGovernanceSection
              search={search}
              customers={customers}
              canCreate={canCreate}
              canWrite={canWrite}
              canDelete={canDelete}
              readOnly={readOnly}
              onChanged={() => void loadMeta()}
              onToast={showToast}
            />
          )}
        </div>
      )}
    </ErpModuleShell>
  )
}

export default function ErpCrmPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center text-xs text-slate-400">
          正在加载客户关系 CRM...
        </div>
      }
    >
      <ErpCrmWorkspaceInner />
    </Suspense>
  )
}
