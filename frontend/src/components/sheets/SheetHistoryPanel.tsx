'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Clock3,
  Eye,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCcw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react'
import api from '@/lib/api'
import { InlineOperationPreview } from '@/components/audit/OperationLogDetails'
import { useBodyClass, useHistoryLayer } from '@/hooks/useMobileGestures'
import type { OperationLog, PageData, SheetVersion, SheetVersionDiff } from '@/types'

interface Props {
  sheetId: number
  sheetName: string
  canManage: boolean
  onClose: () => void
  onBeforeMutation: () => Promise<void>
  onRestored: () => Promise<void> | void
}

type HistoryTab = 'versions' | 'audit'
type DiffKindFilter = 'all' | 'modified' | 'added' | 'removed'

const PAGE_SIZE = 30

const SOURCE_LABELS: Record<string, string> = {
  web: '手工编辑',
  ai: 'AI 助手',
  import: 'Excel 导入',
  sync: '任务同步',
  restore: '版本恢复',
  checkpoint: '手动检查点',
  baseline: '初始状态',
  automation: '自动化',
  system: '系统操作',
}

const SOURCE_BADGE_STYLES: Record<string, string> = {
  web: 'bg-slate-100 text-slate-600',
  ai: 'bg-violet-50 text-violet-700 border border-violet-200/70',
  import: 'bg-sky-50 text-sky-700 border border-sky-200/70',
  sync: 'bg-sky-50 text-sky-700 border border-sky-200/70',
  restore: 'bg-amber-50 text-amber-700 border border-amber-200/70',
  checkpoint: 'bg-[#2F567E]/10 text-[#2F567E] border border-[#2F567E]/20',
  baseline: 'bg-slate-100 text-slate-500',
  automation: 'bg-emerald-50 text-emerald-700 border border-emerald-200/70',
  system: 'bg-slate-100 text-slate-500',
}

const SOURCE_FILTERS = [
  { key: '', label: '全部来源' },
  { key: 'web', label: '手工编辑' },
  { key: 'ai', label: 'AI 助手' },
  { key: 'import', label: 'Excel 导入' },
  { key: 'checkpoint', label: '检查点' },
  { key: 'restore', label: '版本恢复' },
]

const ACTION_LABELS: Record<string, string> = {
  'workbook.create': '创建工作簿',
  'workbook.duplicate': '复制工作簿',
  'workbook.update': '更新工作簿',
  'workbook.delete': '删除工作簿',
  'workbook.state.update': '更新工作簿状态',
  'workbook.assign': '发放工作簿',
  'sheet.create': '创建工作表',
  'sheet.duplicate': '复制工作表',
  'sheet.delete': '删除工作表',
  'sheet.update': '编辑工作表数据',
  'sheet.rename': '重命名工作表',
  'sheet.column.insert': '新增列',
  'sheet.column.format': '设置列格式',
  'sheet.range.format': '设置区域格式',
  'sheet.state.update': '更新工作表状态',
  'sheet.sync': '同步工作表',
  'sheet.version.checkpoint': '保存检查点',
  'sheet.version.restore': '恢复历史版本',
  'sheet.snapshot.invalidate': '刷新缓存',
  'cell.update': '修改单元格',
  'row.insert': '插入行',
  'row.delete': '删除行',
  'protection.update': '更新保护规则',
  'protection.batch_update': '批量更新保护规则',
}

function formatHistoryTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

