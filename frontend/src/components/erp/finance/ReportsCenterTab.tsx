'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownUp,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Loader2,
  RefreshCw,
  Scale,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import financeApi from '@/lib/erp/financeApi'
import type {
  ErpAgingReport,
  ErpBalanceSheetReport,
  ErpCashFlowReport,
  ErpCostCenter,
  ErpFinanceAccessProfile,
  ErpPnLReport,
  ErpTrialBalanceReport,
  QuickPaymentDraftContext,
} from '@/types/erpFinance'
import {
  downloadCsv,
  formatDateShort,
  formatMoney,
  formatPercent,
  getPeriodDateRange,
  todayISO,
} from './financeFormat'

interface ReportsCenterTabProps {
  access: ErpFinanceAccessProfile
  readOnly: boolean
  costCenters: ErpCostCenter[]
  refreshTick: number
  onStartQuickPayment: (ctx: QuickPaymentDraftContext) => void
}

type ReportKey = 'pnl' | 'balance_sheet' | 'cash_flow' | 'aging' | 'trial_balance'

export function ReportsCenterTab({
  access,
  readOnly,
  costCenters,
  refreshTick,
  onStartQuickPayment,
}: ReportsCenterTabProps) {
  const availableReports = useMemo(() => {
    const list: Array<{ id: ReportKey; label: string; icon: typeof TrendingUp }> = []
    if (access.can_view_profit || access.can_view_gl) {
      list.push({ id: 'pnl', label: '损益表 (P&L)', icon: TrendingUp })
    }
    if (access.can_view_gl) {
      list.push({ id: 'balance_sheet', label: '资产负债表', icon: Scale })
    }
    if (access.can_view_cash || access.can_view_gl) {
      list.push({ id: 'cash_flow', label: '直接法现金流量', icon: Wallet })
    }
    if (access.can_view_ar || access.can_view_ap) {
      list.push({ id: 'aging', label: '应收/应付 6 档账龄', icon: Clock })
    }
    if (access.can_view_gl) {
      list.push({ id: 'trial_balance', label: '试算平衡表', icon: ArrowDownUp })
    }
    return list
  }, [access])

  const [activeReport, setActiveReport] = useState<ReportKey>(
    availableReports[0]?.id || 'aging',
  )

  useEffect(() => {
    if (availableReports.length > 0 && !availableReports.some((r) => r.id === activeReport)) {
      setActiveReport(availableReports[0].id)
    }
  }, [activeReport, availableReports])

  // Period filters
  const defaultRange = useMemo(() => getPeriodDateRange('month'), [])
  const [periodPreset, setPeriodPreset] = useState<'month' | 'quarter' | 'year' | 'custom'>('month')
  const [startDate, setStartDate] = useState(defaultRange.startDate)
  const [endDate, setEndDate] = useState(defaultRange.endDate)
  const [asOfDate, setAsOfDate] = useState(todayISO())
  const [costCenterId, setCostCenterId] = useState('')
  const [agingType, setAgingType] = useState<'ar' | 'ap'>(access.can_view_ar ? 'ar' : 'ap')
  const [expandedParties, setExpandedParties] = useState<Set<string>>(new Set())

  // Report payloads
  const [loading, setLoading] = useState(false)
  const [pnl, setPnl] = useState<ErpPnLReport | null>(null)
  const [bs, setBs] = useState<ErpBalanceSheetReport | null>(null)
  const [cf, setCf] = useState<ErpCashFlowReport | null>(null)
  const [aging, setAging] = useState<ErpAgingReport | null>(null)
  const [tb, setTb] = useState<ErpTrialBalanceReport | null>(null)

  const applyPreset = (preset: 'month' | 'quarter' | 'year') => {
    const r = getPeriodDateRange(preset)
    setPeriodPreset(preset)
    setStartDate(r.startDate)
    setEndDate(r.endDate)
  }

  const loadReport = useCallback(async () => {
    setLoading(true)
    try {
      if (activeReport === 'pnl') {
        const res = await financeApi.getPnL({
          start_date: startDate,
          end_date: endDate,
          cost_center_id: costCenterId ? Number(costCenterId) : undefined,
        })
        if (res.code === 0 && res.data) setPnl(res.data)
      } else if (activeReport === 'balance_sheet') {
        const res = await financeApi.getBalanceSheet(asOfDate)
        if (res.code === 0 && res.data) setBs(res.data)
      } else if (activeReport === 'cash_flow') {
        const res = await financeApi.getCashFlow({ start_date: startDate, end_date: endDate })
        if (res.code === 0 && res.data) setCf(res.data)
      } else if (activeReport === 'aging') {
        const res =
          agingType === 'ar'
            ? await financeApi.getARAging(asOfDate)
            : await financeApi.getAPAging(asOfDate)
        if (res.code === 0 && res.data) setAging(res.data)
      } else if (activeReport === 'trial_balance') {
        const res = await financeApi.getTrialBalance({ start_date: startDate, end_date: endDate })
        if (res.code === 0 && res.data) setTb(res.data)
      }
    } finally {
      setLoading(false)
    }
  }, [activeReport, agingType, asOfDate, costCenterId, endDate, startDate])

  useEffect(() => {
    void loadReport()
  }, [loadReport, refreshTick])

  const handleExportCsv = () => {
    if (activeReport === 'pnl' && pnl) {
      const rows: Array<Array<string | number>> = [
        ...pnl.income_lines.map((l) => ['营业收入', l.account_code, l.account_name, l.amount]),
        ...pnl.cogs_lines.map((l) => ['营业成本', l.account_code, l.account_name, l.amount]),
        ['毛利汇总', '', '毛利', pnl.gross_profit],
        ...pnl.expense_lines.map((l) => ['期间费用', l.account_code, l.account_name, l.amount]),
        ['净利润汇总', '', '本期净利润', pnl.net_profit],
      ]
      downloadCsv(`损益表_${pnl.start_date}_${pnl.end_date}.csv`, ['分类', '科目编码', '科目名称', '金额(CNY)'], rows)
    } else if (activeReport === 'balance_sheet' && bs) {
      const rows: Array<Array<string | number>> = [
        ...bs.asset_lines.map((l) => ['资产', l.account_code, l.account_name, l.amount]),
        ...bs.liability_lines.map((l) => ['负债', l.account_code, l.account_name, l.amount]),
        ...bs.equity_lines.map((l) => ['所有者权益', l.account_code, l.account_name, l.amount]),
        ['所有者权益', '', '本年未结转损益', bs.provisional_profit_loss],
      ]
      downloadCsv(`资产负债表_${bs.as_of_date}.csv`, ['类别', '科目编码', '科目名称', '期末余额(CNY)'], rows)
    } else if (activeReport === 'aging' && aging) {
      const rows = (aging.parties || []).map((p) => [
        p.party_name,
        p.invoice_count,
        p.buckets.not_due,
        p.buckets.days_0_30,
        p.buckets.days_31_60,
        p.buckets.days_61_90,
        p.buckets.days_91_120,
        p.buckets.days_120_plus,
        p.buckets.total,
      ])
      downloadCsv(
        `${agingType === 'ar' ? '应收' : '应付'}账龄分析_${aging.as_of_date}.csv`,
        ['往来单位', '未结笔数', '未到期', '0-30天', '31-60天', '61-90天', '91-120天', '120+天', '合计(CNY)'],
        rows,
      )
    } else if (activeReport === 'trial_balance' && tb) {
      const rows = (tb.rows || []).map((r) => [
        r.account_code,
        r.account_name,
        r.opening_debit,
        r.opening_credit,
        r.period_debit,
        r.period_credit,
        r.closing_debit,
        r.closing_credit,
      ])
      downloadCsv(
        `试算平衡表_${tb.start_date}_${tb.end_date}.csv`,
        ['科目编码', '科目名称', '期初借方', '期初贷方', '本期借方', '本期贷方', '期末借方', '期末贷方'],
        rows,
      )
    } else if (activeReport === 'cash_flow' && cf) {
      const rows = (cf.accounts || []).map((a) => [
        a.bank_account_name,
        a.currency,
        a.opening_balance,
        a.period_inflow,
        a.period_outflow,
        a.net_flow,
        a.closing_balance,
      ])
      downloadCsv(
        `现金流量汇总_${cf.start_date}_${cf.end_date}.csv`,
        ['资金账户', '币种', '期初余额', '本期流入', '本期流出', '净现金流', '期末余额'],
        rows,
      )
    }
  }

  if (availableReports.length === 0) {
    return (
      <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-6 text-center text-xs text-amber-900">
        当前岗位无权查看财务汇总报表。
      </div>
    )
  }

  const toggleParty = (key: string) => {
    setExpandedParties((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <div className="space-y-4">
      {/* Report Switcher & Date Controls */}
      <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {availableReports.map((rep) => {
              const Icon = rep.icon
              const active = activeReport === rep.id
              return (
                <button
                  key={rep.id}
                  type="button"
                  onClick={() => setActiveReport(rep.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition ${
                    active
                      ? 'bg-[#2F567E] text-white'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {rep.label}
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadReport()}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              重新核算
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-[#2F567E] hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              导出 CSV
            </button>
          </div>
        </div>

        {/* Dynamic Parameter Filter Row */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5 text-xs">
          {(activeReport === 'pnl' || activeReport === 'cash_flow' || activeReport === 'trial_balance') && (
            <>
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                {(
                  [
                    ['month', '本月'],
                    ['quarter', '本季'],
                    ['year', '本年'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => applyPreset(k)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                      periodPreset === k ? 'bg-white text-[#2F567E] shadow-2xs' : 'text-slate-500'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  setPeriodPreset('custom')
                }}
                className="h-8 rounded-lg border border-slate-200 px-2 font-mono text-xs"
              />
              <span className="text-slate-400">至</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value)
                  setPeriodPreset('custom')
                }}
                className="h-8 rounded-lg border border-slate-200 px-2 font-mono text-xs"
              />
            </>
          )}

          {activeReport === 'pnl' && (
            <select
              value={costCenterId}
              onChange={(e) => setCostCenterId(e.target.value)}
              aria-label="成本中心筛选"
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
            >
              <option value="">全部成本中心（合并口径）</option>
              {costCenters.map((cc) => (
                <option key={cc.id} value={cc.id}>
                  {cc.code} · {cc.name}
                </option>
              ))}
            </select>
          )}

          {(activeReport === 'balance_sheet' || activeReport === 'aging') && (
            <div className="flex items-center gap-2">
              <span className="text-slate-500">基准截止日：</span>
              <input
                type="date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 px-2 font-mono text-xs"
              />
            </div>
          )}

          {activeReport === 'aging' && (
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {access.can_view_ar && (
                <button
                  type="button"
                  onClick={() => setAgingType('ar')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    agingType === 'ar' ? 'bg-white text-[#2F567E] shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  应收账龄 (AR)
                </button>
              )}
              {access.can_view_ap && (
                <button
                  type="button"
                  onClick={() => setAgingType('ap')}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    agingType === 'ap' ? 'bg-white text-[#2F567E] shadow-2xs' : 'text-slate-500'
                  }`}
                >
                  应付账龄 (AP)
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-20 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在执行总账 SQL 实时聚合核算...
        </div>
      ) : (
        <>
          {/* 1. Profit & Loss Statement (损益表) */}
          {activeReport === 'pnl' && pnl && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">营业总收入</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900">
                    {formatMoney(pnl.total_income, 'CNY')}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">毛利 / 毛利率</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#2F567E]">
                    {formatMoney(pnl.gross_profit, 'CNY')}
                  </div>
                  <div className="text-[11px] tabular-nums text-slate-400">
                    毛利率 {formatPercent(pnl.gross_margin_pct)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">期间费用（含汇兑损益）</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-700">
                    {formatMoney(pnl.total_expenses, 'CNY')}
                  </div>
                  <div className="text-[11px] tabular-nums text-slate-400">
                    汇兑损益净额 {formatMoney(pnl.fx_gain_loss_net, 'CNY', { signed: true })}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">本期净利润 / 净利率</div>
                  <div
                    className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                      pnl.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {formatMoney(pnl.net_profit, 'CNY')}
                  </div>
                  <div className="text-[11px] tabular-nums text-slate-400">
                    净利率 {formatPercent(pnl.net_margin_pct)}
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 text-xs font-semibold text-slate-800">
                  <span>
                    利润表 / 损益表（{pnl.start_date} 至 {pnl.end_date}）
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">本位币：CNY</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                        <th className="px-4 py-2 text-left">报表项目 / 科目</th>
                        <th className="px-3 py-2 text-right">本期金额 (CNY)</th>
                        <th className="px-4 py-2 text-right">占收入比</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr className="bg-emerald-50/40 font-semibold text-emerald-900">
                        <td className="px-4 py-2">一、营业收入</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatMoney(pnl.total_income, 'CNY')}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">100.0%</td>
                      </tr>
                      {(pnl.income_lines || []).map((l) => (
                        <tr key={l.account_id}>
                          <td className="px-4 py-2 pl-8 text-slate-700">
                            <span className="font-mono text-slate-400">{l.account_code}</span>{' '}
                            {l.account_name}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatMoney(l.amount, 'CNY')}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-400">
                            {formatPercent(l.pct_of_income)}
                          </td>
                        </tr>
                      ))}

                      <tr className="bg-slate-50 font-semibold text-slate-800">
                        <td className="px-4 py-2">减：营业成本</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatMoney(pnl.total_cogs, 'CNY')}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">
                          {pnl.total_income > 0
                            ? formatPercent((pnl.total_cogs / pnl.total_income) * 100)
                            : '-'}
                        </td>
                      </tr>
                      {(pnl.cogs_lines || []).map((l) => (
                        <tr key={l.account_id}>
                          <td className="px-4 py-2 pl-8 text-slate-700">
                            <span className="font-mono text-slate-400">{l.account_code}</span>{' '}
                            {l.account_name}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatMoney(l.amount, 'CNY')}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-400">
                            {formatPercent(l.pct_of_income)}
                          </td>
                        </tr>
                      ))}

                      <tr className="bg-[#2F567E]/[0.06] font-bold text-[#224264]">
                        <td className="px-4 py-2.5">二、营业毛利</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {formatMoney(pnl.gross_profit, 'CNY')}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                          {formatPercent(pnl.gross_margin_pct)}
                        </td>
                      </tr>

                      <tr className="bg-slate-50 font-semibold text-slate-800">
                        <td className="px-4 py-2">减：期间费用（销售 / 管理 / 财务费用）</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatMoney(pnl.total_expenses, 'CNY')}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-500">
                          {pnl.total_income > 0
                            ? formatPercent((pnl.total_expenses / pnl.total_income) * 100)
                            : '-'}
                        </td>
                      </tr>
                      {(pnl.expense_lines || []).map((l) => (
                        <tr key={l.account_id}>
                          <td className="px-4 py-2 pl-8 text-slate-700">
                            <span className="font-mono text-slate-400">{l.account_code}</span>{' '}
                            {l.account_name}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatMoney(l.amount, 'CNY')}
                          </td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums text-slate-400">
                            {formatPercent(l.pct_of_income)}
                          </td>
                        </tr>
                      ))}

                      <tr className="border-t-2 border-slate-200 bg-slate-900 text-white font-bold">
                        <td className="px-4 py-3">三、本期净利润</td>
                        <td className="px-3 py-3 text-right font-mono text-sm tabular-nums">
                          {formatMoney(pnl.net_profit, 'CNY')}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {formatPercent(pnl.net_margin_pct)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {pnl.monthly_series && pnl.monthly_series.length > 0 && (
                <div className="rounded-xl border border-slate-200/80 bg-white p-4">
                  <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <BarChart3 className="h-4 w-4 text-[#2F567E]" />
                    分月经营收支与净利润趋势
                  </div>
                  <div className="space-y-2">
                    {(() => {
                      const maxVal = Math.max(
                        1,
                        ...pnl.monthly_series.map((m) =>
                          Math.max(Math.abs(m.income), Math.abs(m.cogs + m.expenses), Math.abs(m.net_profit)),
                        ),
                      )
                      return pnl.monthly_series.map((m) => (
                        <div key={m.month} className="grid items-center gap-2 text-xs sm:grid-cols-12">
                          <span className="font-mono font-semibold text-slate-600 sm:col-span-2">
                            {m.month}
                          </span>
                          <div className="space-y-1 sm:col-span-7">
                            <div className="flex items-center gap-2">
                              <span className="w-8 text-[10px] text-slate-400">收入</span>
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className="h-full rounded-full bg-[#2F567E]"
                                  style={{ width: `${Math.round((Math.abs(m.income) / maxVal) * 100)}%` }}
                                />
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="w-8 text-[10px] text-slate-400">成本费</span>
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className="h-full rounded-full bg-amber-400"
                                  style={{
                                    width: `${Math.round((Math.abs(m.cogs + m.expenses) / maxVal) * 100)}%`,
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                          <div className="text-right font-mono text-xs font-bold tabular-nums sm:col-span-3">
                            <span className={m.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                              净利 {formatMoney(m.net_profit, 'CNY', { signed: true })}
                            </span>
                          </div>
                        </div>
                      ))
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 2. Balance Sheet (资产负债表) */}
          {activeReport === 'balance_sheet' && bs && (
            <div className="space-y-4">
              {/* Accounting Equation Balance Verification Badge */}
              <div
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
                  bs.is_balanced
                    ? 'border-emerald-200 bg-emerald-50/80 text-emerald-900'
                    : 'border-rose-200 bg-rose-50/80 text-rose-900'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {bs.is_balanced ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                  )}
                  <span>
                    {bs.is_balanced
                      ? '资产负债表借贷平衡校验通过：资产总计 = 负债总计 + 所有者权益（含本年未结转损益）'
                      : `资产负债表存在不平差额：${formatMoney(bs.balance_diff, 'CNY')}`}
                  </span>
                </div>
                <span className="font-mono text-[11px] tabular-nums">
                  截止日 {bs.as_of_date}
                </span>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                {/* Assets */}
                <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="flex items-center justify-between border-b border-slate-100 bg-sky-50/60 px-4 py-3 text-xs font-bold text-sky-900">
                    <span>资产 (Assets)</span>
                    <span className="font-mono tabular-nums">{formatMoney(bs.total_assets, 'CNY')}</span>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {(bs.asset_lines || []).length === 0 ? (
                      <div className="py-8 text-center text-slate-400">暂无资产余额记录</div>
                    ) : (
                      (bs.asset_lines || []).map((l) => (
                        <div key={l.account_id} className="flex items-center justify-between px-4 py-2.5">
                          <span>
                            <span className="font-mono text-slate-400">{l.account_code}</span>{' '}
                            <span className="text-slate-800">{l.account_name}</span>
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(l.amount, 'CNY')}
                          </span>
                        </div>
                      ))
                    )}
                    <div className="flex items-center justify-between bg-slate-900 px-4 py-3 font-bold text-white">
                      <span>资产总计</span>
                      <span className="font-mono tabular-nums">{formatMoney(bs.total_assets, 'CNY')}</span>
                    </div>
                  </div>
                </div>

                {/* Liabilities & Equity */}
                <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                  <div className="flex items-center justify-between border-b border-slate-100 bg-indigo-50/60 px-4 py-3 text-xs font-bold text-indigo-900">
                    <span>负债与所有者权益 (Liabilities &amp; Equity)</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(bs.total_liabilities_and_equity, 'CNY')}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    <div className="flex items-center justify-between bg-amber-50/50 px-4 py-2 font-semibold text-amber-900">
                      <span>负债合计</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(bs.total_liabilities, 'CNY')}
                      </span>
                    </div>
                    {(bs.liability_lines || []).map((l) => (
                      <div key={l.account_id} className="flex items-center justify-between px-4 py-2 pl-6">
                        <span>
                          <span className="font-mono text-slate-400">{l.account_code}</span>{' '}
                          <span className="text-slate-800">{l.account_name}</span>
                        </span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatMoney(l.amount, 'CNY')}
                        </span>
                      </div>
                    ))}

                    <div className="flex items-center justify-between bg-indigo-50/40 px-4 py-2 font-semibold text-indigo-900">
                      <span>所有者权益合计</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(bs.total_equity + bs.provisional_profit_loss, 'CNY')}
                      </span>
                    </div>
                    {(bs.equity_lines || []).map((l) => (
                      <div key={l.account_id} className="flex items-center justify-between px-4 py-2 pl-6">
                        <span>
                          <span className="font-mono text-slate-400">{l.account_code}</span>{' '}
                          <span className="text-slate-800">{l.account_name}</span>
                        </span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatMoney(l.amount, 'CNY')}
                        </span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between bg-slate-50 px-4 py-2 pl-6 text-slate-700">
                      <span>本年未结转损益（自动核算）</span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          bs.provisional_profit_loss >= 0 ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        {formatMoney(bs.provisional_profit_loss, 'CNY')}
                      </span>
                    </div>

                    <div className="flex items-center justify-between bg-slate-900 px-4 py-3 font-bold text-white">
                      <span>负债及所有者权益总计</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(bs.total_liabilities_and_equity, 'CNY')}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. Direct-Method Cash Flow Summary (直接法现金流量汇总) */}
          {activeReport === 'cash_flow' && cf && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">期初资金余额</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900">
                    {formatMoney(cf.opening_cash_base, 'CNY')}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">经营性现金流入</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-700">
                    +{formatMoney(cf.operating_inflow, 'CNY')}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">经营流出（含报销与手续费）</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-rose-600">
                    -{formatMoney(cf.operating_outflow + cf.expense_outflow + cf.bank_fee_outflow, 'CNY')}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    报销 {formatMoney(cf.expense_outflow, 'CNY')} · 手续费{' '}
                    {formatMoney(cf.bank_fee_outflow, 'CNY')}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">期末资金余额</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#2F567E]">
                    {formatMoney(cf.closing_cash_base, 'CNY')}
                  </div>
                  <div
                    className={`text-[11px] font-medium tabular-nums ${
                      cf.net_cash_flow >= 0 ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    本期净变动 {formatMoney(cf.net_cash_flow, 'CNY', { signed: true })}
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                  各资金账户现金收支明细
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                        <th className="px-4 py-2 text-left">资金账户</th>
                        <th className="px-3 py-2 text-center">币种</th>
                        <th className="px-3 py-2 text-right">期初余额</th>
                        <th className="px-3 py-2 text-right">本期流入</th>
                        <th className="px-3 py-2 text-right">本期流出</th>
                        <th className="px-3 py-2 text-right">净现金流</th>
                        <th className="px-4 py-2 text-right">期末余额</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(cf.accounts || []).map((a) => (
                        <tr key={a.bank_account_id}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            {a.bank_account_name}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono text-slate-500">
                            {a.currency}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                            {formatMoney(a.opening_balance, a.currency)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            +{formatMoney(a.period_inflow, a.currency)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-600">
                            -{formatMoney(a.period_outflow, a.currency)}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${
                              a.net_flow >= 0 ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {formatMoney(a.net_flow, a.currency, { signed: true })}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                            {formatMoney(a.closing_balance, a.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 4. 6-Bucket AR / AP Aging Report (应收/应付 6 档账龄分析表) */}
          {activeReport === 'aging' && aging && (
            <div className="space-y-4">
              {/* 6 Bucket Summary Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {(
                  [
                    ['未到期', aging.totals.not_due, 'text-emerald-700 bg-emerald-50/50 border-emerald-200/70'],
                    ['逾期 0-30天', aging.totals.days_0_30, 'text-sky-700 bg-sky-50/50 border-sky-200/70'],
                    ['逾期 31-60天', aging.totals.days_31_60, 'text-amber-700 bg-amber-50/50 border-amber-200/70'],
                    ['逾期 61-90天', aging.totals.days_61_90, 'text-orange-700 bg-orange-50/50 border-orange-200/70'],
                    ['逾期 91-120天', aging.totals.days_91_120, 'text-rose-700 bg-rose-50/50 border-rose-200/70'],
                    ['逾期 120+天', aging.totals.days_120_plus, 'text-rose-800 bg-rose-100/60 border-rose-300/80'],
                  ] as const
                ).map(([label, val, cls]) => (
                  <div key={label} className={`rounded-xl border p-3 ${cls}`}>
                    <div className="text-[11px] font-medium opacity-80">{label}</div>
                    <div className="mt-1 font-mono text-sm font-bold tabular-nums">
                      {formatMoney(val, 'CNY')}
                    </div>
                  </div>
                ))}
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-800">
                  <span>
                    {agingType === 'ar' ? '客户应收' : '供应商应付'} 6 档账龄分析表（截止{' '}
                    {aging.as_of_date}，折合 CNY）
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[#2F567E]">
                    未结总计 {formatMoney(aging.totals.total, 'CNY')}
                  </span>
                </div>
                {(aging.parties || []).length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    截止 {aging.as_of_date} 暂无未结清{agingType === 'ar' ? '应收发票' : '应付账单'}。
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] text-slate-500">
                          <th className="px-4 py-2 text-left">
                            {agingType === 'ar' ? '客户名称' : '供应商名称'}
                          </th>
                          <th className="px-2 py-2 text-right">未到期</th>
                          <th className="px-2 py-2 text-right">0-30天</th>
                          <th className="px-2 py-2 text-right">31-60天</th>
                          <th className="px-2 py-2 text-right">61-90天</th>
                          <th className="px-2 py-2 text-right">91-120天</th>
                          <th className="px-2 py-2 text-right">120+天</th>
                          <th className="px-4 py-2 text-right">合计 (CNY)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {aging.parties.map((party) => {
                          const pKey = `${party.party_id || 0}-${party.party_name}`
                          const expanded = expandedParties.has(pKey)
                          return (
                            <Fragment key={pKey}>
                              <tr
                                onClick={() => toggleParty(pKey)}
                                className="cursor-pointer transition hover:bg-slate-50"
                              >
                                <td className="px-4 py-2.5 font-medium text-slate-900">
                                  <span className="inline-flex items-center gap-1.5">
                                    {expanded ? (
                                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                                    ) : (
                                      <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                                    )}
                                    {party.party_name}
                                    <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                      {party.invoice_count}笔
                                    </span>
                                  </span>
                                </td>
                                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                                  {party.buckets.not_due > 0 ? formatMoney(party.buckets.not_due, 'CNY') : '-'}
                                </td>
                                <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                                  {party.buckets.days_0_30 > 0 ? formatMoney(party.buckets.days_0_30, 'CNY') : '-'}
                                </td>
                                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-amber-700">
                                  {party.buckets.days_31_60 > 0 ? formatMoney(party.buckets.days_31_60, 'CNY') : '-'}
                                </td>
                                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-orange-700">
                                  {party.buckets.days_61_90 > 0 ? formatMoney(party.buckets.days_61_90, 'CNY') : '-'}
                                </td>
                                <td className="px-2 py-2.5 text-right font-mono tabular-nums text-rose-600">
                                  {party.buckets.days_91_120 > 0 ? formatMoney(party.buckets.days_91_120, 'CNY') : '-'}
                                </td>
                                <td className="px-2 py-2.5 text-right font-mono font-semibold tabular-nums text-rose-700">
                                  {party.buckets.days_120_plus > 0 ? formatMoney(party.buckets.days_120_plus, 'CNY') : '-'}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                                  {formatMoney(party.buckets.total, 'CNY')}
                                </td>
                              </tr>
                              {expanded &&
                                (party.vouchers || []).map((v) => (
                                  <tr key={`${pKey}-${v.voucher_id}`} className="bg-slate-50/70">
                                    <td colSpan={6} className="px-4 py-2 pl-10 text-[11px] text-slate-600">
                                      <span className="font-mono font-semibold text-[#2F567E]">
                                        {v.voucher_no}
                                      </span>{' '}
                                      · 到期 {formatDateShort(v.due_date)} ·{' '}
                                      {v.overdue_days > 0 ? (
                                        <span className="font-semibold text-rose-600">
                                          已逾期 {v.overdue_days} 天
                                        </span>
                                      ) : (
                                        <span className="text-emerald-700">未到期</span>
                                      )}{' '}
                                      · 原币未结 {formatMoney(v.outstanding_amount, v.currency)}
                                    </td>
                                    <td className="px-2 py-2 text-right font-mono text-[11px] tabular-nums text-slate-700">
                                      {formatMoney(v.outstanding_base, 'CNY')}
                                    </td>
                                    <td className="px-4 py-2 text-right">
                                      {access.can_manage_payments && !readOnly && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation()
                                            onStartQuickPayment({
                                              paymentType: agingType === 'ar' ? 'receive' : 'pay',
                                              partyType: agingType === 'ar' ? 'customer' : 'supplier',
                                              partyId: v.party_id,
                                              partyName: v.party_name,
                                              currency: v.currency,
                                              exchangeRate: v.exchange_rate,
                                              voucherType: agingType === 'ar' ? 'ar_invoice' : 'ap_bill',
                                              voucherId: v.voucher_id,
                                              voucherNo: v.voucher_no,
                                              outstandingAmount: v.outstanding_amount,
                                            })
                                          }}
                                          className="rounded bg-[#2F567E]/10 px-2 py-0.5 text-[11px] font-semibold text-[#2F567E] hover:bg-[#2F567E]/20"
                                        >
                                          去核销
                                        </button>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                            </Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 5. Trial Balance (试算平衡表) */}
          {activeReport === 'trial_balance' && tb && (
            <div className="space-y-3">
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
                  tb.is_balanced
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                    : 'border-rose-200 bg-rose-50/70 text-rose-900'
                }`}
              >
                <span className="flex items-center gap-2 font-semibold">
                  {tb.is_balanced ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-600" />
                  )}
                  {tb.is_balanced
                    ? '试算平衡表核验通过（期初/本期/期末借贷均严格相等）'
                    : '试算平衡表存在借贷不平，请排查凭证分录'}
                </span>
                <span className="font-mono text-[11px] text-slate-600">
                  {tb.start_date} 至 {tb.end_date}
                </span>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200/80 bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                        <th className="px-4 py-2.5 text-left">会计科目</th>
                        <th className="px-2.5 py-2.5 text-right">期初借方</th>
                        <th className="px-2.5 py-2.5 text-right">期初贷方</th>
                        <th className="px-2.5 py-2.5 text-right">本期借方</th>
                        <th className="px-2.5 py-2.5 text-right">本期贷方</th>
                        <th className="px-2.5 py-2.5 text-right">期末借方</th>
                        <th className="px-4 py-2.5 text-right">期末贷方</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(tb.rows || []).length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 text-center text-slate-400">
                            选定期间内暂无已过账总账分录
                          </td>
                        </tr>
                      ) : (
                        tb.rows.map((r) => (
                          <tr key={r.account_id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-2">
                              <span className="font-mono font-semibold text-[#2F567E]">
                                {r.account_code}
                              </span>{' '}
                              <span className="text-slate-800">{r.account_name}</span>
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-600">
                              {r.opening_debit > 0 ? formatMoney(r.opening_debit, 'CNY') : '-'}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-600">
                              {r.opening_credit > 0 ? formatMoney(r.opening_credit, 'CNY') : '-'}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-900">
                              {r.period_debit > 0 ? formatMoney(r.period_debit, 'CNY') : '-'}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono tabular-nums text-slate-900">
                              {r.period_credit > 0 ? formatMoney(r.period_credit, 'CNY') : '-'}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {r.closing_debit > 0 ? formatMoney(r.closing_debit, 'CNY') : '-'}
                            </td>
                            <td className="px-4 py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                              {r.closing_credit > 0 ? formatMoney(r.closing_credit, 'CNY') : '-'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-900 font-mono text-xs font-bold tabular-nums text-white">
                        <td className="px-4 py-3 font-sans">合 计</td>
                        <td className="px-2.5 py-3 text-right">{formatMoney(tb.total_opening_debit, 'CNY')}</td>
                        <td className="px-2.5 py-3 text-right">{formatMoney(tb.total_opening_credit, 'CNY')}</td>
                        <td className="px-2.5 py-3 text-right">{formatMoney(tb.total_period_debit, 'CNY')}</td>
                        <td className="px-2.5 py-3 text-right">{formatMoney(tb.total_period_credit, 'CNY')}</td>
                        <td className="px-2.5 py-3 text-right">{formatMoney(tb.total_closing_debit, 'CNY')}</td>
                        <td className="px-4 py-3 text-right">{formatMoney(tb.total_closing_credit, 'CNY')}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default ReportsCenterTab
