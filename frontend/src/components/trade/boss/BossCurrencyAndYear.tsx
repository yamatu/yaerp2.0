"use client";

import { Calendar, Coins } from "lucide-react";
import type { TradeBossCurrencySummary, TradeBossTrendPoint } from "@/types";
import { cnySymbol, marginTone, money, percent, profitTone } from "./bossFormat";

interface BossCurrencyAndYearProps {
  currencies: TradeBossCurrencySummary[];
  period: "month" | "year";
  year: number;
  trend: TradeBossTrendPoint[];
  onOpenMonth?: (monthNumber: number) => void;
}

export function BossCurrencyAndYear({
  currencies,
  period,
  year,
  trend,
  onOpenMonth,
}: BossCurrencyAndYearProps) {
  return (
    <div className="space-y-3">
      {/* Multi-Currency Original-Currency Summary */}
      {currencies.length > 0 && (
        <div className="rounded-xl border border-slate-200/90 bg-white shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Coins className="h-4 w-4 text-[#2F567E]" />
              按原币种利润汇总
            </h3>
            <span className="text-[11px] text-slate-400">仅统计已完成且已核算订单</span>
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2">币种</th>
                  <th className="px-2 py-2.5 text-right">已核算单</th>
                  <th className="px-2 py-2.5 text-right">总营收</th>
                  <th className="px-2 py-2.5 text-right">货款</th>
                  <th className="px-2 py-2.5 text-right">运费收入</th>
                  <th className="px-2 py-2.5 text-right">PayPal手续费</th>
                  <th className="px-2 py-2.5 text-right">总成本</th>
                  <th className="px-2 py-2.5 text-right">运费毛利</th>
                  <th className="px-2 py-2.5 text-right">原币净利润</th>
                  <th className="px-2 py-2.5 text-right">净利率</th>
                  <th className="py-2.5 pl-2 pr-4 text-right">缺货/抵扣</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currencies.map((c) => {
                  const hasAdj =
                    (c.shortage_refunded || 0) > 0 ||
                    (c.shortage_credited || 0) > 0 ||
                    (c.credit_applied || 0) > 0;
                  return (
                    <tr key={c.currency} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pl-4 pr-2 font-bold text-slate-900">{c.currency}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">{c.order_count}</td>
                      <td className="px-2 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                        {money(c.currency, c.revenue)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                        {money(c.currency, c.goods_revenue)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                        {money(c.currency, c.freight_revenue)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                        {money(c.currency, c.fee_revenue || 0)}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                        {money(c.currency, c.total_cost)}
                      </td>
                      <td className={`px-2 py-2.5 text-right tabular-nums ${profitTone(c.freight_profit)}`}>
                        {money(c.currency, c.freight_profit)}
                      </td>
                      <td className={`px-2 py-2.5 text-right font-bold tabular-nums ${profitTone(c.profit_amount)}`}>
                        {money(c.currency, c.profit_amount)}
                      </td>
                      <td className={`px-2 py-2.5 text-right font-semibold tabular-nums ${marginTone(c.profit_margin)}`}>
                        {percent(c.profit_margin)}
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right text-[11px] text-slate-500 tabular-nums">
                        {hasAdj ? (
                          <div className="space-y-0.5">
                            {(c.shortage_refunded || 0) > 0 && <div>退 {money(c.currency, c.shortage_refunded!)}</div>}
                            {(c.shortage_credited || 0) > 0 && <div>挂 {money(c.currency, c.shortage_credited!)}</div>}
                            {(c.credit_applied || 0) > 0 && <div>抵 {money(c.currency, c.credit_applied!)}</div>}
                          </div>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Currency Cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {currencies.map((c) => (
              <div key={c.currency} className="space-y-1.5 p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">
                    {c.currency} · <span className="font-normal text-slate-500">{c.order_count} 单</span>
                  </span>
                  <span className={`font-bold tabular-nums ${profitTone(c.profit_amount)}`}>
                    {money(c.currency, c.profit_amount)} ({percent(c.profit_margin)})
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 tabular-nums">
                  <div>营收 {money(c.currency, c.revenue)}</div>
                  <div>成本 {money(c.currency, c.total_cost)}</div>
                  <div>货款 {money(c.currency, c.goods_revenue)}</div>
                  <div>手续费 {money(c.currency, c.fee_revenue || 0)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Yearly Month-by-Month Breakdown Table */}
      {period === "year" && trend.length > 0 && (
        <div className="rounded-xl border border-slate-200/90 bg-white shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Calendar className="h-4 w-4 text-[#2F567E]" />
              {year} 年各月利润拆解
            </h3>
            <span className="text-[11px] text-slate-400">点击任意月份直接进入该月明细视图</span>
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2">结算月</th>
                  <th className="px-2 py-2.5 text-right">成交单</th>
                  <th className="px-2 py-2.5 text-right">完成/已核算</th>
                  <th className="px-2 py-2.5 text-right">全部成交额(CNY)</th>
                  <th className="px-2 py-2.5 text-right">已核算营收(CNY)</th>
                  <th className="px-2 py-2.5 text-right">总成本(CNY)</th>
                  <th className="px-2 py-2.5 text-right">净利润(CNY)</th>
                  <th className="py-2.5 pl-2 pr-4 text-right">净利率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {trend.map((pt, idx) => (
                  <tr
                    key={pt.key}
                    onClick={() => onOpenMonth?.(idx + 1)}
                    className="cursor-pointer transition hover:bg-slate-50/80"
                  >
                    <td className="py-2 pl-4 pr-2 font-semibold text-[#2F567E] hover:underline">
                      {pt.key} ({pt.label})
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums text-slate-600">{pt.sales_orders || 0}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                      {pt.completed_orders} / <strong>{pt.finalized_orders}</strong>
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums text-slate-600">
                      {cnySymbol(pt.sales_revenue_cny || 0)}
                    </td>
                    <td className="px-2 py-2 text-right font-medium tabular-nums text-slate-900">
                      {cnySymbol(pt.revenue_cny)}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums text-slate-600">
                      {cnySymbol(pt.total_cost_cny)}
                    </td>
                    <td className={`px-2 py-2 text-right font-bold tabular-nums ${profitTone(pt.profit_amount_cny)}`}>
                      {cnySymbol(pt.profit_amount_cny)}
                    </td>
                    <td
                      className={`py-2 pl-2 pr-4 text-right font-semibold tabular-nums ${marginTone(
                        pt.profit_margin,
                        pt.finalized_orders > 0,
                      )}`}
                    >
                      {pt.finalized_orders > 0 ? percent(pt.profit_margin) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="divide-y divide-slate-100 md:hidden">
            {trend.map((pt, idx) => (
              <button
                key={pt.key}
                type="button"
                onClick={() => onOpenMonth?.(idx + 1)}
                className="flex w-full items-center justify-between p-3 text-left text-xs hover:bg-slate-50"
              >
                <div>
                  <p className="font-semibold text-[#2F567E]">{pt.key}</p>
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    已核 {pt.finalized_orders}/{pt.completed_orders} 单 · 营收 {cnySymbol(pt.revenue_cny)}
                  </p>
                </div>
                <div className="text-right tabular-nums">
                  <p className={`font-bold ${profitTone(pt.profit_amount_cny)}`}>
                    {cnySymbol(pt.profit_amount_cny)}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {pt.finalized_orders > 0 ? percent(pt.profit_margin) : "-"}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
