'use client'

import { useMemo, useState } from 'react'
import { ArrowRight, ChevronDown, Search, X } from 'lucide-react'
import type { OperationLog } from '@/types'

export interface AuditCellChange {
  row: number
  column: string
  column_label?: string
  old_value?: unknown
  new_value?: unknown
  kind?: string
}

interface FieldChange {
  field: string
  old_value?: unknown
  new_value?: unknown
}

const FIELD_LABELS: Record<string, string> = {
  name: '工作表名称',
  sort_order: '排序位置',
  columns: '列结构',
  frozen: '冻结区域',
  config: '格式与保护配置',
}

const META_LABELS: Record<string, string> = {
  workbook_id: '工作簿 ID',
  workbook_name: '工作簿',
  sheet_name: '工作表',
  source_sheet_id: '来源工作表 ID',
  source_workbook_id: '来源工作簿 ID',
  source_workbook_name: '来源工作簿',
  folder_id: '文件夹 ID',
  recipient_user_id: '接收人 ID',
  assigned_by: '分配人 ID',
  assigned_at: '分配时间',
  state_action: '状态操作',
  version_id: '版本 ID',
  version_number: '版本号',
  restored_from_id: '来源版本 ID',
  restored_from_version: '来源版本号',
  before_checksum: '变更前校验',
  after_checksum: '变更后校验',
  duration_ms: '处理耗时',
  changed_cells: '变更单元格',
  added_rows: '新增行',
  removed_rows: '删除行',
  modified_rows: '修改行',
  cell_changes: '单元格变化',
  cell_changes_limited: '变化已截断',
  field_changes: '结构变化',
}

const STAT_KEYS: Array<{ key: string; label: string; tone: string }> = [
  { key: 'changed_cells', label: '变更单元格', tone: 'text-[#2F567E] bg-[#2F567E]/5 border-[#2F567E]/15' },
  { key: 'added_rows', label: '新增行', tone: 'text-emerald-700 bg-emerald-50 border-emerald-200/70' },
  { key: 'removed_rows', label: '删除行', tone: 'text-rose-700 bg-rose-50 border-rose-200/70' },
  { key: 'modified_rows', label: '修改行', tone: 'text-amber-700 bg-amber-50 border-amber-200/70' },
]

const SECTION_KEYS = new Set([
  ...STAT_KEYS.map((item) => item.key),
  'cell_changes',
  'cell_changes_limited',
  'field_changes',
])

const CHECKSUM_KEYS = new Set(['before_checksum', 'after_checksum'])
const VERSION_KEYS = new Set(['version_number', 'restored_from_version'])
const ID_KEYS = new Set([
  'workbook_id',
  'source_sheet_id',
  'source_workbook_id',
  'folder_id',
  'recipient_user_id',
  'assigned_by',
  'version_id',
  'restored_from_id',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCellChange(value: unknown): value is AuditCellChange {
  return isRecord(value) && typeof value.row === 'number' && typeof value.column === 'string'
}

function isFieldChange(value: unknown): value is FieldChange {
  return isRecord(value) && typeof value.field === 'string'
}

export function extractOperationCellChanges(log: OperationLog): AuditCellChange[] {
  if (!isRecord(log.metadata) || !Array.isArray(log.metadata.cell_changes)) return []
  return log.metadata.cell_changes.filter(isCellChange)
}

export function displayAuditValue(value: unknown): string {
  if (value === undefined || value === null) return '（空）'
  if (typeof value === 'string') return value || '（空）'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    const encoded = JSON.stringify(value)
    if (!encoded) return String(value)
    return encoded.length > 120 ? `${encoded.slice(0, 117)}...` : encoded
  } catch {
    return String(value)
  }
}

function formatMetaValue(key: string, value: unknown): { text: string; title?: string; mono?: boolean } {
  if (key === 'duration_ms' && typeof value === 'number') {
    return { text: value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${value} ms` }
  }
  if (key === 'cell_changes_limited') {
    return { text: value ? '是（仅保留前 100 条）' : '否' }
  }
  if (VERSION_KEYS.has(key) && typeof value === 'number') {
    return { text: `V${value}` }
  }
  if (ID_KEYS.has(key) && typeof value === 'number') {
    return { text: `#${value}`, mono: true }
  }
  if (CHECKSUM_KEYS.has(key) && typeof value === 'string') {
    return { text: value.slice(0, 12), title: value, mono: true }
  }
  if (key === 'assigned_at' && typeof value === 'string') {
    const date = new Date(value)
    return { text: Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false }) }
  }
  return { text: displayAuditValue(value), mono: isRecord(value) || Array.isArray(value) }
}

