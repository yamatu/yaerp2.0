'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  BarChart3,
  Bookmark,
  ChevronDown,
  GanttChartSquare,
  GitBranch,
  Kanban,
  List,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import platformApi from '@/lib/erp/platformApi'
import type {
  ErpModuleKey,
  ErpSavedView,
  ErpSemanticTone,
  ErpViewMode,
} from '@/types/erpPlatform'
import { getModuleMeta } from './erpModuleRegistry'
import { ModuleDisabledState } from './ModuleDisabledState'
import { usePlatform } from './PlatformProvider'

export interface ErpModuleTab {
  id: string
  label: string
  count?: number
  icon?: LucideIcon
}

export interface ErpKpiCard {
  id: string
  label: string
  value: ReactNode
  hint?: string
  tone?: ErpSemanticTone
  icon?: LucideIcon
  active?: boolean
  onClick?: () => void
}

export type ExtendedViewMode = ErpViewMode | 'gantt' | 'report'

export interface ErpModuleShellProps {
  moduleKey: ErpModuleKey
  title?: string
  description?: string
  tabs?: ErpModuleTab[]
  activeTab?: string
  onTabChange?: (tabId: string) => void
  kpiCards?: ErpKpiCard[]
  /** Enables search box in the toolbar when provided. */
  search?: string
  onSearchChange?: (val: string) => void
  searchPlaceholder?: string
  /** Optional extra filter controls rendered inside the toolbar. */
  filters?: ReactNode
  /** Optional primary / secondary buttons rendered in the header right side. */
  actions?: ReactNode
  /** View switcher (列表/看板/树形/甘特/报表). */
  viewModes?: ExtendedViewMode[]
  activeViewMode?: ExtendedViewMode
  onViewModeChange?: (mode: ExtendedViewMode) => void
  /** Optional Saved Views doctype key (enables saving/loading filter presets). */
  savedViewDoctype?: string
  currentFilters?: Record<string, unknown>
  onApplySavedView?: (view: ErpSavedView) => void
  /** Compact single-line dismissible onboarding strip for newly enabled modules. */
  onboarding?: {
    completed: number
    total: number
    label?: string
    actionLabel?: string
    onAction?: () => void
  }
  /** Optional batch action bar shown when rows are selected. */
  selectedCount?: number
  onClearSelection?: () => void
  batchActions?: ReactNode
  onRefresh?: () => void
  refreshing?: boolean
  children: ReactNode
}

const VIEW_MODE_META: Record<ExtendedViewMode, { label: string; icon: LucideIcon }> = {
  list: { label: '列表视图', icon: List },
  kanban: { label: '看板视图', icon: Kanban },
  tree: { label: '树形视图', icon: GitBranch },
  gantt: { label: '甘特视图', icon: GanttChartSquare },
  report: { label: '分析报表', icon: BarChart3 },
}

const KPI_TONE_ICON: Record<ErpSemanticTone, string> = {
  slate: 'bg-slate-100 text-slate-600',
  sky: 'bg-sky-50 text-sky-700',
  indigo: 'bg-indigo-50 text-indigo-700',
  emerald: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-700',
  rose: 'bg-rose-50 text-rose-700',
  violet: 'bg-violet-50 text-violet-700',
}

