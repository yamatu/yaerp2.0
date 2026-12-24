'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import {
  BarChart3,
  Clock3,
  Edit3,
  ExternalLink,
  GanttChartSquare,
  GitBranch,
  Kanban,
  List,
  Loader2,
  Plus,
  Printer,
  Receipt,
  Send,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import {
  CustomFieldsSection,
  DocumentConnectionsBar,
  DocumentStatusBadge,
  DocumentTimeline,
  EnterprisePrintModal,
  type PrintableDocumentData,
} from '@/components/platform'
import opsApi from '@/lib/erp/opsApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type {
  ErpActivityType,
  ErpProject,
  ErpProjectProfitability,
  ErpProjectTask,
  ErpProjectTaskStatus,
  ErpTimesheet,
  OpsUserOption,
} from '@/types/erpOps'
import {
  OPS_PRIMARY_BTN,
  OPS_SECONDARY_BTN,
  OpsDrawer,
  OpsProgressBar,
  formatDateShort,
  formatMoney,
} from './OpsSharedUi'
import { ProjectWbsViews, type WbsViewMode } from './ProjectWbsViews'

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  planning: '规划中',
  active: '进行中',
  on_hold: '已挂起',
  completed: '已完成',
  cancelled: '已取消',
}

export const TIMESHEET_STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  submitted: '已提交',
  approved: '已审核',
  billed: '已开票',
  cancelled: '已取消',
}

interface ProjectDetailDrawerProps {
  project: ErpProject | null
  open: boolean
  initialTab?: 'overview' | 'wbs' | 'timesheets' | 'links'
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
  hasPrev?: boolean
  hasNext?: boolean
  canWrite: boolean
  canDelete: boolean
  canViewPrice: boolean
  canViewCost: boolean
  readOnly: boolean
  users: OpsUserOption[]
  activityTypes: ErpActivityType[]
  onEditProject: (project: ErpProject) => void
  onDeleteProject: (project: ErpProject) => void
  onOpenCreateTask: (projectId: number, parentId: number | null, currentTasks: ErpProjectTask[]) => void
  onOpenEditTask: (task: ErpProjectTask, currentTasks: ErpProjectTask[]) => void
  onOpenCreateTimesheet: (projectId: number, currentTasks: ErpProjectTask[]) => void
  onProjectMutated: () => void
  refreshSignal: number
}

