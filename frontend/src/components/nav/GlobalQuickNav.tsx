'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { usePathname, useRouter } from 'next/navigation'
import {
  ArrowDown,
  ArrowUp,
  ClipboardPlus,
  Command,
  CornerDownLeft,
  FilePlus2,
  FileSpreadsheet,
  FolderPlus,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useFloatingDrag, type FloatingDragPosition } from '@/hooks/useFloatingDrag'
import { getStoredUser, isAuthenticated, isRealAdmin } from '@/lib/auth'
import api from '@/lib/api'
import type { Workbook } from '@/types'
import {
  ADMIN_MODULES,
  BUSINESS_MODULES,
  findModuleById,
  type AppModule,
} from './appModules'
import { isMobileTabBarHidden } from './MobileTabBar'

const OPEN_EVENT = 'yaerp:open-command-palette'
const CREATE_EVENT = 'yaerp:create-sheet-item'
const PENDING_CREATE_KEY = 'yaerp:pending-create-sheet-item'
const TRADE_ORDER_EVENT = 'yaerp:create-trade-order'
const PENDING_TRADE_ORDER_KEY = 'yaerp:pending-create-trade-order'
const LAUNCHER_POSITION_KEY = 'yaerp:command-launcher-position'
const RECENT_KEY = 'yaerp:command-recent'
const MAX_RECENT = 6
const MAX_WORKBOOKS = 12

interface RecentEntry {
  kind: 'nav' | 'workbook'
  id: string
  label: string
  description?: string
  href: string
}

interface PaletteItem {
  key: string
  label: string
  description?: string
  href: string
  icon: LucideIcon
  meta?: string
  /** Extra search tokens for non-module entries (quick actions). */
  keywords?: string[]
  /** Recorded as a recent destination (not set for one-shot actions). */
  recent?: RecentEntry
  /** Runs instead of navigating. */
  onRun?: () => void
}

type PaletteRow =
  | { type: 'header'; title: string }
  | { type: 'item'; item: PaletteItem; index: number }

function readLauncherPosition(): FloatingDragPosition | null {
  try {
    const raw = window.localStorage.getItem(LAUNCHER_POSITION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<FloatingDragPosition>
    if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
      return { x: parsed.x, y: parsed.y }
    }
  } catch {
    // Ignore malformed storage.
  }
  return null
}

function readRecent(): RecentEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (entry): entry is RecentEntry =>
          !!entry &&
          (entry.kind === 'nav' || entry.kind === 'workbook') &&
          typeof entry.id === 'string' &&
          typeof entry.label === 'string' &&
          typeof entry.href === 'string',
      )
      .slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

function matchesQuery(query: string, values: Array<string | undefined | null>) {
  if (!query) return true
  return values.some(
    (value) => typeof value === 'string' && value.toLowerCase().includes(query),
  )
}

function moduleToItem(module: AppModule): PaletteItem {
  return {
    key: `nav:${module.id}`,
    label: module.label,
    description: module.description,
    href: module.href,
    icon: module.icon,
    recent: {
      kind: 'nav',
      id: module.id,
      label: module.label,
      description: module.description,
      href: module.href,
    },
  }
}

function workbookToItem(workbook: Workbook): PaletteItem {
  const firstSheet = workbook.sheets?.[0]
  const sheetCount = workbook.sheets?.length ?? 0
  const href = firstSheet
    ? `/sheets/${workbook.id}/${firstSheet.id}`
    : `/sheets/${workbook.id}`
  const description = workbook.owner_name
    ? `所有者：${workbook.owner_name}`
    : workbook.description || '工作簿'

  return {
    key: `workbook:${workbook.id}`,
    label: workbook.name || `工作簿 #${workbook.id}`,
    description,
    href,
    icon: FileSpreadsheet,
    meta: sheetCount > 0 ? `${sheetCount} 个工作表` : undefined,
    recent: {
      kind: 'workbook',
      id: String(workbook.id),
      label: workbook.name || `工作簿 #${workbook.id}`,
      description,
      href,
    },
  }
}

function recentToItem(entry: RecentEntry): PaletteItem {
  return {
    key: `recent:${entry.kind}:${entry.id}`,
    label: entry.label,
    description: entry.description,
    href: entry.href,
    icon:
      entry.kind === 'nav'
        ? (findModuleById(entry.id)?.icon ?? Command)
        : FileSpreadsheet,
    recent: entry,
  }
}

