"use client";

import {
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  FileSpreadsheet,
  Filter,
  Kanban,
  List as ListIcon,
  Loader2,
  RotateCcw,
  Rows2,
  Rows3,
  Sparkles,
} from "lucide-react";

export type OrderQuickFilter =
  | "all"
  | "actionable"
  | "forwarder_pending"
  | "forwarder_shanghai"
  | "forwarder_ningbo"
  | "urgent"
  | "ordoro_linked"
  | "ordoro_unlinked"
  | "missing_rate";

export type TableDensity = "comfortable" | "compact";
export type OrdersViewMode = "table" | "kanban";

interface QuickFilterCounts {
  actionable: number;
  forwarderPending?: number;
  forwarderShanghai?: number;
  forwarderNingbo?: number;
  urgent: number;
  ordoroLinked: number;
  ordoroUnlinked: number;
  missingRate: number;
}

interface TradeOrderQuickFiltersProps {
  value: OrderQuickFilter;
  onChange: (next: OrderQuickFilter) => void;
  counts: QuickFilterCounts;
  hasActiveFilters: boolean;
  onResetAllFilters: () => void;
  density: TableDensity;
  onDensityChange: (next: TableDensity) => void;
  viewMode: OrdersViewMode;
  onViewModeChange: (next: OrdersViewMode) => void;
  filteredCount: number;
  onExportCsv: () => void;
  onSyncToSheet?: () => void;
  syncingSheet?: boolean;
  onAskAI?: () => void;
  allModelsExpanded?: boolean;
  onToggleAllModels?: () => void;
  showForwarderFilters?: boolean;
}

