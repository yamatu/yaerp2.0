"use client";

import { AlertTriangle, Coins, Scale, ShieldAlert, TrendingDown, Truck } from "lucide-react";
import type { TradeBossAnomalySummary } from "@/types";
import type { OrderFilter } from "./bossFormat";

interface BossAnomalyBannerProps {
  anomalies?: TradeBossAnomalySummary;
  period: "month" | "year";
  activeFilter: OrderFilter;
  onJumpFilter: (filter: OrderFilter) => void;
  onOpenMonthRate?: () => void;
}

export function BossAnomalyBanner({
  anomalies,
  period,
  activeFilter,
  onJumpFilter,
  onOpenMonthRate,
}: BossAnomalyBannerProps) {
  if (!anomalies) return null;
  const totalFlags =
    anomalies.loss_orders +
    anomalies.low_margin_orders +
    anomalies.freight_loss_orders +
    anomalies.incomplete_orders +
    anomalies.missing_rate_orders;

  if (totalFlags === 0) return null;

  const threshold = anomalies.low_margin_threshold_pct || 10;

  return (
    <div className="print:hidden rounded-xl border border-amber-200/80 bg-gradient-to-r from-amber-50/80 via-white to-rose-50/40 px-3.5 py-2.5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
            经营异常预警
          </span>

          {anomalies.loss_orders > 0 && (
            <button
              type="button"
              onClick={() => onJumpFilter("loss")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                activeFilter === "loss"
                  ? "border-rose-400 bg-rose-600 text-white shadow-2xs"
                  : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
              }`}
            >
              <TrendingDown className="h-3 w-3" />
              亏损单 {anomalies.loss_orders} 笔
            </button>
          )}

          {anomalies.low_margin_orders > 0 && (
            <button
              type="button"
              onClick={() => onJumpFilter("low_margin")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                activeFilter === "low_margin"
                  ? "border-amber-500 bg-amber-600 text-white shadow-2xs"
                  : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
              }`}
            >
              <AlertTriangle className="h-3 w-3" />
              低毛利(&lt;{threshold}%) {anomalies.low_margin_orders} 笔
            </button>
          )}

          {anomalies.freight_loss_orders > 0 && (
            <button
              type="button"
              onClick={() => onJumpFilter("freight_loss")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                activeFilter === "freight_loss"
                  ? "border-orange-500 bg-orange-600 text-white shadow-2xs"
                  : "border-orange-200 bg-orange-50 text-orange-800 hover:bg-orange-100"
              }`}
            >
              <Truck className="h-3 w-3" />
              运费倒挂 {anomalies.freight_loss_orders} 笔
            </button>
          )}

          {anomalies.incomplete_orders > 0 && (
            <button
              type="button"
              onClick={() => onJumpFilter("pending")}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                activeFilter === "pending"
                  ? "border-slate-700 bg-slate-800 text-white shadow-2xs"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Scale className="h-3 w-3" />
              待补成本/汇率 {anomalies.incomplete_orders} 笔
            </button>
          )}
        </div>

        {anomalies.missing_rate_orders > 0 && period === "month" && onOpenMonthRate && (
          <button
            type="button"
            onClick={onOpenMonthRate}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-[#2F567E] px-3 py-1 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#244668]"
          >
            <Coins className="h-3.5 w-3.5" />
            批量设本月汇率 ({anomalies.missing_rate_orders} 单缺汇率
            {anomalies.missing_rate_currencies && anomalies.missing_rate_currencies.length > 0
              ? ` · ${anomalies.missing_rate_currencies.join("/")}`
              : ""}
            )
          </button>
        )}
      </div>
    </div>
  );
}
