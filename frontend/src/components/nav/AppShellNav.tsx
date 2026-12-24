'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  ChevronDown,
  ChevronRight,
  Command,
  Home,
  LogOut,
  Mail,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sparkles,
  UserCheck,
  UserRound,
  X,
} from 'lucide-react'
import api from '@/lib/api'
import { usePlatform } from '@/components/platform/PlatformProvider'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { AI_CONTEXT_DROP_EVENT, isContextDrag, readContextDrag } from '@/lib/dataEvents'
import { dispatchWebNotification } from '@/lib/webNotifications'
import { openFloatingChannelWindow } from '@/components/channels/FloatingChannelWrapper'
import {
  GlobalNotificationProvider,
  NotificationTickerAware,
  TopbarLiveMessagePill,
  TopbarNotificationBell,
} from './NotificationHub'
import {
  ACT_AS_CHANGED_EVENT,
  type ActAsChangedEventDetail,
  clearTokens,
  fetchCurrentUser,
  getActAsUser,
  getActAsUserId,
  getRefreshToken,
  getStoredUser,
  isActAsNavigationPending,
  isAuthenticated,
  isRealAdmin,
  setActAsUser,
  switchActAsUser,
} from '@/lib/auth'
import type { AuthUser, ImpersonationTarget, TradeAccessProfile } from '@/types'
import {
  ENTERPRISE_NAV_GROUPS,
  URL_QUERY_CHANGED_EVENT,
  isEnterpriseNavItemActive,
  resolveEnterpriseBreadcrumb,
  type EnterpriseNavItem,
} from './appModules'

const HIDDEN_PREFIXES = ['/login', '/sheets/', '/trade/labels/']
const SIDEBAR_STORAGE_KEY = 'yaerp:sidebar-collapsed'
const SIDEBAR_GROUPS_KEY = 'yaerp:sidebar-collapsed-groups'

export function isAppTopBarHidden(pathname: string) {
  return HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

interface ShellBadges {
  tasks: number
  mail: number
  channels: number
}

export default function AppShellNav() {
  const [mounted, setMounted] = useState(false)
  const pathname = usePathname() || '/'

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) return null
  if (!isAuthenticated() || pathname === '/login') {
    return null
  }
  if (isAppTopBarHidden(pathname)) {
    return <FullscreenImpersonationBanner pathname={pathname} />
  }

  return <AppShellNavInner pathname={pathname} />
}

