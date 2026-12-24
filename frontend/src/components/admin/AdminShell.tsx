'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, CircleHelp, Shield, Sparkles } from 'lucide-react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import { findActiveAdminModule, groupedAdminModules, isModuleActive } from './adminNav'
import { AdminProviders } from './feedback'
import { HelpPanel, type HelpContent } from './HelpPanel'

// Kept as a re-export: older imports pull it from the shell.
export { isModuleActive }

interface AdminShellProps {
  title: string
  description: string
  children: ReactNode
  /** Optional block rendered above the page content (legacy; prefer StatGrid in children). */
  summary?: ReactNode
  /** Page-level "使用说明" content; renders the help button + collapsible panel. */
  help?: HelpContent
  /** Primary page actions shown in the header (right side). */
  actions?: ReactNode
}

const HELP_STORAGE_PREFIX = 'yaerp.admin.help:'

function useHelpState(pathname: string) {
  // Default collapsed on both desktop & mobile so data tables and KPI cards
  // start immediately above the fold; explicit toggle choice is remembered per page.
  const [open, setOpen] = useState(false)
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(HELP_STORAGE_PREFIX + pathname)
      setOpen(stored === '1')
    } catch {
      setOpen(false)
    }
  }, [pathname])
  const update = useCallback(
    (next: boolean) => {
      setOpen(next)
      try {
        window.localStorage.setItem(HELP_STORAGE_PREFIX + pathname, next ? '1' : '0')
      } catch {
        // storage may be unavailable (private mode); state still works in memory
      }
    },
    [pathname],
  )
  return [open, update] as const
}

/** Horizontal module sub-navigation bar (unified across desktop & mobile — avoids duplicating AppShellNav's left sidebar). */
function AdminModuleSubNav({ pathname }: { pathname: string }) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const groups = groupedAdminModules()

  useEffect(() => {
    const scroller = scrollerRef.current
    const active = scroller?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!scroller || !active) return
    scroller.scrollLeft = active.offsetLeft - (scroller.clientWidth - active.offsetWidth) / 2
  }, [pathname])

  return (
    <nav aria-label="后台模块" className="border-t border-slate-100/90 bg-slate-50/50">
      <div
        ref={scrollerRef}
        className="mx-auto flex max-w-[1600px] items-center gap-0.5 overflow-x-auto px-3 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:px-6"
      >
        {groups.flatMap((group, groupIndex) => [
          groupIndex > 0 ? <span key={`${group.id}-sep`} aria-hidden className="mx-0.5 my-1.5 h-3.5 w-px shrink-0 bg-slate-200/90" /> : null,
          ...group.modules.map((module) => {
            const Icon = module.icon
            const active = isModuleActive(pathname, module.href)
            return (
              <Link
                key={module.id}
                href={module.href}
                aria-current={active ? 'page' : undefined}
                title={module.description}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs font-medium transition [-webkit-tap-highlight-color:transparent] ${
                  active
                    ? 'bg-[#2F567E] text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900 hover:ring-1 hover:ring-slate-200/80'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                <span>{module.id === 'admin' ? '后台总览' : module.label}</span>
              </Link>
            )
          }),
        ])}
      </div>
    </nav>
  )
}

export function AdminShell({ title, description, children, summary, help, actions }: AdminShellProps) {
  const pathname = usePathname() || '/admin'
  const [helpOpen, setHelpOpen] = useHelpState(pathname)
  const activeModule = findActiveAdminModule(pathname)
  const TitleIcon = activeModule?.icon || Shield

  const openHelp = () => {
    setHelpOpen(true)
    window.setTimeout(() => document.getElementById('admin-help')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
  }

  return (
    <AuthGuard requireRole="admin">
      <AdminProviders>
        <>
          <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] text-slate-900 md:min-h-[calc(100dvh-var(--app-topbar-height))]">
            <header className="sticky top-[var(--mobile-impersonation-offset)] z-20 border-b border-slate-200/80 bg-white/95 pt-[var(--safe-top)] backdrop-blur md:top-[var(--app-topbar-height)] md:pt-0">
              <div className="mx-auto flex min-h-12 max-w-[1600px] items-center justify-between gap-3 px-3 py-2 md:px-6">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Link
                    href="/"
                    className="ui-tooltip inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-slate-900 md:hidden"
                    title="返回业务工作台"
                    aria-label="返回业务工作台"
                    data-tooltip="返回业务工作台"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Link>
                  <div className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E] sm:flex">
                    <TitleIcon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="truncate text-sm font-semibold tracking-tight text-slate-900 md:text-base">{title}</h1>
                    <p className="truncate text-[11px] text-slate-500">{description}</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  {actions}
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new Event('yaerp:toggle-ai-panel'))}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-indigo-600 transition hover:bg-slate-50 md:hidden"
                    title="打开 AI 助手"
                    aria-label="打开 AI 助手"
                  >
                    <Sparkles className="h-4 w-4" />
                  </button>
                  {help && (
                    <button
                      type="button"
                      onClick={() => (helpOpen ? setHelpOpen(false) : openHelp())}
                      aria-pressed={helpOpen}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition sm:px-3 ${helpOpen ? 'border-[#2F567E]/35 bg-[#2F567E]/[0.07] text-[#2F567E]' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                      title={helpOpen ? '收起使用说明' : '查看使用说明'}
                    >
                      <CircleHelp className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">使用说明</span>
                    </button>
                  )}
                </div>
              </div>

              <AdminModuleSubNav pathname={pathname} />
            </header>

            <div className="mx-auto max-w-[1600px] p-3 md:p-6">
              <main className="min-w-0 space-y-4">
                {help && helpOpen && <HelpPanel content={help} open={helpOpen} onToggle={() => setHelpOpen(false)} />}
                {summary && <section className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">{summary}</section>}
                {children}
              </main>
            </div>
          </div>
        </>
      </AdminProviders>
    </AuthGuard>
  )
}
