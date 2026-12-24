'use client'

import { useMemo, useState } from 'react'
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  Diamond,
  Edit3,
  FolderTree,
  GitBranch,
  Link2,
  Plus,
  Trash2,
} from 'lucide-react'
import { DocumentStatusBadge } from '@/components/platform'
import { formatUserDisplayName } from '@/lib/formatUserName'
import type { ErpProjectTask, ErpProjectTaskStatus } from '@/types/erpOps'
import { OpsEmptyState, OpsProgressBar, formatDateShort } from './OpsSharedUi'

export const TASK_STATUS_META: Record<
  ErpProjectTaskStatus,
  { label: string; color: string; dot: string }
> = {
  todo: { label: '待开始', color: 'border-slate-200 bg-slate-50 text-slate-700', dot: 'bg-slate-400' },
  in_progress: { label: '进行中', color: 'border-sky-200 bg-sky-50 text-sky-700', dot: 'bg-sky-500' },
  review: { label: '待评审', color: 'border-indigo-200 bg-indigo-50 text-indigo-700', dot: 'bg-indigo-500' },
  blocked: { label: '受阻', color: 'border-rose-200 bg-rose-50 text-rose-700', dot: 'bg-rose-500' },
  done: { label: '已完成', color: 'border-emerald-200 bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' },
  cancelled: { label: '已取消', color: 'border-slate-200 bg-slate-100 text-slate-400', dot: 'bg-slate-300' },
}

export const PRIORITY_LABEL: Record<string, { label: string; cls: string }> = {
  urgent: { label: '紧急', cls: 'bg-rose-50 text-rose-700 border-rose-200/80' },
  high: { label: '高', cls: 'bg-amber-50 text-amber-700 border-amber-200/80' },
  normal: { label: '常规', cls: 'bg-slate-100 text-slate-600 border-slate-200/80' },
  low: { label: '低', cls: 'bg-slate-50 text-slate-500 border-slate-200/70' },
}

export type WbsViewMode = 'tree' | 'list' | 'kanban' | 'gantt'

interface ProjectWbsViewsProps {
  tasks: ErpProjectTask[]
  viewMode: WbsViewMode
  canWrite: boolean
  canDelete: boolean
  readOnly: boolean
  onCreateTask: (parentId?: number | null) => void
  onEditTask: (task: ErpProjectTask) => void
  onQuickStatus: (task: ErpProjectTask, nextStatus: ErpProjectTaskStatus) => void
  onDeleteTask: (task: ErpProjectTask) => void
}

interface FlatTreeRow {
  task: ErpProjectTask
  depth: number
  hasChildren: boolean
}

function buildHierarchyRows(
  flatTasks: ErpProjectTask[],
  collapsedIds: Set<number>,
): FlatTreeRow[] {
  const byParent = new Map<number | null, ErpProjectTask[]>()
  const idSet = new Set(flatTasks.map((t) => t.id))
  for (const t of flatTasks) {
    const p = t.parent_id && idSet.has(t.parent_id) ? t.parent_id : null
    const bucket = byParent.get(p) || []
    bucket.push(t)
    byParent.set(p, bucket)
  }
  const sortList = (arr: ErpProjectTask[]) =>
    arr.slice().sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)

  const rows: FlatTreeRow[] = []
  const visited = new Set<number>()
  const walk = (parentId: number | null, depth: number) => {
    const children = sortList(byParent.get(parentId) || [])
    for (const item of children) {
      if (visited.has(item.id)) continue
      visited.add(item.id)
      const sub = byParent.get(item.id) || []
      rows.push({ task: item, depth, hasChildren: sub.length > 0 })
      if (sub.length > 0 && !collapsedIds.has(item.id)) {
        walk(item.id, depth + 1)
      }
    }
  }
  walk(null, 0)
  return rows
}

function parseDayMs(dateStr?: string | null): number | null {
  if (!dateStr) return null
  const ms = Date.parse(dateStr.slice(0, 10))
  return Number.isNaN(ms) ? null : ms
}

