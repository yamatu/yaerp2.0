'use client'

import { AlertTriangle, BarChart3, CheckCircle2, ShieldCheck, TrendingUp } from 'lucide-react'
import type { ErpQcDashboard } from '@/types/erpMfgQc'
import { EmptyBox, fmtNum, fmtPct, ProgressBar } from '@/components/erp/mfg/mfgShared'

export interface QcReportsTabProps {
  dashboard: ErpQcDashboard | null
}

export function QcReportsTab({ dashboard }: QcReportsTabProps) {
  if (!dashboard) {
    return <EmptyBox title="正在汇总质量统计数据..." />
  }

  const maxDefectQty = Math.max(
    1,
    ...(dashboard.defect_categories || []).map((c) => c.total_qty || c.count || 0),
  )

  return (
    <div className="space-y-4">
      {/* Pass Rate Matrix */}
      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>一次合格率 (FPY%)</span>
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-emerald-700">
            {fmtPct(dashboard.fpy_pct)}
          </div>
          <div className="mt-2">
            <ProgressBar percent={dashboard.fpy_pct} label="总抽检合格件占比" tone="emerald" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>来料检验合格率 (IQC)</span>
            <CheckCircle2 className="h-4 w-4 text-sky-600" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#2F567E]">
            {fmtPct(dashboard.iqc_pass_rate_pct)}
          </div>
          <div className="mt-2">
            <ProgressBar percent={dashboard.iqc_pass_rate_pct} label="供应商来料批次" tone="brand" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>过程 / 出货合格率 (IPQC / OQC)</span>
            <TrendingUp className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 space-y-2">
            <ProgressBar percent={dashboard.ipqc_pass_rate_pct} label="过程检验 IPQC" tone="amber" />
            <ProgressBar percent={dashboard.oqc_pass_rate_pct} label="出货检验 OQC" tone="emerald" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>CAPA 整改按期闭环率</span>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {fmtPct(dashboard.capa_on_time_close_pct)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
            <span>待闭环 NCR：{dashboard.open_ncrs} 单</span>
            <span>已闭环：{dashboard.closed_ncrs} 单</span>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Top Defect Suppliers */}
        <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <AlertTriangle className="h-4 w-4 text-rose-500" />
              供应商不良与来料合格率排行
            </div>
            <span className="text-[11px] text-slate-400">反哺采购供应商评分卡</span>
          </div>
          {(!dashboard.top_defect_suppliers || dashboard.top_defect_suppliers.length === 0) ? (
            <div className="py-10 text-center text-xs text-slate-400">暂无供应商质检不良记录</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="px-4 py-2.5">供应商</th>
                    <th className="px-3 py-2.5 text-right">检验单</th>
                    <th className="px-3 py-2.5 text-right">不合格/NCR</th>
                    <th className="px-3 py-2.5 text-right">不良件数</th>
                    <th className="px-4 py-2.5">批次合格率</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dashboard.top_defect_suppliers.map((s) => (
                    <tr key={`${s.supplier_id}-${s.supplier_name}`}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{s.supplier_name || `供应商 #${s.supplier_id}`}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                        {s.total_inspections}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-600">
                        {s.rejected_count} / {s.ncr_count}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800">
                        {fmtNum(s.total_defect_qty)}
                      </td>
                      <td className="px-4 py-2.5">
                        <ProgressBar
                          percent={s.pass_rate_pct}
                          tone={s.pass_rate_pct < 85 ? 'rose' : s.pass_rate_pct < 95 ? 'amber' : 'emerald'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Defect Categories Pareto */}
        <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <BarChart3 className="h-4 w-4 text-[#2F567E]" />
              不良原因分类分布（帕累托统计）
            </div>
            <span className="text-[11px] text-slate-400">基于 NCR 不合格品报告</span>
          </div>
          {(!dashboard.defect_categories || dashboard.defect_categories.length === 0) ? (
            <div className="py-10 text-center text-xs text-slate-400">暂无不良缺陷分类数据</div>
          ) : (
            <div className="space-y-3 p-4">
              {dashboard.defect_categories.map((cat) => {
                const metric = cat.total_qty || cat.count || 0
                const pct = Math.min(100, (metric / maxDefectQty) * 100)
                return (
                  <div key={cat.category} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-800">{cat.category || '未分类'}</span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {cat.count} 起 · 不良 {fmtNum(cat.total_qty)} 件
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-rose-500/85 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
