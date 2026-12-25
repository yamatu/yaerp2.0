"use client";

import { CalendarDays, Loader2, MapPin, Package, UserRound } from "lucide-react";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { formatDealDay } from "@/components/trade/OrderDealInfo";
import { formatSettlementMonth } from "@/lib/tradeSettlement";
import { formatCustomerLabel } from "@/lib/trade/customerDisplay";
import type { TradeOrder } from "@/types";

interface TradeOrderDetailSkeletonProps {
  order: TradeOrder | null;
  stageLabel?: string;
  nextStageLabel?: string;
  formatMoney: (currency: string, amount: number) => string;
}

/**
 * Instant-open preview + compact shimmer skeleton rendered inside the Order Detail
 * Drawer while GET /api/trade/orders/:id hydrates full attachments, quotes, and timeline.
 * Prevents the jarring blank "加载业务单详情..." wall when clicking any order row.
 */
export function TradeOrderDetailSkeleton({
  order,
  stageLabel,
  nextStageLabel,
  formatMoney,
}: TradeOrderDetailSkeletonProps) {
  if (!order) {
    return (
      <div className="space-y-4 p-4">
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-600">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2F567E]" />
          <span>正在加载业务单详情…</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-16 animate-pulse rounded-xl border border-slate-200/70 bg-slate-100/80"
            />
          ))}
        </div>
        <div className="h-44 animate-pulse rounded-xl border border-slate-200/70 bg-slate-100/80" />
        <div className="h-28 animate-pulse rounded-xl border border-slate-200/70 bg-slate-100/80" />
      </div>
    );
  }

  const knownItems = order.items || [];
  const showPrice = order.access?.can_view_customer_pricing !== false;
  const showCustomer = order.access?.can_view_customer !== false;
  const destination = [order.destination_country, order.destination_port]
    .filter((v) => Boolean(v && v.trim()))
    .join(" · ");

  return (
    <div className="space-y-4">
      {/* Immediate Sticky Stage Ribbon */}
      <div className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2.5 sm:px-4">
        <strong className="min-w-0 truncate text-sm text-[#21486f]">
          当前 · {stageLabel || order.stage}
        </strong>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#2F567E]">
          <Loader2 className="h-3 w-3 animate-spin" />
          <span>同步最新明细…</span>
          {nextStageLabel && (
            <span className="hidden text-slate-400 sm:inline">
              · 下一步 {nextStageLabel}
            </span>
          )}
        </span>
      </div>

      {/* Immediate Known Summary Grid from List Row */}
      <div className="grid grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-4">
        <div className="bg-white px-4 py-3">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <UserRound className="h-3.5 w-3.5" />
            客户 / 业务员
          </div>
          <div className="mt-1 truncate text-sm font-semibold text-slate-900">
            {showCustomer ? formatCustomerLabel(order) || "-" : "按岗位隐藏"}
          </div>
          {order.owner_name && (
            <div className="mt-0.5 truncate text-[11px] text-slate-500">
              负责：{formatUserDisplayName(order.owner_name)}
            </div>
          )}
        </div>

        <div className="bg-white px-4 py-3">
          <div className="text-xs text-slate-400">订单金额</div>
          <div className="mt-1 text-sm font-bold tabular-nums text-[#2F567E]">
            {showPrice
              ? order.total_amount > 0
                ? formatMoney(order.currency || "USD", order.total_amount)
                : `${order.currency || "USD"} 待报价`
              : "按岗位隐藏"}
          </div>
          {showPrice && order.quoted_goods_amount > 0 && (
            <div className="mt-0.5 text-[11px] tabular-nums text-slate-500">
              货款 {formatMoney(order.currency || "USD", order.quoted_goods_amount)}
            </div>
          )}
        </div>

        <div className="bg-white px-4 py-3">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <CalendarDays className="h-3.5 w-3.5" />
            成交日期 / 账期
          </div>
          <div className="mt-1 text-sm font-semibold text-slate-900">
            {formatDealDay(order.deal_date) || "未成交"}
          </div>
          {order.settlement_month && (
            <div className="mt-0.5 text-[11px] text-slate-500">
              {formatSettlementMonth(order.settlement_month)}
            </div>
          )}
        </div>

        <div className="bg-white px-4 py-3">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <MapPin className="h-3.5 w-3.5" />
            目的地 / 当前职位
          </div>
          <div className="mt-1 truncate text-sm font-semibold text-slate-900">
            {destination || order.required_position_name || "待补充"}
          </div>
          {destination && order.required_position_name && (
            <div className="mt-0.5 truncate text-[11px] text-slate-500">
              {order.required_position_name}
            </div>
          )}
        </div>
      </div>

      {/* Known Items Preview + Secondary Section Skeletons */}
      <div className="space-y-4 px-4 pb-6">
        {knownItems.length > 0 ? (
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Package className="h-3.5 w-3.5 text-[#2F567E]" />
                <span>产品型号概览（{knownItems.length} 项）</span>
              </div>
              <span className="text-[11px] text-slate-400">正在加载完整流程操作区…</span>
            </div>
            <div className="divide-y divide-slate-100">
              {knownItems.slice(0, 8).map((item, idx) => (
                <div
                  key={item.id || idx}
                  className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-semibold text-slate-900">
                      {item.sku || item.product_name || `第 ${item.line_no || idx + 1} 行`}
                    </span>
                    {item.product_name && item.product_name !== item.sku && (
                      <span className="ml-2 truncate text-slate-500">
                        {item.product_name}
                      </span>
                    )}
                  </div>
                  <div className="shrink-0 font-semibold tabular-nums text-slate-700">
                    × {item.quantity} {item.unit || "件"}
                  </div>
                </div>
              ))}
              {knownItems.length > 8 && (
                <div className="px-3.5 py-2 text-center text-[11px] text-slate-400">
                  还有 {knownItems.length - 8} 个型号正在展开…
                </div>
              )}
            </div>
          </section>
        ) : (
          <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-white p-4">
            <div className="h-4 w-40 animate-pulse rounded bg-slate-200/80" />
            <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100" />
            <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100" />
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-slate-200/70 bg-white p-3.5">
            <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200/75" />
            <div className="h-14 w-full animate-pulse rounded-lg bg-slate-100/90" />
          </div>
          <div className="space-y-2 rounded-xl border border-slate-200/70 bg-white p-3.5">
            <div className="h-3.5 w-24 animate-pulse rounded bg-slate-200/75" />
            <div className="h-14 w-full animate-pulse rounded-lg bg-slate-100/90" />
          </div>
        </div>
      </div>
    </div>
  );
}