function FullscreenImpersonationBanner({ pathname }: { pathname: string }) {
  const [actAs, setActAs] = useState<ImpersonationTarget | null>(() => getActAsUser())
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser())
  const [exiting, setExiting] = useState(false)

  useEffect(() => {
    const sync = () => {
      setActAs(getActAsUser())
      setUser(getStoredUser())
    }
    window.addEventListener(ACT_AS_CHANGED_EVENT, sync)
    return () => window.removeEventListener(ACT_AS_CHANGED_EVENT, sync)
  }, [])

  useEffect(() => {
    document.body.classList.toggle('has-impersonation-banner', Boolean(actAs))
    return () => {
      document.body.classList.remove('has-impersonation-banner')
    }
  }, [actAs])

  const readOnly = user?.impersonation_can_edit === false || actAs?.can_edit === false

  return (
    <GlobalNotificationProvider
      user={user}
      pathname={pathname}
      totalBadgeUnread={0}
      floatingMode="fullscreen-bottom-left"
    >
      {actAs && (
        <div className="print:hidden sticky top-0 z-[65] flex min-h-9 items-center justify-between gap-2 border-b border-amber-300/80 bg-amber-50/95 px-3 py-1.5 text-xs text-amber-950 backdrop-blur">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
            <span className="truncate">
              正在附着：<strong className="font-semibold">{formatUserDisplayName(actAs.username)}</strong>
            </span>
            <span className="shrink-0 rounded bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-semibold">
              {readOnly ? '只读查看' : '完全编辑'}
            </span>
          </div>
          <button
            type="button"
            disabled={exiting}
            onClick={() => {
              setExiting(true)
              void switchActAsUser(null, { reload: true }).catch(() => setExiting(false))
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
          >
            <X className="h-3 w-3" />
            退出附着
          </button>
        </div>
      )}
    </GlobalNotificationProvider>
  )
}

function AppShellNavInner({ pathname }: { pathname: string }) {
  const router = useRouter()
  const { isModuleEnabled, can, company } = usePlatform()
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser())
  const [actAs, setActAs] = useState<ImpersonationTarget | null>(() => getActAsUser())
  const [targets, setTargets] = useState<ImpersonationTarget[]>([])
  const [targetsLoaded, setTargetsLoaded] = useState(false)
  const [impersonateOpen, setImpersonateOpen] = useState(false)
  const [impersonateError, setImpersonateError] = useState('')
  const [switchingActAs, setSwitchingActAs] = useState(false)
  const [targetSearch, setTargetSearch] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [searchQuery, setSearchQuery] = useState('')
  const [badges, setBadges] = useState<ShellBadges>({ tasks: 0, mail: 0, channels: 0 })
  const [tradeAccess, setTradeAccess] = useState<TradeAccessProfile | null>(null)
  const [aiPanelOpen, setAiPanelOpen] = useState(false)
  const [aiDropActive, setAiDropActive] = useState(false)

  const impersonateRef = useRef<HTMLDivElement>(null)
  const profileRef = useRef<HTMLDivElement>(null)
  const prevMailUnreadRef = useRef<number | null>(null)

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1')
      const rawGroups = window.localStorage.getItem(SIDEBAR_GROUPS_KEY)
      if (rawGroups) {
        const parsed = JSON.parse(rawGroups) as Record<string, boolean>
        if (parsed && typeof parsed === 'object') setCollapsedGroups(parsed)
      }
    } catch {
      setCollapsed(false)
    }
  }, [])

  const toggleGroupCollapsed = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] }
      try {
        window.localStorage.setItem(SIDEBAR_GROUPS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0')
      } catch {
        // ignore
      }
      return next
    })
  }

  // Keep query string in sync for active sidebar highlight & breadcrumb
  useEffect(() => {
    if (typeof window === 'undefined') return
    const syncSearch = () => setSearchQuery(window.location.search || '')
    syncSearch()
    window.addEventListener('popstate', syncSearch)
    window.addEventListener(URL_QUERY_CHANGED_EVENT, syncSearch)
    return () => {
      window.removeEventListener('popstate', syncSearch)
      window.removeEventListener(URL_QUERY_CHANGED_EVENT, syncSearch)
    }
  }, [pathname])

  const loadBadges = useCallback(async (opts?: { silentMail?: boolean }) => {
    const [taskRes, mailRes, chanRes] = await Promise.allSettled([
      api.get<{ pending_approvals?: number; unread_notifications?: number; erp_tasks?: number }>('/tasks/summary'),
      api.get<{ unread?: number; address?: string }>('/mail/summary'),
      api.get<{ total_unread?: number }>('/channels/unread-summary'),
    ])
    let nextTasks: number | undefined
    let nextMail: number | undefined
    let nextChannels: number | undefined
    let mailDeltaNotification: { added: number; total: number; mailbox: string } | null = null

    if (taskRes.status === 'fulfilled' && taskRes.value.code === 0 && taskRes.value.data) {
      const d = taskRes.value.data
      nextTasks = Number(d.pending_approvals || 0) + Number(d.unread_notifications || 0) + Number(d.erp_tasks || 0)
    }
    if (mailRes.status === 'fulfilled' && mailRes.value.code === 0 && mailRes.value.data) {
      const nextMailUnread = Number(mailRes.value.data.unread || 0)
      const prevMailUnread = prevMailUnreadRef.current
      prevMailUnreadRef.current = nextMailUnread
      nextMail = nextMailUnread
      if (!opts?.silentMail && prevMailUnread !== null && nextMailUnread > prevMailUnread) {
        mailDeltaNotification = {
          added: nextMailUnread - prevMailUnread,
          total: nextMailUnread,
          mailbox: (mailRes.value.data.address || '').trim(),
        }
      }
    }
    if (chanRes.status === 'fulfilled' && chanRes.value.code === 0 && chanRes.value.data) {
      nextChannels = Number(chanRes.value.data.total_unread || 0)
    }

    setBadges((prev) => ({
      tasks: nextTasks ?? prev.tasks,
      mail: nextMail ?? prev.mail,
      channels: nextChannels ?? prev.channels,
    }))

    if (mailDeltaNotification) {
      dispatchWebNotification({
        id: `mail-${mailDeltaNotification.total}-${Math.floor(Date.now() / 5000)}`,
        dedupeKey: `mail:${mailDeltaNotification.mailbox}:${mailDeltaNotification.total}`,
        kind: 'mail',
        title: mailDeltaNotification.mailbox ? `新邮件 · ${mailDeltaNotification.mailbox}` : '收到新邮件',
        body: `有 ${mailDeltaNotification.added} 封新未读邮件（当前共 ${mailDeltaNotification.total} 封未读），点击进入企业邮箱查看。`,
        href: '/mail',
        senderInitial: '邮',
        timestamp: Date.now(),
        tag: `yaerp-mail-${mailDeltaNotification.mailbox || 'inbox'}`,
      })
    }
  }, [])

  const incrementBadge = useCallback((kind: 'channels' | 'tasks' | 'mail') => {
    setBadges((prev) => ({ ...prev, [kind]: prev[kind] + 1 }))
  }, [])

  const refreshShellState = useCallback(async () => {
    setActAs(getActAsUser())
    try {
      const latest = await fetchCurrentUser()
      if (latest) {
        setUser(latest)
        const activeActAs = getActAsUser()
        if (latest.impersonating && activeActAs && activeActAs.id === latest.id) {
          setActAs({
            ...activeActAs,
            username: latest.username || activeActAs.username,
            email: latest.email || activeActAs.email,
            avatar: latest.avatar ?? activeActAs.avatar,
            can_edit: latest.impersonation_can_edit !== false,
          })
        } else if (!latest.impersonating && getActAsUserId() === latest.id) {
          setActAsUser(null, { nextUser: latest, silent: true })
          setActAs(null)
        }
      }
    } catch {
      // ignore transient network errors
    }
    try {
      const res = await api.get<ImpersonationTarget[]>('/auth/impersonation/targets')
      if (res.code === 0 && Array.isArray(res.data)) {
        setTargets(res.data)
      }
    } catch {
      setTargets([])
    } finally {
      setTargetsLoaded(true)
    }
    try {
      const accessRes = await api.get<TradeAccessProfile>('/trade/access')
      if (accessRes.code === 0 && accessRes.data) {
        setTradeAccess(accessRes.data)
      }
    } catch {
      // ignore transient error
    }
    void loadBadges()
  }, [loadBadges])

  useEffect(() => {
    void refreshShellState()
    const onActAsChanged = (event: Event) => {
      const detail = (event as CustomEvent<ActAsChangedEventDetail>).detail
      setActAs(getActAsUser())
      if (detail?.reloading || isActAsNavigationPending()) {
        return
      }
      prevMailUnreadRef.current = null
      setTradeAccess(null)
      const stored = getStoredUser()
      if (stored) setUser(stored)
      void fetchCurrentUser().then((u) => u && setUser(u)).catch(() => undefined)
      void api.get<TradeAccessProfile>('/trade/access').then((r) => {
        if (r.code === 0 && r.data) setTradeAccess(r.data)
      }).catch(() => undefined)
      void loadBadges({ silentMail: true })
    }
    const onFocus = () => void loadBadges()
    const onRefreshBadges = (event: Event) => {
      const detail = (event as CustomEvent<{ silentMail?: boolean }>).detail
      void loadBadges({ silentMail: Boolean(detail?.silentMail) })
    }
    window.addEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged)
    window.addEventListener('focus', onFocus)
    window.addEventListener('yaerp:refresh-shell-badges', onRefreshBadges)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadBadges()
    }, 30000)
    return () => {
      window.removeEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('yaerp:refresh-shell-badges', onRefreshBadges)
      window.clearInterval(timer)
    }
  }, [loadBadges, refreshShellState])

  useLayoutEffect(() => {
    document.body.classList.add('has-app-topbar')
    document.body.classList.toggle('has-impersonation-banner', Boolean(actAs))
    document.body.classList.toggle('has-sidebar-collapsed', collapsed)
    return () => {
      document.body.classList.remove('has-app-topbar')
      document.body.classList.remove('has-impersonation-banner')
      document.body.classList.remove('has-sidebar-collapsed')
    }
  }, [actAs, collapsed])

  useEffect(() => {
    window.dispatchEvent(new CustomEvent<ShellBadges>('yaerp:shell-badges-updated', { detail: badges }))
  }, [badges])

  useEffect(() => {
    const syncAiOpen = () => setAiPanelOpen(document.body.classList.contains('ai-panel-open'))
    syncAiOpen()
    const observer = new MutationObserver(syncAiOpen)
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (impersonateRef.current && !impersonateRef.current.contains(target)) {
        setImpersonateOpen(false)
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setImpersonateOpen(false)
        setProfileOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [])

  const admin = isRealAdmin(user)
  const canImpersonate = admin || targets.length > 0 || Boolean(actAs)

  const navGroups = useMemo(
    () =>
      ENTERPRISE_NAV_GROUPS.filter((g) => !g.adminOnly || admin)
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => {
            if (i.adminOnly && !admin) return false
            if (i.moduleKey) {
              if (!isModuleEnabled(i.moduleKey)) return false
              if (!can(i.moduleKey, 'read')) return false
            }
            if (i.id === 'trade-boss') {
              return Boolean(tradeAccess?.can_view_boss_panel)
            }
            if (i.id === 'trade-customers') {
              return tradeAccess ? Boolean(tradeAccess.can_view_customers) : admin
            }
            if (i.id === 'trade-suppliers') {
              return tradeAccess ? Boolean(tradeAccess.can_view_suppliers) : admin
            }
            if (i.id === 'trade-quotes' || i.id === 'trade-products') {
              return tradeAccess
                ? Boolean(
                    tradeAccess.is_admin ||
                      tradeAccess.is_manager ||
                      tradeAccess.can_view_boss_panel ||
                      tradeAccess.can_create_orders ||
                      tradeAccess.can_view_customer_pricing ||
                      tradeAccess.can_view_supplier_pricing,
                  )
                : admin
            }
            return true
          }),
        }))
        .filter((g) => g.items.length > 0),
    [admin, can, isModuleEnabled, tradeAccess],
  )

  const breadcrumb = useMemo(
    () => resolveEnterpriseBreadcrumb(pathname, searchQuery),
    [pathname, searchQuery],
  )

  const filteredTargets = useMemo(() => {
    const q = targetSearch.trim().toLowerCase()
    if (!q) return targets
    return targets.filter((item) =>
      `${item.username} ${item.email} ${item.trade_positions.join(' ')}`.toLowerCase().includes(q),
    )
  }, [targetSearch, targets])

  const switchToTarget = async (target: ImpersonationTarget | null) => {
    if (switchingActAs) return
    if ((target && actAs?.id === target.id) || (!target && !actAs)) {
      setImpersonateOpen(false)
      setTargetSearch('')
      return
    }
    setSwitchingActAs(true)
    setImpersonateError('')
    try {
      await switchActAsUser(target, { reload: true })
      setImpersonateOpen(false)
      setTargetSearch('')
    } catch (err) {
      setImpersonateError(err instanceof Error ? err.message : '切换附着业务员视角失败')
      setSwitchingActAs(false)
    }
  }

  const handleLogout = async () => {
    const refreshToken = getRefreshToken()
    try {
      await api.post('/auth/logout', refreshToken ? { refresh_token: refreshToken } : {})
    } catch {
      // ignore
    } finally {
      clearTokens()
      if (typeof window !== 'undefined') {
        window.location.assign('/login')
      } else {
        router.replace('/login')
      }
    }
  }

  const handleHrefClick = (event: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    const [targetPath, targetQuery] = href.split('?')
    if (pathname === targetPath) {
      event.preventDefault()
      const nextUrl = targetQuery ? `${targetPath}?${targetQuery}` : targetPath
      window.history.replaceState({}, '', nextUrl)
      setSearchQuery(targetQuery ? `?${targetQuery}` : '')
      window.dispatchEvent(new Event(URL_QUERY_CHANGED_EVENT))
    }
  }

  const handleNavClick = (event: React.MouseEvent<HTMLAnchorElement>, item: EnterpriseNavItem) => {
    handleHrefClick(event, item.href)
  }

  const realDisplayName = formatUserDisplayName(user?.real_user?.username || user?.username) || '账号'
  const totalBadgeUnread = badges.tasks + badges.mail + badges.channels

  return (
    <GlobalNotificationProvider
      user={user}
      pathname={pathname}
      totalBadgeUnread={totalBadgeUnread}
      onBadgeIncrement={incrementBadge}
      onRefreshBadges={loadBadges}
    >
      {/* Desktop Collapsible Enterprise Left Navigation Sidebar */}
      <aside
        aria-label="企业模块导航"
        className={`fixed bottom-0 left-0 top-0 z-40 hidden flex-col border-r border-slate-200/80 bg-white transition-[width] duration-200 md:flex ${
          collapsed ? 'w-[64px]' : 'w-[224px]'
        }`}
      >
        {/* Brand Header */}
        <div className={`flex h-[48px] shrink-0 items-center border-b border-slate-200/80 ${collapsed ? 'justify-center px-2' : 'justify-between px-3.5'}`}>
          <Link
            href={isModuleEnabled('erp_workspace') ? '/erp' : '/'}
            title={company?.company_name || 'YaERP 2.0'}
            className="group flex min-w-0 items-center gap-2.5"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2F567E] text-[11px] font-bold leading-none tracking-tight text-white shadow-2xs transition group-hover:bg-[#254566]">
              {(company?.abbr || 'YA').slice(0, 3)}
            </span>
            {!collapsed && (
              <span className="flex items-center truncate text-sm font-bold tracking-tight text-slate-900">
                YaERP
                <span className="ml-1.5 inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-slate-600">
                  2.0
                </span>
              </span>
            )}
          </Link>
        </div>

        {/* Modular Domain Groups */}
        <div className="app-scroll min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
          <div className="space-y-3.5">
            {navGroups.map((group) => {
              const hasActiveItem = group.items.some((item) =>
                isEnterpriseNavItemActive(item, pathname, searchQuery),
              )
              const allowGroupCollapse = navGroups.length > 4
              const isGroupCollapsed =
                !collapsed && allowGroupCollapse && Boolean(collapsedGroups[group.id]) && !hasActiveItem
              return (
              <div key={group.id}>
                {!collapsed ? (
                  allowGroupCollapse ? (
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapsed(group.id)}
                      className="mb-1 flex w-full items-center justify-between gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold tracking-wide text-slate-500 transition hover:bg-slate-50 hover:text-slate-800"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${group.dotColor || 'bg-slate-400'}`} />
                        <span className="truncate leading-none">{group.label}</span>
                      </span>
                      <ChevronRight
                        className={`h-3 w-3 shrink-0 text-slate-400 transition-transform ${
                          isGroupCollapsed ? '' : 'rotate-90'
                        }`}
                      />
                    </button>
                  ) : (
                    <div className="mb-1.5 flex items-center gap-1.5 px-2.5 text-[11px] font-semibold tracking-wide text-slate-500">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${group.dotColor || 'bg-slate-400'}`} />
                      <span className="truncate leading-none">{group.label}</span>
                    </div>
                  )
                ) : (
                  <div className="mx-2 my-1.5 h-px bg-slate-100" />
                )}
                {!isGroupCollapsed && (
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const active = isEnterpriseNavItemActive(item, pathname, searchQuery)
                    const badgeCount = item.badgeKey ? badges[item.badgeKey] : 0
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        onClick={(e) => handleNavClick(e, item)}
                        title={collapsed ? item.label : undefined}
                        aria-current={active ? 'page' : undefined}
                        className={`group relative flex h-8.5 items-center rounded-lg text-[13px] transition ${
                          collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                        } ${
                          active
                            ? `${item.activeClass || 'bg-slate-100 text-slate-900'} font-semibold`
                            : 'font-medium text-slate-600 hover:bg-slate-100/70 hover:text-slate-900'
                        }`}
                      >
                        <Icon className={`h-4 w-4 shrink-0 transition ${item.iconColor || 'text-slate-500'} ${active ? 'opacity-100' : 'opacity-80 group-hover:opacity-100'}`} />
                        {!collapsed && <span className="min-w-0 flex-1 truncate leading-none">{item.label}</span>}
                        {badgeCount > 0 && !collapsed && (
                          <span
                            className={`inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none ${
                              active ? 'bg-slate-900/10 text-slate-800' : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            {badgeCount > 99 ? '99+' : badgeCount}
                          </span>
                        )}
                        {badgeCount > 0 && collapsed && (
                          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-rose-400 ring-2 ring-white" />
                        )}
                      </Link>
                    )
                  })}
                </div>
                )}
              </div>
              )
            })}
          </div>
        </div>

        {/* Bottom Sidebar Footer */}
        <div className="shrink-0 border-t border-slate-200/80 p-2">
          <Link
            href="/settings"
            title={collapsed ? '个人设置与权限' : undefined}
            className={`flex h-8 items-center rounded-lg text-xs font-medium transition ${
              collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
            } ${
              pathname.startsWith('/settings')
                ? 'bg-slate-100 font-semibold text-slate-950'
                : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Settings className="h-4 w-4 shrink-0 text-slate-400" />
            {!collapsed && <span className="truncate">个人设置与我的权限</span>}
          </Link>
        </div>
      </aside>

      {/* Desktop Top Utility Bar + Impersonation Banner */}
      <div className="fixed inset-x-0 top-0 z-[45] hidden flex-col transition-[padding-left] duration-200 md:flex md:pl-[var(--app-sidebar-width)] print:hidden">
        <NotificationTickerAware>
          {(hasActiveTicker) => (
        <div className="h-[48px] border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
          <div className="flex h-full items-center justify-between gap-2.5 px-3.5 lg:gap-3 lg:px-4">
            {/* Left: Collapse Toggle + Enterprise Breadcrumb */}
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={toggleCollapsed}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                title={collapsed ? '展开左侧导航栏' : '收起左侧导航栏'}
                aria-label={collapsed ? '展开左侧导航栏' : '收起左侧导航栏'}
              >
                {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </button>
              <div className="h-4 w-px bg-slate-200" />
              <nav aria-label="当前位置" className="flex min-w-0 items-center gap-1 text-xs">
                {pathname !== '/' && (
                  <>
                    <Link
                      href="/"
                      className="inline-flex h-7 items-center gap-1 rounded-md px-2 font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                      title="返回经营工作台主页"
                    >
                      <Home className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <span className={`leading-none ${hasActiveTicker ? 'hidden 2xl:inline' : 'hidden lg:inline'}`}>主页</span>
                    </Link>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                  </>
                )}
                <Link
                  href={breadcrumb.domainHref}
                  onClick={(e) => handleHrefClick(e, breadcrumb.domainHref)}
                  title={breadcrumb.backLabel}
                  className={`h-7 items-center gap-1 truncate rounded-md px-2 font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 ${
                    hasActiveTicker ? 'hidden 2xl:inline-flex' : 'hidden md:inline-flex'
                  }`}
                >
                  <span className="truncate leading-none">{breadcrumb.domain}</span>
                </Link>
                <ChevronRight
                  className={`h-3.5 w-3.5 shrink-0 text-slate-300 ${hasActiveTicker ? 'hidden 2xl:inline' : 'hidden md:inline'}`}
                />
                <span className="inline-flex h-7 max-w-[140px] items-center truncate rounded-md bg-slate-100/75 px-2.5 font-semibold leading-none text-slate-800">
                  {breadcrumb.page}
                </span>
                {pathname !== '/' && (
                  <Link
                    href={breadcrumb.backHref}
                    onClick={(e) => handleHrefClick(e, breadcrumb.backHref)}
                    className={`ml-1 h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 ${
                      hasActiveTicker ? 'hidden 2xl:inline-flex' : 'hidden xl:inline-flex'
                    }`}
                    title={breadcrumb.backLabel}
                  >
                    <ArrowLeft className="h-3 w-3 shrink-0" />
                    <span className="leading-none">上一级</span>
                  </Link>
                )}
              </nav>
            </div>

            {/* Center: Inline WhatsApp-style Bouncing Live Incoming Message Pill (ALWAYS inline on md+, NEVER floats over page buttons) */}
            <div className="flex min-w-0 flex-1 items-center justify-center overflow-hidden px-1.5">
              <TopbarLiveMessagePill />
            </div>

            {/* Right: Command Palette + Live Notification Center + Mail + Impersonation + User */}
            <div className="flex shrink-0 items-center gap-1.5 lg:gap-2">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('yaerp:open-command-palette'))}
                className="inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200/90 bg-slate-50/70 px-2.5 text-xs text-slate-500 transition hover:border-slate-300 hover:bg-white hover:text-slate-800"
                title="全局搜索与模块跳转 (Ctrl/⌘ + K)"
              >
                <Search className="h-3.5 w-3.5" />
                <span className={hasActiveTicker ? 'hidden 2xl:inline' : 'hidden lg:inline'}>搜索模块 / 订单 / 工作簿</span>
                <kbd
                  className={`rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] font-medium text-slate-400 ${
                    hasActiveTicker ? 'hidden 2xl:inline' : 'hidden xl:inline'
                  }`}
                >
                  <Command className="inline h-2.5 w-2.5" />K
                </kbd>
              </button>

              <TopbarNotificationBell badges={badges} />

              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('yaerp:toggle-ai-panel'))}
                onDragOver={(event) => {
                  if (!isContextDrag(event.dataTransfer)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'copy'
                  setAiDropActive(true)
                }}
                onDragLeave={() => setAiDropActive(false)}
                onDrop={(event) => {
                  setAiDropActive(false)
                  if (!isContextDrag(event.dataTransfer)) return
                  event.preventDefault()
                  const payload = readContextDrag(event.dataTransfer)
                  if (!payload) return
                  window.dispatchEvent(new Event('yaerp:ai-compose'))
                  window.dispatchEvent(new CustomEvent(AI_CONTEXT_DROP_EVENT, { detail: payload }))
                }}
                aria-pressed={aiPanelOpen}
                className={`relative inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition ${
                  aiPanelOpen
                    ? 'border-[#2F567E]/40 bg-[#2F567E]/10 text-[#2F567E]'
                    : 'border-slate-200/80 bg-white text-slate-600 hover:border-[#2F567E]/40 hover:bg-slate-50 hover:text-[#2F567E]'
                } ${aiDropActive ? 'ring-2 ring-[#2F567E]/40' : ''}`}
                title="打开/收起 YaERP AI 助手（可直接拖入工作簿或文件夹作为上下文）"
                aria-label="AI 助手"
              >
                <span className="relative inline-flex items-center justify-center">
                  <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                  <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-emerald-400 ring-1 ring-white" />
                </span>
                <span className={hasActiveTicker ? 'hidden 2xl:inline' : 'hidden xl:inline'}>AI 助手</span>
              </button>

              {!pathname.startsWith('/channels') && (
                <button
                  type="button"
                  onClick={() => openFloatingChannelWindow({ toggle: true })}
                  className="relative inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-2 text-xs font-medium text-slate-600 transition hover:border-[#2F567E]/40 hover:bg-slate-50 hover:text-[#2F567E]"
                  title="打开/收起可拖拽团队频道悬浮聊天窗"
                  aria-label="团队频道悬浮聊天窗"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span className={hasActiveTicker ? 'hidden 2xl:inline' : 'hidden xl:inline'}>频道小窗</span>
                  {badges.channels > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white tabular-nums">
                      {badges.channels > 99 ? '99+' : badges.channels}
                    </span>
                  )}
                </button>
              )}

              <Link
                href="/mail"
                className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white text-slate-500 transition hover:bg-slate-50 hover:text-slate-900"
                title="企业邮箱"
                aria-label="企业邮箱"
              >
                <Mail className="h-3.5 w-3.5" />
                {badges.mail > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[9px] font-bold text-white">
                    {badges.mail > 99 ? '99+' : badges.mail}
                  </span>
                )}
              </Link>

              {canImpersonate && (targetsLoaded || Boolean(actAs)) && (
                <div ref={impersonateRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setImpersonateOpen((open) => !open)}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition ${
                      actAs
                        ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                        : 'border-slate-200/90 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                    title="附着操控业务员账号"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span className={hasActiveTicker ? 'hidden xl:inline' : ''}>
                      {actAs ? `附着：${formatUserDisplayName(actAs.username)}` : '附着业务员'}
                    </span>
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  </button>

                  {impersonateOpen && (
                    <div className="absolute right-0 top-full z-[85] mt-1.5 w-80 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/10">
                      <div className="border-b border-slate-100 px-3 py-2.5">
                        <div className="text-xs font-semibold text-slate-900">附着业务员视角</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          切换后将直接以对方身份查看与编辑订单、客户、Ordoro 与邮件
                        </div>
                        <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 focus-within:border-[#2F567E] focus-within:bg-white">
                          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <input
                            value={targetSearch}
                            onChange={(event) => setTargetSearch(event.target.value)}
                            placeholder="搜索业务员姓名或岗位..."
                            className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none placeholder:text-slate-400"
                          />
                          {targetSearch && (
                            <button
                              type="button"
                              onClick={() => setTargetSearch('')}
                              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                              aria-label="清空搜索"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="app-scroll max-h-72 overflow-y-auto p-1.5">
                        {impersonateError && (
                          <div className="mb-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
                            {impersonateError}
                          </div>
                        )}
                        {actAs && (
                          <button
                            type="button"
                            disabled={switchingActAs}
                            onClick={() => void switchToTarget(null)}
                            className="mb-1 flex w-full items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                          >
                            <UserCheck className="h-4 w-4 text-emerald-600" />
                            <span>切回本人账号（{realDisplayName}）</span>
                          </button>
                        )}

                        {filteredTargets.length === 0 ? (
                          <div className="px-3 py-6 text-center text-xs text-slate-400">
                            {targets.length === 0 ? '暂无可附着的业务员账号' : '没有匹配的业务员'}
                          </div>
                        ) : (
                          filteredTargets.map((target) => {
                            const selected = actAs?.id === target.id
                            return (
                              <button
                                key={target.id}
                                type="button"
                                disabled={switchingActAs}
                                onClick={() => void switchToTarget(target)}
                                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition disabled:opacity-50 ${
                                  selected ? 'bg-[#2F567E] text-white' : 'text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <span
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold ${
                                    selected ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {(formatUserDisplayName(target.username) || target.username).slice(0, 1).toUpperCase()}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1.5 truncate text-xs font-semibold">
                                    {formatUserDisplayName(target.username)}
                                    {!target.can_edit && (
                                      <span
                                        className={`rounded px-1 py-0.2 text-[10px] font-medium ${
                                          selected ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-700'
                                        }`}
                                      >
                                        只读
                                      </span>
                                    )}
                                    {target.ordoro_configured && (
                                      <span
                                        className={`rounded px-1 py-0.2 text-[10px] font-medium ${
                                          selected ? 'bg-white/20 text-white' : 'bg-violet-50 text-violet-700'
                                        }`}
                                      >
                                        Ordoro
                                      </span>
                                    )}
                                  </span>
                                  <span
                                    className={`block truncate text-[11px] ${
                                      selected ? 'text-slate-300' : 'text-slate-400'
                                    }`}
                                  >
                                    {target.trade_positions.length > 0
                                      ? target.trade_positions.join('、')
                                      : target.email}
                                  </span>
                                </span>
                              </button>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div ref={profileRef} className="relative">
                <button
                  type="button"
                  onClick={() => setProfileOpen((open) => !open)}
                  className="inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200/90 bg-white pl-1.5 pr-2.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#2F567E] text-[11px] font-semibold text-white">
                    {(user?.real_user?.avatar || user?.avatar) ? (
                      <img
                        src={user?.real_user?.avatar || user?.avatar}
                        alt={realDisplayName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      (realDisplayName || 'U').slice(0, 1).toUpperCase()
                    )}
                  </span>
                  <span className="max-w-24 truncate">{realDisplayName}</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>

                {profileOpen && (
                  <div className="absolute right-0 top-full z-[85] mt-1.5 w-52 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/10">
                    <div className="border-b border-slate-100 px-2.5 py-2">
                      <div className="truncate text-xs font-semibold text-slate-900">{realDisplayName}</div>
                      <div className="truncate text-[11px] text-slate-400">
                        {user?.real_user?.email || user?.email || (admin ? '系统管理员' : '成员账号')}
                      </div>
                    </div>
                    <Link
                      href="/settings"
                      onClick={() => setProfileOpen(false)}
                      className="mt-1 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <UserRound className="h-3.5 w-3.5 text-slate-400" />
                      个人设置与我的权限
                    </Link>
                    {admin && (
                      <>
                        <Link
                          href="/admin/company"
                          onClick={() => setProfileOpen(false)}
                          className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          <Building2 className="h-3.5 w-3.5 text-[#2F567E]" />
                          企业模式与模块中心
                        </Link>
                        <Link
                          href="/admin/permissions?tab=trade"
                          onClick={() => setProfileOpen(false)}
                          className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          <Settings className="h-3.5 w-3.5 text-slate-400" />
                          权限与授权中心
                        </Link>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleLogout()}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-rose-600 hover:bg-rose-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      退出登录
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
          )}
        </NotificationTickerAware>

        {/* Impersonation Status Banner (Desktop) */}
        {actAs && (
          <div className="h-9 border-b border-amber-300/80 bg-amber-50/95 px-4 text-xs text-amber-950 backdrop-blur">
            <div className="flex h-full items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                <span className="truncate">
                  正在附着操控业务员 <strong className="font-semibold">{formatUserDisplayName(actAs.username)}</strong> 的账号
                </span>
                <span className="shrink-0 rounded bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950">
                  {user?.impersonation_can_edit === false || actAs.can_edit === false ? '只读查看' : '完全编辑'}
                </span>
                <span className="hidden truncate text-amber-800/90 lg:inline">
                  · 当前订单、客户、表格、Ordoro 与邮箱操作均作用于该账号
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setImpersonateOpen(true)}
                  className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                >
                  切换业务员
                </button>
                <button
                  type="button"
                  disabled={switchingActAs}
                  onClick={() => void switchToTarget(null)}
                  className="inline-flex items-center gap-1 rounded-md bg-[#2F567E] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                >
                  <X className="h-3 w-3" />
                  退出附着
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Impersonation Banner & Quick Switcher (< md) */}
      {actAs && (
        <div className="fixed inset-x-0 top-0 z-[55] flex min-h-[42px] items-center justify-between gap-2 border-b border-amber-300/80 bg-amber-50/95 px-3 py-2 pt-[max(0.5rem,var(--safe-top))] text-xs text-amber-950 backdrop-blur md:hidden print:hidden">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
            <span className="truncate">
              附着：<strong className="font-semibold">{formatUserDisplayName(actAs.username)}</strong>
            </span>
            <span className="shrink-0 rounded bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-semibold">
              {user?.impersonation_can_edit === false || actAs.can_edit === false ? '只读' : '编辑'}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href="/settings"
              className="rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900"
            >
              切换
            </Link>
            <button
              type="button"
              disabled={switchingActAs}
              onClick={() => void switchToTarget(null)}
              className="inline-flex items-center gap-1 rounded-md bg-[#2F567E] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
            >
              <X className="h-3 w-3" />
              退出
            </button>
          </div>
        </div>
      )}
    </GlobalNotificationProvider>
  )
}