export function ProjectDetailDrawer({
  project,
  open,
  initialTab = 'overview',
  onClose,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
  canWrite,
  canDelete,
  canViewPrice,
  canViewCost,
  readOnly,
  onEditProject,
  onDeleteProject,
  onOpenCreateTask,
  onOpenEditTask,
  onOpenCreateTimesheet,
  onProjectMutated,
  refreshSignal,
}: ProjectDetailDrawerProps) {
  const [tab, setTab] = useState<'overview' | 'wbs' | 'timesheets' | 'links'>(initialTab)
  const [wbsView, setWbsView] = useState<WbsViewMode>('tree')
  const [profitability, setProfitability] = useState<ErpProjectProfitability | null>(null)
  const [loadingProfit, setLoadingProfit] = useState(false)
  const [tasks, setTasks] = useState<ErpProjectTask[]>([])
  const [loadingTasks, setLoadingTasks] = useState(false)
  const [timesheets, setTimesheets] = useState<ErpTimesheet[]>([])
  const [loadingTs, setLoadingTs] = useState(false)
  const [actionBusyId, setActionBusyId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState('')
  const [printOpen, setPrintOpen] = useState(false)

  useEffect(() => {
    if (open) {
      setTab(initialTab)
      setFeedback('')
    }
  }, [initialTab, open, project?.id])

  const loadDrawerData = useCallback(async () => {
    if (!open || !project?.id) return
    setLoadingProfit(true)
    setLoadingTasks(true)
    setLoadingTs(true)
    try {
      const [profRes, taskRes, tsRes] = await Promise.all([
        opsApi.getProjectProfitability(project.id),
        opsApi.listProjectTasks(project.id, 'flat'),
        opsApi.listTimesheets({ project_id: project.id, page: 1, size: 100 }),
      ])
      if (profRes.code === 0 && profRes.data) setProfitability(profRes.data)
      if (taskRes.code === 0 && Array.isArray(taskRes.data)) setTasks(taskRes.data)
      if (tsRes.code === 0 && Array.isArray(tsRes.data?.list)) setTimesheets(tsRes.data.list)
    } finally {
      setLoadingProfit(false)
      setLoadingTasks(false)
      setLoadingTs(false)
    }
  }, [open, project?.id])

  useEffect(() => {
    void loadDrawerData()
  }, [loadDrawerData, refreshSignal])

  const handleQuickTaskStatus = async (task: ErpProjectTask, nextStatus: ErpProjectTaskStatus) => {
    setFeedback('')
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
      setFeedback(res.message || '更新任务状态失败')
      return
    }
    await loadDrawerData()
    onProjectMutated()
  }

  const handleDeleteTask = async (task: ErpProjectTask) => {
    if (!window.confirm(`确定删除任务「${task.title}」吗？`)) return
    const res = await opsApi.deleteProjectTask(task.id)
    if (res.code !== 0) {
      setFeedback(res.message || '删除任务失败')
      return
    }
    await loadDrawerData()
    onProjectMutated()
  }

  const handleSubmitTimesheet = async (ts: ErpTimesheet) => {
    setActionBusyId(ts.id)
    setFeedback('')
    try {
      const res = await opsApi.submitTimesheet(ts.id)
      if (res.code !== 0) {
        setFeedback(res.message || '提交工时失败')
        return
      }
      await loadDrawerData()
      onProjectMutated()
    } finally {
      setActionBusyId(null)
    }
  }

  const handleBillTimesheet = async (ts: ErpTimesheet) => {
    setActionBusyId(ts.id)
    setFeedback('')
    try {
      const res = await opsApi.billTimesheet(ts.id, {})
      if (res.code !== 0) {
        setFeedback(res.message || '标记开票失败')
        return
      }
      await loadDrawerData()
      onProjectMutated()
    } finally {
      setActionBusyId(null)
    }
  }

  if (!project) return null

  const printableDoc: PrintableDocumentData = {
    doctype: 'project',
    docTitle: '项目立项与交付核算单',
    docNo: project.project_no,
    docDate: formatDateShort(project.start_date || project.created_at),
    dueDate: project.end_date ? formatDateShort(project.end_date) : undefined,
    statusLabel: PROJECT_STATUS_LABELS[project.status] || project.status,
    currency: project.currency || 'CNY',
    partyLabel: '客户单位',
    partyName: project.customer_name || undefined,
    metaFields: [
      { label: '项目名称', value: project.name },
      {
        label: '项目经理',
        value: project.manager_name ? formatUserDisplayName(project.manager_name) : '-',
      },
      { label: '当前进度', value: `${Math.round(project.progress_pct)}%` },
      { label: '累计工时', value: `${(profitability?.total_logged_hours ?? project.total_hours ?? 0).toFixed(1)} 小时` },
    ],
    items:
      tasks.length > 0
        ? tasks.map((t) => ({
            code: t.is_milestone ? '里程碑' : 'WBS',
            name: t.title,
            spec: `${formatDateShort(t.start_date)} ~ ${formatDateShort(t.due_date)} · 进度 ${Math.round(t.progress_pct)}%`,
            uom: '小时',
            qty: t.actual_hours || t.estimated_hours || 0,
            unitPrice: 0,
            amount: 0,
          }))
        : [
            {
              code: project.project_no,
              name: project.name,
              uom: '项',
              qty: 1,
              unitPrice: project.contract_amount,
              amount: project.contract_amount,
            },
          ],
    grandTotal: project.contract_amount,
    remark: project.notes,
  }

  return (
    <>
      <OpsDrawer
        open={open}
        onClose={onClose}
        title={`${project.project_no} · ${project.name}`}
        subtitle={`${project.customer_name ? `客户：${project.customer_name} · ` : ''}项目经理：${
          project.manager_name ? formatUserDisplayName(project.manager_name) : '未指定'
        }`}
        badge={
          <DocumentStatusBadge
            businessStatus={project.status}
            customLabel={PROJECT_STATUS_LABELS[project.status] || project.status}
          />
        }
        onPrev={onPrev}
        onNext={onNext}
        hasPrev={hasPrev}
        hasNext={hasNext}
        widthClass="max-w-4xl"
        headerActions={
          <>
            <button
              type="button"
              onClick={() => setPrintOpen(true)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">打印</span>
            </button>
            {canWrite && !readOnly && (
              <button
                type="button"
                onClick={() => onEditProject(project)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">编辑</span>
              </button>
            )}
            {canDelete && !readOnly && (
              <button
                type="button"
                onClick={() => onDeleteProject(project)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          {feedback && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {feedback}
            </div>
          )}

          {/* Drawer Sub-tabs */}
          <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-200/80 bg-white p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(
              [
                ['overview', '项目概览与毛利核算', BarChart3],
                ['wbs', `WBS 任务与甘特 (${tasks.length})`, GitBranch],
                ['timesheets', `工时记录 (${timesheets.length})`, Clock3],
                ['links', '关联单据与操作记录', TrendingUp],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition ${
                  tab === id
                    ? 'bg-[#2F567E] text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* TAB 1: Overview & Real SQL Profitability */}
          {tab === 'overview' && (
            <div className="space-y-4">
              {/* Key info strip */}
              <div className="grid gap-3 rounded-xl border border-slate-200/80 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <div className="text-[11px] text-slate-400">加权总进度</div>
                  <div className="mt-1.5">
                    <OpsProgressBar percent={project.progress_pct} />
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">计划周期</div>
                  <div className="mt-1 font-mono text-xs font-semibold tabular-nums text-slate-800">
                    {formatDateShort(project.start_date)} ~ {formatDateShort(project.end_date)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">所属部门</div>
                  <div className="mt-1 text-xs font-semibold text-slate-800">
                    {project.department_name || '-'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">关联外贸订单</div>
                  <div className="mt-1 text-xs font-semibold text-slate-800">
                    {project.trade_order_id ? (
                      <Link
                        href={`/trade?view=orders&orderId=${project.trade_order_id}`}
                        className="inline-flex items-center gap-1 font-mono text-[#2F567E] hover:underline"
                      >
                        {project.trade_order_no || `#${project.trade_order_id}`}
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    ) : (
                      '-'
                    )}
                  </div>
                </div>
              </div>

              {/* Real SQL Project Profitability Card */}
              <section className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-2">
                    <BarChart3 className="h-4 w-4 text-[#2F567E]" />
                    <h3 className="text-xs font-semibold text-slate-900">实时项目毛利核算</h3>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                      实时汇总 AR / 工时 / AP / 报销 / 领料
                    </span>
                  </div>
                  {loadingProfit && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
                </div>

                {!canViewPrice && !canViewCost ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 text-xs text-amber-800">
                    当前账号岗位权限未开放金额与成本核算查看，已隐藏项目毛利明细。
                  </div>
                ) : profitability ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                      {canViewPrice && (
                        <div className="rounded-lg border border-slate-200/70 bg-slate-50/60 p-3">
                          <div className="text-[11px] text-slate-500">合同额 / 已开票收入</div>
                          <div className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900">
                            {formatMoney(profitability.billed_revenue, profitability.currency)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                            合同 {formatMoney(profitability.contract_amount, profitability.currency)}
                          </div>
                        </div>
                      )}
                      {canViewCost && (
                        <div className="rounded-lg border border-slate-200/70 bg-slate-50/60 p-3">
                          <div className="text-[11px] text-slate-500">实际归集总成本</div>
                          <div className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900">
                            {formatMoney(profitability.total_actual_cost, profitability.currency)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                            预算 {formatMoney(profitability.estimated_cost, profitability.currency)}
                          </div>
                        </div>
                      )}
                      {canViewPrice && canViewCost && (
                        <div
                          className={`rounded-lg border p-3 ${
                            profitability.gross_profit >= 0
                              ? 'border-emerald-200/80 bg-emerald-50/60'
                              : 'border-rose-200/80 bg-rose-50/60'
                          }`}
                        >
                          <div className="text-[11px] text-slate-600">实时项目毛利</div>
                          <div
                            className={`mt-1 font-mono text-sm font-bold tabular-nums ${
                              profitability.gross_profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {formatMoney(profitability.gross_profit, profitability.currency)}
                          </div>
                          <div className="mt-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                            毛利率 {profitability.gross_margin_pct.toFixed(1)}%
                          </div>
                        </div>
                      )}
                      {canViewCost && (
                        <div className="rounded-lg border border-slate-200/70 bg-slate-50/60 p-3">
                          <div className="text-[11px] text-slate-500">预算执行率</div>
                          <div className="mt-1.5">
                            <OpsProgressBar
                              percent={profitability.budget_utilization_pct}
                              tone={
                                profitability.budget_utilization_pct > 100
                                  ? 'rose'
                                  : profitability.budget_utilization_pct > 85
                                    ? 'amber'
                                    : 'brand'
                              }
                            />
                          </div>
                          <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                            剩余额度 {formatMoney(profitability.budget_variance, profitability.currency)}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 4-Channel Cost Breakdown */}
                    {canViewCost && (
                      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                        <div className="rounded-lg border border-slate-100 bg-white p-2.5">
                          <div className="text-[11px] text-slate-400">人工工时成本</div>
                          <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-800">
                            {formatMoney(profitability.timesheet_cost_amount, profitability.currency)}
                          </div>
                          <div className="text-[10px] text-slate-400 tabular-nums">
                            累计 {profitability.total_logged_hours.toFixed(1)} 小时
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-100 bg-white p-2.5">
                          <div className="text-[11px] text-slate-400">项目采购应付 (AP)</div>
                          <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-800">
                            {formatMoney(profitability.ap_cost_amount, profitability.currency)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-100 bg-white p-2.5">
                          <div className="text-[11px] text-slate-400">项目费用报销</div>
                          <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-800">
                            {formatMoney(profitability.expense_cost_amount, profitability.currency)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-slate-100 bg-white p-2.5">
                          <div className="text-[11px] text-slate-400">项目仓储领料</div>
                          <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-800">
                            {formatMoney(profitability.material_cost_amount, profitability.currency)}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Activity Type Breakdown */}
                    {profitability.activity_breakdown && profitability.activity_breakdown.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-xs font-semibold text-slate-700">
                          按作业类型工时与核算明细
                        </div>
                        <div className="overflow-x-auto rounded-lg border border-slate-200/80">
                          <table className="w-full border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 text-[11px] text-slate-500">
                                <th className="px-3 py-2 text-left font-semibold">作业类型</th>
                                <th className="px-3 py-2 text-right font-semibold">累计工时</th>
                                {canViewCost && (
                                  <th className="px-3 py-2 text-right font-semibold">人工成本</th>
                                )}
                                {canViewPrice && (
                                  <th className="px-3 py-2 text-right font-semibold">可开票额</th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {profitability.activity_breakdown.map((row) => (
                                <tr key={`${row.activity_type_id}-${row.activity_type_name}`}>
                                  <td className="px-3 py-2 font-medium text-slate-800">
                                    {row.activity_type_name || '未分类'}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                                    {row.hours.toFixed(2)}h
                                  </td>
                                  {canViewCost && (
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700">
                                      {formatMoney(row.costing_amount, profitability.currency)}
                                    </td>
                                  )}
                                  {canViewPrice && (
                                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#2F567E]">
                                      {formatMoney(row.billing_amount, profitability.currency)}
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">暂无毛利核算数据</p>
                )}
              </section>

              {project.notes && (
                <div className="rounded-xl border border-slate-200/80 bg-white p-4 text-xs leading-5 text-slate-700">
                  <div className="mb-1 font-semibold text-slate-900">项目备注</div>
                  <p className="whitespace-pre-wrap">{project.notes}</p>
                </div>
              )}

              <CustomFieldsSection doctype="project" value={project.custom_fields} readOnly />
            </div>
          )}

          {/* TAB 2: WBS Tasks + Tree/List/Kanban/Gantt */}
          {tab === 'wbs' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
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
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
                {canWrite && !readOnly && (
                  <button
                    type="button"
                    onClick={() => onOpenCreateTask(project.id, null, tasks)}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建任务 / 里程碑
                  </button>
                )}
              </div>

              {loadingTasks ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  正在加载 WBS 任务...
                </div>
              ) : (
                <ProjectWbsViews
                  tasks={tasks}
                  viewMode={wbsView}
                  canWrite={canWrite}
                  canDelete={canDelete}
                  readOnly={readOnly}
                  onCreateTask={(parentId) => onOpenCreateTask(project.id, parentId ?? null, tasks)}
                  onEditTask={(task) => onOpenEditTask(task, tasks)}
                  onQuickStatus={handleQuickTaskStatus}
                  onDeleteTask={handleDeleteTask}
                />
              )}
            </div>
          )}

          {/* TAB 3: Project Timesheets */}
          {tab === 'timesheets' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs text-slate-500">
                  共 {timesheets.length} 条工时记录，支持提交与一键标记开票
                </div>
                {canWrite && !readOnly && (
                  <button
                    type="button"
                    onClick={() => onOpenCreateTimesheet(project.id, tasks)}
                    className={OPS_PRIMARY_BTN}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    填报工时
                  </button>
                )}
              </div>

              {loadingTs ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  正在加载工时记录...
                </div>
              ) : timesheets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-white py-10 text-center text-xs text-slate-400">
                  暂无工时记录
                </div>
              ) : (
                <div className="space-y-2">
                  {timesheets.map((ts) => (
                    <div
                      key={ts.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-800">
                            {ts.timesheet_no}
                          </span>
                          <DocumentStatusBadge
                            businessStatus={ts.status}
                            customLabel={TIMESHEET_STATUS_LABELS[ts.status] || ts.status}
                          />
                          <span className="font-medium text-slate-700">
                            {ts.employee_name ? formatUserDisplayName(ts.employee_name) : '-'}
                          </span>
                          <span className="text-slate-400 tabular-nums">
                            {formatDateShort(ts.work_date)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                          <span>作业：{ts.activity_type_name || '-'}</span>
                          {ts.task_title && <span>任务：{ts.task_title}</span>}
                          <span className="font-mono font-semibold text-slate-800">
                            {ts.hours.toFixed(2)} 小时
                          </span>
                          {canViewCost && (
                            <span className="font-mono">
                              成本 {formatMoney(ts.costing_amount, project.currency)}
                            </span>
                          )}
                          {canViewPrice && ts.is_billable && (
                            <span className="font-mono text-[#2F567E]">
                              开票 {formatMoney(ts.billing_amount, project.currency)}
                            </span>
                          )}
                        </div>
                        {ts.notes && <p className="text-[11px] text-slate-400">{ts.notes}</p>}
                      </div>

                      {canWrite && !readOnly && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          {ts.status === 'draft' && (
                            <button
                              type="button"
                              disabled={actionBusyId === ts.id}
                              onClick={() => void handleSubmitTimesheet(ts)}
                              className={OPS_SECONDARY_BTN}
                            >
                              <Send className="h-3.5 w-3.5" />
                              提交
                            </button>
                          )}
                          {(ts.status === 'submitted' || ts.status === 'approved') &&
                            ts.is_billable && (
                              <button
                                type="button"
                                disabled={actionBusyId === ts.id}
                                onClick={() => void handleBillTimesheet(ts)}
                                className={OPS_PRIMARY_BTN}
                              >
                                <Receipt className="h-3.5 w-3.5" />
                                标记开票
                              </button>
                            )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Connections & Timeline */}
          {tab === 'links' && (
            <div className="space-y-4">
              <DocumentConnectionsBar
                doctype="project"
                docId={project.id}
                docNo={project.project_no}
                targets={[
                  { doctype: 'ar_invoice', label: '应收发票' },
                  { doctype: 'ap_bill', label: '应付账单' },
                  { doctype: 'support_ticket', label: '售后工单' },
                  { doctype: 'trade_order', label: '外贸订单', disableCreate: true },
                ]}
              />
              <DocumentTimeline doctype="project" docId={project.id} />
            </div>
          )}
        </div>
      </OpsDrawer>

      <EnterprisePrintModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        document={printableDoc}
        moduleKey="projects"
      />
    </>
  )
}

export default ProjectDetailDrawer
