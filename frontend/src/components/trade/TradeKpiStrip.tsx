"use client";

import type { LucideIcon } from "lucide-react";

export interface TradeKpiItem {
  id: string;
  label: string;
  value: number;
  icon: LucideIcon;
  color: string;
  active?: boolean;
  hint?: string;
  onClick?: () => void;
}

function accentForColor(colorClass: string): { bar: string; bg: string } {
  if (colorClass.includes("emerald") || colorClass.includes("green")) {
    return { bar: "bg-emerald-300/65", bg: "bg-emerald-50/70" };
  }
  if (colorClass.includes("amber") || colorClass.includes("orange")) {
    return { bar: "bg-amber-300/65", bg: "bg-amber-50/70" };
  }
  if (colorClass.includes("violet") || colorClass.includes("purple")) {
    return { bar: "bg-violet-300/65", bg: "bg-violet-50/70" };
  }
  if (colorClass.includes("rose") || colorClass.includes("red")) {
    return { bar: "bg-rose-300/65", bg: "bg-rose-50/70" };
  }
  if (colorClass.includes("sky") || colorClass.includes("cyan") || colorClass.includes("blue")) {
    return { bar: "bg-sky-300/65", bg: "bg-sky-50/70" };
  }
  return { bar: "bg-indigo-300/65", bg: "bg-indigo-50/70" };
}

export default function TradeKpiStrip({ items }: { items: TradeKpiItem[] }) {
  const isDense = items.length >= 8;
  const gridCols =
    items.length >= 9
      ? "md:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9"
      : items.length === 8
        ? "md:grid-cols-4 xl:grid-cols-8"
        : items.length === 7
          ? "md:grid-cols-3 lg:grid-cols-7"
          : items.length === 5
            ? "md:grid-cols-3 lg:grid-cols-5"
            : items.length <= 4
              ? "md:grid-cols-2 lg:grid-cols-4"
              : "md:grid-cols-3 lg:grid-cols-6";
  return (
    <section
      aria-label="外贸业务关键指标"
      className={`flex snap-x snap-mandatory gap-2 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [scrollbar-width:none] md:grid md:overflow-visible md:pb-0 ${isDense ? "md:gap-2" : "md:gap-2.5"} ${gridCols}`}
    >
      {items.map((metric) => {
        const Icon = metric.icon;
        const interactive = Boolean(metric.onClick);
        const accent = accentForColor(metric.color);
        return (
          <button
            key={metric.id}
            type="button"
            disabled={!interactive}
            onClick={metric.onClick}
            className={`group relative flex min-w-[122px] shrink-0 snap-start items-center gap-2.5 overflow-hidden rounded-xl border bg-white px-3 py-2 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition md:min-h-[74px] md:min-w-0 md:shrink ${
              isDense ? "md:gap-2 md:px-2.5 md:py-2.5" : "md:gap-3 md:px-3.5 md:py-3"
            } ${
              metric.active
                ? "border-[#2F567E] bg-slate-50/70 ring-1 ring-[#2F567E]/40"
                : interactive
                  ? "border-slate-200/85 hover:border-slate-300 hover:bg-slate-50/50"
                  : "border-slate-200/85 cursor-default"
            }`}
          >
            <span className={`absolute inset-x-0 top-0 h-[2px] ${accent.bar}`} />
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition md:h-9 md:w-9 ${
                metric.active
                  ? "bg-[#2F567E] text-white"
                  : `${accent.bg}`
              }`}
            >
              <Icon
                className={`h-4 w-4 ${metric.active ? "text-white" : `${metric.color} opacity-80`}`}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-lg font-semibold tabular-nums leading-tight text-slate-900 md:text-xl">
                {metric.value}
              </div>
              <div className="mt-0.5 truncate text-[11px] font-medium text-slate-600 md:text-xs">
                {metric.label}
              </div>
              {metric.hint && (
                <div className="hidden truncate text-[10px] text-slate-400 md:block">
                  {metric.hint}
                </div>
              )}
            </div>
          </button>
        );
      })}
    </section>
  );
}
