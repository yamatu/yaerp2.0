"use client";

import { CalendarDays, Layers } from "lucide-react";

interface ActiveMonthHint {
  month: string;
  label: string;
  count: number;
}

interface TradeEmptyOrdersNoticeProps {
  currentMonthLabel: string;
  latestActiveMonth: ActiveMonthHint | null;
  totalAcrossAllMonths: number;
  onSelectMonth: (month: string) => void;
  onSelectAllMonths: () => void;
}

/**
 * Shown when the currently selected settlement month has zero orders while other
 * months contain orders—prevents users from staring at an empty table on month rollover.
 */
export default function TradeEmptyOrdersNotice({
  currentMonthLabel,
  latestActiveMonth,
  totalAcrossAllMonths,
  onSelectMonth,
  onSelectAllMonths,
}: TradeEmptyOrdersNoticeProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500">
        <CalendarDays className="h-5 w-5" />
      </div>
      <div className="max-w-md space-y-1">
        <div className="text-sm font-semibold text-slate-900">
          {currentMonthLabel}账期暂无业务单
        </div>
        <p className="text-xs leading-5 text-slate-500">
          {latestActiveMonth
            ? `系统检测到其他账期共有 ${totalAcrossAllMonths} 笔订单，最近活跃账期为 ${latestActiveMonth.label}（${latestActiveMonth.count} 单）。`
            : "当前筛选条件下没有匹配的业务单，你可以清空筛选或录入新订单。"}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {latestActiveMonth && (
          <button
            type="button"
            onClick={() => onSelectMonth(latestActiveMonth.month)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            <CalendarDays className="h-3.5 w-3.5" />
            切换至 {latestActiveMonth.label}（{latestActiveMonth.count} 单）
          </button>
        )}
        {totalAcrossAllMonths > 0 && (
          <button
            type="button"
            onClick={onSelectAllMonths}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <Layers className="h-3.5 w-3.5 text-slate-400" />
            查看全部月份（{totalAcrossAllMonths} 单）
          </button>
        )}
      </div>
    </div>
  );
}
