'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  Circle,
  Command,
  FileCheck2,
  Layers,
  LayoutDashboard,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react'
import { AuthGuard } from '@/components/auth/AuthGuard'
import {
  ERP_MODULE_REGISTRY,
  getCompanyModePreset,
  getModuleMeta,
} from '@/components/platform/erpModuleRegistry'
import { ModuleDisabledState } from '@/components/platform/ModuleDisabledState'
import { usePlatform } from '@/components/platform/PlatformProvider'
import { getStoredUser, isRealAdmin } from '@/lib/auth'
import platformApi, { notifyPlatformConfigChanged } from '@/lib/erp/platformApi'
import type {
  ErpOnboardingStatus,
  ErpWorkspaceModuleCard,
  ErpWorkspaceNumberCard,
  ErpWorkspaceQuickItem,
  ErpWorkspaceShortcut,
  ErpWorkspaceSummary,
} from '@/types/erpPlatform'

function kpiToneStyle(tone?: string) {
  switch (tone) {
    case 'danger':
    case 'rose':
      return { ring: 'border-rose-200/80 hover:border-rose-300', badge: 'bg-rose-50 text-rose-700', num: 'text-rose-700' }
    case 'warning':
    case 'amber':
      return { ring: 'border-amber-200/80 hover:border-amber-300', badge: 'bg-amber-50 text-amber-700', num: 'text-amber-700' }
    case 'success':
    case 'emerald':
      return { ring: 'border-emerald-200/80 hover:border-emerald-300', badge: 'bg-emerald-50 text-emerald-700', num: 'text-emerald-700' }
    case 'info':
    case 'sky':
    case 'indigo':
      return { ring: 'border-sky-200/80 hover:border-sky-300', badge: 'bg-sky-50 text-[#2F567E]', num: 'text-[#2F567E]' }
    default:
      return { ring: 'border-slate-200/80 hover:border-slate-300', badge: 'bg-slate-100 text-slate-600', num: 'text-slate-900' }
  }
}

function quickBadgeStyle(tone?: string) {
  switch (tone) {
    case 'danger':
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200/80'
    case 'warning':
    case 'amber':
      return 'bg-amber-50 text-amber-700 border-amber-200/80'
    case 'success':
    case 'emerald':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
    case 'info':
    case 'sky':
      return 'bg-sky-50 text-sky-700 border-sky-200/80'
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200/80'
  }
}

