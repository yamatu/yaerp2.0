"use client";

import { memo, useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  Building2,
  Package,
  Printer,
  Sparkles,
  Truck,
  UserRound,
} from "lucide-react";
import type { TradeOrder, TradeStage } from "@/types";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { getForwarderBadgeInfo } from "./TradeForwarderPanel";
import {
  getOrderProfitMissingFields,
  getOrderReceivingProgress,
} from "@/lib/trade/completeness";
import { isOrdoroOrder } from "@/lib/trade/pdfBridge";

export interface KanbanStageColumn {
  key: Exclude<TradeStage, "cancelled">;
  label: string;
  shortLabel: string;
  color: string;
  background: string;
  icon: LucideIcon;
}

interface TradeKanbanBoardProps {
  stages: KanbanStageColumn[];
  orders: TradeOrder[];
  formatMoney: (currency: string, amount: number) => string;
  priorityLabels: Record<string, string>;
  priorityClass: (priority: TradeOrder["priority"]) => string;
  onOpenOrder: (order: TradeOrder) => void;
  onOpenOrdoroLabel: (order: TradeOrder) => void;
}

const PRIORITY_ACCENT: Record<string, string> = {
  urgent: "bg-rose-400/80",
  high: "bg-amber-400/80",
  normal: "bg-slate-300",
  low: "bg-slate-200",
};

const KANBAN_COMPLETED_INITIAL_LIMIT = 40;