export function ErpModuleShell({
  moduleKey,
  title,
  description,
  tabs,
  activeTab,
  onTabChange,
  kpiCards,
  search,
  onSearchChange,
  searchPlaceholder = '搜索单号、名称或关键词...',
  filters,
  actions,
  viewModes,
  activeViewMode = 'list',
  onViewModeChange,
  savedViewDoctype,
  currentFilters,
  onApplySavedView,
  onboarding,
  selectedCount = 0,
  onClearSelection,
  batchActions,
  onRefresh,
  refreshing = false,
  children,
}: ErpModuleShellProps) {
  const { isModuleEnabled, loaded } = usePlatform()
  const meta = getModuleMeta(moduleKey)
  const ModuleIcon = meta?.icon || List
  const displayTitle = title || meta?.label || moduleKey
  const displayDesc = description || meta?.description || ''

  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const [onboardingDismissed, setOnboardingDismissed] = useState(false)
  const [savedViews, setSavedViews] = useState<ErpSavedView[]>([])
  const [activeSavedViewId, setActiveSavedViewId] = useState<number | null>(null)
  const [saveViewOpen, setSaveViewOpen] = useState(false)
  const [newViewName, setNewViewName] = useState('')
  const [savingView, setSavingView] = useState(false)

  useEffect(() => {
    try {
      const key = `yaerp:onboarding-dismissed:${moduleKey}`
      setOnboardingDismissed(window.localStorage.getItem(key) === '1')
    } catch {
      setOnboardingDismissed(false)
    }
  }, [moduleKey])

  const loadSavedViews = useCallback(async () => {
    if (!savedViewDoctype) return
    try {
      const res = await platformApi.listSavedViews(savedViewDoctype)
      if (res.code === 0 && Array.isArray(res.data)) {
        setSavedViews(res.data)
      }
    } catch {
      // ignore
    }
  }, [savedViewDoctype])

  useEffect(() => {
    void loadSavedViews()
  }, [loadSavedViews])

  const handleCreateSavedView = async () => {
    const trimmed = newViewName.trim()
    if (!trimmed || !savedViewDoctype || savingView) return
    setSavingView(true)
    try {
      const normalizedMode: ErpViewMode =
        activeViewMode === 'kanban' || activeViewMode === 'tree' ? activeViewMode : 'list'
      const res = await platformApi.createSavedView({
        doctype: savedViewDoctype,
        name: trimmed,
        view_mode: normalizedMode,
        filters_json: currentFilters || {},
        columns_json: [],
        is_shared: false,
        is_default: false,
      })
      if (res.code === 0 && res.data) {
        setSavedViews((prev) => [...prev, res.data!])
        setActiveSavedViewId(res.data.id)
        setNewViewName('')
        setSaveViewOpen(false)
      }
    } finally {
      setSavingView(false)
    }
  }

  const handleDeleteSavedView = async (id: number) => {
    try {
      const res = await platformApi.deleteSavedView(id)
      if (res.code === 0) {
        setSavedViews((prev) => prev.filter((v) => v.id !== id))
        if (activeSavedViewId === id) setActiveSavedViewId(null)
      }
    } catch {
      // ignore
    }
  }

  const dismissOnboarding = () => {
    setOnboardingDismissed(true)
    try {
      window.localStorage.setItem(`yaerp:onboarding-dismissed:${moduleKey}`, '1')
    } catch {
      // ignore
    }
  }

  const enabled = isModuleEnabled(moduleKey)
  const activeViewMeta = VIEW_MODE_META[activeViewMode] || VIEW_MODE_META.list
  const ActiveViewIcon = activeViewMeta.icon

  const hasToolbar =
    Boolean(onSearchChange) ||
    Boolean(filters) ||
    Boolean(savedViewDoctype)

  return (
    <AuthGuard>
      <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] pb-24 md:min-h-[calc(100dvh-var(--app-topbar-height))] md:pb-8">
        {loaded && !enabled ? (
          <ModuleDisabledState moduleKey={moduleKey} />
        ) : (
          <>
            {/* Sticky Header + Sub Tabs */}
            <header className="sticky top-[var(--mobile-impersonation-offset)] z-20 border-b border-slate-200/80 bg-white/95 pt-[var(--safe-top)] backdrop-blur md:top-[var(--app-topbar-height)] md:pt-0">
              <div className="mx-auto flex min-h-13 max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-3 py-2 md:px-6">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Link
                    href="/erp"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 md:hidden"
                    aria-label="返回企业工作台"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Link>
                  <span
                    className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg sm:flex ${
                      meta?.tileClass || 'bg-[#2F567E]/10 text-[#2F567E]'
                    }`}
                  >
                    <ModuleIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h1 className="truncate text-sm font-semibold tracking-tight text-slate-900 md:text-base">
                      {displayTitle}
                    </h1>
                    {displayDesc && (
                      <p className="hidden truncate text-[11px] text-slate-500 sm:block">
                        {displayDesc}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  {viewModes && viewModes.length > 1 && onViewModeChange && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setViewMenuOpen((o) => !o)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                      >
                        <ActiveViewIcon className="h-3.5 w-3.5 text-[#2F567E]" />
                        <span className="hidden sm:inline">{activeViewMeta.label}</span>
                        <ChevronDown className="h-3 w-3 text-slate-400" />
                      </button>
                      {viewMenuOpen && (
                        <>
                          <div
                            className="fixed inset-0 z-20"
                            onClick={() => setViewMenuOpen(false)}
                          />
                          <div className="absolute right-0 top-full z-30 mt-1 w-36 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
                            {viewModes.map((mode) => {
                              const vm = VIEW_MODE_META[mode]
                              const VIcon = vm.icon
                              const active = activeViewMode === mode
                              return (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() => {
                                    onViewModeChange(mode)
                                    setViewMenuOpen(false)
                                  }}
                                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                                    active
                                      ? 'bg-[#2F567E]/10 text-[#2F567E]'
                                      : 'text-slate-600 hover:bg-slate-50'
                                  }`}
                                >
                                  <VIcon className="h-3.5 w-3.5" />
                                  {vm.label}
                                </button>
                              )
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {onRefresh && (
                    <button
                      type="button"
                      onClick={onRefresh}
                      disabled={refreshing}
                      aria-label="刷新"
                      title="刷新数据"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    </button>
                  )}

                  {actions}
                </div>
              </div>

              {tabs && tabs.length > 0 && onTabChange && (
                <nav
                  aria-label={`${displayTitle}子功能`}
                  className="border-t border-slate-100 bg-slate-50/50"
                >
                  <div className="mx-auto flex max-w-[1600px] items-center gap-1 overflow-x-auto px-3 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:px-6">
                    {tabs.map((tab) => {
                      const TabIcon = tab.icon
                      const active = activeTab === tab.id
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => onTabChange(tab.id)}
                          aria-current={active ? 'page' : undefined}
                          className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition ${
                            active
                              ? 'bg-[#2F567E] text-white shadow-2xs'
                              : 'text-slate-600 hover:bg-white hover:text-slate-900 hover:ring-1 hover:ring-slate-200/80'
                          }`}
                        >
                          {TabIcon && (
                            <TabIcon
                              className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`}
                            />
                          )}
                          <span>{tab.label}</span>
                          {tab.count !== undefined && tab.count > 0 && (
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none ${
                                active
                                  ? 'bg-white/20 text-white'
                                  : 'bg-slate-200/80 text-slate-600'
                              }`}
                            >
                              {tab.count > 999 ? '999+' : tab.count}
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </nav>
              )}
            </header>

            <main className="mx-auto max-w-[1600px] space-y-3.5 p-3 md:p-6">
              {/* Compact Single-line Dismissible Onboarding Strip */}
              {onboarding &&
                !onboardingDismissed &&
                onboarding.completed < onboarding.total && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2 text-xs text-[#224264]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                      <span className="font-medium">
                        {onboarding.label || `已完成初始化 ${onboarding.completed}/${onboarding.total} 步`}
                      </span>
                      <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-sky-200/80 sm:inline-block">
                        <span
                          className="block h-full bg-[#2F567E]"
                          style={{
                            width: `${Math.round((onboarding.completed / Math.max(1, onboarding.total)) * 100)}%`,
                          }}
                        />
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {onboarding.onAction && (
                        <button
                          type="button"
                          onClick={onboarding.onAction}
                          className="font-semibold text-[#2F567E] hover:underline"
                        >
                          {onboarding.actionLabel || '去完善'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={dismissOnboarding}
                        className="text-slate-400 hover:text-slate-600"
                      >
                        忽略
                      </button>
                    </div>
                  </div>
                )}

              {/* KPI Number Cards Strip */}
              {kpiCards && kpiCards.length > 0 && (
                <section
                  className={`grid grid-cols-2 gap-2.5 ${
                    kpiCards.length >= 4
                      ? 'lg:grid-cols-4'
                      : kpiCards.length === 3
                        ? 'sm:grid-cols-3'
                        : 'sm:grid-cols-2'
                  }`}
                >
                  {kpiCards.map((card) => {
                    const CardIcon = card.icon
                    const interactive = Boolean(card.onClick)
                    const Tag = interactive ? 'button' : 'div'
                    return (
                      <Tag
                        key={card.id}
                        type={interactive ? 'button' : undefined}
                        onClick={card.onClick}
                        className={`flex min-w-0 items-center gap-3 rounded-xl border bg-white px-3.5 py-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition ${
                          card.active
                            ? 'border-[#2F567E] ring-1 ring-[#2F567E]/20'
                            : 'border-slate-200/80'
                        } ${interactive ? 'cursor-pointer hover:border-[#2F567E]/40' : ''}`}
                      >
                        {CardIcon && (
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                              KPI_TONE_ICON[card.tone || 'slate']
                            }`}
                          >
                            <CardIcon className="h-4 w-4" />
                          </span>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs text-slate-500">{card.label}</div>
                          <div className="mt-0.5 truncate text-lg font-bold tabular-nums text-slate-900">
                            {card.value}
                          </div>
                          {card.hint && (
                            <div className="truncate text-[11px] text-slate-400">{card.hint}</div>
                          )}
                        </div>
                      </Tag>
                    )
                  })}
                </section>
              )}

              {/* Toolbar: Search + Filters + Saved Views */}
              {hasToolbar && (
                <div className="space-y-2 rounded-xl border border-slate-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
                    {onSearchChange && (
                      <div className="relative flex h-10 w-full items-center rounded-lg border border-slate-200 bg-slate-50/70 focus-within:border-[#2F567E] focus-within:bg-white md:h-9 md:w-72">
                        <Search className="ml-2.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <input
                          type="text"
                          value={search || ''}
                          onChange={(e) => onSearchChange(e.target.value)}
                          placeholder={searchPlaceholder}
                          className="h-full min-w-0 flex-1 bg-transparent px-2 text-sm text-slate-800 outline-none placeholder:text-slate-400 md:text-xs"
                        />
                        {search && (
                          <button
                            type="button"
                            onClick={() => onSearchChange('')}
                            className="mr-1.5 inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100"
                            aria-label="清空搜索"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                    {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
                    {savedViewDoctype && (
                      <div className="flex items-center gap-1.5 md:ml-auto">
                        {saveViewOpen ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={newViewName}
                              onChange={(e) => setNewViewName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void handleCreateSavedView()
                                if (e.key === 'Escape') setSaveViewOpen(false)
                              }}
                              placeholder="视图名称，如「逾期未结」"
                              className="h-8 w-40 rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-[#2F567E]"
                            />
                            <button
                              type="button"
                              disabled={!newViewName.trim() || savingView}
                              onClick={() => void handleCreateSavedView()}
                              className="h-8 rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white disabled:opacity-50"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setSaveViewOpen(false)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400"
                              aria-label="取消"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSaveViewOpen(true)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            <Plus className="h-3 w-3" />
                            保存当前视图
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {savedViews.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                        <Bookmark className="h-3 w-3" />
                        已保存视图：
                      </span>
                      {savedViews.map((view) => {
                        const active = activeSavedViewId === view.id
                        return (
                          <span
                            key={view.id}
                            className={`inline-flex items-center overflow-hidden rounded-full border text-xs ${
                              active
                                ? 'border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]'
                                : 'border-slate-200 bg-slate-50 text-slate-600'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setActiveSavedViewId(view.id)
                                onApplySavedView?.(view)
                              }}
                              className="px-2.5 py-0.5 font-medium"
                            >
                              {view.name}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteSavedView(view.id)}
                              aria-label={`删除视图 ${view.name}`}
                              className="pr-2 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </span>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Batch Action Bar */}
              {selectedCount > 0 && batchActions && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-[#224264]">
                    <span>已选择 {selectedCount} 项</span>
                    {onClearSelection && (
                      <button
                        type="button"
                        onClick={onClearSelection}
                        className="font-medium text-slate-500 hover:text-slate-800 hover:underline"
                      >
                        取消选择
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">{batchActions}</div>
                </div>
              )}

              {/* Main Module Content */}
              <div className="min-w-0">{children}</div>
            </main>
          </>
        )}
      </div>
    </AuthGuard>
  )
}

export default ErpModuleShell
