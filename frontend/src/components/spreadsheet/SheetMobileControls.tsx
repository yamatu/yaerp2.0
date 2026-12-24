'use client'

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronUp, ClipboardPaste, Eraser, Filter, FilterX, List, Move, Pencil, Redo2, Save, Scaling, Search, Undo2, X } from 'lucide-react'
import { columnIndexToLetter } from '@/lib/spreadsheet'
import { filterSearchCellsChunked, firstLineOfText, type PreviousSearchFilterState } from '@/lib/spreadsheet-search'

export interface SheetSearchCell { row: number; column: number; text: string; /** text lowercased once when indexed */ lower: string }
export interface SheetEditCell { row: number; column: number; value: string }

export function mobileCellValue(value: string, type: string): string | number | boolean {
  const text = value.trim()
  if (['number', 'currency', 'percentage'].includes(type) && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/i.test(text)) {
    const percent = type === 'percentage' && text.endsWith('%')
    const numeric = Number(percent ? text.slice(0, -1) : text)
    if (Number.isFinite(numeric)) return percent ? numeric / 100 : numeric
  }
  if (type === 'checkbox' && /^(true|false)$/i.test(text)) return text.toLowerCase() === 'true'
  return value // text IDs retain leading zeros; blanks remain explicit clears
}

interface Props {
  sheetId: number
  /** Header text per column index, shown in the search results. */
  columnNames: string[]
  ready: boolean
  editable: boolean
  selectionEditable: boolean
  selectionLabel: string
  changeToken: string
  /** Returns null when a newer read superseded this one so earlier cells stay intact. */
  readCells: (commitEditor?: boolean) => Promise<SheetSearchCell[] | null>
  focusCell: (row: number, column: number) => void
  /** Draws the matches on the sheet; current is the index of the selected one. */
  highlightHits?: (hits: SheetSearchCell[], current: number) => void
  moveCell: (rowDelta: number, columnDelta: number) => Promise<void>
  undo: () => Promise<void>
  redo: () => Promise<void>
  readSelected: () => SheetEditCell | null
  writeSelected: (value: string, expected: SheetEditCell) => Promise<void>
  /** Grows or shrinks the selected range from its bottom-right corner. */
  extendSelection?: (rowDelta: number, columnDelta: number) => Promise<void>
  /** Clears the content of the selected cells (the phone has no Delete key). */
  clearSelected?: () => Promise<void>
  /** Pastes the clipboard text as plain values. */
  pastePlain?: () => Promise<void>
  /** Saves the sheet immediately from the mobile quick bar. */
  onSave?: () => Promise<void>
  /** Whether an autofilter is active and handler to toggle it on mobile. */
  hasFilter?: boolean
  onToggleFilter?: () => Promise<void>
  /** Whether a cell is being edited, so Esc cancels that edit instead. */
  isCellEditing?: () => boolean
}

interface SearchMemory { open: boolean; query: string; row?: number; column?: number }

const SEARCH_MEMORY_PREFIX = 'yaerp:sheet-search:'
const LAST_QUERY_KEY = 'yaerp:sheet-search:last-query'

/**
 * The editor is remounted whenever another sheet is opened, so the search box
 * is remembered per sheet for the browser session: coming back to a sheet
 * restores the query and the result the user was on.
 */
function readSearchMemory(sheetId: number): SearchMemory | null {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(SEARCH_MEMORY_PREFIX + sheetId) || 'null')
    return parsed && typeof parsed.query === 'string' ? parsed : null
  } catch { return null }
}

function writeSearchMemory(sheetId: number, memory: SearchMemory) {
  try {
    window.sessionStorage.setItem(SEARCH_MEMORY_PREFIX + sheetId, JSON.stringify(memory))
    if (memory.query.trim()) window.sessionStorage.setItem(LAST_QUERY_KEY, memory.query)
  } catch { /* storage unavailable: the search simply is not remembered */ }
}

