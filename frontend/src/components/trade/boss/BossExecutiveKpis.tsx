"use client";

import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Layers,
  Wallet,
  Briefcase,
} from "lucide-react";
import type { TradeBossReport, TradeStage } from "@/types";
import {
  cnySymbol,
  money,
  percent,
  pointDelta,
  profitTone,
  relativeDelta,
  type Delta,
  type OrderFilter,
} from "./bossFormat";

function DeltaPill({ delta, label }: { delta: Delta; label?: string }) {
  if (!delta) {
    return (
      <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-400">
        {label ? `较${label} 暂无基准` : "暂无上期对比"}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
        delta.good
          ? "bg-emerald-50 text-emerald-700"
          : "bg-rose-50 text-rose-600"
      }`}
    >
      {delta.up ? (
        <ArrowUpRight className="h-3 w-3 shrink-0" />
      ) : (
        <ArrowDownRight className="h-3 w-3 shrink-0" />
      )}
      {delta.text}
      {label && <span className="ml-0.5 font-normal opacity-75">较{label}</span>}
    </span>
  );
}

interface BossExecutiveKpisProps {
  report: TradeBossReport;
  onJumpFilter: (filter: OrderFilter) => void;
  onOpenStage?: (stage: TradeStage) => void;
}

export function BossExecutiveKpis({
  report,
  onJumpFilter,
  onOpenStage,
}: BossExecutiveKpisProps) {
  const s = report.summary;
  const prev = report.previous;

  const profitDelta = relativeDelta(s.profit_amount_cny, prev.profit_amount_cny, true);
  const revenueDelta = relativeDelta(s.revenue_cny, prev.revenue_cny, true);
  const marginDelta =
    prev.finalized_orders > 0 ? pointDelta(s.profit_margin, prev.profit_margin) : null;
  const salesDelta = relativeDelta(
    s.sales_revenue_cny || 0,
    prev.sales_revenue_cny || 0,
    true,
  );

  const finalizedShare =
    s.finalized_revenue_share_pct ??
    ((s.sales_revenue_cny || 0) > 0
      ? Math.min(100, (s.revenue_cny / (s.sales_revenue_cny || 1)) * 100)
      : s.completed_orders > 0
        ? (s.finalized_orders / s.completed_orders) * 100
        : 0);

  const totalCost = s.total_cost_cny || 0;
  const prodCostPct = totalCost > 0 ? (s.product_cost_cny / totalCost) * 100 : 0;
  const freightCostPct = totalCost > 0 ? (s.freight_cost_cny / totalCost) * 100 : 0;
  const addCostPct = totalCost > 0 ? (s.additional_cost_cny / totalCost) * 100 : 0;

  const credits = report.customer_credits || [];

  return (
    <div className="space-y-3">
      {/* Tier 1: Executive Hero KPIs (3 columns) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {/* Hero 1: Net Profit */}
        <div className="relative overflow-hidden rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs">
          <div className="absolute inset-x-0 top-0 h-1 bg-[#2F567E]" />
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-slate-500">已核算净利润 (CNY)</p>
              <p
                className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums sm:text-[28px] ${profitTone(
                  s.profit_amount_cny,
                )}`}
              >
                {cnySymbol(s.profit_amount_cny)}
              </p>
            </div>
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <DeltaPill delta={profitDelta} label={report.previous_label} />
            <span className="text-[11px] text-slate-500 tabular-nums">
              单均利润 <strong className="text-slate-700">{cnySymbol(s.average_profit_cny)}</strong>
            </span>
          </div>
        </div>

        {/* Hero 2: Finalized Revenue */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-slate-500">已核算销售额 (CNY)</p>
              <p className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-[28px]">
                {cnySymbol(s.revenue_cny)}
              </p>
            </div>
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
              {s.finalized_orders}/{s.completed_orders} 已核算
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <DeltaPill delta={revenueDelta} label={report.previous_label} />
            <span className="text-[11px] text-slate-500 tabular-nums">
              核算进度 <strong className="text-slate-700">{percent(finalizedShare)}</strong>
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[#2F567E] transition-all duration-300"
              style={{ width: `${Math.max(0, Math.min(100, finalizedShare))}%` }}
            />
          </div>
        </div>

        {/* Hero 3: Net Profit Margin */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-slate-500">综合净利率</p>
              <p
                className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums sm:text-[28px] ${
                  s.profit_margin < 0
                    ? "text-rose-600"
                    : s.profit_margin < 10 && s.finalized_orders > 0
                      ? "text-amber-600"
                      : "text-slate-900"
                }`}
              >
                {percent(s.profit_margin)}
              </p>
            </div>
            <DeltaPill delta={marginDelta} />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => onJumpFilter("profit")}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 hover:bg-emerald-100"
            >
              盈利 {s.profitable_orders}
            </button>
            {(s.low_margin_orders || 0) > 0 && (
              <button
                type="button"
                onClick={() => onJumpFilter("low_margin")}
                className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-700 hover:bg-amber-100"
              >
                低毛利 {s.low_margin_orders}
              </button>
            )}
            <button
              type="button"
              onClick={() => onJumpFilter("loss")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                s.loss_orders > 0
                  ? "bg-rose-50 text-rose-700 hover:bg-rose-100"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              亏损 {s.loss_orders}
            </button>
            {s.incomplete_orders > 0 && (
              <button
                type="button"
                onClick={() => onJumpFilter("pending")}
                className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-200"
              >
                待补 {s.incomplete_orders}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tier 2: Operational & Financial Context Strip (4 columns) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Total Period Sales (incl. in-flight) */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Briefcase className="h-3.5 w-3.5 text-slate-400" />
              全部成交额 (含在途)
            </span>
            <span className="tabular-nums">{s.sales_orders || 0} 单</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold text-slate-900 tabular-nums">
              {cnySymbol(s.sales_revenue_cny || 0)}
            </span>
            {salesDelta && (
              <span
                className={`text-[11px] font-semibold tabular-nums ${
                  salesDelta.good ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                {salesDelta.text}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {(s.sales_missing_rate_orders || 0) > 0
              ? `另有 ${s.sales_missing_rate_orders} 单缺汇率未折算`
              : "本期所有成交单均已配置结算汇率"}
          </p>
        </div>

        {/* Card 2: Total Cost Composition */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>总成本结构 (CNY)</span>
            <span className="tabular-nums">
              占营收 {s.revenue_cny > 0 ? percent((totalCost / s.revenue_cny) * 100) : "0%"}
            </span>
          </div>
          <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
            {cnySymbol(totalCost)}
          </p>
          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div className="bg-[#2F567E]" style={{ width: `${prodCostPct}%` }} title={`采购 ${percent(prodCostPct)}`} />
            <div className="bg-sky-400" style={{ width: `${freightCostPct}%` }} title={`运费 ${percent(freightCostPct)}`} />
            <div className="bg-amber-400" style={{ width: `${addCostPct}%` }} title={`附加 ${percent(addCostPct)}`} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-slate-500 tabular-nums">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#2F567E]" />
              采购 {percent(prodCostPct)}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
              运费 {percent(freightCostPct)}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              附加 {percent(addCostPct)}
            </span>
          </div>
        </div>

        {/* Card 3: Active Pipeline */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3.5 w-3.5 text-slate-400" />
              当前在途履约
            </span>
            <span className="tabular-nums">{report.active_orders} 单</span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold text-slate-900 tabular-nums">
              {cnySymbol(report.active_revenue_cny)}
            </span>
            {(report.active_missing_cost_orders || 0) > 0 && (
              <span className="text-[11px] font-medium text-amber-700">
                履约缺成本 {report.active_missing_cost_orders}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {(report.pipeline_stages || []).slice(0, 4).map((st) => (
              <button
                key={st.stage}
                type="button"
                onClick={() => onOpenStage?.(st.stage)}
                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 transition hover:border-[#2F567E]/40 hover:text-[#2F567E]"
              >
                {st.label} {st.orders}
              </button>
            ))}
            {(!report.pipeline_stages || report.pipeline_stages.length === 0) && (
              <span className="text-[11px] text-slate-400">暂无在途订单</span>
            )}
          </div>
        </div>

        {/* Card 4: Shortages & Customer Store Credits */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3.5 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Wallet className="h-3.5 w-3.5 text-slate-400" />
              缺货退款与客户挂账
            </span>
          </div>
          <div className="mt-1 grid grid-cols-2 gap-2 text-[11px] tabular-nums">
            <div>
              <span className="text-slate-400">本期退款</span>
              <p className="font-semibold text-slate-800">{cnySymbol(s.shortage_refunded_cny || 0)}</p>
            </div>
            <div>
              <span className="text-slate-400">转挂账/抵扣</span>
              <p className="font-semibold text-slate-800">
                {cnySymbol(s.shortage_credited_cny || 0)}
                {(s.credit_applied_cny || 0) > 0 && (
                  <span className="ml-1 text-[10px] font-normal text-slate-500">
                    (抵 {cnySymbol(s.credit_applied_cny || 0)})
                  </span>
                )}
              </p>
            </div>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {credits.length > 0 ? (
              credits.map((cr) => (
                <span
                  key={cr.currency}
                  className="inline-flex items-center rounded border border-amber-200/80 bg-amber-50/80 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 tabular-nums"
                  title={`${cr.customer_count} 位客户尚有未抵扣挂账余额`}
                >
                  未抵扣余额 {money(cr.currency, cr.balance)} ({cr.customer_count}客)
                </span>
              ))
            ) : (
              <span className="text-[10px] text-slate-400">当前无未抵扣客户挂账余额</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
