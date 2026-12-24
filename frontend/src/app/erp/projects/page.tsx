'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  BarChart3,
  Briefcase,
  CheckCircle2,
  Clock3,
  Coins,
  Edit3,
  FolderKanban,
  GanttChartSquare,
  GitBranch,
  Kanban,
  List,
  Plus,
  Receipt,
  Send,
  Sliders,
  Trash2,
} from 'lucide-react'
import {
  DocumentStatusBadge,
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
} from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import opsApi from '@/lib/erp/opsApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpActivityType,
  ErpActivityTypeInput,
  ErpProject,
  ErpProjectDashboard,
  ErpProjectInput,
  ErpProjectTask,
  ErpProjectTaskInput,
  ErpProjectTaskStatus,
  ErpTimesheet,
  ErpTimesheetInput,
  OpsCustomerOption,
  OpsDepartmentOption,
  OpsOrderOption,
  OpsUserOption,
} from '@/types/erpOps'
import {
  OPS_PRIMARY_BTN,
  OPS_SECONDARY_BTN,
  OPS_SELECT_CLASS,
  OpsEmptyState,
  OpsLoadingState,
  OpsNoticeBanner,
  OpsProgressBar,
  OpsReadOnlyBanner,
  formatDateShort,
  formatMoney,
  type OpsBannerMessage,
} from '@/components/erp/projects/OpsSharedUi'
import {
  PROJECT_STATUS_LABELS,
  ProjectDetailDrawer,
  TIMESHEET_STATUS_LABELS,
} from '@/components/erp/projects/ProjectDetailDrawer'
import {
  ActivityTypeFormModal,
  ProjectFormModal,
  ProjectTaskFormModal,
  TimesheetFormModal,
} from '@/components/erp/projects/ProjectFormsModal'
import {
  PRIORITY_LABEL,
  ProjectWbsViews,
  type WbsViewMode,
} from '@/components/erp/projects/ProjectWbsViews'

type ProjectsTab = 'projects' | 'tasks' | 'timesheets' | 'activity_types'