function formatRelativeTime(value: string) {
  const ts = new Date(value).getTime()
  if (Number.isNaN(ts)) return value
  const diffSec = Math.floor((Date.now() - ts) / 1000)
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`
  return new Date(ts).toLocaleDateString('zh-CN')
}

function displayValue(value: unknown) {
  if (value === undefined || value === null) return '（空）'
  if (typeof value === 'string') return value || '（空）'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    const encoded = JSON.stringify(value)
    return encoded.length > 100 ? `${encoded.slice(0, 97)}...` : encoded
  } catch {
    return String(value)
  }
}

function VersionDiffView({ diff }: { diff: SheetVersionDiff }) {
  const [cellSearch, setCellSearch] = useState('')
  const [kindFilter, setKindFilter] = useState<DiffKindFilter>('all')
  const [visibleCount, setVisibleCount] = useState(30)

  const fieldLabels: Record<string, string> = {
    name: '工作表名称',
    sort_order: '排序位置',
    columns: '列结构',
    frozen: '冻结区域',
    config: '格式与保护配置',
  }

  const kindCounts = useMemo(() => {
    let added = 0
    let modified = 0
    let removed = 0
    for (const c of diff.cell_changes) {
      if (c.kind === 'added') added++
      else if (c.kind === 'removed') removed++
      else modified++
    }
    return { added, modified, removed }
  }, [diff.cell_changes])

  const filteredChanges = useMemo(() => {
    const kw = cellSearch.trim().toLowerCase()
    return diff.cell_changes.filter((change) => {
      if (kindFilter !== 'all' && change.kind !== kindFilter) return false
      if (!kw) return true
      const coord = `${change.column}${change.row + 2}`.toLowerCase()
      const colLabel = (change.column_label || diff.column_labels?.[change.column] || '').toLowerCase()
      return (
        coord.includes(kw) ||
        colLabel.includes(kw) ||
        displayValue(change.old_value).toLowerCase().includes(kw) ||
        displayValue(change.new_value).toLowerCase().includes(kw)
      )
    })
  }, [cellSearch, diff.cell_changes, diff.column_labels, kindFilter])

  return (
    <div className="space-y-3 border-t border-slate-200 bg-slate-50/80 px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-600">
          与当前工作表对比（左：V{diff.version.version_number} 历史值 → 右：当前工作表值）
        </span>
        {diff.cell_changes_limited && (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
            仅展示前 500 处差异
          </span>
        )}
      </div>

      <div className="grid grid-cols-4 gap-2">
        {[
          { label: '变更单元格', value: diff.changed_cells, tone: 'text-[#2F567E]' },
          { label: '新增行', value: diff.added_rows, tone: 'text-emerald-700' },
          { label: '修改行', value: diff.modified_rows, tone: 'text-amber-700' },
          { label: '删除行', value: diff.removed_rows, tone: 'text-rose-700' },
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-lg border border-slate-200/80 bg-white px-2 py-2 text-center"
          >
            <div className={`font-mono text-sm font-bold ${metric.tone}`}>{metric.value}</div>
            <div className="mt-0.5 text-[10px] text-slate-400">{metric.label}</div>
          </div>
        ))}
      </div>

      {diff.field_changes.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-600">工作表结构与配置变化</div>
          <div className="flex flex-wrap gap-1.5">
            {diff.field_changes.map((change) => (
              <span
                key={change.field}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
              >
                {fieldLabels[change.field] || change.field}
              </span>
            ))}
          </div>
        </div>
      )}

      {diff.cell_changes.length > 0 && (
        <div className="space-y-2">
          {/* Diff search + kind chips */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex h-9 min-w-[180px] flex-1 items-center rounded-lg border border-slate-200 bg-white focus-within:border-[#2F567E] sm:h-8">
              <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                value={cellSearch}
                onChange={(e) => {
                  setCellSearch(e.target.value)
                  setVisibleCount(30)
                }}
                placeholder="搜索单元格坐标、列名或值..."
                className="h-full min-w-0 flex-1 bg-transparent px-2 text-base text-slate-700 outline-none placeholder:text-slate-400 sm:text-xs"
              />
              {cellSearch && (
                <button
                  type="button"
                  onClick={() => setCellSearch('')}
                  className="mr-1.5 text-slate-400 hover:text-slate-600"
                  aria-label="清空差异搜索"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex max-w-full items-center overflow-x-auto rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
              {(
                [
                  ['all', `全部 ${diff.cell_changes.length}`],
                  ['modified', `修改 ${kindCounts.modified}`],
                  ['added', `新增 ${kindCounts.added}`],
                  ['removed', `删除 ${kindCounts.removed}`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setKindFilter(k)
                    setVisibleCount(30)
                  }}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 font-medium transition ${
                    kindFilter === k
                      ? 'bg-[#2F567E] text-white !text-white'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-200 bg-white">
            <div className="sticky top-0 z-10 hidden grid-cols-[108px_46px_1fr_1fr] gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-500 sm:grid">
              <span>位置 / 列名</span>
              <span>类型</span>
              <span>V{diff.version.version_number} 原值</span>
              <span>当前工作表值</span>
            </div>
            {filteredChanges.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-slate-400">
                没有符合筛选条件的变更记录
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredChanges.slice(0, visibleCount).map((change, index) => {
                  const colLabel =
                    change.column_label || diff.column_labels?.[change.column] || ''
                  const kindBadge =
                    change.kind === 'added'
                      ? { label: '新增', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/70' }
                      : change.kind === 'removed'
                        ? { label: '删除', cls: 'bg-rose-50 text-rose-700 border-rose-200/70' }
                        : { label: '修改', cls: 'bg-amber-50 text-amber-700 border-amber-200/70' }
                  return (
                    <div
                      key={`${change.row}-${change.column}-${index}`}
                      className="flex flex-col gap-2 px-3 py-2.5 text-xs hover:bg-slate-50/50 sm:grid sm:grid-cols-[108px_46px_1fr_1fr] sm:items-start sm:gap-2 sm:py-2"
                    >
                      <div className="flex items-center justify-between gap-2 sm:contents">
                        <div className="flex min-w-0 items-center gap-1.5 sm:block">
                          <span className="inline-block shrink-0 rounded bg-[#2F567E]/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#2F567E]">
                            {change.column}
                            {change.row + 2}
                          </span>
                          {colLabel && colLabel !== change.column && (
                            <div className="truncate text-[11px] text-slate-500 sm:mt-0.5" title={colLabel}>
                              {colLabel}
                            </div>
                          )}
                        </div>
                        <span
                          className={`inline-flex w-fit shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${kindBadge.cls}`}
                        >
                          {kindBadge.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:contents">
                        <div className="min-w-0">
                          <div className="mb-0.5 text-[10px] font-medium text-slate-400 sm:hidden">
                            V{diff.version.version_number} 原值
                          </div>
                          {change.kind === 'added' ? (
                            <span className="text-slate-300">—</span>
                          ) : (
                            <span className="inline-block max-w-full break-all rounded bg-rose-50 px-1.5 py-0.5 text-rose-700 line-through decoration-rose-300">
                              {displayValue(change.old_value)}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="mb-0.5 text-[10px] font-medium text-slate-400 sm:hidden">
                            当前工作表值
                          </div>
                          {change.kind === 'removed' ? (
                            <span className="text-slate-300">—</span>
                          ) : (
                            <span className="inline-block max-w-full break-all rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                              {displayValue(change.new_value)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {filteredChanges.length > visibleCount && (
              <div className="border-t border-slate-100 bg-slate-50/80 p-2 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 50)}
                  className="text-xs font-medium text-[#2F567E] hover:underline"
                >
                  展开更多 {Math.min(50, filteredChanges.length - visibleCount)} 项（剩余 {filteredChanges.length - visibleCount} 项）
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {diff.changed_cells === 0 && diff.field_changes.length === 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-700">
          <Check className="h-4 w-4 shrink-0" />
          此版本与当前工作表内容完全一致。
        </div>
      )}
    </div>
  )
}

function HistorySkeleton() {
  return (
    <div className="divide-y divide-slate-100">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-start gap-3 px-4 py-3.5">
          <div className="h-9 w-9 shrink-0 animate-pulse rounded-lg bg-slate-100" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-36 animate-pulse rounded bg-slate-100" />
            <div className="h-3 w-64 max-w-full animate-pulse rounded bg-slate-100/80" />
            <div className="h-2.5 w-40 animate-pulse rounded bg-slate-100/60" />
          </div>
        </div>
      ))}
    </div>
  )
}

export default function SheetHistoryPanel({
  sheetId,
  sheetName,
  canManage,
  onClose,
  onBeforeMutation,
  onRestored,
}: Props) {
  const [tab, setTab] = useState<HistoryTab>('versions')
  const [wide, setWide] = useState(false)
  const [versions, setVersions] = useState<SheetVersion[]>([])
  const [versionsTotal, setVersionsTotal] = useState(0)
  const [versionsPage, setVersionsPage] = useState(1)
  const [versionsLoaded, setVersionsLoaded] = useState(false)

  const [logs, setLogs] = useState<OperationLog[]>([])
  const [logsTotal, setLogsTotal] = useState(0)
  const [logsPage, setLogsPage] = useState(1)
  const [logsLoaded, setLogsLoaded] = useState(false)

  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [checkpointName, setCheckpointName] = useState('')
  const [expandedVersionId, setExpandedVersionId] = useState<number | null>(null)
  const [diff, setDiff] = useState<SheetVersionDiff | null>(null)

  const [searchKeyword, setSearchKeyword] = useState('')
  const [sourceFilter, setSourceFilter] = useState('')

  // Client-side diff cache for instant re-expand
  const diffCacheRef = useRef<Map<number, SheetVersionDiff>>(new Map())

  useHistoryLayer(true, onClose)
  useBodyClass('fab-hidden', true)

  const loadVersions = useCallback(
    async (page = 1, append = false) => {
      const response = await api.get<PageData<SheetVersion>>(
        `/sheets/${sheetId}/versions?page=${page}&size=${PAGE_SIZE}`,
      )
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || '加载版本历史失败')
      }
      const list = Array.isArray(response.data.list) ? response.data.list : []
      setVersions((prev) => (append ? [...prev, ...list] : list))
      setVersionsTotal(response.data.total || list.length)
      setVersionsPage(page)
      setVersionsLoaded(true)
    },
    [sheetId],
  )

  const loadLogs = useCallback(
    async (page = 1, append = false) => {
      const response = await api.get<PageData<OperationLog>>(
        `/sheets/${sheetId}/audit-logs?page=${page}&size=${PAGE_SIZE}`,
      )
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || '加载操作记录失败')
      }
      const list = Array.isArray(response.data.list) ? response.data.list : []
      setLogs((prev) => (append ? [...prev, ...list] : list))
      setLogsTotal(response.data.total || list.length)
      setLogsPage(page)
      setLogsLoaded(true)
    },
    [sheetId],
  )

  const reload = useCallback(
    async (force = false) => {
      const alreadyLoaded = tab === 'versions' ? versionsLoaded : logsLoaded
      if (!force && alreadyLoaded) {
        setLoading(false)
        return
      }
      setLoading(!alreadyLoaded)
      setError('')
      if (force) {
        diffCacheRef.current.clear()
      }
      try {
        await (tab === 'versions' ? loadVersions(1, false) : loadLogs(1, false))
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : '加载历史失败')
      } finally {
        setLoading(false)
      }
    },
    [loadLogs, loadVersions, logsLoaded, tab, versionsLoaded],
  )

  useEffect(() => {
    void reload(false)
  }, [reload])

  // Reset caches if sheetId changes
  useEffect(() => {
    diffCacheRef.current.clear()
    setVersionsLoaded(false)
    setLogsLoaded(false)
    setExpandedVersionId(null)
    setDiff(null)
  }, [sheetId])

  const handleLoadMore = async () => {
    if (loadingMore) return
    setLoadingMore(true)
    setError('')
    try {
      if (tab === 'versions') {
        await loadVersions(versionsPage + 1, true)
      } else {
        await loadLogs(logsPage + 1, true)
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '加载更多失败')
    } finally {
      setLoadingMore(false)
    }
  }

  const latestVersionNumber = useMemo(() => versions[0]?.version_number || 0, [versions])

  const normalizedSearch = searchKeyword.trim().toLowerCase()

  const filteredVersions = useMemo(() => {
    return versions.filter((v) => {
      if (sourceFilter && v.source !== sourceFilter) return false
      if (!normalizedSearch) return true
      return (
        `v${v.version_number}`.includes(normalizedSearch) ||
        (v.summary || '').toLowerCase().includes(normalizedSearch) ||
        (v.created_by_name || '').toLowerCase().includes(normalizedSearch) ||
        (SOURCE_LABELS[v.source] || v.source).toLowerCase().includes(normalizedSearch)
      )
    })
  }, [normalizedSearch, sourceFilter, versions])

  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      if (sourceFilter && log.source !== sourceFilter) return false
      if (!normalizedSearch) return true
      const actionLabel = ACTION_LABELS[log.action] || log.action
      const coord =
        log.column_key && typeof log.row_index === 'number'
          ? `${log.column_key}${log.row_index + 2}`
          : ''
      return (
        actionLabel.toLowerCase().includes(normalizedSearch) ||
        (log.summary || '').toLowerCase().includes(normalizedSearch) ||
        (log.username || '').toLowerCase().includes(normalizedSearch) ||
        coord.toLowerCase().includes(normalizedSearch) ||
        (SOURCE_LABELS[log.source] || log.source).toLowerCase().includes(normalizedSearch)
      )
    })
  }, [logs, normalizedSearch, sourceFilter])

  const createCheckpoint = async () => {
    if (!canManage || busy) return
    setBusy('checkpoint')
    setError('')
    try {
      await onBeforeMutation()
      const response = await api.post<SheetVersion>(`/sheets/${sheetId}/versions`, {
        summary: checkpointName.trim(),
      })
      if (response.code !== 0) throw new Error(response.message || '保存检查点失败')
      setCheckpointName('')
      diffCacheRef.current.clear()
      await loadVersions(1, false)
    } catch (checkpointError) {
      setError(checkpointError instanceof Error ? checkpointError.message : '保存检查点失败')
    } finally {
      setBusy('')
    }
  }

  const toggleDiff = async (version: SheetVersion) => {
    if (!version.can_view_details) return
    if (expandedVersionId === version.id) {
      setExpandedVersionId(null)
      setDiff(null)
      return
    }
    setExpandedVersionId(version.id)
    const cached = diffCacheRef.current.get(version.id)
    if (cached) {
      setDiff(cached)
      return
    }
    setDiff(null)
    setBusy(`diff:${version.id}`)
    setError('')
    try {
      const response = await api.get<SheetVersionDiff>(
        `/sheets/${sheetId}/versions/${version.id}/diff`,
      )
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || '加载版本差异失败')
      }
      diffCacheRef.current.set(version.id, response.data)
      setDiff(response.data)
    } catch (diffError) {
      setError(diffError instanceof Error ? diffError.message : '加载版本差异失败')
      setExpandedVersionId(null)
    } finally {
      setBusy('')
    }
  }

  const restoreVersion = async (version: SheetVersion) => {
    if (!version.can_restore || busy) return
    if (
      !window.confirm(
        `确定将「${sheetName}」恢复到 V${version.version_number} 吗？系统会先自动保存当前状态。`,
      )
    ) {
      return
    }
    setBusy(`restore:${version.id}`)
    setError('')
    try {
      await onBeforeMutation()
      const response = await api.post<SheetVersion>(
        `/sheets/${sheetId}/versions/${version.id}/restore`,
        {
          reason: `从历史面板恢复到 V${version.version_number}`,
        },
      )
      if (response.code !== 0) throw new Error(response.message || '恢复版本失败')
      diffCacheRef.current.clear()
      await onRestored()
      onClose()
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : '恢复版本失败')
    } finally {
      setBusy('')
    }
  }

  const hasActiveFilter = Boolean(normalizedSearch || sourceFilter)
  const hasMore =
    tab === 'versions' ? versions.length < versionsTotal : logs.length < logsTotal

  return (
    <div
      className="fixed inset-0 z-[140] flex justify-end bg-slate-950/25 backdrop-blur-[1px]"
      role="dialog"
      aria-label="版本与操作历史"
    >
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
        aria-label="关闭工作表历史"
      />
      <aside
        style={{ maxWidth: wide ? 'min(960px, 100vw)' : 'min(680px, 100vw)' }}
        className="relative flex h-full w-full flex-col border-l border-slate-200 bg-white shadow-2xl transition-[max-width] duration-200"
      >
        {/* Header */}
        <header className="shrink-0 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
                  <History className="h-4 w-4" />
                </div>
                版本与操作历史
              </div>
              <div className="mt-1 truncate text-xs text-slate-500">
                {sheetName} ·{' '}
                {latestVersionNumber ? `当前 V${latestVersionNumber}` : '尚未建立版本'}
                {versionsLoaded ? ` · 共 ${versionsTotal} 个版本` : ''}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setWide((prev) => !prev)}
                className="ui-tooltip hidden h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 md:inline-flex"
                title={wide ? '恢复默认宽度' : '宽屏展开对比'}
              >
                {wide ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => void reload(true)}
                disabled={loading}
                className="ui-tooltip flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
                title="刷新历史"
              >
                <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="ui-tooltip flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                title="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setTab('versions')}
              className={`h-8 rounded-md text-xs font-semibold transition ${
                tab === 'versions'
                  ? 'bg-white text-[#2F567E] shadow-2xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              版本快照与对比{versionsLoaded ? ` (${versionsTotal})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`h-8 rounded-md text-xs font-semibold transition ${
                tab === 'audit'
                  ? 'bg-white text-[#2F567E] shadow-2xs'
                  : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              编辑明细记录{logsLoaded ? ` (${logsTotal})` : ''}
            </button>
          </div>
        </header>

        {/* Checkpoint creation bar */}
        {canManage && tab === 'versions' && (
          <div className="shrink-0 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5 sm:px-5">
            <div className="flex gap-2">
              <input
                value={checkpointName}
                onChange={(event) => setCheckpointName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void createCheckpoint()
                }}
                maxLength={256}
                placeholder="输入里程碑 / 检查点备注（可选，例如：核价确认版）"
                className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-base outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/10 sm:text-xs"
              />
              <button
                type="button"
                onClick={() => void createCheckpoint()}
                disabled={Boolean(busy)}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white !text-white shadow-2xs transition hover:bg-[#264768] disabled:opacity-50"
              >
                {busy === 'checkpoint' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                保存检查点
              </button>
            </div>
          </div>
        )}

        {/* Inline search + source filters */}
        <div className="shrink-0 space-y-2 border-b border-slate-200/80 bg-white px-4 py-2.5 sm:px-5">
          <div className="flex items-center gap-2">
            <div
              className={`relative flex h-9 flex-1 items-center rounded-lg border bg-slate-50/80 transition sm:h-8 ${
                searchKeyword.trim()
                  ? 'border-[#2F567E]/60 bg-white ring-2 ring-[#2F567E]/10'
                  : 'border-slate-200 focus-within:border-[#2F567E] focus-within:bg-white'
              }`}
            >
              <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
              <input
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder={
                  tab === 'versions'
                    ? '搜索版本号、修改说明或操作人...'
                    : '搜索操作类型、摘要、单元格坐标或操作人...'
                }
                className="h-full min-w-0 flex-1 bg-transparent px-2 text-base text-slate-700 outline-none placeholder:text-slate-400 sm:text-xs"
              />
              {searchKeyword && (
                <button
                  type="button"
                  onClick={() => setSearchKeyword('')}
                  className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  aria-label="清空搜索"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {SOURCE_FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setSourceFilter(item.key)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition sm:py-0.5 ${
                  sourceFilter === item.key
                    ? 'bg-[#2F567E] text-white !text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
          {hasActiveFilter && (
            <div className="flex items-center justify-between rounded-md bg-[#2F567E]/[0.05] px-2.5 py-1.5 text-[11px] text-[#2F567E]">
              <span>
                已筛选
                {normalizedSearch ? `：「${searchKeyword.trim()}」` : ''}
                {sourceFilter ? ` · ${SOURCE_LABELS[sourceFilter] || sourceFilter}` : ''}
                {' · '}匹配{' '}
                <strong>
                  {tab === 'versions' ? filteredVersions.length : filteredLogs.length}
                </strong>{' '}
                条
              </span>
              <button
                type="button"
                onClick={() => {
                  setSearchKeyword('')
                  setSourceFilter('')
                }}
                className="inline-flex items-center gap-0.5 font-medium hover:underline"
              >
                <X className="h-3 w-3" />
                清空
              </button>
            </div>
          )}
        </div>

        {error && (
          <div className="shrink-0 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <HistorySkeleton />
          ) : tab === 'versions' ? (
            filteredVersions.length === 0 ? (
              <div className="px-4 py-14 text-center text-xs text-slate-400">
                {versions.length === 0 ? '还没有版本记录' : '没有符合筛选条件的版本记录'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200/80">
                {filteredVersions.map((version) => {
                  const isCurrent = version.version_number === latestVersionNumber
                  const isExpanded = expandedVersionId === version.id
                  const diffLoading = busy === `diff:${version.id}`
                  const isCached = diffCacheRef.current.has(version.id)
                  return (
                    <section key={version.id}>
                      <div
                        className={`px-4 py-3.5 transition sm:px-5 ${
                          isExpanded ? 'bg-[#2F567E]/[0.03]' : 'hover:bg-slate-50/60'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                              version.source === 'restore'
                                ? 'bg-amber-50 text-amber-700'
                                : version.source === 'ai'
                                  ? 'bg-violet-50 text-violet-700'
                                  : version.source === 'checkpoint'
                                    ? 'bg-[#2F567E]/10 text-[#2F567E]'
                                    : 'bg-sky-50 text-sky-700'
                            }`}
                          >
                            {version.source === 'restore' ? (
                              <RotateCcw className="h-4 w-4" />
                            ) : version.source === 'checkpoint' ? (
                              <Save className="h-4 w-4" />
                            ) : version.source === 'ai' ? (
                              <Sparkles className="h-4 w-4" />
                            ) : (
                              <Clock3 className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-sm font-bold text-slate-900">
                                  V{version.version_number}
                                </span>
                                {isCurrent && (
                                  <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/70">
                                    <Check className="h-3 w-3" />
                                    当前版本
                                  </span>
                                )}
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                                    SOURCE_BADGE_STYLES[version.source] ||
                                    'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {SOURCE_LABELS[version.source] || version.source}
                                </span>
                                {version.change_count > 1 && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                    合并 {version.change_count} 次编辑
                                  </span>
                                )}
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {version.can_view_details && (
                                  <button
                                    type="button"
                                    onClick={() => void toggleDiff(version)}
                                    disabled={Boolean(busy) && !diffLoading}
                                    className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition disabled:opacity-40 ${
                                      isExpanded
                                        ? 'border-[#2F567E] bg-[#2F567E] text-white !text-white'
                                        : 'border-slate-200 bg-white text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]'
                                    }`}
                                    title={isCached ? '已缓存，立即展开对比' : '对比此版本与当前工作表差异'}
                                  >
                                    {diffLoading ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Eye className="h-3 w-3" />
                                    )}
                                    {isExpanded ? '收起对比' : '查看差异'}
                                    <ChevronDown
                                      className={`h-3 w-3 transition ${isExpanded ? 'rotate-180' : ''}`}
                                    />
                                  </button>
                                )}
                                {version.can_restore && !isCurrent && (
                                  <button
                                    type="button"
                                    onClick={() => void restoreVersion(version)}
                                    disabled={Boolean(busy)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-100 disabled:opacity-40"
                                  >
                                    {busy === `restore:${version.id}` ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <RotateCcw className="h-3 w-3" />
                                    )}
                                    恢复
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="mt-1 text-xs leading-5 text-slate-700">
                              {version.summary || '更新工作表内容'}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                              <span className="inline-flex items-center gap-1 font-medium text-slate-500">
                                <UserRound className="h-3 w-3" />
                                {version.created_by_name || '系统'}
                              </span>
                              <span title={formatHistoryTime(version.updated_at)}>
                                {formatRelativeTime(version.updated_at)} ·{' '}
                                {formatHistoryTime(version.updated_at)}
                              </span>
                              {version.restored_from_version && (
                                <span className="text-amber-600">
                                  恢复自 V{version.restored_from_version}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                      {isExpanded && diff && diff.version.id === version.id && (
                        <VersionDiffView diff={diff} />
                      )}
                    </section>
                  )
                })}
              </div>
            )
          ) : filteredLogs.length === 0 ? (
            <div className="px-4 py-14 text-center text-xs text-slate-400">
              {logs.length === 0 ? '还没有操作记录' : '没有符合筛选条件的操作记录'}
            </div>
          ) : (
            <div className="divide-y divide-slate-200/80">
              {filteredLogs.map((log) => (
                <div key={log.id} className="px-4 py-3.5 transition hover:bg-slate-50/40 sm:px-5">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                      <ShieldCheck className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900">
                          {ACTION_LABELS[log.action] || log.action}
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                            SOURCE_BADGE_STYLES[log.source] || 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {SOURCE_LABELS[log.source] || log.source}
                        </span>
                        {log.column_key && typeof log.row_index === 'number' && (
                          <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#2F567E]">
                            {log.column_key}
                            {log.row_index + 2}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs leading-5 text-slate-600">
                        {log.summary || '工作表发生变更'}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1 font-medium text-slate-500">
                          <UserRound className="h-3 w-3" />
                          {log.username || '系统'}
                        </span>
                        <span title={formatHistoryTime(log.created_at)}>
                          {formatRelativeTime(log.created_at)} · {formatHistoryTime(log.created_at)}
                        </span>
                      </div>
                      {/* Direct inline edited-content diff preview */}
                      <InlineOperationPreview log={log} previewLimit={4} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Incremental Load More */}
          {!loading && hasMore && (
            <div className="border-t border-slate-100 bg-slate-50/70 p-3 text-center">
              <button
                type="button"
                onClick={() => void handleLoadMore()}
                disabled={loadingMore}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                加载更多历史记录（已加载{' '}
                {tab === 'versions'
                  ? `${versions.length} / ${versionsTotal}`
                  : `${logs.length} / ${logsTotal}`}
                ）
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
