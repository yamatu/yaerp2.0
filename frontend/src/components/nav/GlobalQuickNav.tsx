'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { usePathname, useRouter } from 'next/navigation'
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Calculator,
  Check,
  ClipboardPlus,
  Command,
  CornerDownLeft,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  List,
  Loader2,
  Plus,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react'
import { getStoredUser, isAuthenticated, isRealAdmin } from '@/lib/auth'
import { acquirePageScrollLock } from '@/lib/scrollLock'
import api from '@/lib/api'
import platformApi from '@/lib/erp/platformApi'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { ERP_MODULE_REGISTRY, getModuleMeta } from '@/components/platform/erpModuleRegistry'
import { usePlatform } from '@/components/platform/PlatformProvider'
import type { Workbook } from '@/types'
import type { ErpSearchGroup } from '@/types/erpPlatform'
import {
  ADMIN_MODULES,
  BUSINESS_MODULES,
  ENTERPRISE_NAV_GROUPS,
  URL_QUERY_CHANGED_EVENT,
  findModuleById,
  type AppModule,
} from './appModules'

const OPEN_EVENT = 'yaerp:open-command-palette'
const CREATE_EVENT = 'yaerp:create-sheet-item'
const PENDING_CREATE_KEY = 'yaerp:pending-create-sheet-item'
const TRADE_ORDER_EVENT = 'yaerp:create-trade-order'
const PENDING_TRADE_ORDER_KEY = 'yaerp:pending-create-trade-order'
const RECENT_KEY = 'yaerp:command-recent'
const MAX_RECENT = 6
const MAX_WORKBOOKS = 10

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
  badge?: string
  badgeTone?: 'create' | 'report' | 'list' | 'calc' | 'default'
  keywords?: string[]
  recent?: RecentEntry
  onRun?: () => void
}

type PaletteRow =
  | { type: 'header'; title: string }
  | { type: 'item'; item: PaletteItem; index: number }

/**
 * Safe recursive-descent arithmetic evaluator (ZERO eval / Function).
 * Supports +, -, *, /, %, unary +/-, decimals, and nested parentheses.
 */
export function evaluateSafeMath(raw: string): { value: number; formatted: string } | null {
  const expr = raw.replace(/,/g, '').replace(/×/g, '*').replace(/÷/g, '/').trim()
  if (!expr || expr.length > 120) return null
  if (!/^[0-9+\-*/().%\s]+$/.test(expr)) return null

  const tokens: string[] = []
  let i = 0
  while (i < expr.length) {
    const ch = expr[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if ('+-*/()%'.includes(ch)) {
      tokens.push(ch)
      i += 1
      continue
    }
    if (/[0-9.]/.test(ch)) {
      let num = ''
      let dotCount = 0
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        if (expr[i] === '.') dotCount += 1
        if (dotCount > 1) return null
        num += expr[i]
        i += 1
      }
      if (num === '.') return null
      tokens.push(num)
      continue
    }
    return null
  }
  if (tokens.length === 0) return null

  let pos = 0

  const parseExpr = (): number | null => {
    let left = parseTerm()
    if (left === null) return null
    while (pos < tokens.length && (tokens[pos] === '+' || tokens[pos] === '-')) {
      const op = tokens[pos++]
      const right = parseTerm()
      if (right === null) return null
      left = op === '+' ? left + right : left - right
    }
    return left
  }

  const parseTerm = (): number | null => {
    let left = parseUnary()
    if (left === null) return null
    while (pos < tokens.length && (tokens[pos] === '*' || tokens[pos] === '/' || tokens[pos] === '%')) {
      const op = tokens[pos++]
      const right = parseUnary()
      if (right === null) return null
      if (op === '*') left *= right
      else if (op === '/') {
        if (right === 0) return null
        left /= right
      } else {
        if (right === 0) return null
        left %= right
      }
    }
    return left
  }

  const parseUnary = (): number | null => {
    if (pos < tokens.length && (tokens[pos] === '+' || tokens[pos] === '-')) {
      const op = tokens[pos++]
      const val = parseUnary()
      if (val === null) return null
      return op === '-' ? -val : val
    }
    return parsePrimary()
  }

  const parsePrimary = (): number | null => {
    if (pos >= tokens.length) return null
    const tok = tokens[pos]
    if (tok === '(') {
      pos += 1
      const inner = parseExpr()
      if (inner === null || tokens[pos] !== ')') return null
      pos += 1
      return inner
    }
    pos += 1
    const parsed = Number(tok)
    return Number.isFinite(parsed) ? parsed : null
  }

  const result = parseExpr()
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null
  const rounded = Math.round(result * 1e6) / 1e6
  const formatted = rounded.toLocaleString('zh-CN', { maximumFractionDigits: 6 })
  return { value: rounded, formatted }
}