export function hasOperationDetails(log: OperationLog): boolean {
  if (log.old_value !== undefined || log.new_value !== undefined) return true
  if (!isRecord(log.metadata)) return false
  return Object.keys(log.metadata).length > 0
}

function kindMeta(kind?: string) {
  if (kind === 'added') {
    return { label: '新增', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/80' }
  }
  if (kind === 'removed') {
    return { label: '删除', badge: 'bg-rose-50 text-rose-700 border-rose-200/80' }
  }
  return { label: '修改', badge: 'bg-amber-50 text-amber-700 border-amber-200/80' }
}

function ValueChange({ label, before, after }: { label: string; before: unknown; after: unknown }) {
  return (
    <div className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-2">
      <div className="text-[10px] font-semibold tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="max-w-full break-all rounded bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700 line-through decoration-rose-300">
          {displayAuditValue(before)}
        </span>
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
        <span className="max-w-full break-all rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">
          {displayAuditValue(after)}
        </span>
      </div>
    </div>
  )
}

/**
 * InlineOperationPreview renders the actual edited cell/field diffs directly on
 * an audit log row so users immediately see what was modified without digging
 * into collapsed JSON accordions.
 */
export function InlineOperationPreview({
  log,
  previewLimit = 4,
}: {
  log: OperationLog
  previewLimit?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const metadata = isRecord(log.metadata) ? log.metadata : {}
  const cellChanges = useMemo(() => extractOperationCellChanges(log), [log])
  const fieldChanges = useMemo(
    () => (Array.isArray(metadata.field_changes) ? metadata.field_changes.filter(isFieldChange) : []),
    [metadata.field_changes],
  )
  const totalChangedCells =
    typeof metadata.changed_cells === 'number' && metadata.changed_cells > 0
      ? metadata.changed_cells
      : cellChanges.length
  const hasTopLevel = log.old_value !== undefined || log.new_value !== undefined
  const hasMoreDetails = hasOperationDetails(log)

  if (!hasMoreDetails) return null

  const previewCells = cellChanges.slice(0, previewLimit)
  const hiddenCount = Math.max(0, cellChanges.length - previewCells.length)

  return (
    <div className="mt-2.5 space-y-2">
      {/* Direct inline preview of edits */}
      {!expanded && previewCells.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-slate-200/80 bg-slate-50/60">
          <div className="divide-y divide-slate-100 bg-white">
            {previewCells.map((change, index) => {
              const meta = kindMeta(change.kind)
              const coord = `${change.column}${change.row + 2}`
              return (
                <div
                  key={`${change.row}-${change.column}-${index}`}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5 text-xs"
                >
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#2F567E]">
                      {coord}
                    </span>
                    {change.column_label && change.column_label !== change.column && (
                      <span className="max-w-[110px] truncate text-[11px] font-medium text-slate-600" title={change.column_label}>
                        {change.column_label}
                      </span>
                    )}
                  </span>
                  <span className={`shrink-0 rounded border px-1 py-0.2 text-[10px] font-medium ${meta.badge}`}>
                    {meta.label}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    {change.kind !== 'added' && (
                      <span
                        className="max-w-[220px] truncate rounded bg-rose-50 px-1.5 py-0.5 text-rose-700 line-through decoration-rose-300"
                        title={displayAuditValue(change.old_value)}
                      >
                        {displayAuditValue(change.old_value)}
                      </span>
                    )}
                    {change.kind !== 'added' && change.kind !== 'removed' && (
                      <ArrowRight className="h-3 w-3 shrink-0 text-slate-300" />
                    )}
                    {change.kind !== 'removed' && (
                      <span
                        className="max-w-[240px] truncate rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700"
                        title={displayAuditValue(change.new_value)}
                      >
                        {displayAuditValue(change.new_value)}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          {(hiddenCount > 0 || totalChangedCells > previewCells.length) && (
            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/80 px-2.5 py-1 text-[11px] text-slate-500">
              <span>
                共修改 <strong className="text-slate-700">{totalChangedCells}</strong> 个单元格
                {hiddenCount > 0 ? `（还有 ${hiddenCount} 项未展开）` : ''}
              </span>
              <button
                type="button"
                onClick={() => setExpanded(true)}
                className="font-medium text-[#2F567E] hover:underline"
              >
                展开全部对比
              </button>
            </div>
          )}
        </div>
      )}

      {!expanded && previewCells.length === 0 && hasTopLevel && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/60 px-2.5 py-1.5 text-xs">
          <span className="text-[11px] font-medium text-slate-400">变更内容：</span>
          <span className="max-w-[220px] truncate rounded bg-rose-50 px-1.5 py-0.5 text-rose-700 line-through decoration-rose-300" title={displayAuditValue(log.old_value)}>
            {displayAuditValue(log.old_value)}
          </span>
          <ArrowRight className="h-3 w-3 shrink-0 text-slate-300" />
          <span className="max-w-[240px] truncate rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700" title={displayAuditValue(log.new_value)}>
            {displayAuditValue(log.new_value)}
          </span>
        </div>
      )}

      {!expanded && previewCells.length === 0 && !hasTopLevel && fieldChanges.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[11px] text-slate-400">结构变更：</span>
          {fieldChanges.slice(0, 4).map((change, idx) => (
            <span key={`${change.field}-${idx}`} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              {FIELD_LABELS[change.field] || change.field}
            </span>
          ))}
        </div>
      )}

      {/* Expand/Collapse full structured detail */}
      <div>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#2F567E]"
        >
          <ChevronDown className={`h-3.5 w-3.5 transition ${expanded ? 'rotate-180' : ''}`} />
          {expanded ? '收起完整详情' : '查看完整结构化详情'}
        </button>
        {expanded && (
          <div className="mt-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
            <OperationLogDetails log={log} maxCellRows={200} />
          </div>
        )}
      </div>
    </div>
  )
}

export default function OperationLogDetails({
  log,
  className = '',
  maxCellRows = 100,
}: {
  log: OperationLog
  className?: string
  maxCellRows?: number
}) {
  const [cellSearch, setCellSearch] = useState('')
  const [kindFilter, setKindFilter] = useState<'all' | 'modified' | 'added' | 'removed'>('all')
  const [visibleLimit, setVisibleLimit] = useState(30)

  const metadata = isRecord(log.metadata) ? log.metadata : {}
  const cellChanges = useMemo(() => extractOperationCellChanges(log), [log])
  const fieldChanges = useMemo(
    () => (Array.isArray(metadata.field_changes) ? metadata.field_changes.filter(isFieldChange) : []),
    [metadata.field_changes],
  )
  const stats = STAT_KEYS.map((item) => ({ ...item, value: metadata[item.key] })).filter(
    (item) => typeof item.value === 'number' && item.value > 0,
  )
  const entries = Object.entries(metadata).filter(([key]) => !SECTION_KEYS.has(key))
  const hasTopLevel = log.old_value !== undefined || log.new_value !== undefined
  const isEmpty = !hasTopLevel && stats.length === 0 && fieldChanges.length === 0 && cellChanges.length === 0 && entries.length === 0

  const filteredCells = useMemo(() => {
    const kw = cellSearch.trim().toLowerCase()
    return cellChanges.slice(0, maxCellRows).filter((change) => {
      if (kindFilter !== 'all') {
        const k = change.kind || 'modified'
        if (k !== kindFilter) return false
      }
      if (!kw) return true
      const coord = `${change.column}${change.row + 2}`.toLowerCase()
      return (
        coord.includes(kw) ||
        (change.column_label || '').toLowerCase().includes(kw) ||
        displayAuditValue(change.old_value).toLowerCase().includes(kw) ||
        displayAuditValue(change.new_value).toLowerCase().includes(kw)
      )
    })
  }, [cellChanges, cellSearch, kindFilter, maxCellRows])

  if (isEmpty) {
    return (
      <div className={`rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-400 ${className}`}>
        该操作没有可展示的结构化详情
      </div>
    )
  }

  return (
    <div className={`space-y-3 ${className}`}>
      {hasTopLevel && (
        <ValueChange label="值变更" before={log.old_value} after={log.new_value} />
      )}

      {stats.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map((item) => (
            <div key={item.key} className={`rounded-lg border px-2 py-2 text-center ${item.tone}`}>
              <div className="font-mono text-sm font-bold">{String(item.value)}</div>
              <div className="mt-0.5 text-[10px] opacity-80">{item.label}</div>
            </div>
          ))}
        </div>
      )}

      {fieldChanges.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-600">结构变化</div>
          <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200 bg-white">
            {fieldChanges.map((change, index) => (
              <div key={`${change.field}-${index}`} className="px-2.5 py-2">
                <div className="text-xs font-medium text-slate-700">{FIELD_LABELS[change.field] || change.field}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="max-w-[45%] truncate rounded bg-rose-50 px-1.5 py-0.5 text-rose-700 line-through decoration-rose-300" title={displayAuditValue(change.old_value)}>{displayAuditValue(change.old_value)}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                  <span className="max-w-[45%] truncate rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700" title={displayAuditValue(change.new_value)}>{displayAuditValue(change.new_value)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {cellChanges.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
            <span>单元格变更明细</span>
            <span className="font-normal text-slate-400">
              {filteredCells.length} / {cellChanges.length} 项
              {metadata.cell_changes_limited ? ' · 已截断' : ''}
            </span>
          </div>

          {cellChanges.length > 6 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative flex h-8 min-w-[160px] flex-1 items-center rounded-md border border-slate-200 bg-white sm:h-7">
                <Search className="ml-2 h-3 w-3 shrink-0 text-slate-400" />
                <input
                  value={cellSearch}
                  onChange={(e) => {
                    setCellSearch(e.target.value)
                    setVisibleLimit(30)
                  }}
                  placeholder="过滤坐标、列名或内容..."
                  className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-base text-slate-700 outline-none placeholder:text-slate-400 sm:text-[11px]"
                />
                {cellSearch && (
                  <button
                    type="button"
                    onClick={() => setCellSearch('')}
                    className="mr-1 text-slate-400 hover:text-slate-600"
                    aria-label="清空过滤"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
              <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                {(
                  [
                    ['all', '全部'],
                    ['modified', '修改'],
                    ['added', '新增'],
                    ['removed', '删除'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setKindFilter(k)
                      setVisibleLimit(30)
                    }}
                    className={`rounded px-2 py-0.5 font-medium ${kindFilter === k ? 'bg-[#2F567E] text-white !text-white' : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white">
            <div className="sticky top-0 z-10 hidden grid-cols-[96px_46px_1fr_1fr] gap-2 border-b border-slate-100 bg-slate-50 px-2.5 py-1.5 text-[10px] font-semibold text-slate-500 sm:grid">
              <span>位置 / 列名</span>
              <span>类型</span>
              <span>修改前</span>
              <span>修改后</span>
            </div>
            {filteredCells.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-slate-400">
                没有符合条件的单元格变更
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredCells.slice(0, visibleLimit).map((change, index) => {
                  const meta = kindMeta(change.kind)
                  return (
                    <div
                      key={`${change.row}-${change.column}-${index}`}
                      className="flex flex-col gap-1.5 px-2.5 py-2 text-xs sm:grid sm:grid-cols-[96px_46px_1fr_1fr] sm:items-start sm:gap-2 sm:py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 sm:contents">
                        <div className="flex min-w-0 items-center gap-1.5 sm:block">
                          <span className="shrink-0 font-mono font-semibold text-[#2F567E]">
                            {change.column}
                            {change.row + 2}
                          </span>
                          {change.column_label && change.column_label !== change.column && (
                            <div className="truncate text-[10px] text-slate-400" title={change.column_label}>
                              {change.column_label}
                            </div>
                          )}
                        </div>
                        <span className={`inline-flex w-fit shrink-0 rounded border px-1 py-0.5 text-[10px] font-medium ${meta.badge}`}>
                          {meta.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:contents">
                        <div className="min-w-0 break-words">
                          <div className="mb-0.5 text-[10px] font-medium text-slate-400 sm:hidden">
                            修改前
                          </div>
                          {change.kind === 'added' ? (
                            <span className="text-[11px] text-slate-300">—</span>
                          ) : (
                            <span className="inline-block max-w-full break-all rounded bg-rose-50 px-1.5 py-0.5 text-[11px] text-rose-700 line-through decoration-rose-300">
                              {displayAuditValue(change.old_value)}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 break-words">
                          <div className="mb-0.5 text-[10px] font-medium text-slate-400 sm:hidden">
                            修改后
                          </div>
                          {change.kind === 'removed' ? (
                            <span className="text-[11px] text-slate-300">—</span>
                          ) : (
                            <span className="inline-block max-w-full break-all rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                              {displayAuditValue(change.new_value)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            {filteredCells.length > visibleLimit && (
              <div className="border-t border-slate-100 bg-slate-50/70 p-2 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + 50)}
                  className="text-xs font-medium text-[#2F567E] hover:underline"
                >
                  再加载 {Math.min(50, filteredCells.length - visibleLimit)} 项（剩余 {filteredCells.length - visibleLimit} 项）
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {entries.length > 0 && (
        <dl className="grid gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs sm:grid-cols-2">
          {entries.map(([key, value]) => {
            const formatted = formatMetaValue(key, value)
            const isWide = formatted.mono && formatted.text.length > 40
            return (
              <div key={key} className={`flex min-w-0 items-baseline gap-2 ${isWide ? 'sm:col-span-2' : ''}`}>
                <dt className="shrink-0 text-slate-400">{META_LABELS[key] || key}</dt>
                <dd
                  className={`min-w-0 truncate text-slate-700 ${formatted.mono ? 'font-mono' : ''}`}
                  title={formatted.title || formatted.text}
                >
                  {formatted.text}
                </dd>
              </div>
            )
          })}
        </dl>
      )}
    </div>
  )
}