const firstLine = firstLineOfText
const NO_HITS: SheetSearchCell[] = []

function highlightMatch(text: string, query: string): ReactNode {
  const at = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase())
  if (!query || at < 0) return text
  return <>{text.slice(0, at)}<mark className="rounded-sm bg-amber-200 px-0.5 text-slate-900">{text.slice(at, at + query.length)}</mark>{text.slice(at + query.length)}</>
}

function readLastQuery(): string {
  try { return window.sessionStorage.getItem(LAST_QUERY_KEY) || '' } catch { return '' }
}

const sameCell = (a: { row: number; column: number } | null | undefined, b: { row: number; column: number } | null | undefined) =>
  Boolean(a && b && a.row === b.row && a.column === b.column)

/**
 * Height of the on-screen keyboard. Phones keep the layout viewport at full
 * height while the keyboard is open, so anything docked to the bottom would
 * sit behind it; the visual viewport tells how much is really visible.
 */
function useKeyboardInset(active: boolean) {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null
    if (!active || !viewport) { setInset(0); return }
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)))
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [active])
  return inset
}

function SheetMobileControls(props: Props) {
  const [remembered] = useState(() => readSearchMemory(props.sheetId))
  const [searchOpen, setSearchOpen] = useState(Boolean(remembered?.open))
  const [query, setQuery] = useState(remembered?.query ?? '')
  const [exactMatch, setExactMatch] = useState(false)
  const [cells, setCells] = useState<SheetSearchCell[]>([])
  const [hits, setHits] = useState<SheetSearchCell[]>([])
  const [index, setIndex] = useState(-1)
  const [searching, setSearching] = useState(false)
  const [listOpen, setListOpen] = useState(true)
  const [padOpen, setPadOpen] = useState(false)
  const [extending, setExtending] = useState(false)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [editCell, setEditCell] = useState<SheetEditCell | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const wasSearchOpen = useRef(false)
  // The result the user is on. It survives data refreshes and remounts.
  const anchorRef = useRef<{ row: number; column: number } | null>(
    typeof remembered?.row === 'number' && typeof remembered?.column === 'number' ? { row: remembered.row, column: remembered.column } : null
  )
  // Only a query the user just typed may move the sheet selection.
  const jumpToFirstRef = useRef(false)
  // Whether the current result has been selected in the sheet already.
  const visitedRef = useRef(false)
  const memorySheetRef = useRef(props.sheetId)
  const previousFilterRef = useRef<{ cellsRef: readonly SheetSearchCell[]; state: PreviousSearchFilterState } | null>(null)
  const latest = useRef(props)
  latest.current = props
  const keyboardInset = useKeyboardInset(editing)

  // Ctrl/Cmd+F on a sheet page searches the sheet, not the browser page.
  // Esc closes it even after a jump moved focus back to the sheet. Registered
  // on mount, before Univer's own Esc handler ends a cell edit, so an Esc
  // that cancels an edit can still be told apart.
  const openSearchRef = useRef<() => void>(() => undefined)
  const closeSearchRef = useRef<() => void>(() => undefined)
  const searchPanelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const panel = searchPanelRef.current
        // The editor dispatches synthetic Esc presses to dismiss Univer popups.
        if (!panel || !event.isTrusted || event.isComposing) return
        const target = event.target instanceof Element ? event.target : null
        if (!target || !panel.contains(target)) {
          if (latest.current.isCellEditing?.()) return
          if (document.querySelector('[aria-modal="true"]')) return
          if (target?.closest('input, textarea, select, [contenteditable="true"]') && !target.closest('[data-u-comp]')) return
        }
        // Stops a type="search" input from clearing the remembered query.
        event.preventDefault()
        closeSearchRef.current()
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f') return
      if (!latest.current.ready) return
      event.preventDefault()
      event.stopPropagation()
      openSearchRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  // First column text of each row, shown next to a hit so it can be told apart.
  const rowLabels = useMemo(() => {
    const labels = new Map<number, string>()
    for (const cell of cells) {
      if (cell.column === 0 && !labels.has(cell.row)) labels.set(cell.row, firstLine(cell.text))
    }
    return labels
  }, [cells])
  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, searchOpen])

  useEffect(() => {
    if (memorySheetRef.current === props.sheetId) return
    memorySheetRef.current = props.sheetId
    const memory = readSearchMemory(props.sheetId)
    anchorRef.current = typeof memory?.row === 'number' && typeof memory?.column === 'number' ? { row: memory.row, column: memory.column } : null
    jumpToFirstRef.current = false; visitedRef.current = false
    setQuery(memory?.query ?? ''); setSearchOpen(Boolean(memory?.open))
    setCells([]); setHits([]); setIndex(-1); setEditing(false); setExtending(false)
  }, [props.sheetId])

  const remember = (open: boolean, text: string) => {
    writeSearchMemory(memorySheetRef.current, { open, query: text, row: anchorRef.current?.row, column: anchorRef.current?.column })
  }

  useEffect(() => {
    if (!searchOpen || !props.ready) { wasSearchOpen.current = false; return }
    let cancelled = false
    const commitEditor = !wasSearchOpen.current
    wasSearchOpen.current = true
    // Earlier results stay in place while the data is read again.
    setSearching(true)
    latest.current.readCells(commitEditor).then((result) => {
      if (!cancelled && result !== null) setCells(result)
    })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : '读取表格失败') })
      .finally(() => { if (!cancelled) setSearching(false) })
    return () => { cancelled = true }
  }, [searchOpen, props.ready, props.sheetId, props.changeToken])

  useEffect(() => {
    if (!searchOpen) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      const needleLower = query.trim().toLocaleLowerCase()
      const prev = previousFilterRef.current
      const reusablePrev = prev && prev.cellsRef === cells ? prev.state : null
      void filterSearchCellsChunked(cells, query, exactMatch, () => cancelled, 10, reusablePrev).then((result) => {
        if (cancelled || result === null) return
        previousFilterRef.current = needleLower
          ? { cellsRef: cells, state: { needleLower, exact: exactMatch, hits: result } }
          : null
        const jump = jumpToFirstRef.current
        if (cells.length) jumpToFirstRef.current = false
        const anchor = anchorRef.current
        let next = result.length ? 0 : -1
        if (jump) {
          if (result[0]) latest.current.focusCell(result[0].row, result[0].column)
          if (cells.length) anchorRef.current = result[0] ? { row: result[0].row, column: result[0].column } : null
          visitedRef.current = Boolean(result[0])
        } else if (anchor && result.length) {
          // A refresh (save, collaborator edit, reopening the sheet) keeps the
          // position and leaves the selection where the user put it.
          const kept = result.findIndex((cell) => cell.row > anchor.row || (cell.row === anchor.row && cell.column >= anchor.column))
          next = kept >= 0 ? kept : 0
          visitedRef.current = visitedRef.current && sameCell(result[next], anchor)
        } else {
          visitedRef.current = false
        }
        setHits(result); setIndex(next)
        if (jump && cells.length) writeSearchMemory(memorySheetRef.current, { open: true, query, row: anchorRef.current?.row, column: anchorRef.current?.column })
      })
    }, 150)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [query, exactMatch, cells, searchOpen])

  const safeIndex = hits.length > 0 ? Math.min(Math.max(0, index), hits.length - 1) : -1
  const highlighted = searchOpen && query.trim() ? hits : NO_HITS
  useEffect(() => {
    latest.current.highlightHits?.(highlighted, highlighted.length ? safeIndex : -1)
  }, [highlighted, safeIndex])
  useEffect(() => () => latest.current.highlightHits?.(NO_HITS, -1), [])

  const goToHit = (next: number) => {
    if (!hits[next]) return
    // On a phone the list covers the rows the sheet just scrolled to.
    if (window.matchMedia('(max-width: 767px)').matches) setListOpen(false)
    setIndex(next)
    anchorRef.current = { row: hits[next].row, column: hits[next].column }
    visitedRef.current = true
    remember(true, query)
    props.focusCell(hits[next].row, hits[next].column)
  }
  const navigate = (delta: number) => {
    if (!hits.length) return
    // A restored result is selected first instead of being skipped.
    const base = safeIndex >= 0 ? safeIndex : 0
    const next = visitedRef.current ? (base + delta + hits.length) % hits.length : base
    setIndex(next)
    anchorRef.current = { row: hits[next].row, column: hits[next].column }
    visitedRef.current = true
    remember(true, query)
    props.focusCell(hits[next].row, hits[next].column)
  }
  const closeSearch = () => { setSearchOpen(false); remember(false, query) }
  closeSearchRef.current = closeSearch
  openSearchRef.current = () => {
    // Univer keeps focus in its hidden cell editor so typing starts an edit.
    // Leave it before the search box is mounted, or the first keys of the
    // search text would be typed into the selected cell.
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== inputRef.current) active.blur()
    if (!searchOpen) {
      const text = query || readLastQuery()
      if (text !== query) setQuery(text)
      setSearchOpen(true); remember(true, text)
    }
    inputRef.current?.focus()
    window.setTimeout(() => { inputRef.current?.focus(); inputRef.current?.select() }, 0)
  }
  const toggleSearch = () => {
    if (searchOpen) { closeSearch(); return }
    openSearchRef.current()
  }
  const run = async (operation: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true); setError('')
    try { await operation() } catch (err) { setError(err instanceof Error ? err.message : '操作失败') }
    finally { busyRef.current = false; setBusy(false) }
  }
  const move = async (row: number, column: number) => {
    if (extending && !editing && props.extendSelection) {
      await props.extendSelection(row, column)
      return
    }
    if (editing && editCell && value !== editCell.value) await props.writeSelected(value, editCell)
    await props.moveCell(row, column)
    if (editing) {
      const next = props.readSelected()
      setEditCell(next); setValue(next?.value || '')
      if (!next) setEditing(false)
    }
  }
  const startEditing = () => {
    const selected = props.readSelected()
    if (!selected) { setError('请先点选一个可编辑的单元格'); return }
    setEditCell(selected); setValue(selected.value); setEditing(true)
  }
  const buttonClass = 'flex h-10 min-w-10 items-center justify-center rounded-lg border border-slate-200/90 bg-white text-slate-700 shadow-2xs active:bg-sky-50 disabled:opacity-40'
  const visibleHits = useMemo(() => {
    const limit = 300
    const center = safeIndex >= 0 ? safeIndex : 0
    const start = hits.length <= limit ? 0 : Math.max(0, Math.min(center - Math.floor(limit / 2), hits.length - limit))
    return hits.slice(start, start + limit).map((hit, offset) => ({ hit, position: start + offset }))
  }, [hits, safeIndex])
  const searchButtonClass = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 active:bg-sky-100 disabled:opacity-30 md:h-8 md:w-8'
  const canEditSelection = props.ready && props.selectionEditable && !busy
  // Sits neatly above the bottom sheet tab bar (and above the cell editor form while editing).
  const editorRows = value.includes('\n') || value.length > 34 ? 3 : 1
  const barBottom = editing ? (editorRows > 1 ? 156 : 112) + keyboardInset : 12

  return <>
    {/* Single unified in-sheet search trigger (desktop sits on the row-number gutter; mobile sits cleanly in the compact bottom-left dock). */}
    <div className="pointer-events-auto absolute left-2 z-[60] max-w-[calc(100%-5.5rem)] rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur-sm md:left-1.5 md:max-w-none md:rounded-lg md:border-0 md:bg-transparent md:p-0 md:shadow-none md:backdrop-blur-none" style={{ bottom: barBottom }} data-sheet-mobile-controls onPointerDown={(event) => { if (editing) event.preventDefault() }}>
      <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button type="button" className={`${buttonClass} md:h-8 md:min-w-8 md:rounded-md md:shadow-md ${searchOpen ? 'border-[#2F567E]/40 bg-sky-50 text-[#2F567E]' : ''}`} disabled={!props.ready} title="搜索当前表内容" aria-label="搜索当前表内容" aria-expanded={searchOpen} onClick={toggleSearch}><Search className="h-4.5 w-4.5 md:h-4 md:w-4" /></button>
        <button type="button" className={`${buttonClass} md:hidden`} disabled={!props.ready || !props.editable || busy} title="撤销上一步" aria-label="撤销上一步" onClick={() => void run(props.undo)}><Undo2 className="h-5 w-5" /></button>
        <button type="button" className={`${buttonClass} md:hidden`} disabled={!props.ready || !props.editable || busy} title="重做" aria-label="重做" onClick={() => void run(props.redo)}><Redo2 className="h-5 w-5" /></button>
        {!editing && <button type="button" className={`${buttonClass} md:hidden`} disabled={!canEditSelection} title="编辑选中单元格" aria-label="编辑选中单元格" onClick={startEditing}><Pencil className="h-5 w-5" /></button>}
        {!editing && props.clearSelected && <button type="button" className={`${buttonClass} md:hidden`} disabled={!canEditSelection} title="清除选中单元格内容" aria-label="清除选中单元格内容" onClick={() => void run(props.clearSelected!)}><Eraser className="h-5 w-5" /></button>}
        {!editing && props.onToggleFilter && <button type="button" className={`${buttonClass} md:hidden ${props.hasFilter ? 'border-sky-300 bg-sky-50 text-sky-700' : ''}`} disabled={!props.ready || !props.editable || busy} title={props.hasFilter ? '清除筛选' : '启用筛选'} aria-label={props.hasFilter ? '清除筛选' : '启用筛选'} onClick={() => void run(props.onToggleFilter!)}>{props.hasFilter ? <FilterX className="h-5 w-5" /> : <Filter className="h-5 w-5" />}</button>}
        {!editing && props.onSave && <button type="button" className={`${buttonClass} md:hidden border-emerald-200 bg-emerald-50 text-emerald-700`} disabled={!props.ready || !props.editable || busy} title="保存表格" aria-label="保存表格" onClick={() => void run(props.onSave!)}><Save className="h-5 w-5" /></button>}
        <button type="button" className={`${buttonClass} md:hidden ${padOpen ? 'border-sky-300 bg-sky-50 text-sky-700' : ''}`} disabled={!props.ready} title="方向键与选区" aria-label="虚拟方向键" aria-expanded={padOpen} onClick={() => setPadOpen((open) => !open)}><Move className="h-5 w-5" /></button>
      </div>
      {padOpen && <div className="mt-1 md:hidden">
        <div className="mb-1 truncate text-center text-xs text-slate-500">{props.selectionLabel || '选择一个单元格'}{extending && !editing ? ' · 方向键调整选区大小' : ''}</div>
        <div className="flex items-center justify-center gap-3">
          <div className={`grid w-fit ${editing ? 'grid-cols-4' : 'grid-cols-3'} gap-1`}>
            {!editing && <span />}<button type="button" aria-label={extending ? '选区向上收缩一行' : '上一个单元格'} className={buttonClass} disabled={busy || !props.ready} onClick={() => void run(() => move(-1, 0))}><ArrowUp className="h-5 w-5" /></button>{!editing && <span />}
            <button type="button" aria-label={extending ? '选区向左收缩一列' : '左一个单元格'} className={buttonClass} disabled={busy || !props.ready} onClick={() => void run(() => move(0, -1))}><ArrowLeft className="h-5 w-5" /></button>
            {!editing && <button type="button" aria-label="扩展选区" aria-pressed={extending} title="开启后用方向键扩大/缩小选区" className={`${buttonClass} ${extending ? 'border-sky-400 bg-sky-100 text-sky-700' : ''}`} disabled={!props.ready || !props.extendSelection} onClick={() => setExtending((current) => !current)}><Scaling className="h-4 w-4" /></button>}
            <button type="button" aria-label={extending ? '选区向右扩展一列' : '右一个单元格'} className={buttonClass} disabled={busy || !props.ready} onClick={() => void run(() => move(0, 1))}><ArrowRight className="h-5 w-5" /></button>
            {!editing && <span />}<button type="button" aria-label={extending ? '选区向下扩展一行' : '下一个单元格'} className={buttonClass} disabled={busy || !props.ready} onClick={() => void run(() => move(1, 0))}><ArrowDown className="h-5 w-5" /></button>{!editing && <span />}
          </div>
          {!editing && props.pastePlain && <button type="button" className={`${buttonClass} h-auto flex-col gap-1 px-2 py-2 text-[11px] leading-tight`} disabled={!props.ready || !props.editable || busy} aria-label="粘贴为纯文本（仅值）" onClick={() => void run(props.pastePlain!)}><ClipboardPaste className="h-5 w-5" />粘贴<br />纯文本</button>}
        </div>
      </div>}
    </div>
    {searchOpen && <div ref={searchPanelRef} className="absolute left-2 right-2 top-2 z-[65] flex max-h-[45vh] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl md:left-auto md:right-4 md:top-[110px] md:max-h-[calc(100%-250px)] md:w-[360px]" role="search" aria-label="当前表内容搜索">
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-100 p-1.5">
        <label className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-2.5 h-4 w-4 text-slate-400" />
          <input ref={inputRef} type="search" value={query} onChange={(event) => { jumpToFirstRef.current = true; setListOpen(true); setQuery(event.target.value); remember(true, event.target.value) }} placeholder="搜索当前表（仅你可见的数据）" className={`h-10 w-full min-w-0 rounded-lg bg-slate-50 pl-8 ${query ? 'pr-7' : 'pr-2'} text-base text-slate-800 outline-none focus:bg-white focus:ring-2 focus:ring-sky-200 md:h-8 md:text-sm [&::-webkit-search-cancel-button]:hidden`} onKeyDown={(event) => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter') { event.preventDefault(); navigate(event.shiftKey ? -1 : 1) } }} />
          {query && (
            <button
              type="button"
              onClick={() => { jumpToFirstRef.current = true; setQuery(''); remember(true, ''); inputRef.current?.focus() }}
              aria-label="清空搜索关键词"
              title="清空"
              className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </label>
        <button
          type="button"
          onClick={() => { jumpToFirstRef.current = true; setExactMatch((v) => !v) }}
          aria-pressed={exactMatch}
          title="切换精确匹配（适合大数据表查单号/SKU）"
          className={`inline-flex h-8 shrink-0 items-center justify-center rounded-md border px-2 text-[11px] font-semibold leading-none transition ${exactMatch ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          精确
        </button>
        <span className={`shrink-0 px-1 text-xs font-medium tabular-nums ${query.trim() && !searching && !hits.length ? 'text-rose-600' : 'text-slate-600'}`} aria-live="polite">
          {searching && !cells.length ? '索引中…' : !query.trim() ? '' : hits.length ? `${safeIndex + 1}/${hits.length}` : '无结果'}
        </span>
        <button type="button" className={searchButtonClass} disabled={!hits.length} aria-label="上一个搜索结果" title="上一个（Shift+Enter）" onClick={() => navigate(-1)}><ChevronUp className="h-4 w-4" /></button>
        <button type="button" className={searchButtonClass} disabled={!hits.length} aria-label="下一个搜索结果" title="下一个（Enter）" onClick={() => navigate(1)}><ChevronDown className="h-4 w-4" /></button>
        {!listOpen && hits.length > 0 && <button type="button" className={searchButtonClass} aria-label="展开搜索结果列表" title="展开结果列表" onClick={() => setListOpen(true)}><List className="h-4 w-4" /></button>}
        <button type="button" className={searchButtonClass} aria-label="关闭搜索" title="关闭（Esc）" onClick={closeSearch}><X className="h-4 w-4" /></button>
      </div>
      {listOpen && query.trim() && hits.length > 0 && <div ref={listRef} className="app-scroll min-h-0 flex-1 overflow-y-auto py-1" role="listbox" aria-label="搜索结果">
        {visibleHits.map(({ hit, position }) => {
          const active = position === safeIndex
          const label = rowLabels.get(hit.row)
          return <button key={`${hit.row}:${hit.column}`} type="button" role="option" aria-selected={active} data-active={active} onClick={() => goToHit(position)} className={`flex w-full items-start gap-2 px-2.5 py-1.5 text-left text-xs transition ${active ? 'bg-sky-50' : 'hover:bg-slate-50'}`}>
            <span className={`mt-0.5 w-12 shrink-0 rounded px-1 py-0.5 text-center font-mono text-[11px] font-semibold ${active ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{columnIndexToLetter(hit.column)}{hit.row + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-slate-800">{highlightMatch(firstLine(hit.text), query.trim())}</span>
              <span className="block truncate text-[11px] text-slate-400">{props.columnNames[hit.column] || `第 ${columnIndexToLetter(hit.column)} 列`}{label && hit.column !== 0 ? ` · ${label}` : ''}</span>
            </span>
          </button>
        })}
        {hits.length > visibleHits.length && <div className="px-3 py-1.5 text-[11px] text-slate-400">共 {hits.length} 条，列表显示当前位置附近的 {visibleHits.length} 条；用 ↑ ↓ 或继续输入缩小范围</div>}
      </div>}
    </div>}
    {editing && editCell && <form className="absolute left-2 right-2 z-[75] rounded-xl border border-sky-200 bg-white p-3 shadow-xl" style={{ bottom: 8 + keyboardInset }} data-sheet-mobile-editor onSubmit={(event) => { event.preventDefault(); void run(async () => { await props.writeSelected(value, editCell); setEditing(false) }) }}>
      <div className="mb-2 flex items-center justify-between text-sm font-semibold">
        <span>编辑 {columnIndexToLetter(editCell.column)}{editCell.row + 1}</span>
        <div className="flex items-center gap-1.5">
          {!value.startsWith('=') && props.selectionEditable && (
            <button type="button" onClick={() => setValue((current) => `=${current}`)} className="rounded-md border border-slate-200 px-2 py-1 text-xs font-mono font-semibold text-sky-700 active:bg-sky-50" title="以公式编辑">=fx</button>
          )}
          <button type="button" aria-label="取消编辑" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 active:bg-slate-100" onClick={() => setEditing(false)}><X className="h-5 w-5" /></button>
        </div>
      </div>
      <div className="flex items-end gap-2"><textarea autoFocus rows={editorRows} value={value} readOnly={!props.selectionEditable} enterKeyHint="done" onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} className="min-h-11 max-h-28 min-w-0 flex-1 resize-none rounded-lg border px-2.5 py-2 text-base leading-snug" />
      {value !== '' && <button type="button" aria-label="清空输入" className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 active:bg-slate-100" onClick={() => setValue('')}><Eraser className="h-4 w-4" /></button>}
      <button type="submit" disabled={busy || !props.ready || !props.selectionEditable} className="h-11 shrink-0 rounded-lg bg-sky-600 px-3 text-sm text-white disabled:opacity-50">保存</button></div>
    </form>}
    {error && <button type="button" onClick={() => setError('')} className="absolute bottom-2 left-2 right-2 z-[80] rounded-lg bg-rose-50 p-3 text-left text-sm text-rose-700">{error} · 点击关闭</button>}
  </>
}

export default memo(SheetMobileControls)