function highlightText(text: string, query: string): ReactNode {
  const clean = query.replace(/^[>=]\s*/, '').trim()
  if (!clean) return text
  const lower = text.toLowerCase()
  const idx = lower.indexOf(clean.toLowerCase())
  if (idx === -1) return text
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-amber-100/90 px-0.5 text-slate-950">{text.slice(idx, idx + clean.length)}</mark>
      {text.slice(idx + clean.length)}
    </>
  )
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
  const tokens = query.split(/\s+/).filter(Boolean)
  const haystack = values
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .join(' ')
    .toLowerCase()
  return tokens.every((tok) => haystack.includes(tok))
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
    ? `所有者：${formatUserDisplayName(workbook.owner_name)}`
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

  if (!mounted) return null

  const authenticated = isAuthenticated()
  if (!authenticated || pathname === '/login') return null

  return <QuickNavWidget admin={isRealAdmin(getStoredUser())} />
}

function QuickNavWidget({ admin }: { admin: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const { isModuleEnabled, can } = usePlatform()

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [workbooks, setWorkbooks] = useState<Workbook[] | null>(null)
  const [loadingWorkbooks, setLoadingWorkbooks] = useState(false)
  const [serverGroups, setServerGroups] = useState<ErpSearchGroup[]>([])
  const [searchingServer, setSearchingServer] = useState(false)
  const [copiedNotice, setCopiedNotice] = useState('')
  const [recent, setRecent] = useState<RecentEntry[]>(readRecent)
  const isMac = useMemo(
    () =>
      typeof navigator !== 'undefined' &&
      /Mac|iPhone|iPad|iPod/.test(navigator.userAgent),
    [],
  )

  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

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

  // Global shortcut: Ctrl/Cmd + K. Respect Univer spreadsheet cell editors.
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
    setServerGroups([])
    setCopiedNotice('')
    const timeout = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(timeout)
  }, [open])

  useEffect(() => {
    if (!open) return
    void loadWorkbooks()
  }, [open, loadWorkbooks])

  useEffect(() => {
    if (!open) return
    return acquirePageScrollLock()
  }, [open])

  // Debounced server-side live entity search (/api/platform/search)
  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (trimmed.startsWith('=') || trimmed.startsWith('>') || trimmed.length < 2) {
      setServerGroups([])
      setSearchingServer(false)
      return
    }
    const controller = new AbortController()
    setSearchingServer(true)
    const timer = window.setTimeout(() => {
      void platformApi
        .search(trimmed, 20, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return
          if (res.code === 0 && res.data && Array.isArray(res.data.groups)) {
            setServerGroups(res.data.groups)
          } else {
            setServerGroups([])
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setServerGroups([])
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchingServer(false)
        })
    }, 180)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, query])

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
      try {
        window.sessionStorage.setItem(PENDING_CREATE_KEY, kind)
      } catch {
        // ignore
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
      // ignore
    }
    window.dispatchEvent(new CustomEvent(TRADE_ORDER_EVENT))
    if (pathname !== '/trade') router.push('/trade')
  }, [pathname, router])

  const select = useCallback(
    (item: PaletteItem) => {
      if (item.onRun) {
        item.onRun()
        return
      }
      setOpen(false)
      if (item.recent) recordRecent(item.recent)
      if (item.href) {
        const [targetPath, targetQuery] = item.href.split('?')
        if (pathname === targetPath && targetQuery) {
          window.history.replaceState({}, '', item.href)
          window.dispatchEvent(new Event(URL_QUERY_CHANGED_EVENT))
        } else if (item.href !== pathname) {
          router.push(item.href)
        }
      }
    },
    [pathname, recordRecent, router],
  )

  // Dynamic quick actions strictly respecting enabled modules & RBAC
  const quickActions = useMemo<PaletteItem[]>(() => {
    const actions: PaletteItem[] = []
    if (isModuleEnabled('workbench')) {
      actions.push(
        {
          key: 'action:new-workbook',
          label: '新建工作簿',
          description: '在文档与工作簿中创建新工作簿',
          href: '/',
          icon: FilePlus2,
          badge: '新建',
          badgeTone: 'create',
          keywords: ['新建', '创建', '工作簿', 'create', 'new', 'workbook'],
          onRun: () => {
            setOpen(false)
            runCreate('workbook')
          },
        },
        {
          key: 'action:new-folder',
          label: '新建文件夹',
          description: '在文档与工作簿中创建分类文件夹',
          href: '/',
          icon: FolderPlus,
          badge: '新建',
          badgeTone: 'create',
          keywords: ['新建', '创建', '文件夹', '目录', 'create', 'new', 'folder'],
          onRun: () => {
            setOpen(false)
            runCreate('folder')
          },
        },
      )
    }
    if (isModuleEnabled('trade')) {
      actions.push({
        key: 'action:new-trade-order',
        label: '新建外贸业务单',
        description: '在外贸供应链录入成交订单或询价单',
        href: '/trade',
        icon: ClipboardPlus,
        badge: '新建',
        badgeTone: 'create',
        keywords: ['新建', '创建', '成交', '询价', '报价', '订单', '外贸', 'trade', 'order'],
        onRun: () => {
          setOpen(false)
          runTradeOrder()
        },
      })
    }

    // Add enabled ERP domain create/list/report actions
    for (const meta of ERP_MODULE_REGISTRY) {
      if (!meta.isErpDomain) continue
      if (!isModuleEnabled(meta.module_key) || !can(meta.module_key, 'read')) continue
      for (const sub of meta.subActions) {
        if (sub.kind === 'create' && !can(meta.module_key, 'create')) continue
        actions.push({
          key: `erp-sub:${meta.module_key}:${sub.kind}:${sub.label}`,
          label: sub.label,
          description: `${meta.label} · ${sub.kind === 'create' ? '快速建单' : sub.kind === 'report' ? '统计报表' : '单据列表'}`,
          href: sub.href,
          icon: sub.kind === 'create' ? Plus : sub.kind === 'report' ? BarChart3 : List,
          badge: sub.kind === 'create' ? '+ 新建' : sub.kind === 'report' ? '报表' : '列表',
          badgeTone: sub.kind,
          keywords: [
            meta.label,
            meta.shortLabel,
            ...meta.keywords,
            ...(sub.keywords || []),
            sub.kind === 'create' ? '新建 new create' : sub.kind === 'report' ? '报表 report' : '列表 list',
          ],
        })
      }
    }
    return actions
  }, [can, isModuleEnabled, runCreate, runTradeOrder])

  const footerQuickActions = useMemo(
    () => quickActions.filter((a) => a.badgeTone === 'create').slice(0, 5),
    [quickActions],
  )

  const calcResult = useMemo(() => {
    const trimmed = query.trim()
    if (!trimmed.startsWith('=')) return null
    return evaluateSafeMath(trimmed.slice(1))
  }, [query])

  const groups = useMemo(() => {
    const rawTrimmed = query.trim()
    const isActionOnly = rawTrimmed.startsWith('>')
    const q = (isActionOnly ? rawTrimmed.slice(1) : rawTrimmed).trim().toLowerCase()
    const result: Array<{ title: string; items: PaletteItem[] }> = []

    // 1. Inline safe calculator (= expression)
    if (rawTrimmed.startsWith('=')) {
      if (calcResult) {
        result.push({
          title: '实时计算器（按 Enter 复制结果）',
          items: [
            {
              key: 'calc:result',
              label: `= ${calcResult.formatted}`,
              description: `算式：${rawTrimmed.slice(1).trim()}`,
              href: '',
              icon: Calculator,
              badge: copiedNotice || '点击复制',
              badgeTone: 'calc',
              onRun: () => {
                const text = String(calcResult.value)
                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                  void navigator.clipboard.writeText(text).catch(() => undefined)
                }
                setCopiedNotice('已复制')
                window.setTimeout(() => setCopiedNotice(''), 1500)
              },
            },
          ],
        })
      }
      return result
    }

    // 2. Recent destinations (when query is empty)
    if (!q && !isActionOnly) {
      const enabledHrefs = new Set(
        BUSINESS_MODULES.filter(
          (m) => !m.moduleKey || (isModuleEnabled(m.moduleKey) && can(m.moduleKey, 'read')),
        ).map((m) => m.href),
      )
      const recentItems = recent
        .filter((entry) => entry.kind === 'workbook' || enabledHrefs.has(entry.href) || admin)
        .map(recentToItem)
      if (recentItems.length > 0) {
        result.push({ title: '最近访问', items: recentItems })
      }
    }

    // 3. Action-first mode (> prefix or "新建" prefix) or matched module actions
    const matchedActions =
      q || isActionOnly
        ? quickActions.filter((action) =>
            matchesQuery(q, [action.label, action.description, ...(action.keywords || [])]),
          )
        : []
    if (matchedActions.length > 0) {
      result.push({
        title: isActionOnly || q.startsWith('新建') || q.startsWith('new') ? '快捷新建与命令' : '模块动作（列表 / 新建 / 报表）',
        items: matchedActions.slice(0, 10),
      })
    }

    if (isActionOnly) return result

    // 4. Live Server Entity Search Results (/api/platform/search)
    for (const group of serverGroups) {
      if (!group.items || group.items.length === 0) continue
      if (group.module_key && !isModuleEnabled(group.module_key)) continue
      const meta = group.module_key ? getModuleMeta(group.module_key) : undefined
      result.push({
        title: `业务数据 · ${group.label}`,
        items: group.items.map((item) => ({
          key: `entity:${group.category}:${item.id}`,
          label: item.title,
          description: item.subtitle,
          href: item.href,
          icon: meta?.icon || FileText,
          badge: item.badge,
          badgeTone: 'default',
        })),
      })
    }

    // 5. Foreign Trade Sub-views (only if trade enabled)
    if (q && isModuleEnabled('trade')) {
      const tradeSubViews = (ENTERPRISE_NAV_GROUPS.find((g) => g.id === 'sales_crm')?.items || [])
        .filter(
          (sub) =>
            sub.moduleKey === 'trade' &&
            matchesQuery(q, [sub.label, sub.shortLabel, sub.href, '外贸', 'erp', 'trade']),
        )
        .map<PaletteItem>((sub) => ({
          key: `trade-sub:${sub.id}`,
          label: sub.label,
          description: '外贸供应链',
          href: sub.href,
          icon: sub.icon,
          badge: '列表',
          badgeTone: 'list',
        }))
      if (tradeSubViews.length > 0) {
        result.push({ title: '外贸供应链视图', items: tradeSubViews })
      }
    }

    // 6. Enabled Business Modules
    const businessItems = BUSINESS_MODULES.filter((module) => {
      if (module.moduleKey && (!isModuleEnabled(module.moduleKey) || !can(module.moduleKey, 'read'))) {
        return false
      }
      return matchesQuery(q, [module.label, module.description, ...module.keywords])
    }).map(moduleToItem)
    if (businessItems.length > 0) {
      result.push({ title: '功能模块', items: businessItems })
    }

    // 7. Admin Modules
    if (admin) {
      const adminItems = ADMIN_MODULES.filter((module) =>
        matchesQuery(q, [module.label, module.description, ...module.keywords]),
      ).map(moduleToItem)
      if (adminItems.length > 0) {
        result.push({ title: '系统与企业配置', items: adminItems })
      }
    }

    // 8. Workbooks
    if (isModuleEnabled('workbench')) {
      const workbookItems = (workbooks ?? [])
        .filter((workbook) =>
          matchesQuery(q, [workbook.name, workbook.owner_name, workbook.description]),
        )
        .slice(0, q ? MAX_WORKBOOKS : 5)
        .map(workbookToItem)
      if (workbookItems.length > 0) {
        result.push({ title: '工作簿', items: workbookItems })
      }
    }

    return result
  }, [admin, calcResult, can, copiedNotice, isModuleEnabled, query, quickActions, recent, serverGroups, workbooks])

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

  const badgeToneClass = (tone?: PaletteItem['badgeTone']) => {
    switch (tone) {
      case 'create':
        return 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/70'
      case 'report':
        return 'bg-violet-50 text-violet-700 ring-1 ring-violet-200/70'
      case 'list':
        return 'bg-sky-50 text-sky-700 ring-1 ring-sky-200/70'
      case 'calc':
        return 'bg-[#2F567E] text-white'
      default:
        return 'bg-slate-100 text-slate-600'
    }
  }

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-[95] bg-slate-950/40 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="全局命令面板"
          onKeyDown={handleKeyDown}
        >
          <div className="absolute inset-0" onClick={close} aria-hidden="true" />
          <div className="absolute inset-x-0 top-[var(--vv-top)] flex h-[var(--vv-height)] flex-col overflow-hidden bg-white pt-[var(--safe-top)] md:left-1/2 md:right-auto md:top-[9vh] md:block md:h-auto md:w-[min(680px,calc(100vw-1.5rem))] md:-translate-x-1/2 md:rounded-2xl md:border md:border-slate-200 md:pt-0 md:shadow-2xl">
            <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 px-4 py-3">
              <button
                type="button"
                onClick={close}
                className="-ml-2 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 md:hidden"
                aria-label="关闭命令面板"
              >
                <X className="h-5 w-5" />
              </button>
              {query.trim().startsWith('=') ? (
                <Calculator className="hidden h-4 w-4 shrink-0 text-[#2F567E] md:block" />
              ) : searchingServer ? (
                <Loader2 className="hidden h-4 w-4 shrink-0 animate-spin text-[#2F567E] md:block" />
              ) : (
                <Search className="hidden h-4 w-4 shrink-0 text-slate-400 md:block" />
              )}
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setActiveIndex(0)
                }}
                placeholder="搜单据、客户、物料、新建动作，或输入 =1580*7.23 计算..."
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
                  {query.trim().startsWith('=')
                    ? '请输入有效算式，例如 = 1580 * 7.23 或 = (320+45)/0.85'
                    : loadingWorkbooks || searchingServer
                      ? '正在检索全站业务数据...'
                      : '没有找到匹配的模块、单据或工作簿'}
                </div>
              ) : (
                rows.map((row) =>
                  row.type === 'header' ? (
                    <div
                      key={`header-${row.title}`}
                      className="px-3 pb-1 pt-3 text-[11px] font-semibold tracking-wide text-slate-400"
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
                      className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition md:min-h-0 ${
                        row.index === activeIndex
                          ? 'bg-[#2F567E]/[0.08] text-[#224264]'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          row.index === activeIndex
                            ? 'bg-white text-[#2F567E] shadow-2xs ring-1 ring-[#2F567E]/15'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        <row.item.icon className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold tabular-nums">
                          {highlightText(row.item.label, query)}
                        </span>
                        {row.item.description && (
                          <span className="mt-0.5 block truncate text-xs text-slate-400">
                            {highlightText(row.item.description, query)}
                          </span>
                        )}
                      </span>
                      {row.item.badge && (
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${badgeToneClass(
                            row.item.badgeTone,
                          )}`}
                        >
                          {row.item.badge === '已复制' && <Check className="h-3 w-3" />}
                          {row.item.badge}
                        </span>
                      )}
                      {row.item.meta && (
                        <span className="shrink-0 text-[11px] text-slate-400">
                          {row.item.meta}
                        </span>
                      )}
                      {row.index === activeIndex && (
                        <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                      )}
                    </button>
                  ),
                )
              )}
            </div>

            {footerQuickActions.length > 0 && (
              <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-slate-100 px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:flex-wrap md:overflow-visible md:pb-2">
                <span className="shrink-0 text-[11px] font-semibold text-slate-400">
                  快捷新建
                </span>
                {footerQuickActions.map((action) => (
                  <button
                    key={action.key}
                    type="button"
                    onClick={() => select(action)}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:border-[#2F567E]/40 hover:bg-[#2F567E]/[0.05] hover:text-[#2F567E] md:h-auto md:px-2.5 md:py-1"
                  >
                    <action.icon className="h-3.5 w-3.5" />
                    {action.label}
                  </button>
                ))}
              </div>
            )}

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
                <span>输入 `=` 实时计算 · 输入 `&gt;` 仅看动作</span>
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
