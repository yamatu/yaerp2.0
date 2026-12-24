'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { BriefcaseBusiness, FolderKanban, Mail, MessageSquare, UserRound, type LucideIcon } from 'lucide-react'
import { isAuthenticated } from '@/lib/auth'

interface MobileTab {
  href: string
  label: string
  icon: LucideIcon
  badgeKey?: 'channels' | 'mail' | 'tasks'
  match: (pathname: string) => boolean
}

const TABS: MobileTab[] = [
  { href: '/', label: '工作台', icon: FolderKanban, match: (path) => path === '/' },
  { href: '/trade', label: '外贸', icon: BriefcaseBusiness, match: (path) => path.startsWith('/trade') },
  { href: '/channels', label: '消息', icon: MessageSquare, badgeKey: 'channels', match: (path) => path.startsWith('/channels') || path.startsWith('/whatsapp') },
  { href: '/mail', label: '邮件', icon: Mail, badgeKey: 'mail', match: (path) => path.startsWith('/mail') },
  { href: '/settings', label: '我的', icon: UserRound, badgeKey: 'tasks', match: (path) => path.startsWith('/settings') || path.startsWith('/admin') },
]

// Full-screen tools (sheet editor, label printing, login) keep the whole viewport.
const HIDDEN_PREFIXES = ['/login', '/sheets/', '/trade/labels/']

export function isMobileTabBarHidden(pathname: string) {
  return HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

/**
 * App-style bottom navigation for phones (< md). While it is visible the body
 * carries `has-mobile-tabbar`, which reserves space at the bottom and exposes
 * `--mobile-tabbar-offset` for other fixed elements (see globals.css).
 */
export default function MobileTabBar() {
  const pathname = usePathname() || '/'
  const [mounted, setMounted] = useState(false)
  const [inNativeShell, setInNativeShell] = useState(false)
  const [badges, setBadges] = useState<{ tasks: number; mail: number; channels: number }>({
    tasks: 0,
    mail: 0,
    channels: 0,
  })

  useEffect(() => {
    setMounted(true)
    const isNative =
      document.documentElement.classList.contains('yaerp-flutter-apk') ||
      /YaERPApp\//i.test(window.navigator.userAgent || '')
    setInNativeShell(isNative)

    const onBadges = (event: Event) => {
      const detail = (event as CustomEvent<{ tasks?: number; mail?: number; channels?: number }>).detail
      if (!detail) return
      setBadges({
        tasks: Number(detail.tasks || 0),
        mail: Number(detail.mail || 0),
        channels: Number(detail.channels || 0),
      })
    }
    window.addEventListener('yaerp:shell-badges-updated', onBadges)
    return () => window.removeEventListener('yaerp:shell-badges-updated', onBadges)
  }, [])

  const authenticated = mounted && isAuthenticated()
  const hidden = !authenticated || inNativeShell || isMobileTabBarHidden(pathname)

  useEffect(() => {
    document.body.classList.toggle('has-mobile-tabbar', !hidden)
    return () => document.body.classList.remove('has-mobile-tabbar')
  }, [hidden])

  if (hidden) return null

  return (
    <nav
      aria-label="主导航"
      className="mobile-tabbar fixed inset-x-0 bottom-0 z-[60] border-t border-slate-200/90 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-2px_10px_rgba(15,23,42,0.04)] backdrop-blur md:hidden print:hidden"
    >
      <div className="grid h-14 grid-cols-5">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const active = tab.match(pathname)
          const badgeCount = tab.badgeKey ? badges[tab.badgeKey] : 0
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={`flex select-none flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition [-webkit-tap-highlight-color:transparent] active:scale-95 ${active ? 'font-semibold text-[#2F567E]' : 'text-slate-500'}`}
            >
              <span className={`relative flex h-7 w-12 items-center justify-center rounded-full transition ${active ? 'bg-[#2F567E] text-white shadow-2xs' : ''}`}>
                <Icon className={`h-4 w-4 ${active ? 'stroke-[2.2]' : ''}`} />
                {badgeCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold leading-none text-white ring-2 ring-white tabular-nums">
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </span>
              {tab.label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
