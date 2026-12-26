"use client";

import { CalendarDays, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { describeTradePeriodMode } from "@/lib/trade/activeFilters";
import { formatSettlementMonth, shiftSettlementMonth } from "@/lib/tradeSettlement";

export interface TradePeriodMonthOption {
  month: string;
  count: number;
}

interface TradePeriodSelectorProps {
  orderMonth: string;
  currentMonth: string;
  monthOptions: TradePeriodMonthOption[];
  totalOrdersAcrossMonths: number;
  onSelectMonth: (month: string) => void;
  onSelectAllMonths: () => void;
  onReturnCurrentMonth: () => void;
}

export function TradePeriodSelector({
  orderMonth,
  currentMonth,
  monthOptions,
  totalOrdersAcrossMonths,
  onSelectMonth,
  onSelectAllMonths,
  onReturnCurrentMonth,
}: TradePeriodSelectorProps) {
  const period = describeTradePeriodMode(orderMonth, currentMonth);

  const shellCls =
    period.kind === "historical"
      ? "border-2 border-amber-500 bg-amber-50 text-amber-950 shadow-xs ring-2 ring-amber-400/20"
      : period.kind === "all"
        ? "border-2 border-indigo-500 bg-indigo-50 text-indigo-950 shadow-xs ring-2 ring-indigo-400/20"
        : "border-2 border-[#2F567E] bg-[#EEF5FC] text-[#1D3B58] shadow-2xs";

  const stepperCls =
    period.kind === "historical"
      ? "border-amber-300/80 text-amber-800 hover:bg-amber-200/60"
      : period.kind === "all"
        ? "border-indigo-300/80 text-indigo-700 hover:bg-indigo-200/60"
        : "border-[#2F567E]/25 text-[#2F567E] hover:bg-[#2F567E]/12";

  const iconCls =
    period.kind === "historical"
      ? "text-amber-600"
      : period.kind === "all"
        ? "text-indigo-600"
        : "text-[#2F567E]";

  const badgeCls =
    period.kind === "historical"
      ? "bg-amber-500 text-white"
      : period.kind === "all"
        ? "bg-indigo-600 text-white"
        : "bg-[#2F567E] text-white";

  const triggerTextCls =
    period.kind === "historical"
      ? "font-bold text-amber-950"
      : period.kind === "all"
        ? "font-bold text-indigo-950"
        : "font-bold text-[#1D3B58]";

  const returnBtnCls =
    period.kind === "historical"
      ? "bg-amber-600 text-white hover:bg-amber-700"
      : "bg-indigo-600 text-white hover:bg-indigo-700";

  const stepBase = orderMonth === "all" ? currentMonth : orderMonth;

  return (
    <div
      data-testid="trade-period-selector"
      data-period-kind={period.kind}
      className="flex w-full items-center gap-1.5 sm:w-auto"
    >
      <div
        className={`flex h-8 min-w-0 flex-1 items-center rounded-xl transition sm:h-9 sm:flex-none ${shellCls}`}
        title={`当前账期：${period.summaryText}（可点击切换月份或使用左右箭头切换）`}
      >
        <button
          type="button"
          onClick={() => onSelectMonth(shiftSettlementMonth(stepBase, -1))}
          className={`inline-flex h-full w-7 shrink-0 items-center justify-center rounded-l-[10px] border-r transition sm:w-8 ${stepperCls}`}
          aria-label="上个月"
          title="切换到上个月"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <SelectDropdown
          variant="embedded"
          value={orderMonth}
          onChange={(next) =>
            next === "all" ? onSelectAllMonths() : onSelectMonth(next)
          }
          ariaLabel={`账期月份（当前：${period.summaryText}）`}
          icon={<CalendarDays className={`h-3.5 w-3.5 sm:h-4 sm:w-4 ${iconCls}`} />}
          prefixBadge={
            <span
              className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold leading-none tracking-wide ${badgeCls}`}
            >
              {period.badgeLabel}
            </span>
          }
          triggerTextClassName={`text-xs sm:text-sm ${triggerTextCls}`}
          className="min-w-0 flex-1 sm:max-w-[230px] sm:flex-none"
          searchPlaceholder="搜索账期月份..."
          options={[
            {
              value: "all",
              label: "全部月份",
              badge:
                totalOrdersAcrossMonths > 0
                  ? `${totalOrdersAcrossMonths} 单`
                  : undefined,
            },
            ...monthOptions.map((option) => ({
              value: option.month,
              label: formatSettlementMonth(option.month),
              description:
                option.month === currentMonth ? "当前默认账期（本月）" : undefined,
              badge: option.count > 0 ? `${option.count} 单` : undefined,
            })),
          ]}
        />

        <button
          type="button"
          onClick={() => onSelectMonth(shiftSettlementMonth(stepBase, 1))}
          className={`inline-flex h-full w-7 shrink-0 items-center justify-center rounded-r-[10px] border-l transition sm:w-8 ${stepperCls}`}
          aria-label="下个月"
          title="切换到下个月"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {!period.isDefault && (
        <button
          type="button"
          onClick={onReturnCurrentMonth}
          className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2.5 text-[11px] font-bold shadow-xs transition active:scale-[0.98] sm:h-9 sm:px-3 sm:text-xs ${returnBtnCls}`}
          title={`一键切回本月（${formatSettlementMonth(currentMonth)}）`}
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span>{period.resetLabel}</span>
        </button>
      )}
    </div>
  );
}
