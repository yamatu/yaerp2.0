"use client";

import { Fragment, useMemo, useState } from "react";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Filter,
  Sparkles,
  Users,
} from "lucide-react";
import type { TradeBossOrderSummary, TradeBossSalespersonSummary } from "@/types";
import { formatUserDisplayName } from "@/lib/formatUserName";
import {
  cnySymbol,
  formatDate,
  formatQty,
  marginTone,
  percent,
  pricingModeLabel,
  profitTone,
  relativeDelta,
} from "./bossFormat";

type SortCol = "profit" | "revenue" | "margin" | "orders" | "avg";

interface BossSalespersonPanelProps {
  salespersons: TradeBossSalespersonSummary[];
  orders: TradeBossOrderSummary[];
  previousLabel: string;
  selectedOwner: string | null;
  onSelectOwner: (ownerName: string | null) => void;
  onOpenOrder: (orderID: number) => void;
}

export function BossSalespersonPanel({
  salespersons,
  orders,
  previousLabel,
  selectedOwner,
  onSelectOwner,
  onOpenOrder,
}: BossSalespersonPanelProps) {
  const [sortCol, setSortCol] = useState<SortCol>("profit");
  const [sortAsc, setSortAsc] = useState(false);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const toggleSort = (col: SortCol) => {
    if (sortCol === col) {
      setSortAsc((v) => !v);
    } else {
      setSortCol(col);
      setSortAsc(false);
    }
  };

  const sorted = useMemo(() => {
    const arr = [...salespersons];
    arr.sort((a, b) => {
      let diff = 0;
      switch (sortCol) {
        case "revenue":
          diff = a.revenue_cny - b.revenue_cny;
          break;
        case "margin":
          diff = a.profit_margin - b.profit_margin;
          break;
        case "orders":
          diff = a.finalized_orders - b.finalized_orders;
          break;
        case "avg":
          diff = (a.avg_order_profit_cny || 0) - (b.avg_order_profit_cny || 0);
          break;
        default:
          diff = a.profit_amount_cny - b.profit_amount_cny;
          break;
      }
      return sortAsc ? diff : -diff;
    });
    return arr;
  }, [salespersons, sortCol, sortAsc]);

  const ordersByOwner = useMemo(() => {
    const map = new Map<string, TradeBossOrderSummary[]>();
    for (const ord of orders) {
      const key = (ord.owner_name || "未分配").trim().toUpperCase();
      const list = map.get(key) || [];
      list.push(ord);
      map.set(key, list);
    }
    return map;
  }, [orders]);

  const totals = useMemo(() => {
    return salespersons.reduce(
      (acc, sp) => {
        acc.sales += sp.sales_orders;
        acc.completed += sp.completed_orders;
        acc.finalized += sp.finalized_orders;
        acc.incomplete += sp.incomplete_orders;
        acc.loss += sp.loss_orders || 0;
        acc.qty += sp.total_quantity;
        acc.revenue += sp.revenue_cny;
        acc.cost += sp.total_cost_cny;
        acc.profit += sp.profit_amount_cny;
        return acc;
      },
      { sales: 0, completed: 0, finalized: 0, incomplete: 0, loss: 0, qty: 0, revenue: 0, cost: 0, profit: 0 },
    );
  }, [salespersons]);

  if (salespersons.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200/90 bg-white p-6 text-center text-sm text-slate-400">
        当前周期暂无业务员业绩数据
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200/90 bg-white shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Users className="h-4 w-4 text-[#2F567E]" />
            业务员经营绩效与利润钻取
          </h3>
          <p className="text-[11px] text-slate-500">
            点击任意业务员行即可原位展开其成本结构、货代运费毛利及名下订单明细，无需跳页
          </p>
        </div>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
          共 {salespersons.length} 位业务员
        </span>
      </div>

      {/* Desktop Sortable Table + Inline Expandable Drill-Down */}
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
              <th className="py-2.5 pl-4 pr-2">业务员</th>
              <th className="px-2 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("orders")}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  订单 (已核/完成)
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-2 py-2.5 text-right">SKU / 数量</th>
              <th className="px-2 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("revenue")}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  已核算营收
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-2 py-2.5 text-right">总成本</th>
              <th className="px-2 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("profit")}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  净利润 (CNY)
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-2 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("margin")}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  净利率
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-2 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("avg")}
                  className="inline-flex items-center gap-1 hover:text-slate-900"
                >
                  单均利润
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-2 py-2.5 text-right">较{previousLabel}</th>
              <th className="py-2.5 pl-2 pr-4 text-right">利润占比</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map((sp) => {
              const rowKey = `${sp.owner_id}-${sp.owner_name}`;
              const isExpanded = expandedKey === rowKey;
              const isFiltered = selectedOwner === sp.owner_name;
              const delta = relativeDelta(sp.profit_amount_cny, sp.previous_profit_cny || 0, true);
              const spOrders = ordersByOwner.get(sp.owner_name.trim().toUpperCase()) || [];

              return (
                <Fragment key={rowKey}>
                  <tr
                    onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                    className={`cursor-pointer transition ${
                      isExpanded
                        ? "bg-[#2F567E]/[0.04]"
                        : isFiltered
                          ? "bg-sky-50/50"
                          : "hover:bg-slate-50/80"
                    }`}
                  >
                    <td className="py-2.5 pl-4 pr-2 font-semibold text-slate-900">
                      <div className="flex items-center gap-1.5">
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 text-[#2F567E]" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        <span>{formatUserDisplayName(sp.owner_name) || sp.owner_name}</span>
                        {sp.ai_imported_orders > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-[#2F567E]">
                            <Sparkles className="h-2.5 w-2.5" />
                            AI {sp.ai_imported_orders}
                          </span>
                        )}
                        {(sp.loss_orders || 0) > 0 && (
                          <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-600">
                            亏 {sp.loss_orders}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                      <strong>{sp.finalized_orders}</strong> / {sp.completed_orders}
                      {sp.incomplete_orders > 0 && (
                        <span className="ml-1 text-[10px] text-amber-600">(待{sp.incomplete_orders})</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                      {sp.distinct_skus} 款 / {formatQty(sp.total_quantity)}
                    </td>
                    <td className="px-2 py-2.5 text-right font-medium text-slate-800 tabular-nums">
                      {cnySymbol(sp.revenue_cny)}
                    </td>
                    <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums">
                      {cnySymbol(sp.total_cost_cny)}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-right font-bold tabular-nums ${profitTone(
                        sp.profit_amount_cny,
                      )}`}
                    >
                      {cnySymbol(sp.profit_amount_cny)}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-right font-semibold tabular-nums ${marginTone(
                        sp.profit_margin,
                        sp.finalized_orders > 0,
                      )}`}
                    >
                      {sp.finalized_orders > 0 ? percent(sp.profit_margin) : "-"}
                    </td>
                    <td className="px-2 py-2.5 text-right text-slate-700 tabular-nums">
                      {sp.finalized_orders > 0 ? cnySymbol(sp.avg_order_profit_cny || 0) : "-"}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums">
                      {delta ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            delta.good ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"
                          }`}
                        >
                          {delta.text}
                        </span>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-[#2F567E]"
                            style={{ width: `${Math.max(0, Math.min(100, sp.profit_share_pct))}%` }}
                          />
                        </div>
                        <span className="w-10 text-right text-[11px] font-medium text-slate-600 tabular-nums">
                          {percent(sp.profit_share_pct)}
                        </span>
                      </div>
                    </td>
                  </tr>

                  {/* Inline Expandable Drill-Down Panel */}
                  {isExpanded && (
                    <tr className="bg-slate-50/70">
                      <td colSpan={10} className="px-5 py-3.5">
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-3 text-[11px] tabular-nums">
                              <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
                                采购成本 <strong className="text-slate-900">{cnySymbol(sp.product_cost_cny)}</strong>
                              </span>
                              <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
                                货代运费 <strong className="text-slate-900">{cnySymbol(sp.freight_cost_cny)}</strong>
                              </span>
                              <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
                                附加成本 <strong className="text-slate-900">{cnySymbol(sp.additional_cost_cny || 0)}</strong>
                              </span>
                              <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1">
                                运费净利{" "}
                                <strong className={profitTone(sp.freight_profit_cny || 0)}>
                                  {cnySymbol(sp.freight_profit_cny || 0)}
                                </strong>
                              </span>
                              {((sp.shortage_refunded_cny || 0) > 0 || (sp.shortage_credited_cny || 0) > 0) && (
                                <span className="rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-1 text-amber-800">
                                  缺货退款 {cnySymbol(sp.shortage_refunded_cny || 0)} · 转挂账{" "}
                                  {cnySymbol(sp.shortage_credited_cny || 0)}
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectOwner(isFiltered ? null : sp.owner_name);
                              }}
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                                isFiltered
                                  ? "border-[#2F567E] bg-[#2F567E] text-white"
                                  : "border-slate-200 bg-white text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                              }`}
                            >
                              <Filter className="h-3 w-3" />
                              {isFiltered ? "已联动筛选下方台账" : "联动筛选下方台账"}
                            </button>
                          </div>

                          {/* Salesperson's Inline Orders Sub-Table */}
                          {spOrders.length > 0 ? (
                            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                              <table className="w-full text-left text-[11px]">
                                <thead>
                                  <tr className="border-b border-slate-100 bg-slate-50 text-slate-500">
                                    <th className="px-3 py-1.5">日期 / 单号</th>
                                    <th className="px-2 py-1.5">客户</th>
                                    <th className="px-2 py-1.5">主要型号</th>
                                    <th className="px-2 py-1.5">口径</th>
                                    <th className="px-2 py-1.5 text-right">营收(CNY)</th>
                                    <th className="px-2 py-1.5 text-right">总成本(CNY)</th>
                                    <th className="px-2 py-1.5 text-right">净利润(CNY)</th>
                                    <th className="px-2 py-1.5 text-right">净利率</th>
                                    <th className="px-3 py-1.5 text-right">详情</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {spOrders.slice(0, 12).map((ord) => (
                                    <tr key={ord.id} className="hover:bg-slate-50/70">
                                      <td className="px-3 py-1.5 tabular-nums">
                                        <span className="font-semibold text-slate-800">{ord.order_no}</span>
                                        <span className="ml-1.5 text-slate-400">
                                          {formatDate(ord.deal_date || ord.completed_at)}
                                        </span>
                                      </td>
                                      <td className="px-2 py-1.5 text-slate-700">{ord.customer_name}</td>
                                      <td className="max-w-[200px] truncate px-2 py-1.5 text-slate-500">
                                        {(ord.items || [])
                                          .slice(0, 2)
                                          .map((it) => `${it.sku || it.product_name}×${it.quantity}`)
                                          .join(" / ") || "-"}
                                      </td>
                                      <td className="px-2 py-1.5 text-slate-500">
                                        {pricingModeLabel(ord.pricing_mode)}
                                      </td>
                                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-800">
                                        {ord.cny_complete ? cnySymbol(ord.revenue_cny) : "缺汇率"}
                                      </td>
                                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">
                                        {ord.finalized ? cnySymbol(ord.total_cost_cny) : "待补"}
                                      </td>
                                      <td
                                        className={`px-2 py-1.5 text-right font-semibold tabular-nums ${
                                          ord.finalized ? profitTone(ord.profit_amount_cny) : "text-amber-600"
                                        }`}
                                      >
                                        {ord.finalized ? cnySymbol(ord.profit_amount_cny) : "待核算"}
                                      </td>
                                      <td
                                        className={`px-2 py-1.5 text-right tabular-nums ${marginTone(
                                          ord.profit_margin,
                                          ord.finalized,
                                        )}`}
                                      >
                                        {ord.finalized ? percent(ord.profit_margin) : "-"}
                                      </td>
                                      <td className="px-3 py-1.5 text-right">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenOrder(ord.id);
                                          }}
                                          className="inline-flex items-center gap-0.5 font-medium text-[#2F567E] hover:underline"
                                        >
                                          打开
                                          <ExternalLink className="h-3 w-3" />
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                              {spOrders.length > 12 && (
                                <div className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-center text-[11px] text-slate-500">
                                  已显示前 12 单（共 {spOrders.length} 单），点击右上角「联动筛选下方台账」查看全部
                                </div>
                              )}
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-400">该业务员本期暂无已完成订单明细</p>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-200 bg-slate-50/90 text-xs font-bold text-slate-900">
              <td className="py-2.5 pl-4 pr-2">团队合计</td>
              <td className="px-2 py-2.5 text-right tabular-nums">
                {totals.finalized} / {totals.completed}
              </td>
              <td className="px-2 py-2.5 text-right tabular-nums">{formatQty(totals.qty)} 件</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{cnySymbol(totals.revenue)}</td>
              <td className="px-2 py-2.5 text-right tabular-nums">{cnySymbol(totals.cost)}</td>
              <td className={`px-2 py-2.5 text-right tabular-nums ${profitTone(totals.profit)}`}>
                {cnySymbol(totals.profit)}
              </td>
              <td className="px-2 py-2.5 text-right tabular-nums">
                {totals.revenue > 0 ? percent((totals.profit / totals.revenue) * 100) : "-"}
              </td>
              <td className="px-2 py-2.5 text-right tabular-nums">
                {totals.finalized > 0 ? cnySymbol(totals.profit / totals.finalized) : "-"}
              </td>
              <td className="px-2 py-2.5 text-right text-slate-400">—</td>
              <td className="py-2.5 pl-2 pr-4 text-right tabular-nums">100%</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Mobile Cards (< lg) */}
      <div className="divide-y divide-slate-100 lg:hidden">
        {sorted.map((sp) => {
          const rowKey = `${sp.owner_id}-${sp.owner_name}`;
          const isExpanded = expandedKey === rowKey;
          const spOrders = ordersByOwner.get(sp.owner_name.trim().toUpperCase()) || [];
          return (
            <div key={rowKey} className="p-3.5">
              <button
                type="button"
                onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{formatUserDisplayName(sp.owner_name) || sp.owner_name}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600 tabular-nums">
                      {sp.finalized_orders}/{sp.completed_orders} 单
                    </span>
                    <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2F567E] tabular-nums">
                      占 {percent(sp.profit_share_pct)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                    营收 {cnySymbol(sp.revenue_cny)} · 净利率 {percent(sp.profit_margin)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className={`text-sm font-bold tabular-nums ${profitTone(sp.profit_amount_cny)}`}>
                    {cnySymbol(sp.profit_amount_cny)}
                  </p>
                  <span className="text-[10px] text-slate-400">{isExpanded ? "收起明细" : "展开明细"}</span>
                </div>
              </button>

              {isExpanded && (
                <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200/80 bg-slate-50 p-2.5 text-[11px]">
                  <div className="grid grid-cols-2 gap-1.5 tabular-nums">
                    <div>采购 {cnySymbol(sp.product_cost_cny)}</div>
                    <div>运费 {cnySymbol(sp.freight_cost_cny)}</div>
                    <div>附加 {cnySymbol(sp.additional_cost_cny || 0)}</div>
                    <div>运费净利 {cnySymbol(sp.freight_profit_cny || 0)}</div>
                  </div>
                  {spOrders.slice(0, 5).map((ord) => (
                    <div
                      key={ord.id}
                      onClick={() => onOpenOrder(ord.id)}
                      className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
                    >
                      <div className="min-w-0 pr-2">
                        <p className="truncate font-semibold text-slate-800">{ord.order_no}</p>
                        <p className="truncate text-[10px] text-slate-500">{ord.customer_name}</p>
                      </div>
                      <span
                        className={`shrink-0 font-bold tabular-nums ${
                          ord.finalized ? profitTone(ord.profit_amount_cny) : "text-amber-600"
                        }`}
                      >
                        {ord.finalized ? cnySymbol(ord.profit_amount_cny) : "待核算"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