function ProjectsPageInner() {
  const searchParams = useSearchParams()
  const { can, canViewPrice, canViewCost, isAdmin } = usePlatform()
  const readOnly = isReadOnlyImpersonation()

  const canCreate = !readOnly && (isAdmin || can('projects', 'create'))
  const canWrite = !readOnly && (isAdmin || can('projects', 'write'))
  const canDelete = !readOnly && (isAdmin || can('projects', 'delete'))
  const allowPrice = isAdmin || canViewPrice('projects')
  const allowCost = isAdmin || canViewCost('projects')

  const [activeTab, setActiveTab] = useState<ProjectsTab>('projects')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [wbsProjectId, setWbsProjectId] = useState<number>(0)
  const [wbsView, setWbsView] = useState<WbsViewMode>('tree')
  const [tsProjectFilter, setTsProjectFilter] = useState<string>('')
  const [tsStatusFilter, setTsStatusFilter] = useState<string>('')

  const [dashboard, setDashboard] = useState<ErpProjectDashboard | null>(null)
  const [projects, setProjects] = useState<ErpProject[]>([])
  const [wbsTasks, setWbsTasks] = useState<ErpProjectTask[]>([])
  const [timesheets, setTimesheets] = useState<ErpTimesheet[]>([])
  const [activityTypes, setActivityTypes] = useState<ErpActivityType[]>([])

  const [users, setUsers] = useState<OpsUserOption[]>([])
  const [customers, setCustomers] = useState<OpsCustomerOption[]>([])
  const [orders, setOrders] = useState<OpsOrderOption[]>([])
  const [departments, setDepartments] = useState<OpsDepartmentOption[]>([])

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [banner, setBanner] = useState<OpsBannerMessage | null>(null)
  const [drawerRefreshSig, setDrawerRefreshSig] = useState(0)

  // Detail drawer state
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null)
  const [drawerInitialTab, setDrawerInitialTab] = useState<'overview' | 'wbs' | 'timesheets' | 'links'>('overview')

  // Modals state
  const [projectModalOpen, setProjectModalOpen] = useState(false)
  const [editingProject, setEditingProject] = useState<ErpProject | null>(null)

  const [taskModalOpen, setTaskModalOpen] = useState(false)
  const [taskModalProjectId, setTaskModalProjectId] = useState<number>(0)
  const [taskModalParentId, setTaskModalParentId] = useState<number | null>(null)
  const [taskModalSiblingList, setTaskModalSiblingList] = useState<ErpProjectTask[]>([])
  const [editingTask, setEditingTask] = useState<ErpProjectTask | null>(null)

  const [tsModalOpen, setTsModalOpen] = useState(false)
  const [tsModalDefaultProjectId, setTsModalDefaultProjectId] = useState<number>(0)
  const [tsModalTasks, setTsModalTasks] = useState<ErpProjectTask[]>([])
  const [editingTs, setEditingTs] = useState<ErpTimesheet | null>(null)

  const [actModalOpen, setActModalOpen] = useState(false)
  const [editingAct, setEditingAct] = useState<ErpActivityType | null>(null)

  const [busyId, setBusyId] = useState<number | null>(null)

  const showBanner = useCallback((tone: OpsBannerMessage['tone'], text: string) => {
    setBanner({ tone, text })
  }, [])

  // Load lookup pickers once
  useEffect(() => {
    let active = true
    void Promise.all([
      opsApi.listShareableUsers(),
      opsApi.listDepartments(),
      opsApi.listTradeCustomers(),
      opsApi.listTradeOrders(),
    ]).then(([u, d, c, o]) => {
      if (!active) return
      setUsers(u)
      setDepartments(d)
      setCustomers(c)
      setOrders(o)
    })
    return () => {
      active = false
    }
  }, [])

  const loadAll = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      try {
        const [dashRes, projRes, actRes, tsRes] = await Promise.all([
          opsApi.getProjectDashboard(),
          opsApi.listProjects({
            search: search.trim() || undefined,
            status: statusFilter || undefined,
            page: 1,
            size: 100,
          }),
          opsApi.listActivityTypes(),
          opsApi.listTimesheets({
            project_id: tsProjectFilter ? Number(tsProjectFilter) : undefined,
            status: tsStatusFilter || undefined,
            page: 1,
            size: 100,
          }),
        ])
        if (dashRes.code === 0 && dashRes.data) setDashboard(dashRes.data)
        if (projRes.code === 0 && Array.isArray(projRes.data?.list)) {
          const list = projRes.data.list
          setProjects(list)
          setWbsProjectId((prev) => (prev && list.some((p) => p.id === prev) ? prev : list[0]?.id || 0))
        }
        if (actRes.code === 0 && Array.isArray(actRes.data)) setActivityTypes(actRes.data)
        if (tsRes.code === 0 && Array.isArray(tsRes.data?.list)) setTimesheets(tsRes.data.list)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [search, statusFilter, tsProjectFilter, tsStatusFilter],
  )

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // Load WBS tasks when selected WBS project changes
  const loadWbsTasks = useCallback(async (pid: number) => {
    if (!pid) {
      setWbsTasks([])
      return
    }
    const res = await opsApi.listProjectTasks(pid, 'flat')
    if (res.code === 0 && Array.isArray(res.data)) {
      setWbsTasks(res.data)
    }
  }, [])

  useEffect(() => {
    if (activeTab === 'tasks' && wbsProjectId > 0) {
      void loadWbsTasks(wbsProjectId)
    }
  }, [activeTab, loadWbsTasks, wbsProjectId])

  // Handle URL deep links (?tab=projects&id=123&action=new, ?tab=profitability, ?tab=timesheets&action=new)
  useEffect(() => {
    const tabParam = searchParams.get('tab')
    const idParam = Number(searchParams.get('id') || 0)
    const actionParam = searchParams.get('action')

    if (tabParam === 'timesheets') setActiveTab('timesheets')
    else if (tabParam === 'tasks') setActiveTab('tasks')
    else if (tabParam === 'activity_types') setActiveTab('activity_types')
    else if (tabParam === 'profitability') {
      setActiveTab('projects')
      if (idParam > 0) {
        setDrawerInitialTab('overview')
        setSelectedProjectId(idParam)
      } else if (projects.length > 0 && !selectedProjectId) {
        setDrawerInitialTab('overview')
        setSelectedProjectId(projects[0].id)
      }
    } else if (tabParam === 'projects') {
      setActiveTab('projects')
    }

    if (idParam > 0 && tabParam !== 'timesheets') {
      setSelectedProjectId(idParam)
    }

    if (actionParam === 'new' && canCreate) {
      if (tabParam === 'timesheets') {
        setEditingTs(null)
        setTsModalOpen(true)
      } else {
        setEditingProject(null)
        setProjectModalOpen(true)
      }
    }
  }, [canCreate, projects.length, searchParams])

  const selectedProjectIndex = useMemo(
    () => projects.findIndex((p) => p.id === selectedProjectId),
    [projects, selectedProjectId],
  )
  const selectedProject = selectedProjectIndex >= 0 ? projects[selectedProjectIndex] : null

  const kpiCards = useMemo<ErpKpiCard[]>(
    () => [
      {
        id: 'active',
        label: '进行中项目',
        value: dashboard?.active_projects ?? 0,
        hint: `共 ${dashboard?.total_projects ?? projects.length} 个 · 已完成 ${dashboard?.completed_projects ?? 0}`,
        tone: 'sky',
        icon: FolderKanban,
        active: statusFilter === 'active',
        onClick: () => {
          setActiveTab('projects')
          setStatusFilter((prev) => (prev === 'active' ? '' : 'active'))
        },
      },
      {
        id: 'contract',
        label: allowPrice ? '项目合同总额' : '项目平均进度',
        value: allowPrice
          ? formatMoney(dashboard?.total_contract_amount ?? 0, 'CNY')
          : `${Math.round(dashboard?.avg_progress_pct ?? 0)}%`,
        hint: allowPrice
          ? `已开票 ${formatMoney(dashboard?.total_billed_amount ?? 0, 'CNY')}`
          : '按任务权重自动汇总',
        tone: 'emerald',
        icon: Coins,
      },
      {
        id: 'hours',
        label: '本月已登记工时',
        value: `${(dashboard?.month_logged_hours ?? 0).toFixed(1)}h`,
        hint: `待开票工时 ${(dashboard?.unbilled_hours ?? 0).toFixed(1)}h`,
        tone: 'indigo',
        icon: Clock3,
        onClick: () => setActiveTab('timesheets'),
      },
      {
        id: 'progress',
        label: '平均加权进度',
        value: `${Math.round(dashboard?.avg_progress_pct ?? 0)}%`,
        hint:
          (dashboard?.overdue_tasks ?? 0) > 0
            ? `逾期任务 ${dashboard?.overdue_tasks} 项`
            : '当前无逾期任务',
        tone: (dashboard?.overdue_tasks ?? 0) > 0 ? 'rose' : 'violet',
        icon: CheckCircle2,
      },
    ],
    [allowPrice, dashboard, projects.length, statusFilter],
  )

  const handleSaveProject = async (payload: ErpProjectInput) => {
    const res = editingProject
      ? await opsApi.updateProject(editingProject.id, payload)
      : await opsApi.createProject(payload)
    if (res.code !== 0) throw new Error(res.message || '保存项目失败')
    showBanner('success', editingProject ? '项目信息已更新' : `项目「${res.data?.name}」立项成功`)
    await loadAll(true)
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleDeleteProject = async (project: ErpProject) => {
    if (!window.confirm(`确定删除项目「${project.name}」？该项目下的 WBS 任务与工时记录将一并移除。`)) {
      return
    }
    const res = await opsApi.deleteProject(project.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除项目失败')
      return
    }
    if (selectedProjectId === project.id) setSelectedProjectId(null)
    showBanner('success', `已删除项目「${project.name}」`)
    await loadAll(true)
  }

  const openTaskModalForProject = (
    projectId: number,
    parentId: number | null,
    siblings: ErpProjectTask[],
    task?: ErpProjectTask | null,
  ) => {
    setTaskModalProjectId(projectId)
    setTaskModalParentId(parentId)
    setTaskModalSiblingList(siblings)
    setEditingTask(task || null)
    setTaskModalOpen(true)
  }

  const handleSaveTask = async (payload: ErpProjectTaskInput) => {
    const res = editingTask
      ? await opsApi.updateProjectTask(editingTask.id, payload)
      : await opsApi.createProjectTask(taskModalProjectId, payload)
    if (res.code !== 0) throw new Error(res.message || '保存任务失败')
    showBanner('success', editingTask ? '任务已更新，项目加权进度已重算' : '任务已创建，项目进度已同步')
    await Promise.all([
      loadAll(true),
      wbsProjectId === taskModalProjectId ? loadWbsTasks(wbsProjectId) : Promise.resolve(),
    ])
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleQuickWbsStatus = async (task: ErpProjectTask, nextStatus: ErpProjectTaskStatus) => {
    const res = await opsApi.updateProjectTask(task.id, {
      title: task.title,
      parent_id: task.parent_id ?? null,
      status: nextStatus,
      priority: task.priority,
      assignee_id: task.assignee_id ?? null,
      is_group: task.is_group,
      is_milestone: task.is_milestone,
      weight: task.weight,
      progress_pct: nextStatus === 'done' ? 100 : task.progress_pct,
      start_date: task.start_date || '',
      due_date: task.due_date || '',
      estimated_hours: task.estimated_hours,
      depends_on_ids: task.depends_on_ids || [],
      description: task.description || '',
    })
    if (res.code !== 0) {
      showBanner('error', res.message || '更新任务状态失败')
      return
    }
    await Promise.all([loadWbsTasks(wbsProjectId), loadAll(true)])
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleDeleteWbsTask = async (task: ErpProjectTask) => {
    if (!window.confirm(`确定删除任务「${task.title}」吗？`)) return
    const res = await opsApi.deleteProjectTask(task.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除任务失败')
      return
    }
    showBanner('success', '已删除任务')
    await Promise.all([loadWbsTasks(wbsProjectId), loadAll(true)])
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleLoadTasksForTsModal = useCallback(async (pid: number) => {
    if (!pid) {
      setTsModalTasks([])
      return
    }
    const res = await opsApi.listProjectTasks(pid, 'flat')
    if (res.code === 0 && Array.isArray(res.data)) {
      setTsModalTasks(res.data)
    }
  }, [])

  const handleSaveTimesheet = async (payload: ErpTimesheetInput) => {
    const res = editingTs
      ? await opsApi.updateTimesheet(editingTs.id, payload)
      : await opsApi.createTimesheet(payload)
    if (res.code !== 0) throw new Error(res.message || '保存工时失败')
    showBanner('success', editingTs ? '工时记录已更新' : '工时填报成功')
    await loadAll(true)
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleSubmitTimesheet = async (ts: ErpTimesheet) => {
    setBusyId(ts.id)
    try {
      const res = await opsApi.submitTimesheet(ts.id)
      if (res.code !== 0) {
        showBanner('error', res.message || '提交工时失败')
        return
      }
      showBanner('success', `工时单 ${ts.timesheet_no} 已提交`)
      await loadAll(true)
      setDrawerRefreshSig((n) => n + 1)
    } finally {
      setBusyId(null)
    }
  }

  const handleBillTimesheet = async (ts: ErpTimesheet) => {
    setBusyId(ts.id)
    try {
      const res = await opsApi.billTimesheet(ts.id, {})
      if (res.code !== 0) {
        showBanner('error', res.message || '标记开票失败')
        return
      }
      showBanner('success', `工时单 ${ts.timesheet_no} 已标记开票并计入项目收入`)
      await loadAll(true)
      setDrawerRefreshSig((n) => n + 1)
    } finally {
      setBusyId(null)
    }
  }

  const handleDeleteTimesheet = async (ts: ErpTimesheet) => {
    if (!window.confirm(`确定删除工时记录 ${ts.timesheet_no} 吗？`)) return
    const res = await opsApi.deleteTimesheet(ts.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除工时失败')
      return
    }
    showBanner('success', '已删除工时记录')
    await loadAll(true)
    setDrawerRefreshSig((n) => n + 1)
  }

  const handleSaveActivityType = async (payload: ErpActivityTypeInput) => {
    const res = editingAct
      ? await opsApi.updateActivityType(editingAct.id, payload)
      : await opsApi.createActivityType(payload)
    if (res.code !== 0) throw new Error(res.message || '保存作业类型失败')
    showBanner('success', editingAct ? '作业费率已更新' : '已新增作业类型')
    await loadAll(true)
  }

  const handleDeleteActivityType = async (act: ErpActivityType) => {
    if (!window.confirm(`确定删除作业类型「${act.name}」吗？`)) return
    const res = await opsApi.deleteActivityType(act.id)
    if (res.code !== 0) {
      showBanner('error', res.message || '删除作业类型失败')
      return
    }
    showBanner('success', `已删除作业类型「${act.name}」`)
    await loadAll(true)
  }

  return (
    <ErpModuleShell
      moduleKey="projects"
      title="项目管理"
      description="立项管控、WBS 树形任务与轻甘特排期、工时填报开票与实时项目毛利核算"
      tabs={[
        { id: 'projects', label: '项目列表', count: projects.length, icon: Briefcase },
        { id: 'tasks', label: 'WBS 任务与甘特', icon: GanttChartSquare },
        { id: 'timesheets', label: '工时填报', count: timesheets.length, icon: Clock3 },
        { id: 'activity_types', label: '作业费率', count: activityTypes.length, icon: Sliders },
      ]}
      activeTab={activeTab}
      onTabChange={(t) => setActiveTab(t as ProjectsTab)}
      kpiCards={kpiCards}
      search={activeTab === 'projects' ? search : undefined}
      onSearchChange={activeTab === 'projects' ? setSearch : undefined}
      searchPlaceholder="搜索项目编号、项目名称或客户..."
      filters={
        activeTab === 'projects' ? (
          <select
            aria-label="按状态筛选"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={`${OPS_SELECT_CLASS} w-32`}
          >
            <option value="">全部状态</option>
            {Object.entries(PROJECT_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        ) : activeTab === 'timesheets' ? (
          <>
            <select
              aria-label="按项目筛选工时"
              value={tsProjectFilter}
              onChange={(e) => setTsProjectFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-44`}
            >
              <option value="">全部项目</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.project_no} · {p.name}
                </option>
              ))}
            </select>
            <select
              aria-label="按状态筛选工时"
              value={tsStatusFilter}
              onChange={(e) => setTsStatusFilter(e.target.value)}
              className={`${OPS_SELECT_CLASS} w-28`}
            >
              <option value="">全部状态</option>
              {Object.entries(TIMESHEET_STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </>
        ) : undefined
      }
      savedViewDoctype={activeTab === 'projects' ? 'project' : undefined}
      currentFilters={{ search, status: statusFilter }}
      onApplySavedView={(view) => {
        const f = view.filters_json || {}
        setSearch(typeof f.search === 'string' ? f.search : '')
        setStatusFilter(typeof f.status === 'string' ? f.status : '')
      }}
      onRefresh={() => void loadAll(true)}
      refreshing={refreshing}
      actions={
        canCreate ? (
          activeTab === 'timesheets' ? (
            <button
              type="button"
              onClick={() => {
                setEditingTs(null)
                setTsModalDefaultProjectId(projects[0]?.id || 0)
                setTsModalOpen(true)
              }}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              填报工时
            </button>
          ) : activeTab === 'activity_types' ? (
            <button
              type="button"
              onClick={() => {
                setEditingAct(null)
                setActModalOpen(true)
              }}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              新建作业费率
            </button>
          ) : activeTab === 'tasks' ? (
            <button
              type="button"
              disabled={!wbsProjectId}
              onClick={() => openTaskModalForProject(wbsProjectId, null, wbsTasks)}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              新建任务
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingProject(null)
                setProjectModalOpen(true)
              }}
              className={OPS_PRIMARY_BTN}
            >
              <Plus className="h-3.5 w-3.5" />
              新建项目
            </button>
          )
        ) : undefined
      }
    >
      <div className="space-y-3">
        <OpsReadOnlyBanner show={readOnly} />
        <OpsNoticeBanner banner={banner} onClose={() => setBanner(null)} />

        {loading ? (
          <OpsLoadingState label="正在加载项目管理数据..." />
        ) : activeTab === 'projects' ? (
          projects.length === 0 ? (
            <OpsEmptyState
              title="暂无项目记录"
              description="立项后可拆解 WBS 里程碑、记录成员工时，并实时核算项目毛利与预算执行率。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProject(null)
                      setProjectModalOpen(true)
                    }}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建首个项目
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">项目编号 / 名称</th>
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-3 py-2.5">项目经理</th>
                        <th className="w-40 px-3 py-2.5">加权进度</th>
                        {allowPrice && <th className="px-3 py-2.5 text-right">合同额 / 已开票</th>}
                        {allowCost && <th className="px-3 py-2.5 text-right">预算成本</th>}
                        <th className="px-3 py-2.5">计划周期</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {projects.map((p) => {
                        const prio = PRIORITY_LABEL[p.priority] || PRIORITY_LABEL.normal
                        return (
                          <tr
                            key={p.id}
                            className="cursor-pointer transition hover:bg-slate-50/80"
                            onClick={() => {
                              setDrawerInitialTab('overview')
                              setSelectedProjectId(p.id)
                            }}
                          >
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-semibold text-[#2F567E]">
                                  {p.project_no}
                                </span>
                                <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${prio.cls}`}>
                                  {prio.label}
                                </span>
                              </div>
                              <div className="mt-0.5 font-medium text-slate-900">{p.name}</div>
                              {p.customer_name && (
                                <div className="text-[11px] text-slate-400">
                                  客户：{p.customer_name}
                                  {p.trade_order_no ? ` · 订单 ${p.trade_order_no}` : ''}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-3">
                              <DocumentStatusBadge
                                businessStatus={p.status}
                                customLabel={PROJECT_STATUS_LABELS[p.status] || p.status}
                              />
                            </td>
                            <td className="px-3 py-3 text-slate-700">
                              {p.manager_name ? formatUserDisplayName(p.manager_name) : '-'}
                            </td>
                            <td className="px-3 py-3">
                              <OpsProgressBar percent={p.progress_pct} size="xs" />
                              <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                                任务 {p.completed_tasks ?? 0}/{p.task_count ?? 0} · 工时{' '}
                                {(p.total_hours ?? 0).toFixed(1)}h
                              </div>
                            </td>
                            {allowPrice && (
                              <td className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums">
                                <div className="font-semibold text-slate-900">
                                  {formatMoney(p.contract_amount, p.currency)}
                                </div>
                                <div className="text-[10px] text-emerald-700">
                                  已开票 {formatMoney(p.billed_amount, p.currency)}
                                </div>
                              </td>
                            )}
                            {allowCost && (
                              <td className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums text-slate-600">
                                {formatMoney(p.estimated_cost, p.currency)}
                              </td>
                            )}
                            <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] tabular-nums text-slate-500">
                              {p.start_date || p.end_date
                                ? `${formatDateShort(p.start_date)} ~ ${formatDateShort(p.end_date)}`
                                : '-'}
                            </td>
                            <td
                              className="whitespace-nowrap px-4 py-3 text-right"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDrawerInitialTab('overview')
                                    setSelectedProjectId(p.id)
                                  }}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-[#2F567E] hover:bg-slate-50"
                                >
                                  <BarChart3 className="h-3 w-3" />
                                  毛利核算
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDrawerInitialTab('wbs')
                                    setSelectedProjectId(p.id)
                                  }}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                >
                                  WBS
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Card List (390px zero overflow) */}
              <div className="space-y-2.5 md:hidden">
                {projects.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => {
                      setDrawerInitialTab('overview')
                      setSelectedProjectId(p.id)
                    }}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-semibold text-[#2F567E]">
                          {p.project_no}
                        </div>
                        <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                          {p.name}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={p.status}
                        customLabel={PROJECT_STATUS_LABELS[p.status] || p.status}
                      />
                    </div>
                    <div className="mt-2.5">
                      <OpsProgressBar percent={p.progress_pct} size="xs" />
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>经理：{p.manager_name ? formatUserDisplayName(p.manager_name) : '-'}</span>
                      {allowPrice && (
                        <span className="font-mono font-semibold text-slate-800">
                          合同 {formatMoney(p.contract_amount, p.currency)}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                      <span>{p.customer_name || '内部项目'}</span>
                      <span className="font-mono tabular-nums">
                        {formatDateShort(p.start_date)} ~ {formatDateShort(p.end_date)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )
        ) : activeTab === 'tasks' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-700">选择项目：</span>
                <select
                  aria-label="选择项目查看WBS"
                  value={wbsProjectId ? String(wbsProjectId) : ''}
                  onChange={(e) => setWbsProjectId(Number(e.target.value))}
                  className={`${OPS_SELECT_CLASS} w-64`}
                >
                  {projects.length === 0 ? (
                    <option value="">请先创建项目</option>
                  ) : (
                    projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.project_no} · {p.name} ({Math.round(p.progress_pct)}%)
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                {(
                  [
                    ['tree', '树形', GitBranch],
                    ['list', '列表', List],
                    ['kanban', '看板', Kanban],
                    ['gantt', '轻甘特', GanttChartSquare],
                  ] as const
                ).map(([mode, label, Icon]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setWbsView(mode)}
                    className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-medium transition ${
                      wbsView === mode
                        ? 'bg-[#2F567E] text-white'
                        : 'text-slate-600 hover:bg-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {wbsProjectId > 0 ? (
              <ProjectWbsViews
                tasks={wbsTasks}
                viewMode={wbsView}
                canWrite={canWrite}
                canDelete={canDelete}
                readOnly={readOnly}
                onCreateTask={(parentId) =>
                  openTaskModalForProject(wbsProjectId, parentId ?? null, wbsTasks)
                }
                onEditTask={(task) =>
                  openTaskModalForProject(wbsProjectId, task.parent_id ?? null, wbsTasks, task)
                }
                onQuickStatus={handleQuickWbsStatus}
                onDeleteTask={handleDeleteWbsTask}
              />
            ) : (
              <OpsEmptyState title="请先立项" description="创建项目后即可拆解 WBS 树形任务、里程碑与轻甘特排期。" />
            )}
          </div>
        ) : activeTab === 'timesheets' ? (
          timesheets.length === 0 ? (
            <OpsEmptyState
              title="暂无工时填报记录"
              description="登记项目任务工时后可一键提交并标记开票，自动汇总进项目毛利核算。"
              action={
                canCreate ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTs(null)
                      setTsModalDefaultProjectId(projects[0]?.id || 0)
                      setTsModalOpen(true)
                    }}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    立即填报工时
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-2.5">
              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5">工时单号 / 日期</th>
                        <th className="px-3 py-2.5">人员</th>
                        <th className="px-3 py-2.5">项目 / 任务</th>
                        <th className="px-3 py-2.5">作业类型</th>
                        <th className="px-3 py-2.5 text-right">工时</th>
                        {allowCost && <th className="px-3 py-2.5 text-right">人工成本</th>}
                        {allowPrice && <th className="px-3 py-2.5 text-right">开票金额</th>}
                        <th className="px-3 py-2.5">状态</th>
                        <th className="px-4 py-2.5 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {timesheets.map((ts) => (
                        <tr key={ts.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5">
                            <div className="font-mono font-semibold text-slate-800">
                              {ts.timesheet_no}
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {formatDateShort(ts.work_date)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-medium text-slate-700">
                            {ts.employee_name ? formatUserDisplayName(ts.employee_name) : '-'}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-slate-800">
                              {ts.project_no ? `${ts.project_no} · ` : ''}
                              {ts.project_name || `#${ts.project_id}`}
                            </div>
                            {ts.task_title && (
                              <div className="text-[11px] text-slate-400">{ts.task_title}</div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {ts.activity_type_name || '-'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {ts.hours.toFixed(2)}h
                          </td>
                          {allowCost && (
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                              {formatMoney(ts.costing_amount)}
                            </td>
                          )}
                          {allowPrice && (
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-[#2F567E]">
                              {ts.is_billable ? formatMoney(ts.billing_amount) : '不计费'}
                            </td>
                          )}
                          <td className="px-3 py-2.5">
                            <DocumentStatusBadge
                              businessStatus={ts.status}
                              customLabel={TIMESHEET_STATUS_LABELS[ts.status] || ts.status}
                            />
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1">
                              {canWrite && !readOnly && ts.status === 'draft' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyId === ts.id}
                                    onClick={() => void handleSubmitTimesheet(ts)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-[#2F567E] hover:bg-slate-50"
                                  >
                                    <Send className="h-3 w-3" />
                                    提交
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingTs(ts)
                                      void handleLoadTasksForTsModal(ts.project_id)
                                      setTsModalOpen(true)
                                    }}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                              {canWrite &&
                                !readOnly &&
                                (ts.status === 'submitted' || ts.status === 'approved') &&
                                ts.is_billable && (
                                  <button
                                    type="button"
                                    disabled={busyId === ts.id}
                                    onClick={() => void handleBillTimesheet(ts)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2 text-[11px] font-semibold text-white hover:bg-[#254566]"
                                  >
                                    <Receipt className="h-3 w-3" />
                                    标记开票
                                  </button>
                                )}
                              {canDelete && !readOnly && ts.status === 'draft' && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTimesheet(ts)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-2 md:hidden">
                {timesheets.map((ts) => (
                  <div
                    key={ts.id}
                    className="rounded-xl border border-slate-200/80 bg-white p-3.5 text-xs shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-800">{ts.timesheet_no}</div>
                        <div className="truncate text-sm font-medium text-slate-900">
                          {ts.project_name || `#${ts.project_id}`}
                        </div>
                      </div>
                      <DocumentStatusBadge
                        businessStatus={ts.status}
                        customLabel={TIMESHEET_STATUS_LABELS[ts.status] || ts.status}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-slate-500">
                      <span>
                        {ts.employee_name ? formatUserDisplayName(ts.employee_name) : '-'} ·{' '}
                        {formatDateShort(ts.work_date)}
                      </span>
                      <span className="font-mono font-semibold text-slate-900">
                        {ts.hours.toFixed(2)}h
                      </span>
                    </div>
                    {canWrite && !readOnly && (
                      <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                        {ts.status === 'draft' && (
                          <button
                            type="button"
                            disabled={busyId === ts.id}
                            onClick={() => void handleSubmitTimesheet(ts)}
                            className={OPS_SECONDARY_BTN}
                          >
                            提交
                          </button>
                        )}
                        {(ts.status === 'submitted' || ts.status === 'approved') && ts.is_billable && (
                          <button
                            type="button"
                            disabled={busyId === ts.id}
                            onClick={() => void handleBillTimesheet(ts)}
                            className={OPS_PRIMARY_BTN}
                          >
                            一键标记开票
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )
        ) : (
          /* TAB 4: Activity Types & Standard Rates */
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {activityTypes.map((act) => (
              <div
                key={act.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 shadow-2xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                        {act.code}
                      </span>
                      <h3 className="mt-1.5 truncate text-sm font-semibold text-slate-900">
                        {act.name}
                      </h3>
                    </div>
                    <DocumentStatusBadge businessStatus={act.enabled ? 'active' : 'inactive'} />
                  </div>
                  {act.description && (
                    <p className="mt-1.5 text-xs leading-5 text-slate-500">{act.description}</p>
                  )}
                </div>

                <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {allowCost && (
                      <div>
                        <div className="text-[11px] text-slate-400">标准成本费率</div>
                        <div className="font-mono font-semibold tabular-nums text-slate-800">
                          {formatMoney(act.default_costing_rate)}/h
                        </div>
                      </div>
                    )}
                    {allowPrice && (
                      <div>
                        <div className="text-[11px] text-slate-400">对外开票费率</div>
                        <div className="font-mono font-semibold tabular-nums text-[#2F567E]">
                          {formatMoney(act.default_billing_rate)}/h
                        </div>
                      </div>
                    )}
                  </div>
                  {(canWrite || canDelete) && !readOnly && (
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAct(act)
                            setActModalOpen(true)
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3 w-3" />
                          编辑
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteActivityType(act)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 px-2 text-xs font-medium text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3 w-3" />
                          删除
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Project Detail & Profitability Drawer */}
      <ProjectDetailDrawer
        project={selectedProject}
        open={Boolean(selectedProject)}
        initialTab={drawerInitialTab}
        onClose={() => setSelectedProjectId(null)}
        onPrev={
          selectedProjectIndex > 0
            ? () => setSelectedProjectId(projects[selectedProjectIndex - 1].id)
            : undefined
        }
        onNext={
          selectedProjectIndex >= 0 && selectedProjectIndex < projects.length - 1
            ? () => setSelectedProjectId(projects[selectedProjectIndex + 1].id)
            : undefined
        }
        hasPrev={selectedProjectIndex > 0}
        hasNext={selectedProjectIndex >= 0 && selectedProjectIndex < projects.length - 1}
        canWrite={canWrite}
        canDelete={canDelete}
        canViewPrice={allowPrice}
        canViewCost={allowCost}
        readOnly={readOnly}
        users={users}
        activityTypes={activityTypes}
        onEditProject={(proj) => {
          setEditingProject(proj)
          setProjectModalOpen(true)
        }}
        onDeleteProject={(proj) => void handleDeleteProject(proj)}
        onOpenCreateTask={(pid, parentId, list) =>
          openTaskModalForProject(pid, parentId, list, null)
        }
        onOpenEditTask={(task, list) =>
          openTaskModalForProject(task.project_id, task.parent_id ?? null, list, task)
        }
        onOpenCreateTimesheet={(pid, list) => {
          setEditingTs(null)
          setTsModalDefaultProjectId(pid)
          setTsModalTasks(list)
          setTsModalOpen(true)
        }}
        onProjectMutated={() => void loadAll(true)}
        refreshSignal={drawerRefreshSig}
      />

      {/* Modals */}
      <ProjectFormModal
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        initial={editingProject}
        users={users}
        customers={customers}
        orders={orders}
        departments={departments}
        canViewPrice={allowPrice}
        canViewCost={allowCost}
        onSubmit={handleSaveProject}
      />

      <ProjectTaskFormModal
        open={taskModalOpen}
        onClose={() => setTaskModalOpen(false)}
        initial={editingTask}
        defaultParentId={taskModalParentId}
        existingTasks={taskModalSiblingList}
        users={users}
        onSubmit={handleSaveTask}
      />

      <TimesheetFormModal
        open={tsModalOpen}
        onClose={() => setTsModalOpen(false)}
        initial={editingTs}
        projects={projects}
        tasksByProject={tsModalTasks}
        activityTypes={activityTypes}
        users={users}
        defaultProjectId={tsModalDefaultProjectId}
        onProjectSelect={(pid) => void handleLoadTasksForTsModal(pid)}
        onSubmit={handleSaveTimesheet}
      />

      <ActivityTypeFormModal
        open={actModalOpen}
        onClose={() => setActModalOpen(false)}
        initial={editingAct}
        onSubmit={handleSaveActivityType}
      />
    </ErpModuleShell>
  )
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={<OpsLoadingState label="正在初始化项目管理模块..." />}>
      <ProjectsPageInner />
    </Suspense>
  )
}