export function ProjectWbsViews({
  tasks,
  viewMode,
  canWrite,
  canDelete,
  readOnly,
  onCreateTask,
  onEditTask,
  onQuickStatus,
  onDeleteTask,
}: ProjectWbsViewsProps) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set())

  const taskMap = useMemo(() => {
    const m = new Map<number, ErpProjectTask>()
    for (const t of tasks) m.set(t.id, t)
    return m
  }, [tasks])

  const treeRows = useMemo(
    () => buildHierarchyRows(tasks, collapsed),
    [collapsed, tasks],
  )

  const toggleCollapse = (id: number) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (tasks.length === 0) {
    return (
      <OpsEmptyState
        title="暂无 WBS 任务或里程碑"
        description="按阶段拆解项目任务、设置权重与前置依赖，系统将自动汇总项目加权进度。"
        action={
          canWrite && !readOnly ? (
            <button
              type="button"
              onClick={() => onCreateTask(null)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建首条 WBS 任务
            </button>
          ) : undefined
        }
      />
    )
  }

  // ---- Kanban View ----
  if (viewMode === 'kanban') {
    const columns: ErpProjectTaskStatus[] = ['todo', 'in_progress', 'review', 'blocked', 'done']
    return (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {columns.map((colStatus) => {
          const meta = TASK_STATUS_META[colStatus]
          const colTasks = tasks.filter((t) => t.status === colStatus)
          return (
            <div
              key={colStatus}
              className="flex min-w-0 flex-col rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5"
            >
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <span className={`h-2 w-2 rounded-full ${meta.dot}`} />
                  <span>{meta.label}</span>
                </div>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-500 ring-1 ring-slate-200/80">
                  {colTasks.length}
                </span>
              </div>
              <div className="space-y-2">
                {colTasks.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-white/60 py-6 text-center text-[11px] text-slate-400">
                    暂无任务
                  </div>
                ) : (
                  colTasks.map((task) => {
                    const prio = PRIORITY_LABEL[task.priority] || PRIORITY_LABEL.normal
                    const deps = (task.depends_on_ids || [])
                      .map((depId) => taskMap.get(depId)?.title || `#${depId}`)
                      .slice(0, 2)
                    return (
                      <div
                        key={task.id}
                        className="rounded-xl border border-slate-200/90 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#2F567E]/40"
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <button
                            type="button"
                            onClick={() => onEditTask(task)}
                            className="flex min-w-0 items-start gap-1.5 text-left text-xs font-semibold text-slate-900 hover:text-[#2F567E]"
                          >
                            {task.is_milestone && (
                              <Diamond className="mt-0.5 h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-600" />
                            )}
                            <span className="line-clamp-2 break-words">{task.title}</span>
                          </button>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${prio.cls}`}
                          >
                            {prio.label}
                          </span>
                        </div>
                        <div className="mt-2">
                          <OpsProgressBar percent={task.progress_pct} size="xs" />
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-slate-500">
                          <span>
                            {task.assignee_name ? formatUserDisplayName(task.assignee_name) : '未指派'}
                          </span>
                          <span className="tabular-nums">权重 {task.weight}</span>
                        </div>
                        {task.due_date && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
                            <Calendar className="h-3 w-3" />
                            截止 {formatDateShort(task.due_date)}
                          </div>
                        )}
                        {deps.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px] text-indigo-600">
                            <Link2 className="h-3 w-3 shrink-0" />
                            <span className="truncate">依赖：{deps.join('、')}</span>
                          </div>
                        )}
                        {canWrite && !readOnly && (
                          <div className="mt-2.5 flex items-center justify-between gap-1 border-t border-slate-100 pt-2">
                            <select
                              aria-label="切换任务状态"
                              value={task.status}
                              onChange={(e) =>
                                onQuickStatus(task, e.target.value as ErpProjectTaskStatus)
                              }
                              className="h-7 rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[11px] text-slate-700 outline-none focus:border-[#2F567E]"
                            >
                              {Object.entries(TASK_STATUS_META).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => onEditTask(task)}
                              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-[#2F567E]"
                            >
                              <Edit3 className="h-3 w-3" />
                              编辑
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  // ---- Light Gantt Timeline View ----
  if (viewMode === 'gantt') {
    const datedMs: number[] = []
    for (const t of tasks) {
      const s = parseDayMs(t.start_date)
      const e = parseDayMs(t.due_date)
      if (s !== null) datedMs.push(s)
      if (e !== null) datedMs.push(e)
    }
    const dayMs = 24 * 60 * 60 * 1000
    const nowDay = Math.floor(Date.now() / dayMs) * dayMs
    const minMs = datedMs.length > 0 ? Math.min(...datedMs) - dayMs * 2 : nowDay - dayMs * 7
    const maxMs = Math.max(
      datedMs.length > 0 ? Math.max(...datedMs) + dayMs * 3 : nowDay + dayMs * 21,
      minMs + dayMs * 14,
    )
    const spanMs = Math.max(dayMs, maxMs - minMs)

    const ticks: Array<{ pct: number; label: string }> = []
    const tickCount = 6
    for (let i = 0; i <= tickCount; i += 1) {
      const tMs = minMs + (spanMs * i) / tickCount
      const d = new Date(tMs)
      ticks.push({
        pct: (i / tickCount) * 100,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
      })
    }
    const todayPct = ((nowDay - minMs) / spanMs) * 100

    return (
      <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
        <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-slate-800">轻甘特时间轴（WBS 排期与里程碑）</span>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#2F567E]" /> 进行/计划任务
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" /> 已完成
              </span>
              <span className="inline-flex items-center gap-1">
                <Diamond className="h-3 w-3 fill-amber-400 text-amber-600" /> 里程碑
              </span>
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[680px]">
            {/* Timeline scale header */}
            <div className="grid grid-cols-[230px_1fr] border-b border-slate-200/80 bg-slate-50/40 text-[11px] text-slate-500">
              <div className="border-r border-slate-200/70 px-3 py-2 font-semibold text-slate-700">
                任务 / 里程碑
              </div>
              <div className="relative h-8 px-3">
                {ticks.map((tick, idx) => (
                  <span
                    key={idx}
                    style={{ left: `${tick.pct}%` }}
                    className="absolute top-2 -translate-x-1/2 font-mono text-[10px] tabular-nums"
                  >
                    {tick.label}
                  </span>
                ))}
              </div>
            </div>

            {treeRows.map(({ task, depth }) => {
              const sMs = parseDayMs(task.start_date) ?? parseDayMs(task.due_date)
              const eMs = parseDayMs(task.due_date) ?? sMs
              const hasDates = sMs !== null && eMs !== null
              const startPct = hasDates ? Math.max(0, Math.min(98, ((sMs - minMs) / spanMs) * 100)) : 0
              const endPct = hasDates
                ? Math.max(startPct + 2.5, Math.min(100, ((Math.max(eMs, sMs) + dayMs - minMs) / spanMs) * 100))
                : 0
              const widthPct = Math.max(2.5, endPct - startPct)
              const depNames = (task.depends_on_ids || []).map((id) => taskMap.get(id)?.title || `#${id}`)

              return (
                <div
                  key={task.id}
                  className="grid grid-cols-[230px_1fr] items-center border-b border-slate-100 text-xs hover:bg-slate-50/60"
                >
                  <button
                    type="button"
                    onClick={() => onEditTask(task)}
                    style={{ paddingLeft: `${12 + depth * 16}px` }}
                    className="flex min-w-0 items-center gap-1.5 border-r border-slate-200/70 py-2.5 pr-2 text-left hover:text-[#2F567E]"
                  >
                    {task.is_milestone ? (
                      <Diamond className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-600" />
                    ) : task.is_group ? (
                      <FolderTree className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                    ) : (
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          (TASK_STATUS_META[task.status] || TASK_STATUS_META.todo).dot
                        }`}
                      />
                    )}
                    <span className="truncate font-medium text-slate-800">{task.title}</span>
                  </button>

                  <div className="relative h-10 px-3">
                    {todayPct >= 0 && todayPct <= 100 && (
                      <div
                        style={{ left: `${todayPct}%` }}
                        title="今日"
                        className="pointer-events-none absolute bottom-0 top-0 w-px bg-rose-400/60"
                      />
                    )}
                    {hasDates ? (
                      task.is_milestone ? (
                        <button
                          type="button"
                          onClick={() => onEditTask(task)}
                          style={{ left: `${startPct}%` }}
                          title={`${task.title} · 里程碑 (${formatDateShort(task.due_date || task.start_date)})${
                            depNames.length ? ` · 前置依赖：${depNames.join('、')}` : ''
                          }`}
                          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 shadow-2xs"
                        >
                          <Diamond className="h-3 w-3 fill-amber-400 text-amber-600" />
                          <span>{formatDateShort(task.due_date || task.start_date)}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onEditTask(task)}
                          style={{ left: `${startPct}%`, width: `${widthPct}%` }}
                          title={`${task.title} (${formatDateShort(task.start_date)} ~ ${formatDateShort(
                            task.due_date,
                          )}) · 进度 ${Math.round(task.progress_pct)}%${
                            depNames.length ? ` · 前置依赖：${depNames.join('、')}` : ''
                          }`}
                          className={`absolute top-2 h-6 overflow-hidden rounded-md border text-left shadow-2xs transition hover:brightness-95 ${
                            task.status === 'done'
                              ? 'border-emerald-300 bg-emerald-100/90'
                              : task.status === 'blocked'
                                ? 'border-rose-300 bg-rose-100/90'
                                : 'border-[#2F567E]/30 bg-sky-100/80'
                          }`}
                        >
                          <div
                            className={`h-full transition-all ${
                              task.status === 'done'
                                ? 'bg-emerald-500/80'
                                : task.status === 'blocked'
                                  ? 'bg-rose-500/75'
                                  : 'bg-[#2F567E]/85'
                            }`}
                            style={{ width: `${Math.max(4, Math.min(100, task.progress_pct))}%` }}
                          />
                          <span className="absolute inset-0 flex items-center justify-between px-1.5 text-[10px] font-semibold text-slate-900 mix-blend-normal">
                            <span className="truncate drop-shadow-[0_0_2px_rgba(255,255,255,0.9)]">
                              {Math.round(task.progress_pct)}%
                            </span>
                            {depNames.length > 0 && (
                              <Link2 className="h-2.5 w-2.5 shrink-0 text-slate-700" />
                            )}
                          </span>
                        </button>
                      )
                    ) : (
                      <span className="flex h-full items-center text-[11px] text-slate-400">
                        未设置计划排期（点击左侧任务补填开始/截止日期）
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  // ---- Tree / List View (Responsive Desktop Table + Mobile Cards) ----
  const isTree = viewMode === 'tree'
  const displayRows: FlatTreeRow[] = isTree
    ? treeRows
    : tasks.map((task) => ({ task, depth: 0, hasChildren: false }))

  return (
    <div className="space-y-2.5">
      {/* Desktop Table */}
      <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white md:block">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="px-3.5 py-2.5">任务 / 里程碑</th>
                <th className="px-2.5 py-2.5">状态</th>
                <th className="px-2.5 py-2.5">负责人</th>
                <th className="px-2.5 py-2.5">排期</th>
                <th className="w-36 px-2.5 py-2.5">加权进度</th>
                <th className="px-2.5 py-2.5 text-right">工时(实/预)</th>
                <th className="px-2.5 py-2.5">前置依赖</th>
                <th className="px-3 py-2.5 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayRows.map(({ task, depth, hasChildren }) => {
                const isCollapsed = collapsed.has(task.id)
                const deps = (task.depends_on_ids || []).map((depId) => ({
                  id: depId,
                  title: taskMap.get(depId)?.title || `#${depId}`,
                }))
                const statusMeta = TASK_STATUS_META[task.status] || TASK_STATUS_META.todo
                return (
                  <tr key={task.id} className="hover:bg-slate-50/60">
                    <td className="px-3.5 py-2.5">
                      <div
                        style={{ paddingLeft: isTree ? `${depth * 20}px` : undefined }}
                        className="flex items-center gap-1.5"
                      >
                        {isTree ? (
                          hasChildren ? (
                            <button
                              type="button"
                              onClick={() => toggleCollapse(task.id)}
                              aria-label={isCollapsed ? '展开子任务' : '折叠子任务'}
                              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                            >
                              {isCollapsed ? (
                                <ChevronRight className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          ) : (
                            <span className="inline-block h-5 w-5 shrink-0" />
                          )
                        ) : null}
                        {task.is_milestone && (
                          <span
                            title="里程碑节点"
                            className="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200/80"
                          >
                            <Diamond className="h-2.5 w-2.5 fill-amber-400 text-amber-600" />
                            里程碑
                          </span>
                        )}
                        {task.is_group && (
                          <GitBranch className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                        )}
                        <button
                          type="button"
                          onClick={() => onEditTask(task)}
                          className="truncate font-medium text-slate-900 hover:text-[#2F567E]"
                        >
                          {task.title}
                        </button>
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-500">
                          权重 {task.weight}
                        </span>
                      </div>
                    </td>
                    <td className="px-2.5 py-2.5">
                      {canWrite && !readOnly ? (
                        <select
                          aria-label="状态"
                          value={task.status}
                          onChange={(e) =>
                            onQuickStatus(task, e.target.value as ErpProjectTaskStatus)
                          }
                          className={`h-7 rounded-md border px-2 text-[11px] font-medium outline-none ${statusMeta.color}`}
                        >
                          {Object.entries(TASK_STATUS_META).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <DocumentStatusBadge
                          businessStatus={task.status}
                          customLabel={statusMeta.label}
                        />
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 text-slate-600">
                      {task.assignee_name ? formatUserDisplayName(task.assignee_name) : '-'}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-[11px] tabular-nums text-slate-500">
                      {task.start_date || task.due_date
                        ? `${formatDateShort(task.start_date)} ~ ${formatDateShort(task.due_date)}`
                        : '-'}
                    </td>
                    <td className="px-2.5 py-2.5">
                      <OpsProgressBar percent={task.progress_pct} size="xs" />
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-mono tabular-nums text-slate-600">
                      {task.actual_hours.toFixed(1)} / {task.estimated_hours.toFixed(1)}h
                    </td>
                    <td className="max-w-[160px] px-2.5 py-2.5">
                      {deps.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {deps.slice(0, 2).map((d) => (
                            <span
                              key={d.id}
                              className="inline-flex max-w-[130px] items-center gap-0.5 truncate rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
                            >
                              <Link2 className="h-2.5 w-2.5 shrink-0" />
                              <span className="truncate">{d.title}</span>
                            </span>
                          ))}
                          {deps.length > 2 && (
                            <span className="text-[10px] text-slate-400">+{deps.length - 2}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        {canWrite && !readOnly && (
                          <>
                            <button
                              type="button"
                              title="新增子任务"
                              onClick={() => onCreateTask(task.id)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="编辑任务"
                              onClick={() => onEditTask(task)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                        {canDelete && !readOnly && (
                          <button
                            type="button"
                            title="删除任务"
                            onClick={() => onDeleteTask(task)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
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
      </div>

      {/* Mobile Cards (390px zero horizontal overflow) */}
      <div className="space-y-2 md:hidden">
        {displayRows.map(({ task, depth }) => {
          const statusMeta = TASK_STATUS_META[task.status] || TASK_STATUS_META.todo
          return (
            <div
              key={task.id}
              style={{ marginLeft: isTree ? `${Math.min(depth, 3) * 12}px` : undefined }}
              className="rounded-xl border border-slate-200/80 bg-white p-3 shadow-2xs"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onEditTask(task)}
                  className="flex min-w-0 items-center gap-1.5 text-left text-sm font-semibold text-slate-900"
                >
                  {task.is_milestone && (
                    <Diamond className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-600" />
                  )}
                  <span className="truncate">{task.title}</span>
                </button>
                <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${statusMeta.color}`}>
                  {statusMeta.label}
                </span>
              </div>
              <div className="mt-2">
                <OpsProgressBar percent={task.progress_pct} size="xs" />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>负责人：{task.assignee_name ? formatUserDisplayName(task.assignee_name) : '未指派'}</span>
                <span className="tabular-nums">
                  工时 {task.actual_hours.toFixed(1)}/{task.estimated_hours.toFixed(1)}h · 权重 {task.weight}
                </span>
              </div>
              {task.due_date && (
                <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                  排期：{formatDateShort(task.start_date)} ~ {formatDateShort(task.due_date)}
                </div>
              )}
              {(canWrite || canDelete) && !readOnly && (
                <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-slate-100 pt-2">
                  {canWrite && (
                    <>
                      <button
                        type="button"
                        onClick={() => onCreateTask(task.id)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600"
                      >
                        + 子任务
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditTask(task)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#2F567E]"
                      >
                        编辑
                      </button>
                    </>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => onDeleteTask(task)}
                      className="rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-600"
                    >
                      删除
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default ProjectWbsViews
