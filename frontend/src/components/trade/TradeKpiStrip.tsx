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
  return (
    <section
      aria-label="外贸业务关键指标"
      className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6"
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
            className={`group relative flex min-h-[74px] items-center gap-3 overflow-hidden rounded-xl border bg-white px-3.5 py-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition ${
              metric.active
                ? "border-[#2F567E] bg-slate-50/70 ring-1 ring-[#2F567E]/40"
                : interactive
                  ? "border-slate-200/85 hover:border-slate-300 hover:bg-slate-50/50"
                  : "border-slate-200/85 cursor-default"
            }`}
          >
            <span className={`absolute inset-x-0 top-0 h-[2px] ${accent.bar}`} />
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition ${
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
              <div className="text-xl font-semibold tabular-nums leading-tight text-slate-900">
                {metric.value}
              </div>
              <div className="mt-0.5 truncate text-xs font-medium text-slate-600">
                {metric.label}
              </div>
              {metric.hint && (
                <div className="truncate text-[10px] text-slate-400">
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
