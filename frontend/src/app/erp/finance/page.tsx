'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  AlertCircle,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  Landmark,
  Loader2,
  Receipt,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react'
import {
  ErpModuleShell,
  usePlatform,
  type ErpKpiCard,
  type ErpModuleTab,
} from '@/components/platform'
import { isReadOnlyImpersonation } from '@/lib/auth'
import financeApi from '@/lib/erp/financeApi'
import type {
  ErpAccount,
  ErpBankAccount,
  ErpCostCenter,
  ErpFinanceAccessProfile,
  ErpFinanceSummaryKPIs,
  ErpPaymentTerm,
  QuickPaymentDraftContext,
} from '@/types/erpFinance'
import { ApBillsTab } from '@/components/erp/finance/ApBillsTab'
import { ArInvoicesTab } from '@/components/erp/finance/ArInvoicesTab'
import { ExpensesBudgetsTab } from '@/components/erp/finance/ExpensesBudgetsTab'
import { JournalsCoaTab } from '@/components/erp/finance/JournalsCoaTab'
import { ReportsCenterTab } from '@/components/erp/finance/ReportsCenterTab'
import { TreasuryPaymentsTab } from '@/components/erp/finance/TreasuryPaymentsTab'
import { formatMoney, getPeriodDateRange } from '@/components/erp/finance/financeFormat'

type FinanceTabId = 'ar' | 'ap' | 'payments' | 'expenses' | 'journals' | 'reports'

const VALID_TABS: FinanceTabId[] = ['ar', 'ap', 'payments', 'expenses', 'journals', 'reports']

function defaultFallbackAccess(isAdmin: boolean, canRead: boolean, canCreate: boolean): ErpFinanceAccessProfile {
  return {
    user_id: 0,
    is_admin: isAdmin,
    is_finance: isAdmin,
    is_sales_only: false,
    is_purchasing_only: false,
    can_view_ar: isAdmin || canRead,
    can_manage_ar: isAdmin || canCreate,
    only_own_ar: false,
    can_view_ap: isAdmin,
    can_manage_ap: isAdmin,
    can_view_gl: isAdmin,
    can_manage_gl: isAdmin,
    can_view_cash: isAdmin || canRead,
    can_manage_payments: isAdmin || canCreate,
    can_cancel: isAdmin,
    can_view_profit: isAdmin,
    can_approve_expense: isAdmin,
    can_pay_expense: isAdmin,
  }
}

function FinanceCenterContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { isAdmin, can, isModuleEnabled, loaded: platformLoaded } = usePlatform()

  const readOnly = isReadOnlyImpersonation()
  const moduleEnabled = isModuleEnabled('finance')

  const [activeTab, setActiveTab] = useState<FinanceTabId>('ar')
  const [search, setSearch] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [refreshing, setRefreshing] = useState(false)

  // Summary & Master Data
  const [summary, setSummary] = useState<ErpFinanceSummaryKPIs | null>(null)
  const [accessProfile, setAccessProfile] = useState<ErpFinanceAccessProfile | null>(null)
  const [accounts, setAccounts] = useState<ErpAccount[]>([])
  const [costCenters, setCostCenters] = useState<ErpCostCenter[]>([])
  const [bankAccounts, setBankAccounts] = useState<ErpBankAccount[]>([])
  const [paymentTerms, setPaymentTerms] = useState<ErpPaymentTerm[]>([])

  // Cross-tab quick actions & deep links
  const [actionNewTab, setActionNewTab] = useState<FinanceTabId | null>(null)
  const [deepLink, setDeepLink] = useState<{ tab: FinanceTabId; id: number } | null>(null)
  const [quickPaymentDraft, setQuickPaymentDraft] = useState<QuickPaymentDraftContext | null>(null)

  // Toast feedback
  const [toast, setToast] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null)

  const showToast = useCallback((msg: string, tone: 'success' | 'error' = 'success') => {
    setToast({ msg, tone })
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const access = useMemo<ErpFinanceAccessProfile>(() => {
    if (accessProfile) return accessProfile
    if (summary?.access) return summary.access
    return defaultFallbackAccess(isAdmin, can('finance', 'read'), can('finance', 'create'))
  }, [accessProfile, can, isAdmin, summary])

  // Sync URL query params (?tab=, ?action=new, ?id=)
  useEffect(() => {
    const rawTab = (searchParams.get('tab') || '').trim().toLowerCase() as FinanceTabId
    const rawAction = (searchParams.get('action') || '').trim().toLowerCase()
    const rawId = Number(searchParams.get('id') || 0)

    let targetTab: FinanceTabId | null = null
    if (VALID_TABS.includes(rawTab)) {
      targetTab = rawTab
      setActiveTab(rawTab)
    }
    if (rawAction === 'new') {
      setActionNewTab(targetTab || activeTab)
    }
    if (Number.isFinite(rawId) && rawId > 0) {
      setDeepLink({ tab: targetTab || activeTab, id: rawId })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  const loadSummary = useCallback(async () => {
    if (!moduleEnabled) return
    const { startDate, endDate } = getPeriodDateRange('month')
    try {
      const [sumRes, accRes] = await Promise.all([
        financeApi.getSummary({ start_date: startDate, end_date: endDate }),
        financeApi.getAccessProfile(),
      ])
      if (sumRes.code === 0 && sumRes.data) {
        setSummary(sumRes.data)
        if (sumRes.data.access) setAccessProfile(sumRes.data.access)
      }
      if (accRes.code === 0 && accRes.data) {
        setAccessProfile(accRes.data)
      }
    } catch {
      // handled gracefully by fallback access
    }
  }, [moduleEnabled])

  const loadMasters = useCallback(async () => {
    if (!moduleEnabled) return
    const [acctRes, ccRes, bankRes, ptRes] = await Promise.allSettled([
      financeApi.listAccounts(),
      financeApi.listCostCenters(),
      financeApi.listBankAccounts(),
      financeApi.listPaymentTerms(),
    ])
    if (acctRes.status === 'fulfilled' && acctRes.value.code === 0 && Array.isArray(acctRes.value.data)) {
      setAccounts(acctRes.value.data)
    }
    if (ccRes.status === 'fulfilled' && ccRes.value.code === 0 && Array.isArray(ccRes.value.data)) {
      setCostCenters(ccRes.value.data)
    }
    if (bankRes.status === 'fulfilled' && bankRes.value.code === 0 && Array.isArray(bankRes.value.data)) {
      setBankAccounts(bankRes.value.data)
    }
    if (ptRes.status === 'fulfilled' && ptRes.value.code === 0 && Array.isArray(ptRes.value.data)) {
      setPaymentTerms(ptRes.value.data)
    }
  }, [moduleEnabled])

  useEffect(() => {
    if (!platformLoaded || !moduleEnabled) return
    void loadSummary()
    void loadMasters()
  }, [loadMasters, loadSummary, moduleEnabled, platformLoaded])

  const handleRefreshAll = async () => {
    setRefreshing(true)
    try {
      await Promise.all([loadSummary(), loadMasters()])
      setRefreshTick((t) => t + 1)
    } finally {
      setRefreshing(false)
    }
  }

  const handleDataChanged = useCallback(() => {
    void loadSummary()
  }, [loadSummary])

  // Structured Tabs filtered strictly by RBAC (sales cannot see AP/GL; purchasing cannot see AR)
  const tabs = useMemo<ErpModuleTab[]>(() => {
    const list: ErpModuleTab[] = []
    if (access.can_view_ar) {
      list.push({ id: 'ar', label: '应收发票 (AR)', icon: FileText })
    }
    if (access.can_view_ap) {
      list.push({ id: 'ap', label: '应付账单 (AP)', icon: FileSpreadsheet })
    }
    if (access.can_view_cash || access.can_manage_payments || access.can_view_ar || access.can_view_ap) {
      list.push({
        id: 'payments',
        label: '收付款与资金对账',
        icon: ArrowLeftRight,
        count: summary?.unreconciled_bank_tx_count || undefined,
      })
    }
    list.push({
      id: 'expenses',
      label: '费用报销与预算',
      icon: Receipt,
      count: summary?.pending_expense_count || undefined,
    })
    if (access.can_view_gl) {
      list.push({ id: 'journals', label: '记账凭证与科目表', icon: BookOpen })
    }
    if (
      access.can_view_gl ||
      access.can_view_profit ||
      access.can_view_cash ||
      access.can_view_ar ||
      access.can_view_ap
    ) {
      list.push({ id: 'reports', label: '财务报表中心', icon: BarChart3 })
    }
    return list
  }, [access, summary])

  // Ensure activeTab stays valid if RBAC profile restricts the initial tab
  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.id === activeTab)) {
      setActiveTab(tabs[0].id as FinanceTabId)
    }
  }, [activeTab, tabs])

  const handleTabChange = (nextTabId: string) => {
    const next = nextTabId as FinanceTabId
    setActiveTab(next)
    const params = new URLSearchParams(searchParams.toString())
    params.set('tab', next)
    params.delete('action')
    params.delete('id')
    router.replace(`/erp/finance?${params.toString()}`, { scroll: false })
  }

  const handleStartQuickPayment = useCallback((ctx: QuickPaymentDraftContext) => {
    setQuickPaymentDraft(ctx)
    setActiveTab('payments')
  }, [])

  // Real 5 KPI Number Cards (应收总额、逾期应收、应付总额、资金余额、本月净利润)
  const kpiCards = useMemo<ErpKpiCard[]>(() => {
    const cards: ErpKpiCard[] = []
    if (access.can_view_ar) {
      cards.push({
        id: 'ar_total',
        label: '应收总额 (CNY)',
        value: formatMoney(summary?.ar_outstanding_base, 'CNY'),
        hint: '未结清应收发票折本位币',
        tone: 'sky',
        icon: FileText,
        active: activeTab === 'ar',
        onClick: () => handleTabChange('ar'),
      })
      cards.push({
        id: 'ar_overdue',
        label: '逾期应收',
        value: formatMoney(summary?.ar_overdue_base, 'CNY'),
        hint:
          summary && summary.ar_overdue_count > 0
            ? `${summary.ar_overdue_count} 笔已超期，点击催款`
            : '当前无逾期应收',
        tone: summary && summary.ar_overdue_base > 0 ? 'rose' : 'emerald',
        icon: AlertCircle,
        onClick: () => handleTabChange('payments'),
      })
    }
    if (access.can_view_ap) {
      cards.push({
        id: 'ap_total',
        label: '应付总额 (CNY)',
        value: formatMoney(summary?.ap_outstanding_base, 'CNY'),
        hint:
          summary && summary.ap_overdue_count > 0
            ? `含 ${summary.ap_overdue_count} 笔逾期应付`
            : '供应商待付账款汇总',
        tone: 'amber',
        icon: FileSpreadsheet,
        active: activeTab === 'ap',
        onClick: () => handleTabChange('ap'),
      })
    }
    if (access.can_view_cash) {
      cards.push({
        id: 'cash_balance',
        label: '资金余额 (折 CNY)',
        value: formatMoney(summary?.cash_balance_base, 'CNY'),
        hint:
          summary && summary.unreconciled_bank_tx_count > 0
            ? `${summary.unreconciled_bank_tx_count} 笔银行流水待对账`
            : `${bankAccounts.length} 个多币种资金账户`,
        tone: 'indigo',
        icon: Wallet,
        active: activeTab === 'payments',
        onClick: () => handleTabChange('payments'),
      })
    }
    if (access.can_view_profit) {
      const netProfit = summary?.period_net_profit_base ?? 0
      const fxNet = summary?.realized_fx_gain_loss_base ?? 0
      cards.push({
        id: 'month_net_profit',
        label: '本月净利润',
        value: formatMoney(netProfit, 'CNY'),
        hint: `本月已实现汇兑损益 ${formatMoney(fxNet, 'CNY', { signed: true })}`,
        tone: netProfit >= 0 ? 'emerald' : 'rose',
        icon: TrendingUp,
        active: activeTab === 'reports',
        onClick: () => handleTabChange('reports'),
      })
    }
    return cards
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access, activeTab, bankAccounts.length, summary])

  const searchPlaceholders: Record<FinanceTabId, string> = {
    ar: '搜索发票号、客户名称、外贸单号...',
    ap: '搜索应付单号、供应商名称、供应商票号...',
    payments: '搜索核销单号、往来单位、流水回单号...',
    expenses: '搜索报销单号、报销事由、申请人...',
    journals: '搜索凭证号、摘要、科目编码或科目名...',
    reports: '按报表参数实时聚合查询...',
  }

  return (
    <ErpModuleShell
      moduleKey="finance"
      title="财务与会计中心"
      description="中国企业会计准则 42 科目体系 · 多币种应收应付 · 自动汇兑损益 · 双分录总账与实时三大报表"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      kpiCards={kpiCards}
      search={activeTab === 'reports' ? undefined : search}
      onSearchChange={activeTab === 'reports' ? undefined : setSearch}
      searchPlaceholder={searchPlaceholders[activeTab]}
      onRefresh={() => void handleRefreshAll()}
      refreshing={refreshing}
      actions={
        <div className="hidden items-center gap-1.5 sm:flex">
          <span className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-600">
            <Landmark className="h-3.5 w-3.5 text-[#2F567E]" />
            本位币 CNY
          </span>
        </div>
      }
    >
      {/* Read-only impersonation notice */}
      {readOnly && (
        <div className="mb-3.5 flex items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
          <Eye className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            当前处于只读附着视角，所有新建、编辑、过账、打款、红冲及预算修改操作已自动锁定。
          </span>
        </div>
      )}

      {/* Toast Feedback Banner */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 right-4 z-[100] flex max-w-md items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium shadow-xl md:bottom-6 ${
            toast.tone === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          )}
          <span className="flex-1 leading-5">{toast.msg}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="关闭提示"
            className="text-slate-400 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Active Tab Content */}
      {activeTab === 'ar' && access.can_view_ar && (
        <ArInvoicesTab
          access={access}
          readOnly={readOnly}
          accounts={accounts}
          costCenters={costCenters}
          paymentTerms={paymentTerms}
          search={search}
          refreshTick={refreshTick}
          openActionNew={actionNewTab === 'ar'}
          onConsumeActionNew={() => setActionNewTab(null)}
          deepLinkId={deepLink?.tab === 'ar' ? deepLink.id : null}
          onConsumeDeepLink={() => setDeepLink(null)}
          onChanged={handleDataChanged}
          onStartQuickPayment={handleStartQuickPayment}
          onToast={showToast}
        />
      )}

      {activeTab === 'ap' && access.can_view_ap && (
        <ApBillsTab
          access={access}
          readOnly={readOnly}
          accounts={accounts}
          costCenters={costCenters}
          paymentTerms={paymentTerms}
          search={search}
          refreshTick={refreshTick}
          openActionNew={actionNewTab === 'ap'}
          onConsumeActionNew={() => setActionNewTab(null)}
          deepLinkId={deepLink?.tab === 'ap' ? deepLink.id : null}
          onConsumeDeepLink={() => setDeepLink(null)}
          onChanged={handleDataChanged}
          onStartQuickPayment={handleStartQuickPayment}
          onToast={showToast}
        />
      )}

      {activeTab === 'payments' && (
        <TreasuryPaymentsTab
          access={access}
          readOnly={readOnly}
          accounts={accounts}
          bankAccounts={bankAccounts}
          search={search}
          refreshTick={refreshTick}
          openActionNew={actionNewTab === 'payments'}
          onConsumeActionNew={() => setActionNewTab(null)}
          deepLinkId={deepLink?.tab === 'payments' ? deepLink.id : null}
          onConsumeDeepLink={() => setDeepLink(null)}
          quickPaymentDraft={quickPaymentDraft}
          onConsumeQuickPayment={() => setQuickPaymentDraft(null)}
          onChanged={handleDataChanged}
          onReloadMasters={() => void loadMasters()}
          onToast={showToast}
        />
      )}

      {activeTab === 'expenses' && (
        <ExpensesBudgetsTab
          access={access}
          readOnly={readOnly}
          accounts={accounts}
          costCenters={costCenters}
          bankAccounts={bankAccounts}
          search={search}
          refreshTick={refreshTick}
          openActionNew={actionNewTab === 'expenses'}
          onConsumeActionNew={() => setActionNewTab(null)}
          deepLinkId={deepLink?.tab === 'expenses' ? deepLink.id : null}
          onConsumeDeepLink={() => setDeepLink(null)}
          onChanged={handleDataChanged}
          onToast={showToast}
        />
      )}

      {activeTab === 'journals' && access.can_view_gl && (
        <JournalsCoaTab
          access={access}
          readOnly={readOnly}
          accounts={accounts}
          costCenters={costCenters}
          paymentTerms={paymentTerms}
          search={search}
          refreshTick={refreshTick}
          openActionNew={actionNewTab === 'journals'}
          onConsumeActionNew={() => setActionNewTab(null)}
          deepLinkId={deepLink?.tab === 'journals' ? deepLink.id : null}
          onConsumeDeepLink={() => setDeepLink(null)}
          onChanged={handleDataChanged}
          onReloadMasters={() => void loadMasters()}
          onToast={showToast}
        />
      )}

      {activeTab === 'reports' && (
        <ReportsCenterTab
          access={access}
          readOnly={readOnly}
          costCenters={costCenters}
          refreshTick={refreshTick}
          onStartQuickPayment={handleStartQuickPayment}
        />
      )}
    </ErpModuleShell>
  )
}

export default function ErpFinancePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center gap-2 bg-[#F8F9FB] text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载财务与会计中心...
        </div>
      }
    >
      <FinanceCenterContent />
    </Suspense>
  )
}
