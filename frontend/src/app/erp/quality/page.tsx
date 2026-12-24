'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  FileWarning,
  Plus,
  ShieldCheck,
  TrendingUp,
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
  mfgApi,
  qcApi,
} from '@/lib/erp/mfgQcApi'
import { BTN_PRIMARY, fmtNum, fmtPct, SELECT_CLS } from '@/components/erp/mfg/mfgShared'
import { QcInspectionsTab } from '@/components/erp/quality/QcInspectionsTab'
import { QcNcrTab } from '@/components/erp/quality/QcNcrTab'
import { QcReportsTab } from '@/components/erp/quality/QcReportsTab'
import { QcTemplatesTab } from '@/components/erp/quality/QcTemplatesTab'
import type {
  ErpQcDashboard,
  ErpQcInspection,
  ErpQcTemplate,
  ErpWorkOrder,
  LookupItemOption,
  LookupSupplierOption,
  LookupTradeOrderOption,
  LookupUserOption,
  QcSourceType,
} from '@/types/erpMfgQc'

type QcTabId = 'inspections' | 'ncrs' | 'templates' | 'reports'

const VALID_TABS: QcTabId[] = ['inspections', 'ncrs', 'templates', 'reports']

function QualityPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { can, isAdmin, isModuleEnabled } = usePlatform()

  const initialTab = (searchParams.get('tab') as QcTabId) || 'inspections'
  const [activeTab, setActiveTab] = useState<QcTabId>(
    VALID_TABS.includes(initialTab) ? initialTab : 'inspections',
  )
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [resultFilter, setResultFilter] = useState('')
  const [ncrStatusFilter, setNcrStatusFilter] = useState('')

  const [dashboard, setDashboard] = useState<ErpQcDashboard | null>(null)
  const [templates, setTemplates] = useState<ErpQcTemplate[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNonce, setRefreshNonce] = useState(0)

  // Deep-link / Handoff states
  const [autoCreateInspSignal, setAutoCreateInspSignal] = useState(0)
  const [deepLinkDocId, setDeepLinkDocId] = useState<number | null>(null)
  const [prefillSource, setPrefillSource] = useState<{
    sourceType: QcSourceType
    sourceId?: number | null
    sourceNo?: string
  } | null>(null)
  const [ncrPrefillInspection, setNcrPrefillInspection] = useState<ErpQcInspection | null>(null)

  // Cross-module optional lookup lists
  const [items, setItems] = useState<LookupItemOption[]>([])
  const [suppliers, setSuppliers] = useState<LookupSupplierOption[]>([])
  const [tradeOrders, setTradeOrders] = useState<LookupTradeOrderOption[]>([])
  const [workOrders, setWorkOrders] = useState<ErpWorkOrder[]>([])
  const [users, setUsers] = useState<LookupUserOption[]>([])

  const readOnly = isReadOnlyImpersonation()
  const canCreate = isAdmin || can('quality', 'create')
  const canWrite = isAdmin || can('quality', 'write')
  const canDelete = isAdmin || can('quality', 'delete')
  const canSubmit = isAdmin || can('quality', 'submit')

  // Sync URL params (`?tab=&action=new&id=&from_doctype=&from_id=&from_no=`)
  useEffect(() => {
    const t = searchParams.get('tab') as QcTabId | null
    if (t && VALID_TABS.includes(t)) {
      setActiveTab(t)
    }
    const idParam = Number(searchParams.get('id') || '0')
    if (Number.isFinite(idParam) && idParam > 0) {
      setDeepLinkDocId(idParam)
    }
    const fromDoctype = searchParams.get('from_doctype') || searchParams.get('source_type')
    const fromId = Number(searchParams.get('from_id') || searchParams.get('source_id') || '0')
    const fromNo = searchParams.get('from_no') || searchParams.get('source_no') || ''
    if (fromDoctype) {
      const allowed: QcSourceType[] = [
        'trade_order',
        'purchase_receipt',
        'work_order',
        'delivery_note',
        'job_card',
        'subcontract_receipt',
      ]
      const normalized: QcSourceType = allowed.includes(fromDoctype as QcSourceType)
        ? (fromDoctype as QcSourceType)
        : 'manual'
      setPrefillSource({
        sourceType: normalized,
        sourceId: fromId > 0 ? fromId : null,
        sourceNo: fromNo,
      })
    }
    if (searchParams.get('action') === 'new') {
      setActiveTab('inspections')
      setAutoCreateInspSignal((s) => s + 1)
    }
  }, [searchParams])

  const loadCore = useCallback(async () => {
    if (!isModuleEnabled('quality')) return
    setRefreshing(true)
    try {
      const [dashRes, tplRes] = await Promise.all([qcApi.getDashboard(), qcApi.listTemplates()])
      if (dashRes.code === 0 && dashRes.data) setDashboard(dashRes.data)
      if (tplRes.code === 0 && Array.isArray(tplRes.data)) setTemplates(tplRes.data)
    } finally {
      setRefreshing(false)
    }
  }, [isModuleEnabled])

  const loadLookups = useCallback(async () => {
    const [itemList, supList, orderList, woRes, userList] = await Promise.all([
      isModuleEnabled('wms') ? fetchLookupItems() : Promise.resolve([]),
      fetchLookupSuppliers(),
      fetchLookupTradeOrders(),
      isModuleEnabled('manufacturing')
        ? mfgApi.listWorkOrders().catch(() => ({ code: -1, message: '', data: [] as ErpWorkOrder[] }))
        : Promise.resolve({ code: -1, message: '', data: [] as ErpWorkOrder[] }),
      fetchLookupUsers(),
    ])
    setItems(itemList)
    setSuppliers(supList)
    setTradeOrders(orderList)
    setWorkOrders(woRes.code === 0 && Array.isArray(woRes.data) ? woRes.data : [])
    setUsers(userList)
  }, [isModuleEnabled])

  useEffect(() => {
    void loadCore()
    void loadLookups()
  }, [loadCore, loadLookups])

  const handleTabChange = (nextTab: string) => {
    const tab = (VALID_TABS.includes(nextTab as QcTabId) ? nextTab : 'inspections') as QcTabId
    setActiveTab(tab)
    setSearch('')
    router.replace(`/erp/quality?tab=${tab}`, { scroll: false })
  }

  const handleRefresh = () => {
    void loadCore()
    setRefreshNonce((n) => n + 1)
  }

  const tabs: ErpModuleTab[] = useMemo(
    () => [
      {
        id: 'inspections',
        label: '质量检验单 (IQC/IPQC/OQC)',
        count: dashboard?.total_inspections,
        icon: ClipboardCheck,
      },
      {
        id: 'ncrs',
        label: '不合格品与整改 (NCR/CAPA)',
        count: dashboard?.open_ncrs,
        icon: FileWarning,
      },
      {
        id: 'templates',
        label: '检验模板管理',
        count: templates.length,
        icon: ClipboardList,
      },
      {
        id: 'reports',
        label: '质量统计看板',
        icon: BarChart3,
      },
    ],
    [dashboard, templates.length],
  )

  const kpiCards: ErpKpiCard[] = useMemo(
    () => [
      {
        id: 'fpy',
        label: '一次合格率 (FPY%)',
        value: dashboard ? fmtPct(dashboard.fpy_pct) : '-',
        hint: dashboard
          ? `合格 ${dashboard.accepted_inspections} / 总计 ${dashboard.total_inspections} 单`
          : '全流程首次通过率',
        tone: 'emerald',
        icon: ShieldCheck,
      },
      {
        id: 'iqc_rate',
        label: '来料检验合格率 (IQC)',
        value: dashboard ? fmtPct(dashboard.iqc_pass_rate_pct) : '-',
        hint: '供应商到货批次品质',
        tone: 'sky',
        icon: CheckCircle2,
        onClick: () => {
          setActiveTab('inspections')
          setTypeFilter('iqc')
        },
      },
      {
        id: 'ipqc_oqc_rate',
        label: '过程 / 出货合格率',
        value: dashboard
          ? `${fmtPct(dashboard.ipqc_pass_rate_pct)} / ${fmtPct(dashboard.oqc_pass_rate_pct)}`
          : '-',
        hint: 'IPQC 过程 / OQC 出货',
        tone: 'indigo',
        icon: TrendingUp,
        onClick: () => {
          setActiveTab('inspections')
          setTypeFilter('oqc')
        },
      },
      {
        id: 'open_ncr',
        label: '待闭环 NCR 数量',
        value: dashboard ? fmtNum(dashboard.open_ncrs, 0) : '-',
        hint: dashboard ? `已闭环 ${dashboard.closed_ncrs} 单 · 按期率 ${fmtPct(dashboard.capa_on_time_close_pct)}` : '不合格品整改闭环',
        tone: (dashboard?.open_ncrs || 0) > 0 ? 'rose' : 'slate',
        icon: AlertTriangle,
        onClick: () => handleTabChange('ncrs'),
      },
    ],
    [dashboard],
  )

  const toolbarFilters = useMemo(() => {
    if (activeTab === 'inspections') {
      return (
        <>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="检验类型筛选"
            className={`${SELECT_CLS} w-36`}
          >
            <option value="">全部检验类型</option>
            <option value="iqc">来料检验 (IQC)</option>
            <option value="ipqc">过程检验 (IPQC)</option>
            <option value="oqc">出货检验 (OQC)</option>
          </select>
          <select
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value)}
            aria-label="判定结论筛选"
            className={`${SELECT_CLS} w-32`}
          >
            <option value="">全部结论</option>
            <option value="accepted">质检合格</option>
            <option value="rejected">质检不合格</option>
            <option value="conditional">特采放行</option>
            <option value="pending">待判定</option>
          </select>
        </>
      )
    }
    if (activeTab === 'ncrs') {
      return (
        <select
          value={ncrStatusFilter}
          onChange={(e) => setNcrStatusFilter(e.target.value)}
          aria-label="NCR状态筛选"
          className={`${SELECT_CLS} w-32`}
        >
          <option value="">全部闭环状态</option>
          <option value="open">待处理</option>
          <option value="in_progress">整改中</option>
          <option value="verified">待验证</option>
          <option value="closed">已闭环</option>
        </select>
      )
    }
    if (activeTab === 'templates') {
      return (
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          aria-label="模板类型筛选"
          className={`${SELECT_CLS} w-36`}
        >
          <option value="">全部模板类型</option>
          <option value="iqc">来料检验 (IQC)</option>
          <option value="ipqc">过程检验 (IPQC)</option>
          <option value="oqc">出货检验 (OQC)</option>
          <option value="general">通用模板</option>
        </select>
      )
    }
    return undefined
  }, [activeTab, ncrStatusFilter, resultFilter, typeFilter])

  const headerAction = useMemo(() => {
    if (!canCreate || readOnly) return null
    if (activeTab === 'inspections') {
      return (
        <button
          type="button"
          onClick={() => setAutoCreateInspSignal((s) => s + 1)}
          className={BTN_PRIMARY}
        >
          <Plus className="h-3.5 w-3.5" />
          新建质检单
        </button>
      )
    }
    return null
  }, [activeTab, canCreate, readOnly])

  return (
    <ErpModuleShell
      moduleKey="quality"
      title="质量管理中心 (QMS)"
      description="IQC 来料检验、IPQC 过程检验、OQC 出货检验、定量公差多抽样实时判定与 NCR/CAPA 整改闭环"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      kpiCards={kpiCards}
      search={activeTab === 'reports' ? undefined : search}
      onSearchChange={activeTab === 'reports' ? undefined : setSearch}
      searchPlaceholder={
        activeTab === 'inspections'
          ? '搜索质检单号、物料 SKU、关联外贸单/工单号...'
          : activeTab === 'ncrs'
            ? '搜索 NCR 单号、缺陷描述、物料或供应商...'
            : '搜索模板编码或名称...'
      }
      filters={toolbarFilters}
      actions={headerAction}
      savedViewDoctype={activeTab === 'inspections' ? 'quality_inspection' : undefined}
      currentFilters={{ search, type: typeFilter, result: resultFilter }}
      onApplySavedView={(view) => {
        const f = view.filters_json || {}
        if (typeof f.search === 'string') setSearch(f.search)
        if (typeof f.type === 'string') setTypeFilter(f.type)
        if (typeof f.result === 'string') setResultFilter(f.result)
      }}
      onRefresh={handleRefresh}
      refreshing={refreshing}
    >
      {readOnly && (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-800">
          当前处于只读附着视角，仅可查阅质检记录与统计看板，所有录入、提交与整改闭环操作均已禁用。
        </div>
      )}

      {activeTab === 'inspections' && (
        <QcInspectionsTab
          key={`qc-insp-${refreshNonce}`}
          search={search}
          typeFilter={typeFilter}
          resultFilter={resultFilter}
          templates={templates}
          items={items}
          suppliers={suppliers}
          tradeOrders={tradeOrders}
          workOrders={workOrders}
          users={users}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          canSubmit={canSubmit}
          readOnly={readOnly}
          autoCreateSignal={autoCreateInspSignal}
          prefillSource={prefillSource}
          openDocId={deepLinkDocId}
          onClearOpenDoc={() => setDeepLinkDocId(null)}
          onCreateNcrFromInspection={(insp) => {
            setNcrPrefillInspection(insp)
            setActiveTab('ncrs')
          }}
          onChanged={() => void loadCore()}
        />
      )}

      {activeTab === 'ncrs' && (
        <QcNcrTab
          key={`qc-ncr-${refreshNonce}`}
          search={search}
          statusFilter={ncrStatusFilter}
          items={items}
          suppliers={suppliers}
          users={users}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          canSubmit={canSubmit}
          readOnly={readOnly}
          prefillInspection={ncrPrefillInspection}
          onClearPrefill={() => setNcrPrefillInspection(null)}
          onChanged={() => void loadCore()}
        />
      )}

      {activeTab === 'templates' && (
        <QcTemplatesTab
          key={`qc-tpl-${refreshNonce}`}
          search={search}
          typeFilter={typeFilter}
          canCreate={canCreate}
          canWrite={canWrite}
          canDelete={canDelete}
          readOnly={readOnly}
          onChanged={() => void loadCore()}
        />
      )}

      {activeTab === 'reports' && <QcReportsTab dashboard={dashboard} />}
    </ErpModuleShell>
  )
}

export default function QualityPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8F9FB]" />}>
      <QualityPageInner />
    </Suspense>
  )
}