const TradeKanbanBoard = memo(function TradeKanbanBoard({
  stages,
  orders,
  formatMoney,
  priorityLabels,
  priorityClass,
  onOpenOrder,
  onOpenOrdoroLabel,
}: TradeKanbanBoardProps) {
  const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>({});

  const { grouped, stageTotals } = useMemo(() => {
    const map = new Map<string, TradeOrder[]>();
    const totals = new Map<string, Map<string, number>>();
    for (const stage of stages) {
      map.set(stage.key, []);
      totals.set(stage.key, new Map<string, number>());
    }
    for (const order of orders) {
      if (order.stage === "cancelled") continue;
      const items = order.items || [];
      const allItemsCancelled =
        order.stage !== "completed" &&
        items.length > 0 &&
        items.every(
          (it) =>
            ((Number(it.quantity) || 0) > 0 && (Number(it.cancelled_quantity) || 0) >= (Number(it.quantity) || 0)) ||
            (it.status || "").trim() === "没买到" ||
            Boolean(it.workflow_data?.supplier_unavailable) ||
            Boolean(it.workflow_data?.customer_declined),
        );
      if (allItemsCancelled) continue;
      const bucket = map.get(order.stage);
      if (bucket) {
        bucket.push(order);
        if (order.total_amount > 0 && order.access?.can_view_customer_pricing !== false) {
          const cur = order.currency || "USD";
          const cMap = totals.get(order.stage)!;
          cMap.set(cur, (cMap.get(cur) || 0) + order.total_amount);
        }
      }
    }
    return { grouped: map, stageTotals: totals };
  }, [orders, stages]);

  return (
    <div className="app-scroll overflow-x-auto bg-slate-50/70 p-3">
      <div className="flex min-w-max items-start gap-3">
        {stages.map((stage) => {
          const StageIcon = stage.icon;
          const allItems = grouped.get(stage.key) || [];
          const isCapped =
            stage.key === "completed" &&
            !expandedStages[stage.key] &&
            allItems.length > KANBAN_COMPLETED_INITIAL_LIMIT;
          const items = isCapped ? allItems.slice(0, KANBAN_COMPLETED_INITIAL_LIMIT) : allItems;
          const currencyTotals = stageTotals.get(stage.key) || new Map<string, number>();

          return (
            <div
              key={stage.key}
              className="flex w-[288px] shrink-0 flex-col rounded-xl border border-slate-200/90 bg-slate-100/60"
            >
              {/* Column Header */}
              <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white/90 px-3 py-2.5 rounded-t-xl">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${stage.background} ${stage.color}`}
                  >
                    <StageIcon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900">
                      {stage.label}
                    </div>
                    {currencyTotals.size > 0 && (
                      <div className="mt-0.5 truncate text-[10px] font-medium tabular-nums text-slate-500">
                        {Array.from(currencyTotals.entries())
                          .map(([cur, val]) => formatMoney(cur, val))
                          .join(" · ")}
                      </div>
                    )}
                  </div>
                </div>
                <span className="inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded-full bg-indigo-50 px-2 text-[11px] font-bold tabular-nums leading-none text-indigo-700">
                  {allItems.length}
                </span>
              </div>

              {/* Cards */}
              <div className="app-scroll max-h-[64vh] space-y-2.5 overflow-y-auto p-2.5">
                {items.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-white/50 px-3 py-6 text-center text-[11px] text-slate-400">
                    当前环节暂无订单
                  </div>
                ) : (
                  items.map((order) => {
                    const hasOrdoro = isOrdoroOrder(order);
                    const forwarderBadge = getForwarderBadgeInfo(order);
                    const receivingProgress =
                      order.stage === "receiving" && order.access?.can_view_receiving !== false
                        ? getOrderReceivingProgress(order)
                        : null;
                    const profitMissing =
                      order.stage === "completed" && order.access?.can_view_profit !== false
                        ? getOrderProfitMissingFields(order)
                        : [];
                    return (
                      <div
                        key={order.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpenOrder(order)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenOrder(order);
                          }
                        }}
                        className="group relative cursor-pointer overflow-hidden rounded-xl border border-slate-200/90 bg-white p-3 shadow-2xs transition hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md"
                      >
                        <span
                          className={`absolute inset-y-0 left-0 w-1 ${PRIORITY_ACCENT[order.priority] || "bg-indigo-400"}`}
                        />

                        <div className="flex items-center justify-between gap-1.5 pl-1">
                          <span className="truncate font-mono text-[11px] font-bold text-slate-500">
                            {order.order_no}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {order.source === "ai_import" && (
                              <span
                                className="inline-flex h-4 items-center gap-0.5 rounded border border-sky-200/90 bg-sky-50 px-1.5 text-[10px] font-semibold leading-none text-[#2F567E]"
                                title={order.notes || "由 AI 智能体自动导入"}
                              >
                                <Sparkles className="h-2.5 w-2.5 shrink-0" />
                                AI 导入
                              </span>
                            )}
                            {order.can_operate_stage && (
                              <span className="inline-flex h-4 items-center rounded bg-emerald-100 px-1.5 text-[10px] font-bold leading-none text-emerald-700">
                                待我处理
                              </span>
                            )}
                            <span
                              className={`inline-flex h-4 items-center rounded px-1.5 text-[10px] font-bold leading-none ${priorityClass(order.priority)}`}
                            >
                              {priorityLabels[order.priority] || order.priority}
                            </span>
                          </div>
                        </div>

                        <div
                          className="mt-1.5 line-clamp-2 pl-1 text-[13px] font-bold leading-5 text-slate-900 group-hover:text-indigo-700"
                          title={order.title}
                        >
                          {order.title}
                        </div>

                        <div className="mt-2 space-y-1 pl-1 text-[11px] text-slate-500">
                          {order.access?.can_view_customer !== false && (
                            <div className="flex items-center gap-1.5 truncate">
                              <Building2 className="h-3 w-3 shrink-0 text-slate-400" />
                              <span className="truncate font-medium text-slate-700">
                                {order.customer_name || "未填客户"}
                              </span>
                            </div>
                          )}
                          {receivingProgress && receivingProgress.state !== "empty" && (
                            <div className="pt-0.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                                  receivingProgress.state === "complete"
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : receivingProgress.state === "partial"
                                      ? "border-amber-200 bg-amber-50 text-amber-800"
                                      : "border-rose-200 bg-rose-50 text-rose-700"
                                }`}
                              >
                                {receivingProgress.state === "complete"
                                  ? `✓ 已到齐 · ${receivingProgress.receivedQty}/${receivingProgress.totalQty} 件`
                                  : receivingProgress.state === "partial"
                                    ? `部分到货 · 已到 ${receivingProgress.receivedQty}/${receivingProgress.totalQty} · 缺 ${receivingProgress.missingItemCount} 型号`
                                    : `未到货 · 缺 ${receivingProgress.missingItemCount} 型号 (${receivingProgress.totalQty} 件)`}
                              </span>
                            </div>
                          )}
                          {order.stage === "completed" && profitMissing.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {profitMissing.map((m) => (
                                <span
                                  key={m.code}
                                  className="inline-flex items-center rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-800"
                                >
                                  {m.label}
                                </span>
                              ))}
                            </div>
                          )}
                          {forwarderBadge && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${forwarderBadge.className}`}
                                title={forwarderBadge.title}
                              >
                                <Truck className="h-2.5 w-2.5 shrink-0" />
                                {forwarderBadge.text}
                              </span>
                              {order.domestic_tracking_no && (
                                <span
                                  className="max-w-[130px] truncate font-mono text-[10px] text-slate-400"
                                  title={`${order.domestic_carrier || "国内单号"} ${order.domestic_tracking_no}`}
                                >
                                  {order.domestic_tracking_no}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 truncate">
                              <Package className="h-3 w-3 shrink-0 text-slate-400" />
                              <span className="tabular-nums">{order.item_count} SKU</span>
                            </span>
                            {order.total_amount > 0 && order.access?.can_view_customer_pricing !== false && (
                              <span className="shrink-0 font-bold tabular-nums text-indigo-700">
                                {formatMoney(order.currency, order.total_amount)}
                              </span>
                            )}
                          </div>
                        </div>

                        {order.rework_required && (
                          <div className="mt-2 ml-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-700">
                            采购异常待重购
                          </div>
                        )}

                        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pl-1 pt-2">
                          <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-slate-500">
                            <UserRound className="h-3 w-3 shrink-0 text-slate-400" />
                            <span className="truncate">{formatUserDisplayName(order.owner_name) || "负责人"}</span>
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {Boolean(
                              order.access?.can_view_shipment ||
                                order.access?.can_view_packing ||
                                order.access?.can_view_customer,
                            ) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenOrdoroLabel(order);
                                }}
                                className={`inline-flex h-6 items-center justify-center gap-1 rounded-md px-2 text-[10px] font-semibold leading-none transition ${
                                  hasOrdoro
                                    ? "bg-[#2F567E] text-white hover:bg-[#254668]"
                                    : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                }`}
                                title={hasOrdoro ? "打印 Ordoro 装箱单" : "打印公司装箱单"}
                              >
                                <Printer className="h-3 w-3" />
                                <span>{hasOrdoro ? "Ordoro 装箱单" : "装箱单"}</span>
                              </button>
                            )}
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition group-hover:bg-indigo-50 group-hover:text-indigo-600">
                              <ArrowRight className="h-3.5 w-3.5" />
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                {isCapped && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedStages((prev) => ({ ...prev, [stage.key]: true }))
                    }
                    className="w-full rounded-lg border border-dashed border-slate-300 bg-white/80 py-2 text-[11px] font-semibold text-[#2F567E] hover:bg-sky-50"
                  >
                    显示剩余 {allItems.length - items.length} 笔订单
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

export default TradeKanbanBoard;