export default function GlobalQuickNav() {
  const [mounted, setMounted] = useState(false)
  const pathname = usePathname()

  useEffect(() => {
    setMounted(true)
  }, [])

  // First paint must match the server output (no access to storage yet), so the
  // whole widget only renders once we are safely on the client.
  if (!mounted) return null

  const authenticated = isAuthenticated()
  if (!authenticated || pathname === '/login') return null

  return <QuickNavWidget admin={isRealAdmin(getStoredUser())} />
}

function QuickNavWidget({ admin }: { admin: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  // On phones the bottom tab bar already covers navigation, so the floating
  // pill only stays for full-screen tools without a tab bar (sheet editor...).
  // The palette itself is still reachable via the OPEN_EVENT (see /settings).
  const hideLauncherOnPhone = !isMobileTabBarHidden(pathname || '/')

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [workbooks, setWorkbooks] = useState<Workbook[] | null>(null)
  const [loadingWorkbooks, setLoadingWorkbooks] = useState(false)
  const [recent, setRecent] = useState<RecentEntry[]>(readRecent)
  const isMac = useMemo(
    () =>
      typeof navigator !== 'undefined' &&
      /Mac|iPhone|iPad|iPod/.test(navigator.userAgent),
    [],
  )
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl K'

  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const launcherRef = useRef<HTMLButtonElement>(null)

  const drag = useFloatingDrag({
    elementRef: launcherRef,
    ignoreInteractive: false,
    initialPosition: useMemo(readLauncherPosition, []),
  })

  // Persist the launcher position (debounced) so it stays where the user put it.
  useEffect(() => {
    if (!drag.position) return
    const timeout = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          LAUNCHER_POSITION_KEY,
          JSON.stringify(drag.position),
        )
      } catch {
        // Storage may be unavailable; dragging still works for this session.
      }
    }, 200)
    return () => window.clearTimeout(timeout)
  }, [drag.position])

  const loadWorkbooks = useCallback(async () => {
    setLoadingWorkbooks(true)
    try {
      const res = await api.get<Workbook[]>('/workbooks')
      setWorkbooks(res.code === 0 && Array.isArray(res.data) ? res.data : [])
    } catch {
      setWorkbooks([])
    } finally {
      setLoadingWorkbooks(false)
    }
  }, [])

  const close = useCallback(() => setOpen(false), [])

  // Global shortcut: Ctrl/Cmd + K. The spreadsheet inline editor owns Ctrl+K
  // for hyperlinks, so we never steal it while a cell is being edited.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') {
        return
      }
      const target = event.target as HTMLElement | null
      if (target?.closest('[data-u-comp="editor"]')) return
      event.preventDefault()
      setOpen((current) => !current)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  useEffect(() => {
    const openHandler = () => setOpen(true)
    window.addEventListener(OPEN_EVENT, openHandler)
    return () => window.removeEventListener(OPEN_EVENT, openHandler)
  }, [])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveIndex(0)
    const timeout = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(timeout)
  }, [open])

  // Refresh the workbook list every time the palette opens so newly created
  // files are searchable without a page reload.
  useEffect(() => {
    if (!open) return
    void loadWorkbooks()
  }, [open, loadWorkbooks])

  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  const recordRecent = useCallback((entry: RecentEntry) => {
    setRecent((current) => {
      const next = [
        entry,
        ...current.filter(
          (item) => !(item.kind === entry.kind && item.id === entry.id),
        ),
      ].slice(0, MAX_RECENT)
      try {
        window.localStorage.setItem(RECENT_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage failures.
      }
      return next
    })
  }, [])

  const runCreate = useCallback(
    (kind: 'workbook' | 'folder') => {
      // The home page reads this flag on mount, which covers the case where the
      // palette is used from another route. The event covers the case where the
      // home page is already mounted and will not remount.
      try {
        window.sessionStorage.setItem(PENDING_CREATE_KEY, kind)
      } catch {
        // Ignore storage failures; the event still works on the home page.
      }
      window.dispatchEvent(new CustomEvent(CREATE_EVENT, { detail: { kind } }))
      if (pathname !== '/') router.push('/')
    },
    [pathname, router],
  )

  const runTradeOrder = useCallback(() => {
    try {
      window.sessionStorage.setItem(PENDING_TRADE_ORDER_KEY, '1')
    } catch {
      // Ignore storage failures.
    }
    window.dispatchEvent(new CustomEvent(TRADE_ORDER_EVENT))
    if (pathname !== '/trade') router.push('/trade')
  }, [pathname, router])

  const select = useCallback(
    (item: PaletteItem) => {
      setOpen(false)
      if (item.onRun) {
        item.onRun()
        return
      }
      if (item.recent) recordRecent(item.recent)
      if (item.href && item.href !== pathname) router.push(item.href)
    },
    [pathname, recordRecent, router],
  )

  const quickActions = useMemo<PaletteItem[]>(
    () => [
      {
        key: 'action:new-workbook',
        label: '新建工作簿',
        description: '在工作台创建新的工作簿并开始编辑',
        href: '/',
        icon: FilePlus2,
        keywords: ['新建', '创建', '工作簿', 'create', 'new', 'workbook'],
        onRun: () => runCreate('workbook'),
      },
      {
        key: 'action:new-folder',
        label: '新建文件夹',
        description: '在工作台创建分类文件夹',
        href: '/',
        icon: FolderPlus,
        keywords: ['新建', '创建', '文件夹', '目录', 'create', 'new', 'folder'],
        onRun: () => runCreate('folder'),
      },
      {
        key: 'action:new-trade-order',
        label: '新建业务单',
        description: '在外贸业务中心录入成交订单（开启询价模块时为新建询价）',
        href: '/trade',
        icon: ClipboardPlus,
        keywords: [
          '新建',
          '创建',
          '成交',
          '录入',
          '询价',
          '报价',
          '订单',
          '外贸',
          'trade',
          'order',
          'inquiry',
        ],
        onRun: runTradeOrder,
      },
    ],
    [runCreate, runTradeOrder],
  )

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const result: Array<{ title: string; items: PaletteItem[] }> = []

    const recentItems = q
      ? []
      : recent
          .map(recentToItem)
          .filter((item) => matchesQuery(q, [item.label, item.description]))
    if (recentItems.length > 0) {
      result.push({ title: '最近访问', items: recentItems })
    }

    const businessItems = BUSINESS_MODULES.filter((module) =>
      matchesQuery(q, [module.label, module.description, ...module.keywords]),
    ).map(moduleToItem)
    if (businessItems.length > 0) {
      result.push({ title: '导航', items: businessItems })
    }

    if (admin) {
      const adminItems = ADMIN_MODULES.filter((module) =>
        matchesQuery(q, [module.label, module.description, ...module.keywords]),
      ).map(moduleToItem)
      if (adminItems.length > 0) {
        result.push({ title: '管理', items: adminItems })
      }
    }

    const workbookItems = (workbooks ?? [])
      .filter((workbook) =>
        matchesQuery(q, [workbook.name, workbook.owner_name, workbook.description]),
      )
      .slice(0, q ? MAX_WORKBOOKS : 6)
      .map(workbookToItem)
    if (workbookItems.length > 0) {
      result.push({ title: '工作簿', items: workbookItems })
    }

    return result
  }, [admin, query, recent, workbooks])

  const flatItems = useMemo(
    () => groups.flatMap((group) => group.items),
    [groups],
  )

  const rows = useMemo(() => {
    const result: PaletteRow[] = []
    let index = 0
    groups.forEach((group) => {
      if (group.items.length === 0) return
      result.push({ type: 'header', title: group.title })
      group.items.forEach((item) => {
        result.push({ type: 'item', item, index })
        index += 1
      })
    })
    return result
  }, [groups])

  useEffect(() => {
    if (!open) return
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${activeIndex}"]`,
    )
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open, rows])

  useEffect(() => {
    if (flatItems.length === 0) {
      if (activeIndex !== -1) setActiveIndex(-1)
      return
    }
    if (activeIndex < 0 || activeIndex >= flatItems.length) setActiveIndex(0)
  }, [activeIndex, flatItems.length])

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (flatItems.length === 0) return
      setActiveIndex((current) => (current + 1) % flatItems.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (flatItems.length === 0) return
      setActiveIndex(
        (current) => (current - 1 + flatItems.length) % flatItems.length,
      )
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const item = flatItems[activeIndex]
      if (item) select(item)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        {...drag.handleProps}
        style={drag.style}
        onClick={() => setOpen(true)}
        title={`快捷导航（${isMac ? '⌘' : 'Ctrl'} + K）· 可拖动`}
        aria-label="打开快捷导航"
        className={`fixed bottom-[calc(var(--mobile-fab-bottom)+0.75rem)] left-3 z-[70] h-10 touch-none select-none items-center gap-2 rounded-full border border-slate-200/90 bg-white/95 px-3 text-xs font-medium text-slate-600 shadow-lg shadow-slate-900/5 backdrop-blur transition hover:border-slate-300 hover:text-slate-900 md:bottom-[calc(var(--sheet-tabbar-offset)+1rem)] md:left-4 md:h-9 ${
          hideLauncherOnPhone ? 'hidden' : 'inline-flex'
        } ${
          isMobileTabBarHidden(pathname || '/') ? 'md:inline-flex' : 'md:hidden'
        } ${
          drag.dragging
            ? 'cursor-grabbing opacity-100'
            : 'cursor-grab opacity-85 hover:opacity-100'
        }`}
      >
        <Search className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">快捷导航</span>
        <kbd className="hidden rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 md:inline">
          {shortcutLabel}
        </kbd>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[80] bg-slate-900/40 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="快捷导航"
          onKeyDown={handleKeyDown}
        >
          <div className="absolute inset-0" onClick={close} aria-hidden="true" />
          <div className="absolute inset-x-0 top-[var(--vv-top)] flex h-[var(--vv-height)] flex-col overflow-hidden bg-white pt-[env(safe-area-inset-top)] md:left-1/2 md:right-auto md:top-[10vh] md:block md:h-auto md:w-[min(640px,calc(100vw-1.5rem))] md:-translate-x-1/2 md:rounded-2xl md:border md:border-slate-200 md:pt-0 md:shadow-2xl">
            <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-4 py-3">
              <button
                type="button"
                onClick={close}
                className="-ml-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 md:hidden"
                aria-label="关闭快捷导航"
              >
                <X className="h-5 w-5" />
              </button>
              <Search className="hidden h-4 w-4 shrink-0 text-slate-400 md:block" />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActiveIndex(0)
                }}
                placeholder="搜索模块或工作簿，例如「邮件」「询价」..."
                enterKeyHint="go"
                className="h-10 min-w-0 flex-1 rounded-lg bg-slate-100 px-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 md:h-auto md:rounded-none md:bg-transparent md:px-0"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    setActiveIndex(0)
                    inputRef.current?.focus()
                  }}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 md:h-6 md:w-6"
                  title="清除"
                  aria-label="清除搜索"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="hidden rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 md:inline">
                  Esc
                </kbd>
              )}
            </div>

            <div ref={listRef} className="app-scroll min-h-0 flex-1 overflow-y-auto p-2 md:max-h-[60vh] md:flex-none">
              {rows.length === 0 ? (
                <div className="px-3 py-10 text-center text-sm text-slate-400">
                  {loadingWorkbooks ? '正在加载...' : '没有找到匹配的内容'}
                </div>
              ) : (
                rows.map((row) =>
                  row.type === 'header' ? (
                    <div
                      key={`header-${row.title}`}
                      className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                    >
                      {row.title}
                    </div>
                  ) : (
                    <button
                      key={row.item.key}
                      type="button"
                      data-command-index={row.index}
                      onMouseEnter={() => setActiveIndex(row.index)}
                      onClick={() => select(row.item)}
                      className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition md:min-h-0 ${
                        row.index === activeIndex
                          ? 'bg-sky-50 text-sky-900'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          row.index === activeIndex
                            ? 'bg-white text-sky-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        <row.item.icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {row.item.label}
                        </span>
                        {row.item.description && (
                          <span className="mt-0.5 block truncate text-xs text-slate-400">
                            {row.item.description}
                          </span>
                        )}
                      </span>
                      {row.item.meta && (
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {row.item.meta}
                        </span>
                      )}
                      {row.index === activeIndex && (
                        <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-sky-500" />
                      )}
                    </button>
                  ),
                )
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-slate-100 px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:flex-wrap md:overflow-visible md:pb-2">
              <span className="shrink-0 text-[11px] font-semibold text-slate-400">
                快捷操作
              </span>
              {quickActions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  onClick={() => select(action)}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:border-sky-200 hover:text-sky-700 md:h-auto md:px-2.5 md:py-1"
                >
                  <action.icon className="h-3.5 w-3.5" />
                  {action.label}
                </button>
              ))}
            </div>

            <div className="hidden items-center justify-between border-t border-slate-200 px-4 py-2 text-[11px] text-slate-400 md:flex">
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <ArrowUp className="h-3 w-3" />
                  <ArrowDown className="h-3 w-3" />
                  选择
                </span>
                <span className="flex items-center gap-1">
                  <CornerDownLeft className="h-3 w-3" />
                  打开
                </span>
              </span>
              <span className="flex items-center gap-1">
                <Command className="h-3 w-3" />
                <span>{isMac ? 'K 随时唤起' : 'Ctrl+K 随时唤起'}</span>
              </span>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