export default function EnterpriseWorkspacePage() {
  const {
    company,
    mode,
    enabledModules,
    isModuleEnabled,
    can,
    loaded: platformLoaded,
    onboarding: bootstrapOnboarding,
  } = usePlatform()
  const admin = isRealAdmin(getStoredUser())

  const [summary, setSummary] = useState<ErpWorkspaceSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [onboardingExpanded, setOnboardingExpanded] = useState(false)
  const [dismissingOnboarding, setDismissingOnboarding] = useState(false)

  const loadSummary = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true)
    else setLoading(true)
    try {
      const res = await platformApi.getWorkspaceSummary()
      if (res.code === 0 && res.data) {
        setSummary(res.data)
      }
    } catch {
      // keep fallback rendering from PlatformProvider
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadSummary()
  }, [loadSummary, mode, enabledModules.size])

  const modeMeta = getCompanyModePreset(summary?.company_mode || mode)
  const companyName = summary?.company_name || company?.company_name || 'YaERP 2.0 企业工作台'
  const onboarding: ErpOnboardingStatus | null = summary?.onboarding || bootstrapOnboarding || null

  const handleDismissOnboarding = async () => {
    if (dismissingOnboarding) return
    setDismissingOnboarding(true)
    try {
      const res = await platformApi.updateOnboarding({ dismissed: true })
      if (res.code === 0) {
        setSummary((prev) =>
          prev
            ? {
                ...prev,
                onboarding: {
                  ...(prev.onboarding || { done_count: 0, total_count: 0, steps: [] }),
                  dismissed: true,
                },
              }
            : prev,
        )
        notifyPlatformConfigChanged()
      }
    } finally {
      setDismissingOnboarding(false)
    }
  }

  // Fallback shortcuts & module cards derived from enabled modules so UI is always populated
  const shortcuts = useMemo<ErpWorkspaceShortcut[]>(() => {
    if (summary?.shortcuts && summary.shortcuts.length > 0) {
      return summary.shortcuts.filter(
        (s) => !s.module_key || (isModuleEnabled(s.module_key) && can(s.module_key, 'read')),
      )
    }
    const items: ErpWorkspaceShortcut[] = []
    if (isModuleEnabled('trade')) {
      items.push({ id: 'new-trade', label: '新建外贸业务单', module_key: 'trade', href: '/trade?view=orders', action_type: 'new' })
    }
    for (const meta of ERP_MODULE_REGISTRY) {
      if (!meta.isErpDomain || !isModuleEnabled(meta.module_key) || !can(meta.module_key, 'create')) continue
      const firstCreate = meta.subActions.find((s) => s.kind === 'create')
      if (firstCreate) {
        items.push({
          id: `create-${meta.module_key}`,
          label: firstCreate.label,
          module_key: meta.module_key,
          href: firstCreate.href,
          action_type: 'new',
        })
      }
    }
    return items.slice(0, 8)
  }, [can, isModuleEnabled, summary?.shortcuts])

  const numberCards = useMemo<ErpWorkspaceNumberCard[]>(() => {
    if (!summary?.number_cards) return []
    return summary.number_cards.filter(
      (c) => !c.module_key || isModuleEnabled(c.module_key),
    )
  }, [isModuleEnabled, summary?.number_cards])

  const pendingApprovals = useMemo<ErpWorkspaceQuickItem[]>(() => {
    return summary?.pending_approvals_list || []
  }, [summary?.pending_approvals_list])

  const alertsList = useMemo<ErpWorkspaceQuickItem[]>(() => {
    return summary?.alerts_list || []
  }, [summary?.alerts_list])

  const moduleCards = useMemo<ErpWorkspaceModuleCard[]>(() => {
    if (summary?.module_cards && summary.module_cards.length > 0) {
      return summary.module_cards.filter(
        (c) => isModuleEnabled(c.module_key) && can(c.module_key, 'read'),
      )
    }
    return ERP_MODULE_REGISTRY.filter(
      (meta) =>
        meta.module_key !== 'erp_workspace' &&
        isModuleEnabled(meta.module_key) &&
        can(meta.module_key, 'read'),
    ).map((meta) => ({
      module_key: meta.module_key,
      label: meta.label,
      short_label: meta.shortLabel,
      group_id: meta.group_id,
      icon: meta.module_key,
      href: meta.href,
      description: meta.description,
      links: meta.subActions.slice(0, 3).map((sub) => ({ label: sub.label, href: sub.href })),
    }))
  }, [can, isModuleEnabled, summary?.module_cards])

  const showOnboardingStrip =
    admin &&
    onboarding &&
    !onboarding.dismissed &&
    onboarding.total_count > 0 &&
    onboarding.done_count < onboarding.total_count

  if (platformLoaded && !isModuleEnabled('erp_workspace')) {
    return (
      <AuthGuard>
        <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] md:min-h-[calc(100dvh-var(--app-topbar-height))]">
          <ModuleDisabledState moduleKey="erp_workspace" />
        </div>
      </AuthGuard>
    )
  }

  return (
    <AuthGuard>
      <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] pb-24 md:min-h-[calc(100dvh-var(--app-topbar-height))] md:pb-8">
        <div className="mx-auto max-w-[1440px] space-y-4 px-3 pt-3 md:px-6 md:pt-5">
          {/* Compact Top Enterprise Strip */}
          <header className="flex flex-col gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2F567E] text-white shadow-2xs">
                <LayoutDashboard className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-base font-bold tracking-tight text-slate-900">
                    {companyName}
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#2F567E]/25 bg-[#2F567E]/[0.07] px-2.5 py-0.5 text-[11px] font-semibold text-[#2F567E]">
                    <Layers className="h-3 w-3" />
                    {modeMeta.label}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  已启用 {enabledModules.size} 个企业模块 · 所有指标与入口实时按企业模式与岗位权限装配
                </p>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event('yaerp:open-command-palette'))}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-white hover:text-slate-900"
              >
                <Search className="h-3.5 w-3.5" />
                <span>快速检索</span>
                <kbd className="hidden rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] text-slate-400 sm:inline">
                  <Command className="inline h-2.5 w-2.5" />K
                </kbd>
              </button>
              {admin && (
                <Link
                  href="/admin/company"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254566]"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  切换企业模式
                </Link>
              )}
              <button
                type="button"
                onClick={() => void loadSummary(true)}
                disabled={refreshing}
                aria-label="刷新工作台数据"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </header>

          {/* Compact Dismissible Single-Line Onboarding Strip (NEVER a giant video wall!) */}
          {showOnboardingStrip && onboarding && (
            <section className="overflow-hidden rounded-xl border border-sky-200/80 bg-sky-50/60">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs text-[#224264]">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Sparkles className="h-4 w-4 shrink-0 text-[#2F567E]" />
                  <span className="font-semibold">
                    企业启航进度：已完成 {onboarding.done_count} / {onboarding.total_count} 项基础配置
                  </span>
                  <span className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-sky-200/80 sm:inline-block">
                    <span
                      className="block h-full bg-[#2F567E]"
                      style={{
                        width: `${Math.round((onboarding.done_count / Math.max(1, onboarding.total_count)) * 100)}%`,
                      }}
                    />
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setOnboardingExpanded((v) => !v)}
                    className="font-semibold text-[#2F567E] hover:underline"
                  >
                    {onboardingExpanded ? '收起清单' : '去完善'}
                  </button>
                  <button
                    type="button"
                    disabled={dismissingOnboarding}
                    onClick={() => void handleDismissOnboarding()}
                    className="inline-flex items-center gap-0.5 text-slate-500 hover:text-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                    忽略
                  </button>
                </div>
              </div>
              {onboardingExpanded && (
                <div className="grid gap-2 border-t border-sky-200/60 bg-white/75 px-4 py-3 sm:grid-cols-2 lg:grid-cols-4">
                  {onboarding.steps.map((step) => (
                    <Link
                      key={step.key}
                      href={step.href}
                      className="flex items-center gap-2 rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs transition hover:border-[#2F567E]/40"
                    >
                      {step.completed ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <Circle className="h-4 w-4 shrink-0 text-slate-300" />
                      )}
                      <span className={`min-w-0 flex-1 truncate font-medium ${step.completed ? 'text-slate-500 line-through' : 'text-slate-800'}`}>
                        {step.label}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    </Link>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* ① Above-the-Fold Quick Action Shortcuts */}
          {shortcuts.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between px-0.5">
                <h2 className="text-xs font-semibold tracking-wide text-slate-500">快捷入口</h2>
                <span className="text-[11px] text-slate-400">按已启用模块与当前账号权限自动生成</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {shortcuts.map((shortcut) => {
                  const meta = getModuleMeta(shortcut.module_key)
                  const Icon = meta?.icon || Plus
                  const isCreate = shortcut.action_type === 'new' || shortcut.action_type === 'create'
                  return (
                    <Link
                      key={shortcut.id}
                      href={shortcut.href}
                      className="group inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3.5 text-xs font-semibold text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#2F567E]/40 hover:bg-[#2F567E]/[0.03] hover:text-[#2F567E]"
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                          isCreate
                            ? 'bg-[#2F567E]/10 text-[#2F567E] group-hover:bg-[#2F567E] group-hover:text-white'
                            : meta?.tileClass || 'bg-slate-100 text-slate-600'
                        } transition`}
                      >
                        {isCreate ? <Plus className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
                      </span>
                      <span>{shortcut.label}</span>
                    </Link>
                  )
                })}
              </div>
            </section>
          )}

          {/* ② Real-time KPI Number Cards */}
          <section>
            <div className="mb-2 flex items-center justify-between px-0.5">
              <h2 className="text-xs font-semibold tracking-wide text-slate-500">经营指标卡片</h2>
              {loading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  正在汇总实时指标...
                </span>
              )}
            </div>
            {numberCards.length > 0 ? (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {numberCards.map((card) => {
                  const tone = kpiToneStyle(card.tone)
                  const meta = getModuleMeta(card.module_key)
                  const Icon = meta?.icon || Building2
                  return (
                    <Link
                      key={card.id}
                      href={card.href || meta?.href || '/erp'}
                      className={`group flex min-w-0 flex-col justify-between rounded-xl border bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition ${tone.ring}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-slate-500">
                          {card.label}
                        </span>
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${tone.badge}`}>
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                      </div>
                      <div className="mt-2.5 flex items-baseline justify-between gap-2">
                        <span className={`truncate text-2xl font-bold tracking-tight tabular-nums ${tone.num}`}>
                          {card.formatted_value ?? card.value.toLocaleString('zh-CN')}
                        </span>
                        {card.unit && (
                          <span className="shrink-0 text-xs font-medium text-slate-400">
                            {card.unit}
                          </span>
                        )}
                      </div>
                    </Link>
                  )
                })}
              </div>
            ) : !loading ? (
              <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-6 text-center text-xs text-slate-400">
                当前模块暂无待统计指标，开始录入业务单据后将实时更新。
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200/80 bg-white p-4" />
                ))}
              </div>
            )}
          </section>

          {/* ③ Dual-Column Quick Lists (Pending Approvals + Business Alerts) */}
          <section className="grid gap-3 lg:grid-cols-2">
            {/* Pending Approvals */}
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                    <FileCheck2 className="h-4 w-4" />
                  </span>
                  <h2 className="text-sm font-semibold text-slate-900">待我审批的业务单据</h2>
                  {pendingApprovals.length > 0 && (
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-rose-600">
                      {pendingApprovals.length}
                    </span>
                  )}
                </div>
                <Link
                  href="/tasks?tab=erpApprovals"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2F567E] hover:underline"
                >
                  查看全部
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
              {pendingApprovals.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                  <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-500/70" />
                  <div className="text-xs font-medium text-slate-600">当前没有待审批的业务单据</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    命中审批流规则的单据将第一时间推送至此
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {pendingApprovals.slice(0, 6).map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href || '/tasks?tab=erpApprovals'}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-slate-800">
                              {item.title}
                            </span>
                            {item.badge && (
                              <span
                                className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${quickBadgeStyle(
                                  item.badge_tone,
                                )}`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                          {item.subtitle && (
                            <div className="mt-0.5 truncate text-xs text-slate-400">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.amount_text && (
                            <span className="font-mono text-xs font-semibold tabular-nums text-slate-800">
                              {item.amount_text}
                            </span>
                          )}
                          <ChevronRight className="h-4 w-4 text-slate-300" />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Alerts & Exceptions */}
            <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                    <AlertTriangle className="h-4 w-4" />
                  </span>
                  <h2 className="text-sm font-semibold text-slate-900">近期预警与待跟进事项</h2>
                  {alertsList.length > 0 && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-700">
                      {alertsList.length}
                    </span>
                  )}
                </div>
                <Link
                  href="/tasks"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2F567E] hover:underline"
                >
                  任务中心
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>
              {alertsList.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                  <Sparkles className="mb-2 h-8 w-8 text-sky-500/60" />
                  <div className="text-xs font-medium text-slate-600">业务运行平稳，暂无异常预警</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    低库存预警、逾期应收、SLA 超时提醒将自动汇聚于此
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {alertsList.slice(0, 6).map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href || '/tasks'}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-slate-800">
                              {item.title}
                            </span>
                            {item.badge && (
                              <span
                                className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${quickBadgeStyle(
                                  item.badge_tone,
                                )}`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                          {item.subtitle && (
                            <div className="mt-0.5 truncate text-xs text-slate-400">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.amount_text && (
                            <span className="font-mono text-xs font-semibold tabular-nums text-slate-700">
                              {item.amount_text}
                            </span>
                          )}
                          <ChevronRight className="h-4 w-4 text-slate-300" />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* ④ Enabled Business Module Cards */}
          <section>
            <div className="mb-2.5 flex items-center justify-between px-0.5">
              <h2 className="text-xs font-semibold tracking-wide text-slate-500">
                已启用的业务模块（{moduleCards.length}）
              </h2>
              {admin && (
                <Link
                  href="/admin/company"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2F567E] hover:underline"
                >
                  增减模块
                  <ArrowRight className="h-3 w-3" />
                </Link>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {moduleCards.map((card) => {
                const meta = getModuleMeta(card.module_key)
                const Icon = meta?.icon || Layers
                return (
                  <div
                    key={card.module_key}
                    className="flex flex-col justify-between rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-[#2F567E]/35"
                  >
                    <div>
                      <Link href={card.href} className="group flex items-start gap-3">
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                            meta?.tileClass || 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-semibold text-slate-900 group-hover:text-[#2F567E]">
                              {card.label}
                            </span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-[#2F567E]" />
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-slate-500">
                            {card.description || meta?.description}
                          </p>
                        </div>
                      </Link>
                    </div>
                    {card.links && card.links.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                        {card.links.slice(0, 3).map((sub) => (
                          <Link
                            key={sub.href + sub.label}
                            href={sub.href}
                            className="rounded-md bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-[#2F567E]/10 hover:text-[#2F567E]"
                          >
                            {sub.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        </div>
      </div>
    </AuthGuard>
  )
}
