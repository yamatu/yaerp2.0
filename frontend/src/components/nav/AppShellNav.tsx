'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  ChevronDown,
  Command,
  LogOut,
  Search,
  Settings,
  Shield,
  UserCheck,
  UserRound,
  X,
} from 'lucide-react'
import api from '@/lib/api'
import {
  ACT_AS_CHANGED_EVENT,
  clearTokens,
  fetchCurrentUser,
  getActAsUser,
  getRefreshToken,
  getStoredUser,
  isAuthenticated,
  isRealAdmin,
  setActAsUser,
} from '@/lib/auth'
import type { AuthUser, ImpersonationTarget } from '@/types'
import { BUSINESS_MODULES } from './appModules'

const HIDDEN_PREFIXES = ['/login', '/sheets/', '/trade/labels/']
const PRIMARY_IDS = new Set(['workbench', 'trade', 'mail', 'channels', 'tasks'])

export function isAppTopBarHidden(pathname: string) {
  return HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

export default function AppShellNav() {
  const [mounted, setMounted] = useState(false)
  const pathname = usePathname() || '/'

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) return null
  if (!isAuthenticated() || isAppTopBarHidden(pathname)) {
    return null
  }

  return <AppShellNavInner pathname={pathname} />
}

function AppShellNavInner({ pathname }: { pathname: string }) {
  const router = useRouter()
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser())
  const [actAs, setActAs] = useState<ImpersonationTarget | null>(() => getActAsUser())
  const [targets, setTargets] = useState<ImpersonationTarget[]>([])
  const [targetsLoaded, setTargetsLoaded] = useState(false)
  const [impersonateOpen, setImpersonateOpen] = useState(false)
  const [targetSearch, setTargetSearch] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)

  const impersonateRef = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  const profileRef = useRef<HTMLDivElement>(null)

  const refreshShellState = useCallback(async () => {
    setActAs(getActAsUser())
    try {
      const latest = await fetchCurrentUser()
      if (latest) setUser(latest)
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
  }, [])

  useEffect(() => {
    void refreshShellState()
    const onActAsChanged = () => {
      setActAs(getActAsUser())
      void fetchCurrentUser().then((u) => u && setUser(u)).catch(() => undefined)
    }
    window.addEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged)
    return () => window.removeEventListener(ACT_AS_CHANGED_EVENT, onActAsChanged)
  }, [refreshShellState])

  useEffect(() => {
    document.body.classList.add('has-app-topbar')
    document.body.classList.toggle('has-impersonation-banner', Boolean(actAs))
    return () => {
      document.body.classList.remove('has-app-topbar')
      document.body.classList.remove('has-impersonation-banner')
    }
  }, [actAs])

  useEffect(() => {
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target as Node
      if (impersonateRef.current && !impersonateRef.current.contains(target)) {
        setImpersonateOpen(false)
      }
      if (moreRef.current && !moreRef.current.contains(target)) {
        setMoreOpen(false)
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutside)
    return () => document.removeEventListener('pointerdown', closeOnOutside)
  }, [])

  const admin = isRealAdmin(user)
  const canImpersonate = admin || targets.length > 0 || Boolean(actAs)

  const primaryModules = useMemo(
    () => BUSINESS_MODULES.filter((m) => PRIMARY_IDS.has(m.id)),
    [],
  )
  const moreModules = useMemo(
    () => BUSINESS_MODULES.filter((m) => !PRIMARY_IDS.has(m.id) && m.id !== 'settings'),
    [],
  )

  const filteredTargets = useMemo(() => {
    const q = targetSearch.trim().toLowerCase()
    if (!q) return targets
    return targets.filter((item) =>
      `${item.username} ${item.email} ${item.trade_positions.join(' ')}`.toLowerCase().includes(q),
    )
  }, [targetSearch, targets])

  const switchToTarget = (target: ImpersonationTarget | null) => {
    setImpersonateOpen(false)
    setTargetSearch('')
    setActAsUser(target)
    router.refresh()
    // Full reload ensures all in-page stateful caches (trade/mail/workbench) re-fetch cleanly under the new identity.
    window.location.reload()
  }

  const handleLogout = async () => {
    const refreshToken = getRefreshToken()
    try {
      await api.post('/auth/logout', refreshToken ? { refresh_token: refreshToken } : {})
    } catch {
      // ignore
    } finally {
      clearTokens()
      router.replace('/login')
    }
  }

  const realDisplayName = user?.real_user?.username || user?.username || '账号'

  return (
    <div className="sticky top-0 z-50 hidden flex-col md:flex">
      <div className="h-[52px] border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-[1680px] items-center justify-between gap-4 px-5">
          {/* Left: Brand + Primary Navigation */}
          <div className="flex min-w-0 items-center gap-4">
            <Link href="/" className="group flex shrink-0 items-center gap-2 whitespace-nowrap">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold tracking-tight text-white shadow-sm transition group-hover:bg-slate-800">
                YA
              </span>
              <span className="text-sm font-semibold tracking-tight text-slate-900">
                YaERP
                <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                  2.0
                </span>
              </span>
            </Link>

            <nav aria-label="主导航" className="flex items-center gap-1">
              {primaryModules.map((mod) => {
                const Icon = mod.icon
                const active = mod.href === '/' ? pathname === '/' : pathname.startsWith(mod.href)
                return (
                  <Link
                    key={mod.id}
                    href={mod.href}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-medium transition ${
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? 'text-white' : 'text-slate-400'}`} />
                    {mod.id === 'workbench' ? '工作台' : mod.id === 'trade' ? '外贸业务' : mod.label}
                  </Link>
                )
              })}

              <div ref={moreRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMoreOpen((open) => !open)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-medium transition ${
                    moreModules.some((m) => pathname.startsWith(m.href))
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                  }`}
                >
                  更多模块
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>
                {moreOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-60 rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/5">
                    {moreModules.map((mod) => {
                      const Icon = mod.icon
                      const active = pathname.startsWith(mod.href)
                      return (
                        <Link
                          key={mod.id}
                          href={mod.href}
                          onClick={() => setMoreOpen(false)}
                          className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition ${
                            active ? 'bg-slate-100 font-semibold text-slate-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0 text-slate-400" />
                          <span className="min-w-0 flex-1 truncate">{mod.label}</span>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>

              {admin && (
                <Link
                  href="/admin"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition ${
                    pathname.startsWith('/admin') || pathname.startsWith('/proxy')
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                  }`}
                >
                  <Shield className={`h-3.5 w-3.5 ${pathname.startsWith('/admin') ? 'text-white' : 'text-slate-400'}`} />
                  管理后台
                </Link>
              )}
            </nav>
          </div>

          {/* Right: Command Palette + Impersonation Switcher + User */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('yaerp:open-command-palette'))}
              className="inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200/90 bg-slate-50/70 px-2.5 text-xs text-slate-500 transition hover:border-slate-300 hover:bg-white hover:text-slate-800"
              title="全局搜索与快捷跳转 (Ctrl/⌘ + K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">快速搜索</span>
              <kbd className="hidden rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] font-medium text-slate-400 xl:inline">
                <Command className="inline h-2.5 w-2.5" />K
              </kbd>
            </button>

            {canImpersonate && targetsLoaded && (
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
                  <span>{actAs ? `附着：${actAs.username}` : '附着业务员'}</span>
                  <ChevronDown className="h-3 w-3 opacity-60" />
                </button>

                {impersonateOpen && (
                  <div className="absolute right-0 top-full mt-1.5 w-80 overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/10">
                    <div className="border-b border-slate-100 px-3 py-2.5">
                      <div className="text-xs font-semibold text-slate-900">附着业务员视角</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        切换后将直接以对方身份查看与编辑订单、客户、Ordoro 与邮件
                      </div>
                      <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <Search className="h-3.5 w-3.5 text-slate-400" />
                        <input
                          value={targetSearch}
                          onChange={(event) => setTargetSearch(event.target.value)}
                          placeholder="搜索业务员姓名或岗位..."
                          className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 outline-none"
                        />
                      </div>
                    </div>

                    <div className="max-h-72 overflow-y-auto p-1.5">
                      {actAs && (
                        <button
                          type="button"
                          onClick={() => switchToTarget(null)}
                          className="mb-1 flex w-full items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100"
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
                              onClick={() => switchToTarget(target)}
                              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                                selected ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold ${
                                  selected ? 'bg-white/15 text-white' : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {target.username.slice(0, 1).toUpperCase()}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5 truncate text-xs font-semibold">
                                  {target.username}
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
                className="inline-flex h-8 items-center gap-2 rounded-lg border border-slate-200/90 bg-white pl-1.5 pr-2.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded bg-slate-900 text-[11px] font-semibold text-white">
                  {(realDisplayName || 'U').slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-24 truncate">{realDisplayName}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-full mt-1.5 w-52 overflow-hidden rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/10">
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
                    <Link
                      href="/admin/permissions"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <Settings className="h-3.5 w-3.5 text-slate-400" />
                      订单与附着权限配置
                    </Link>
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

      {/* Impersonation Status Banner */}
      {actAs && (
        <div className="h-9 border-b border-amber-300/80 bg-amber-50/95 px-5 text-xs text-amber-950 backdrop-blur">
          <div className="mx-auto flex h-full max-w-[1680px] items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex h-2 w-2 shrink-0 rounded-full bg-amber-500" />
              <span className="truncate">
                正在附着操控业务员 <strong className="font-semibold">{actAs.username}</strong> 的账号 ·
                当前订单、客户、Ordoro 与邮箱操作均直接作用于该账号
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
                onClick={() => switchToTarget(null)}
                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
              >
                <X className="h-3 w-3" />
                退出附着
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
