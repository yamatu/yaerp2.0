"use client";

import { Filter, RotateCcw, X } from "lucide-react";
import type {
  ActiveFilterChipKey,
  ActiveFilterChipTone,
  TradeActiveFilterChip,
} from "@/lib/trade/activeFilters";

interface TradeActiveFiltersBarProps {
  chips: TradeActiveFilterChip[];
  matchCount: number;
  entityUnit: string;
  isNonDefaultMonth: boolean;
  showSearchAllMonthsHint?: boolean;
  onSearchAllMonths?: () => void;
  onRemoveChip: (key: ActiveFilterChipKey) => void;
  onClearAll: () => void;
}

function chipStyle(tone: ActiveFilterChipTone): {
  shell: string;
  label: string;
  value: string;
} {
  switch (tone) {
    case "amber":
      return {
        shell: "border-amber-300 bg-white text-amber-950 ring-1 ring-amber-200/70",
        label: "text-amber-700",
        value: "text-amber-950",
      };
    case "indigo":
      return {
        shell: "border-indigo-300 bg-white text-indigo-950 ring-1 ring-indigo-200/70",
        label: "text-indigo-700",
        value: "text-indigo-950",
      };
    case "cyan":
      return {
        shell: "border-cyan-300 bg-white text-cyan-950 ring-1 ring-cyan-200/70",
        label: "text-cyan-700",
        value: "text-cyan-950",
      };
    case "rose":
      return {
        shell: "border-rose-300 bg-white text-rose-900 ring-1 ring-rose-200/70",
        label: "text-rose-700",
        value: "text-rose-900",
      };
    default:
      return {
        shell: "border-[#2F567E]/35 bg-white text-slate-900 ring-1 ring-[#2F567E]/15",
        label: "text-[#2F567E]",
        value: "text-slate-900",
      };
  }
}

export function TradeActiveFiltersBar({
  chips,
  matchCount,
  entityUnit,
  isNonDefaultMonth,
  showSearchAllMonthsHint = false,
  onSearchAllMonths,
  onRemoveChip,
  onClearAll,
}: TradeActiveFiltersBarProps) {
  if (chips.length === 0) return null;

  const containerCls = isNonDefaultMonth
    ? "border-b border-amber-300/90 border-l-4 border-l-amber-500 bg-gradient-to-r from-amber-50 via-amber-50/75 to-sky-50/40"
    : "border-b border-[#2F567E]/25 border-l-4 border-l-[#2F567E] bg-[#EEF5FC]";

  const badgeCls = isNonDefaultMonth
    ? "bg-amber-600 text-white"
    : "bg-[#2F567E] text-white";

  const clearBtnCls = isNonDefaultMonth
    ? "border border-amber-400 bg-white text-amber-900 hover:bg-amber-600 hover:border-amber-600 hover:text-white"
    : "border border-[#2F567E]/40 bg-white text-[#224264] hover:bg-[#2F567E] hover:border-[#2F567E] hover:text-white";

  return (
    <div
      role="region"
      aria-label="当前已开启筛选条件"
      data-testid="trade-active-filters-bar"
      className={`flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 text-xs sm:gap-2 sm:px-3.5 sm:py-2 ${containerCls}`}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 sm:gap-2">
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold leading-none shadow-2xs ${badgeCls}`}
        >
          <Filter className="h-3 w-3 shrink-0" />
          <span>当前已开启 {chips.length} 项筛选</span>
        </span>

        {chips.map((chip) => {
          const style = chipStyle(chip.tone);
          return (
            <span
              key={chip.key}
              className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 text-xs shadow-2xs ${style.shell}`}
            >
              <span className={`shrink-0 font-medium ${style.label}`}>
                {chip.label}：
              </span>
              <span className={`max-w-[160px] truncate font-bold ${style.value}`}>
                {chip.value}
              </span>
              <button
                type="button"
                onClick={() => onRemoveChip(chip.key)}
                className="-mr-0.5 ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-400 transition hover:bg-rose-100 hover:text-rose-700"
                aria-label={`移除${chip.label}筛选`}
                title={`移除${chip.label}筛选`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}

        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/80 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200/80">
          命中
          <strong className="font-bold tabular-nums text-slate-950">
            {matchCount}
          </strong>
          {entityUnit}
        </span>

        {showSearchAllMonthsHint && onSearchAllMonths && (
          <button
            type="button"
            onClick={onSearchAllMonths}
            className="inline-flex h-6 shrink-0 items-center rounded-md border border-[#2F567E]/35 bg-white px-2 text-[11px] font-semibold text-[#2F567E] transition hover:bg-[#2F567E] hover:text-white"
          >
            改搜全部月份
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onClearAll}
        className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-bold shadow-2xs transition ${clearBtnCls}`}
      >
        <RotateCcw className="h-3.5 w-3.5 shrink-0" />
        <span>清空全部筛选</span>
      </button>
    </div>
  );
}