export default function TradeOrderQuickFilters({
  value,
  onChange,
  counts,
  hasActiveFilters,
  onResetAllFilters,
  density,
  onDensityChange,
  viewMode,
  onViewModeChange,
  filteredCount,
  onExportCsv,
  onSyncToSheet,
  syncingSheet,
  onAskAI,
  allModelsExpanded,
  onToggleAllModels,
  showForwarderFilters,
}: TradeOrderQuickFiltersProps) {
  const pills: Array<{
    id: OrderQuickFilter;
    label: string;
    count?: number;
    activeClass: string;
    badgeClass: string;
  }> = [
    {
      id: "all",
      label: "全部状态",
      activeClass: "border-[#2F567E] bg-[#2F567E]/10 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25",
      badgeClass: "bg-slate-100 text-slate-600",
    },
    {
      id: "actionable",
      label: "待我处理",
      count: counts.actionable,
      activeClass: "border-emerald-300 bg-emerald-50/90 text-emerald-800 ring-1 ring-inset ring-emerald-200",
      badgeClass: "bg-emerald-50/80 text-emerald-700",
    },
    ...(showForwarderFilters
      ? [
          {
            id: "forwarder_pending" as const,
            label: "待发货代",
            count: counts.forwarderPending || 0,
            activeClass: "border-amber-300 bg-amber-50/90 text-amber-800 ring-1 ring-inset ring-amber-200",
            badgeClass: "bg-amber-50/90 text-amber-700",
          },
          {
            id: "forwarder_shanghai" as const,
            label: "上海货代",
            count: counts.forwarderShanghai || 0,
            activeClass: "border-sky-300 bg-sky-50/90 text-sky-800 ring-1 ring-inset ring-sky-200",
            badgeClass: "bg-sky-50/90 text-sky-700",
          },
          {
            id: "forwarder_ningbo" as const,
            label: "宁波货代",
            count: counts.forwarderNingbo || 0,
            activeClass: "border-indigo-300 bg-indigo-50/90 text-indigo-800 ring-1 ring-inset ring-indigo-200",
            badgeClass: "bg-indigo-50/90 text-indigo-700",
          },
        ]
      : []),
    {
      id: "urgent",
      label: "加急 / 高优",
      count: counts.urgent,
      activeClass: "border-rose-300 bg-rose-50/90 text-rose-800 ring-1 ring-inset ring-rose-200",
      badgeClass: "bg-rose-50/80 text-rose-700",
    },
    {
      id: "ordoro_linked",
      label: "已联 Ordoro",
      count: counts.ordoroLinked,
      activeClass: "border-indigo-300 bg-indigo-50/90 text-indigo-800 ring-1 ring-inset ring-indigo-200",
      badgeClass: "bg-indigo-50/80 text-indigo-700",
    },
    {
      id: "ordoro_unlinked",
      label: "未联 Ordoro",
      count: counts.ordoroUnlinked,
      activeClass: "border-slate-300 bg-slate-100 text-slate-800 ring-1 ring-inset ring-slate-200",
      badgeClass: "bg-slate-100 text-slate-600",
    },
    {
      id: "missing_rate",
      label: "缺结汇汇率",
      count: counts.missingRate,
      activeClass: "border-amber-300 bg-amber-50/90 text-amber-800 ring-1 ring-inset ring-amber-200",
      badgeClass: "bg-amber-50/80 text-amber-700",
    },
  ];

  return (
    <div className="hidden flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2 md:flex">
      <div className="flex min-w-0 w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [scrollbar-width:none] sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0">
        <span className="mr-0.5 inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-semibold text-slate-500">
          <Filter className="h-3 w-3 text-indigo-500" />
          快捷视图
        </span>
        {pills.map((pill) => {
          const active = value === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => onChange(pill.id)}
              className={`inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium leading-none transition ${
                active
                  ? pill.activeClass
                  : "border-slate-200/85 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <span>{pill.label}</span>
              {typeof pill.count === "number" && (
                <span
                  className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums leading-none ${
                    active ? "bg-white/80 text-current" : pill.badgeClass
                  }`}
                >
                  {pill.count}
                </span>
              )}
            </button>
          );
        })}
        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetAllFilters}
            className="inline-flex h-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-semibold leading-none text-blue-700 transition hover:bg-blue-100"
          >
            <RotateCcw className="h-3 w-3" />
            <span>重置筛选</span>
          </button>
        )}
      </div>

      <div className="flex w-full flex-wrap items-center justify-between gap-1.5 sm:w-auto sm:shrink-0 sm:justify-end sm:gap-2">
        <span className="text-xs font-medium tabular-nums text-slate-500">
          共 <strong className="text-slate-900">{filteredCount}</strong> 单
        </span>

        {/* Table vs Kanban Pipeline Switcher */}
        <div
          className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5"
          role="group"
          aria-label="订单展示视图"
        >
          <button
            type="button"
            onClick={() => onViewModeChange("table")}
            className={`inline-flex h-6 items-center justify-center gap-1 rounded-md px-2 text-[11px] font-medium leading-none transition ${
              viewMode === "table"
                ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                : "text-slate-500 hover:text-slate-800"
            }`}
            title="标准表格清单视图"
          >
            <ListIcon className="h-3 w-3" />
            <span>列表</span>
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange("kanban")}
            className={`inline-flex h-6 items-center justify-center gap-1 rounded-md px-2 text-[11px] font-medium leading-none transition ${
              viewMode === "kanban"
                ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                : "text-slate-500 hover:text-slate-800"
            }`}
            title="外贸履约泳道看板视图"
          >
            <Kanban className="h-3 w-3" />
            <span>看板</span>
          </button>
        </div>

        {viewMode === "table" && (
          <div
            className="hidden items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 lg:inline-flex"
            title="切换表格行高密度"
          >
            <button
              type="button"
              onClick={() => onDensityChange("comfortable")}
              className={`inline-flex h-6 items-center justify-center gap-1 rounded-md px-2 text-[11px] font-medium leading-none transition ${
                density === "comfortable"
                  ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                  : "text-slate-500 hover:text-slate-800"
              }`}
              title="舒适密度"
            >
              <Rows2 className="h-3 w-3" />
              <span>舒适</span>
            </button>
            <button
              type="button"
              onClick={() => onDensityChange("compact")}
              className={`inline-flex h-6 items-center justify-center gap-1 rounded-md px-2 text-[11px] font-medium leading-none transition ${
                density === "compact"
                  ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                  : "text-slate-500 hover:text-slate-800"
              }`}
              title="紧凑高密度"
            >
              <Rows3 className="h-3 w-3" />
              <span>紧凑</span>
            </button>
          </div>
        )}

        {viewMode === "table" && onToggleAllModels && filteredCount > 0 && (
          <button
            type="button"
            onClick={onToggleAllModels}
            className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium leading-none transition ${
              allModelsExpanded
                ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                : "border-slate-200/90 bg-white text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
            }`}
            title={allModelsExpanded ? "收起全部订单型号明细" : "一键展开全部订单的型号明细"}
          >
            {allModelsExpanded ? (
              <ChevronsDownUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronsUpDown className="h-3.5 w-3.5" />
            )}
            <span>{allModelsExpanded ? "收起全部型号" : "展开全部型号"}</span>
          </button>
        )}

        {onAskAI && (
          <button
            type="button"
            onClick={onAskAI}
            className="inline-flex h-7 items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-medium leading-none text-[#2F567E] transition hover:bg-sky-100/80"
            title="唤起 AI 智能体分析当前 ERP 订单、Ordoro 面单或联动表格"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI 分析</span>
          </button>
        )}
        {onSyncToSheet && (
          <button
            type="button"
            onClick={onSyncToSheet}
            disabled={filteredCount === 0 || syncingSheet}
            className="inline-flex h-7 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 text-xs font-medium leading-none text-emerald-800 transition hover:bg-emerald-100/80 disabled:opacity-40"
            title="将当前筛选的 ERP 订单一键同步生成在线电子表格（含汇总公式）"
          >
            {syncingSheet ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" />
            )}
            <span>同步表格</span>
          </button>
        )}
        <button
          type="button"
          onClick={onExportCsv}
          disabled={filteredCount === 0}
          className="inline-flex h-7 items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 bg-white px-2.5 text-xs font-medium leading-none text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
          title="将当前筛选订单清单导出为 Excel 兼容的 CSV"
        >
          <Download className="h-3.5 w-3.5 text-emerald-600/80" />
          <span>CSV</span>
        </button>
      </div>
    </div>
  );
}
