"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Factory,
  FileSpreadsheet,
  GitBranch,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react";

import api from "@/lib/api";
import { currentSettlementMonth } from "@/lib/tradeSettlement";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import type {
  TradeBossBreakdown,
  TradeBossOrderItemSummary,
  TradeBossOrderSummary,
  TradeBossPeriod,
  TradeBossPeriodSummary,
  TradeBossReport,
  TradeBossSalespersonSummary,
  TradeBossTrendPoint,
  TradeStage,
} from "@/types";

function money(currency: string, value: number) {
  return `${currency} ${Number(value || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function cny(value: number) {
  return money("CNY", value);
}

function cnySymbol(value: number) {
  const num = Number(value || 0);
  const formatted = Math.abs(num).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-¥${formatted}` : `¥${formatted}`;
}

function percent(value: number) {
  return `${Number(value || 0).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}%`;
}

function compact(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${+(value / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${+(value / 1e4).toFixed(1)}万`;
  return `${+value.toFixed(0)}`;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function niceStep(raw: number) {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    if (factor * power >= raw) return factor * power;
  }
  return 10 * power;
}

function profitTone(value: number) {
  return value < 0 ? "text-rose-600" : "text-emerald-700";
}

function sourceLabel(source?: string) {
  switch (source) {
    case "ai_import":
      return "AI 自动导入";
    case "excel_import":
      return "表格导入";
    case "ordoro":
      return "Ordoro";
    default:
      return "手工录入";
  }
}

function formatQty(value: number, unit?: string) {
  const formatted = Number(value || 0).toLocaleString("zh-CN", {
    maximumFractionDigits: 2,
  });
  return unit ? `${formatted} ${unit}` : formatted;
}

function scrollToOrdersSection() {
  window.setTimeout(() => {
    document.getElementById("boss-orders-section")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, 40);
}

function OrderSourceBadge({
  source,
  note,
}: {
  source?: string;
  note?: string;
}) {
  if (source === "ai_import") {
    return (
      <span
        className="inline-flex items-center gap-1 rounded border border-sky-200/90 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#2F567E]"
        title={note || "由 AI 智能体自动识别防重导入并标记完成"}
      >
        <Sparkles className="h-2.5 w-2.5 shrink-0" />
        AI 自动导入
      </span>
    );
  }
  if (source === "excel_import") {
    return (
      <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-slate-600">
        表格导入
      </span>
    );
  }
  if (source === "ordoro") {
    return (
      <span className="inline-flex items-center rounded border border-indigo-200/80 bg-indigo-50/70 px-1.5 py-0.5 text-[10px] font-medium leading-none text-indigo-700">
        Ordoro
      </span>
    );
  }
  return null;
}

type Delta = { text: string; up: boolean; good: boolean } | null;

function relativeDelta(current: number, previous: number, higherIsBetter = true): Delta {
  if (previous === 0) return null;
  const change = ((current - previous) / Math.abs(previous)) * 100;
  if (!Number.isFinite(change)) return null;
  const up = change >= 0;
  return { text: `${up ? "+" : ""}${change.toFixed(1)}%`, up, good: up === higherIsBetter };
}

function pointDelta(current: number, previous: number): Delta {
  const change = current - previous;
  const up = change >= 0;
  return { text: `${up ? "+" : ""}${change.toFixed(1)} 个点`, up, good: up };
}

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

type OrderFilter = "all" | "profit" | "loss" | "pending";
type OrderSourceFilter = "all" | "ai_import" | "manual" | "excel_import" | "ordoro";
type OrderSort = "date" | "profit_desc" | "profit_asc" | "margin";
type OrderViewMode = "orders" | "models";

export function TradeBossPanel({
  settlementStartDay = 1,
  onOpenOrder,
  onOpenStage,
}: {
  settlementStartDay?: number;
  onOpenOrder: (orderID: number) => void;
  onOpenStage?: (stage: TradeStage) => void;
}) {
  const router = useRouter();
  const activeCycle = useMemo(() => {
    const key = currentSettlementMonth(settlementStartDay);
    const [yRaw, mRaw] = key.split("-");
    const y = Number.parseInt(yRaw, 10);
    const m = Number.parseInt(mRaw, 10);
    const fallback = new Date();
    return {
      year: Number.isFinite(y) ? y : fallback.getFullYear(),
      month: Number.isFinite(m) && m >= 1 && m <= 12 ? m : fallback.getMonth() + 1,
    };
  }, [settlementStartDay]);
  const [period, setPeriod] = useState<TradeBossPeriod>("month");
  const [year, setYear] = useState(activeCycle.year);
  const [month, setMonth] = useState(activeCycle.month);
  const [report, setReport] = useState<TradeBossReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  // Sync default month when settlementStartDay finishes loading from modules config
  useEffect(() => {
    setYear(activeCycle.year);
    setMonth(activeCycle.month);
  }, [activeCycle.year, activeCycle.month]);

  // Universal cross-filters shared across charts, rankings, alerts, and order details
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedOwner, setSelectedOwner] = useState<string | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<string | null>(null);
  const [selectedSKU, setSelectedSKU] = useState<string | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<OrderFilter>("all");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setSelectedKey(null);
    setSelectedOwner(null);
    setSelectedCustomer(null);
    setSelectedSKU(null);
    setSelectedSupplier(null);
    setStatusFilter("all");
    const query = new URLSearchParams({ period, year: String(year) });
    if (period === "month") query.set("month", String(month));
    api
      .get<TradeBossReport>(`/trade/boss-report?${query}`)
      .then((response) => {
        if (cancelled) return;
        if (response.code !== 0 || !response.data) throw new Error(response.message || "加载老板面板失败");
        setReport(response.data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "加载老板面板失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period, year, month, reloadKey]);

  const years = [...new Set([activeCycle.year, year, ...(report?.available_years || [])])].sort(
    (a, b) => b - a,
  );

  const isFutureMonth = (candidateYear: number, candidateMonth: number) =>
    candidateYear > activeCycle.year ||
    (candidateYear === activeCycle.year && candidateMonth > activeCycle.month);

  const selectYear = (value: number) => {
    setYear(value);
    if (isFutureMonth(value, month)) setMonth(activeCycle.month);
  };

  const shift = (step: number) => {
    if (period === "year") {
      selectYear(year + step);
      return;
    }
    const next = new Date(year, month - 1 + step, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth() + 1);
  };

  const nextDisabled =
    period === "year"
      ? year >= activeCycle.year
      : isFutureMonth(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1);

  const goThisMonth = () => {
    setPeriod("month");
    setYear(activeCycle.year);
    setMonth(activeCycle.month);
  };

  const goLastMonth = () => {
    const prev = new Date(activeCycle.year, activeCycle.month - 2, 1);
    setPeriod("month");
    setYear(prev.getFullYear());
    setMonth(prev.getMonth() + 1);
  };

  const goThisYear = () => {
    setPeriod("year");
    setYear(activeCycle.year);
  };

  const isThisMonth = period === "month" && year === activeCycle.year && month === activeCycle.month;
  const lastMonthDate = new Date(activeCycle.year, activeCycle.month - 2, 1);
  const isLastMonth =
    period === "month" &&
    year === lastMonthDate.getFullYear() &&
    month === lastMonthDate.getMonth() + 1;
  const isThisYear = period === "year" && year === activeCycle.year;

  const openMonth = (monthNumber: number) => {
    setPeriod("month");
    setMonth(monthNumber);
  };

  const [bossTab, setBossTab] = useState<"overview" | "salespersons" | "analytics" | "orders" | "all">("overview");

  const clearAllCrossFilters = () => {
    setSelectedKey(null);
    setSelectedOwner(null);
    setSelectedCustomer(null);
    setSelectedSKU(null);
    setSelectedSupplier(null);
    setStatusFilter("all");
  };

  const revealOrdersTab = () => {
    setBossTab((cur) => (cur === "all" ? "all" : "orders"));
    scrollToOrdersSection();
  };

  const jumpToStatusFilter = (nextStatus: OrderFilter) => {
    setStatusFilter(nextStatus);
    revealOrdersTab();
  };

  const syncBossReportToOnlineSheet = async () => {
    if (!report || syncingSheet) return;
    setSyncingSheet(true);
    setError("");
    try {
      const res = await api.post<{ workbook_id: number; sheet_id: number; url: string }>(
        "/trade/export-to-sheet",
        {
          kind: "boss_profit",
          period,
          year,
          month: period === "month" ? month : 0,
          title: `老板经营利润表-${report.label}`,
        },
      );
      if (res.code !== 0 || !res.data?.sheet_id) {
        throw new Error(res.message || "同步到在线表格失败");
      }
      router.push(`/sheets/${res.data.workbook_id}/${res.data.sheet_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "同步到在线表格失败");
    } finally {
      setSyncingSheet(false);
    }
  };

  const askAIAnalyzeBossProfit = () => {
    if (!report || typeof window === "undefined") return;
    const prompt =
      period === "year"
        ? `请调用老板经营利润报表工具读取 ${year} 年全年经营数据，对比各位业务员的利润、毛利率、供应商采购占比与 AI 自动导入占比，列出高毛利和低毛利型号明细，并给出改进建议。`
        : `请调用老板经营利润报表工具读取 ${year} 年 ${month} 月的经营数据，分析每位业务员本月利润情况、供应商采购支出和订单型号毛利详情，指出待核算与亏损订单及改进建议。`;
    window.dispatchEvent(new CustomEvent("yaerp:ai-compose", { detail: { prompt, autoSend: false } }));
  };

  const exportExcel = async () => {
    if (!report) return;
    const XLSX = await import("xlsx");
    const s = report.summary;
    const workbook = XLSX.utils.book_new();
    const overview = [
      ["报表期间", `${report.label}（${report.start_date} 至 ${report.end_date}）`],
      ["成交订单（全部）", s.sales_orders || 0],
      ["销售额（全部成交） CNY", s.sales_revenue_cny || 0],
      ["缺汇率未计入订单", s.sales_missing_rate_orders || 0],
      ["已完成订单", s.completed_orders],
      ["已核算订单", s.finalized_orders],
      ["待核算订单", s.incomplete_orders],
      ["盈利订单", s.profitable_orders],
      ["亏损订单", s.loss_orders],
      ["销售额 CNY", s.revenue_cny],
      ["商品收入 CNY", s.goods_revenue_cny],
      ["运费收入 CNY", s.freight_revenue_cny],
      ["手续费收入 CNY", s.fee_revenue_cny],
      ["产品成本 CNY", s.product_cost_cny],
      ["实际运费 CNY", s.freight_cost_cny],
      ["附加成本 CNY", s.additional_cost_cny],
      ["总成本 CNY", s.total_cost_cny],
      ["利润 CNY", s.profit_amount_cny],
      ["利润率 %", s.profit_margin],
      ["平均单利润 CNY", s.average_profit_cny],
      [`${report.previous_label} 利润 CNY`, report.previous.profit_amount_cny],
    ];
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(overview), "概览");
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        report.trend.map((point) => ({
          [report.period === "year" ? "月份" : "日期"]: point.key,
          完成订单: point.completed_orders,
          已核算: point.finalized_orders,
          "销售额 CNY": point.revenue_cny,
          "成本 CNY": point.total_cost_cny,
          "利润 CNY": point.profit_amount_cny,
          "利润率 %": point.profit_margin,
        })),
      ),
      report.period === "year" ? "月度趋势" : "每日趋势",
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        (report.salespersons || []).map((sp) => ({
          业务员: sp.owner_name,
          成交单数: sp.sales_orders,
          完成订单: sp.completed_orders,
          已核算订单: sp.finalized_orders,
          待核算订单: sp.incomplete_orders,
          亏损订单: sp.loss_orders || 0,
          "AI 自动导入订单": sp.ai_imported_orders,
          涉及型号数: sp.distinct_skus,
          总数量: sp.total_quantity,
          "销售额 CNY": sp.revenue_cny,
          "产品成本 CNY": sp.product_cost_cny,
          "实际运费 CNY": sp.freight_cost_cny,
          "总成本 CNY": sp.total_cost_cny,
          "利润 CNY": sp.profit_amount_cny,
          "上期利润 CNY": sp.previous_profit_cny || 0,
          "单均利润 CNY": sp.avg_order_profit_cny || 0,
          "利润率 %": sp.profit_margin,
          "利润占比 %": sp.profit_share_pct,
        })),
      ),
      "业务员利润汇总",
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        report.orders.map((order) => ({
          成交日期: order.deal_date || formatDate(order.completed_at),
          订单号: order.order_no,
          来源: sourceLabel(order.source),
          标题: order.title,
          客户: order.customer_name,
          业务员: order.owner_name,
          型号摘要: (order.items || [])
            .map((item) => `${item.sku || item.product_name}×${item.quantity}`)
            .join(" / "),
          币种: order.currency,
          销售额: order.revenue,
          总成本: order.total_cost,
          利润: order.profit_amount,
          "利润率 %": order.profit_margin,
          "销售额 CNY": order.finalized ? order.revenue_cny : "",
          "利润 CNY": order.finalized ? order.profit_amount_cny : "",
          状态: order.finalized ? "已完成·已核算" : `已完成·待核算：${order.warnings.join("；")}`,
          备注: order.ai_import_note || "",
        })),
      ),
      "订单明细",
    );
    const modelExportRows = report.orders.flatMap((order) =>
      (order.items || []).map((item) => ({
        成交日期: order.deal_date || formatDate(order.completed_at),
        订单号: order.order_no,
        来源: sourceLabel(order.source),
        业务员: order.owner_name,
        客户: order.customer_name,
        "型号(SKU)": item.sku || "-",
        产品名称: item.product_name,
        规格: item.specification || "",
        数量: item.quantity,
        单位: item.unit,
        销售币种: order.currency,
        销售单价: item.sales_unit_price,
        "行销售额 CNY": item.revenue_cny,
        供应商: item.supplier_name || "",
        采购币种: item.purchase_currency || "",
        采购单价: item.purchase_unit_price,
        "行成本 CNY": item.purchase_cost_cny,
        "行毛利 CNY": item.profit_cny,
        "毛利率 %": item.profit_margin,
      })),
    );
    if (modelExportRows.length > 0) {
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(modelExportRows),
        "订单型号明细",
      );
    }
    const breakdownSheet = (rows: TradeBossBreakdown[], name: string, withQuantity = false) =>
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(
          rows.map((row) => ({
            [name]: row.label,
            订单数: row.orders,
            ...(withQuantity ? { 数量: row.quantity || 0 } : {}),
            "销售额 CNY": row.revenue_cny,
            "成本 CNY": row.cost_cny,
            "利润 CNY": row.profit_amount_cny,
            "利润率 %": row.profit_margin,
          })),
        ),
        `${name}排行`,
      );
    breakdownSheet(report.customers, "客户");
    breakdownSheet(report.owners, "业务员");
    breakdownSheet(report.products, "产品", true);
    if ((report.suppliers || []).length > 0) {
      breakdownSheet(report.suppliers || [], "供应商采购", true);
    }
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        report.currencies.map((currency) => ({
          币种: currency.currency,
          订单数: currency.order_count,
          商品收入: currency.goods_revenue,
          报价运费: currency.freight_revenue,
          产品成本: currency.product_cost,
          附加成本: currency.additional_cost,
          实际运费: currency.actual_freight_cost,
          利润: currency.profit_amount,
          "利润率 %": currency.profit_margin,
        })),
      ),
      "分币种",
    );
    XLSX.writeFile(workbook, `老板报表-${report.label}.xlsx`);
  };

  return (
    <div className="space-y-4 overflow-x-clip bg-slate-50/60 p-2.5 sm:p-3 md:p-4">
      {/* Executive Control Bar */}
      <section className="rounded-xl border border-slate-200/90 bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:px-4">
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          {/* Quick Period Shortcuts */}
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={goThisMonth}
              className={`h-7 rounded-md px-2.5 text-xs font-semibold transition ${
                isThisMonth ? "bg-[#2F567E] text-white shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              本月
            </button>
            <button
              type="button"
              onClick={goLastMonth}
              className={`h-7 rounded-md px-2.5 text-xs font-semibold transition ${
                isLastMonth ? "bg-[#2F567E] text-white shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              上月
            </button>
            <button
              type="button"
              onClick={goThisYear}
              className={`h-7 rounded-md px-2.5 text-xs font-semibold transition ${
                isThisYear ? "bg-[#2F567E] text-white shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              今年
            </button>
          </div>

          <div className="hidden h-4 w-px bg-slate-200 sm:block" />

          {/* Month / Year Toggle */}
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            {(
              [
                ["month", "月报"],
                ["year", "年报"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setPeriod(value)}
                className={`h-7 rounded-md px-3 text-xs font-semibold transition ${
                  period === value ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Date Steppers */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => shift(-1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50"
              title={period === "year" ? "上一年" : "上个月"}
              aria-label={period === "year" ? "上一年" : "上个月"}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <SelectDropdown
              size="sm"
              value={String(year)}
              onChange={(next) => selectYear(Number(next))}
              ariaLabel="选择年份"
              className="w-24 font-semibold"
              searchable={false}
              options={years.map((candidate) => ({
                value: String(candidate),
                label: `${candidate} 年`,
              }))}
            />
            {period === "month" && (
              <SelectDropdown
                size="sm"
                value={String(month)}
                onChange={(next) => setMonth(Number(next))}
                ariaLabel="选择月份"
                className="w-22 font-semibold"
                searchable={false}
                options={MONTHS.map((candidate) => ({
                  value: String(candidate),
                  label: `${candidate} 月`,
                  disabled: isFutureMonth(year, candidate),
                }))}
              />
            )}
            <button
              type="button"
              onClick={() => shift(1)}
              disabled={nextDisabled}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              title={period === "year" ? "下一年" : "下个月"}
              aria-label={period === "year" ? "下一年" : "下个月"}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Action Cluster */}
          <div className="flex w-full flex-wrap items-center gap-1.5 sm:ml-auto sm:w-auto sm:gap-2">
            {loading && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
            <button
              type="button"
              onClick={() => setReloadKey((value) => value + 1)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>
            <button
              type="button"
              onClick={askAIAnalyzeBossProfit}
              disabled={!report}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.06] px-2.5 text-xs font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/12 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI 利润分析
            </button>
            <button
              type="button"
              onClick={() => void syncBossReportToOnlineSheet()}
              disabled={!report || syncingSheet}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200/90 bg-emerald-50/80 px-2.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100/70 disabled:opacity-50"
              title="将业务员利润汇总、订单型号明细与供应商采购汇总同步生成为带实时公式的在线表格"
            >
              {syncingSheet ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
              同步表格
            </button>
            <button
              type="button"
              onClick={() => void exportExcel()}
              disabled={!report}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white transition hover:bg-[#244568] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              导出 Excel
            </button>
          </div>
        </div>

        {/* Period Date Info + Month Pills */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="text-xs text-slate-500">
            {report ? (
              <>
                <span className="font-semibold text-slate-800">{report.label}</span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span>
                  账期 {report.start_date} 至 {report.end_date}
                </span>
                <span className="mx-1.5 text-slate-300">·</span>
                <span>对比期：{report.previous_label}</span>
              </>
            ) : (
              <span>外贸经营总览与利润核算</span>
            )}
          </div>
          {period === "month" && (
            <div className="flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible sm:pb-0">
              {MONTHS.map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  disabled={isFutureMonth(year, candidate)}
                  onClick={() => setMonth(candidate)}
                  className={`h-6 min-w-[42px] shrink-0 rounded-md px-2 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-35 ${
                    candidate === month
                      ? "bg-[#2F567E] text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200/80"
                  }`}
                >
                  {candidate}月
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>
      )}

      {!report ? (
        !error && (
          <div className="flex h-64 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            加载经营数据...
          </div>
        )
      ) : (
        <div className={`space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* Actionable Executive Alerts */}
          <ActionableAlertStrip
            report={report}
            onFilterStatus={jumpToStatusFilter}
            onOpenStage={onOpenStage}
          />

          {/* Executive KPI Strip */}
          <KpiCards report={report} />

          {/* Clean Enterprise BI Sub-Tab Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-white px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["overview", "经营总览"],
                  ["salespersons", `业务员利润 (${(report.salespersons || []).length})`],
                  ["analytics", "构成与排行"],
                  ["orders", `订单与型号台账 (${(report.orders || []).length})`],
                  ["all", "全景模式"],
                ] as const
              ).map(([tabKey, tabLabel]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setBossTab(tabKey)}
                  className={`inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold transition ${
                    bossTab === tabKey
                      ? "bg-[#2F567E] text-white shadow-2xs"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {tabLabel}
                </button>
              ))}
            </div>
            {(selectedOwner || selectedCustomer || selectedSKU || selectedSupplier || selectedKey || statusFilter !== "all") && (
              <button
                type="button"
                onClick={clearAllCrossFilters}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <X className="h-3.5 w-3.5" />
                清除交叉筛选
              </button>
            )}
          </div>

          {/* In-Progress Fulfillment Pipeline Funnel */}
          {(bossTab === "overview" || bossTab === "all") && (
            <PipelineStrip report={report} onOpenStage={onOpenStage} />
          )}

          {/* Salesperson Profit Summary */}
          {(bossTab === "overview" || bossTab === "salespersons" || bossTab === "all") && (
            <SalespersonProfitTable
              report={report}
              selectedOwner={selectedOwner}
              onSelectOwner={(owner) => {
                setSelectedOwner((current) => (current === owner ? null : owner));
                if (owner) revealOrdersTab();
              }}
            />
          )}

          {/* Daily / Monthly Trend */}
          {(bossTab === "overview" || bossTab === "analytics" || bossTab === "all") && (
            <TrendSection
              report={report}
              selectedKey={selectedKey}
              onSelect={(point, index) => {
                if (report.period === "year") openMonth(index + 1);
                else {
                  setSelectedKey((current) => (current === point.key ? null : point.key));
                  revealOrdersTab();
                }
              }}
            />
          )}

          {/* Composition + Clickable Profit Status Donut */}
          {(bossTab === "analytics" || bossTab === "all") && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <CompositionSection summary={report.summary} />
              <OrderStatusSection
                report={report}
                activeFilter={statusFilter}
                onSelectStatus={jumpToStatusFilter}
              />
            </div>
          )}

          {/* Top 10 Rankings: Customers / Salespersons / Products / Suppliers */}
          {(bossTab === "analytics" || bossTab === "all") && (
            <RankingSection
              report={report}
              selectedCustomer={selectedCustomer}
              selectedOwner={selectedOwner}
              selectedSKU={selectedSKU}
              selectedSupplier={selectedSupplier}
              onSelectCustomer={(customer) => {
                setSelectedCustomer((current) => (current === customer ? null : customer));
                revealOrdersTab();
              }}
              onSelectOwner={(owner) => {
                setSelectedOwner((current) => (current === owner ? null : owner));
                revealOrdersTab();
              }}
              onSelectSKU={(sku) => {
                setSelectedSKU((current) => (current === sku ? null : sku));
                revealOrdersTab();
              }}
              onSelectSupplier={(supplier) => {
                setSelectedSupplier((current) => (current === supplier ? null : supplier));
                revealOrdersTab();
              }}
            />
          )}

          {(bossTab === "analytics" || bossTab === "all") && report.period === "year" && (
            <YearTable report={report} onOpenMonth={openMonth} />
          )}

          {(bossTab === "analytics" || bossTab === "all") && (
            <CurrencySection report={report} />
          )}

          {/* Cross-Filtered & Paginated Orders / SKU Profit Details */}
          {(bossTab === "orders" || bossTab === "salespersons" || bossTab === "all") && (
            <OrdersSection
              report={report}
              selectedKey={selectedKey}
              selectedOwner={selectedOwner}
              selectedCustomer={selectedCustomer}
              selectedSKU={selectedSKU}
              selectedSupplier={selectedSupplier}
              filter={statusFilter}
              onFilterChange={setStatusFilter}
              onSelectOwner={setSelectedOwner}
              onClearSelectedKey={() => setSelectedKey(null)}
              onClearCustomer={() => setSelectedCustomer(null)}
              onClearSKU={() => setSelectedSKU(null)}
              onClearSupplier={() => setSelectedSupplier(null)}
              onClearAll={clearAllCrossFilters}
              onOpenOrder={onOpenOrder}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ActionableAlertStrip({
  report,
  onFilterStatus,
  onOpenStage,
}: {
  report: TradeBossReport;
  onFilterStatus: (status: OrderFilter) => void;
  onOpenStage?: (stage: TradeStage) => void;
}) {
  const s = report.summary;
  const lossCount = s.loss_orders || 0;
  const incompleteCount = s.incomplete_orders || 0;
  const missingRateCount = s.sales_missing_rate_orders || 0;
  const activeMissingCost = report.active_missing_cost_orders || 0;

  if (lossCount === 0 && incompleteCount === 0 && missingRateCount === 0 && activeMissingCost === 0) {
    return null;
  }

  return (
    <section
      aria-label="经营异常与待核算提醒"
      className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/45 px-3.5 py-2.5 text-xs"
    >
      <span className="inline-flex items-center gap-1.5 font-semibold text-amber-900">
        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
        重点关注：
      </span>
      {lossCount > 0 && (
        <button
          type="button"
          onClick={() => onFilterStatus("loss")}
          className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 font-semibold text-rose-700 transition hover:bg-rose-50"
        >
          亏损订单 {lossCount} 单
          <ChevronRight className="h-3 w-3" />
        </button>
      )}
      {incompleteCount > 0 && (
        <button
          type="button"
          onClick={() => onFilterStatus("pending")}
          className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-white px-2.5 py-1 font-semibold text-amber-800 transition hover:bg-amber-50"
        >
          已完成待核算 {incompleteCount} 单（缺成本/汇率）
          <ChevronRight className="h-3 w-3" />
        </button>
      )}
      {missingRateCount > 0 && (
        <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-600">
          {missingRateCount} 单成交缺结汇汇率未计入销售额
        </span>
      )}
      {activeMissingCost > 0 && (
        <button
          type="button"
          onClick={() => onOpenStage?.("purchase")}
          disabled={!onOpenStage}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 transition hover:border-[#2F567E]/40 hover:text-[#2F567E] disabled:cursor-default"
        >
          在途订单 {activeMissingCost} 单待录采购成本
          {onOpenStage && <ChevronRight className="h-3 w-3" />}
        </button>
      )}
    </section>
  );
}

function KpiCards({ report }: { report: TradeBossReport }) {
  const s = report.summary;
  const p = report.previous;
  const compareLabel = report.period === "year" ? "较上年" : "较上月";
  const costRatio = s.revenue_cny > 0 ? (s.total_cost_cny / s.revenue_cny) * 100 : 0;
  const cards: Array<{
    label: string;
    value: string;
    sub: string;
    delta: Delta;
    tone?: string;
    bar: string;
  }> = [
    {
      label: "净利润（人民币）",
      value: cnySymbol(s.profit_amount_cny),
      sub: `${report.previous_label}：${cnySymbol(p.profit_amount_cny)}`,
      delta: relativeDelta(s.profit_amount_cny, p.profit_amount_cny),
      tone: profitTone(s.profit_amount_cny),
      bar: s.profit_amount_cny < 0 ? "bg-rose-400/75" : "bg-emerald-500/70",
    },
    {
      label: "销售额（全部成交）",
      value: cnySymbol(s.sales_revenue_cny || 0),
      sub: s.sales_missing_rate_orders
        ? `成交 ${s.sales_orders || 0} 单 · ${s.sales_missing_rate_orders} 单缺汇率`
        : `成交 ${s.sales_orders || 0} 单 · 上期 ¥${compact(p.sales_revenue_cny || 0)}`,
      delta: relativeDelta(s.sales_revenue_cny || 0, p.sales_revenue_cny || 0),
      bar: "bg-[#2F567E]/75",
    },
    {
      label: "总成本（产品+运费）",
      value: cnySymbol(s.total_cost_cny),
      sub: costRatio > 0 ? `成本率 ${percent(costRatio)} · 上期 ¥${compact(p.total_cost_cny)}` : `${report.previous_label}：${cnySymbol(p.total_cost_cny)}`,
      delta: relativeDelta(s.total_cost_cny, p.total_cost_cny, false),
      bar: "bg-slate-400/70",
    },
    {
      label: "综合利润率",
      value: percent(s.profit_margin),
      sub: `${report.previous_label}：${percent(p.profit_margin)}`,
      delta: p.finalized_orders > 0 ? pointDelta(s.profit_margin, p.profit_margin) : null,
      tone: s.profit_margin < 0 ? "text-rose-600" : "text-slate-900",
      bar: "bg-sky-500/65",
    },
    {
      label: "完成 / 已核算单量",
      value: `${s.completed_orders} 单`,
      sub: `已核算 ${s.finalized_orders} · 待核算 ${s.incomplete_orders}`,
      delta: relativeDelta(s.completed_orders, p.completed_orders),
      bar: "bg-indigo-400/65",
    },
    {
      label: "平均单利润",
      value: cnySymbol(s.average_profit_cny),
      sub: `在途 ${report.active_orders} 单（约 ¥${compact(report.active_revenue_cny)}）`,
      delta: relativeDelta(s.average_profit_cny, p.average_profit_cny),
      bar: "bg-amber-400/70",
    },
  ];
  return (
    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
      {cards.map((card) => (
        <div
          key={card.label}
          className="relative overflow-hidden rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
        >
          <span className={`absolute inset-x-0 top-0 h-[2.5px] ${card.bar}`} />
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="truncate font-medium" title={card.label}>{card.label}</span>
            {card.delta && (
              <span
                className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  card.delta.good ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"
                }`}
                title={compareLabel}
              >
                {card.delta.up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                {card.delta.text}
              </span>
            )}
          </div>
          <div
            className={`mt-1.5 truncate text-xl font-bold tabular-nums tracking-tight ${card.tone || "text-slate-900"}`}
            title={card.value}
          >
            {card.value}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-400" title={card.sub}>{card.sub}</div>
        </div>
      ))}
    </div>
  );
}

function PipelineStrip({
  report,
  onOpenStage,
}: {
  report: TradeBossReport;
  onOpenStage?: (stage: TradeStage) => void;
}) {
  const stages = report.pipeline_stages || [];
  if (report.active_orders === 0 || stages.length === 0) return null;
  const maxOrders = Math.max(1, ...stages.map((st) => st.orders));

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
            <GitBranch className="h-3.5 w-3.5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">在途履约订单分布（待完结）</h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                共 {report.active_orders} 单 · 预估货值 {cny(report.active_revenue_cny)}
              </span>
            </div>
          </div>
        </div>
        {onOpenStage && (
          <span className="text-[11px] text-slate-400">点击任意环节直接进入订单列表跟踪</span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        {stages.map((st) => (
          <button
            key={st.stage}
            type="button"
            disabled={!onOpenStage}
            onClick={() => onOpenStage?.(st.stage)}
            className={`group flex flex-col rounded-lg border border-slate-200/80 bg-slate-50/45 px-3 py-2 text-left transition ${
              onOpenStage ? "hover:border-[#2F567E]/45 hover:bg-white" : "cursor-default"
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-xs font-medium text-slate-600 group-hover:text-[#2F567E]">
                {st.label}
              </span>
              <span className="text-base font-bold tabular-nums text-slate-900">{st.orders}</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/70">
              <div
                className="h-full rounded-full bg-[#4E759E]"
                style={{ width: `${Math.max(8, (st.orders / maxOrders) * 100)}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-1 text-[10.5px] tabular-nums text-slate-400">
              <span className="truncate">{st.revenue_cny > 0 ? `¥${compact(st.revenue_cny)}` : "待定价"}</span>
              {st.missing_cost_orders > 0 && (
                <span className="shrink-0 font-medium text-amber-600">{st.missing_cost_orders} 缺成本</span>
              )}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

type SalespersonSortKey = "profit" | "revenue" | "margin" | "orders" | "avg";

function SalespersonProfitTable({
  report,
  selectedOwner,
  onSelectOwner,
}: {
  report: TradeBossReport;
  selectedOwner: string | null;
  onSelectOwner: (owner: string | null) => void;
}) {
  const [sortBy, setSortBy] = useState<SalespersonSortKey>("profit");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");

  const rawRows: TradeBossSalespersonSummary[] = report.salespersons || [];
  const rows = useMemo(() => {
    const list = [...rawRows];
    const dir = sortDir === "desc" ? -1 : 1;
    list.sort((a, b) => {
      let diff = 0;
      switch (sortBy) {
        case "revenue":
          diff = a.revenue_cny - b.revenue_cny;
          break;
        case "margin":
          diff = a.profit_margin - b.profit_margin;
          break;
        case "orders":
          diff = a.sales_orders - b.sales_orders;
          break;
        case "avg":
          diff = (a.avg_order_profit_cny || 0) - (b.avg_order_profit_cny || 0);
          break;
        default:
          diff = a.profit_amount_cny - b.profit_amount_cny;
      }
      if (diff !== 0) return diff * dir;
      return a.owner_name.localeCompare(b.owner_name, "zh-CN");
    });
    return list;
  }, [rawRows, sortBy, sortDir]);

  const toggleSort = (key: SalespersonSortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir("desc");
    }
  };

  const maxAbsProfit = Math.max(1, ...rows.map((row) => Math.abs(row.profit_amount_cny)));
  const totals = useMemo(() => {
    return rawRows.reduce(
      (acc, row) => ({
        sales_orders: acc.sales_orders + row.sales_orders,
        completed_orders: acc.completed_orders + row.completed_orders,
        finalized_orders: acc.finalized_orders + row.finalized_orders,
        incomplete_orders: acc.incomplete_orders + row.incomplete_orders,
        ai_imported_orders: acc.ai_imported_orders + row.ai_imported_orders,
        total_quantity: acc.total_quantity + row.total_quantity,
        revenue_cny: acc.revenue_cny + row.revenue_cny,
        product_cost_cny: acc.product_cost_cny + row.product_cost_cny,
        freight_cost_cny: acc.freight_cost_cny + row.freight_cost_cny,
        total_cost_cny: acc.total_cost_cny + row.total_cost_cny,
        profit_amount_cny: acc.profit_amount_cny + row.profit_amount_cny,
      }),
      {
        sales_orders: 0,
        completed_orders: 0,
        finalized_orders: 0,
        incomplete_orders: 0,
        ai_imported_orders: 0,
        total_quantity: 0,
        revenue_cny: 0,
        product_cost_cny: 0,
        freight_cost_cny: 0,
        total_cost_cny: 0,
        profit_amount_cny: 0,
      },
    );
  }, [rawRows]);
  const totalMargin =
    totals.revenue_cny > 0 ? (totals.profit_amount_cny / totals.revenue_cny) * 100 : 0;

  const sortHeaderBtn = (key: SalespersonSortKey, label: string, align: "left" | "right" = "right") => (
    <button
      type="button"
      onClick={() => toggleSort(key)}
      className={`inline-flex items-center gap-1 font-semibold transition hover:text-slate-900 ${
        sortBy === key ? "text-[#2F567E]" : "text-slate-500"
      } ${align === "right" ? "justify-end" : ""}`}
    >
      <span>{label}</span>
      <ArrowUpDown className={`h-3 w-3 ${sortBy === key ? "opacity-100" : "opacity-40"}`} />
    </button>
  );

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {report.label} 业务员利润汇总表
              </h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                共 {rows.length} 位业务员
              </span>
              {totals.ai_imported_orders > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-200/80 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-[#2F567E]">
                  <Sparkles className="h-3 w-3" />
                  含 AI 自动导入 {totals.ai_imported_orders} 单
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              点击表头可按利润/销售额/利润率/单量排序；点击任意业务员行筛选下方订单与型号明细。
            </p>
          </div>
        </div>
        {selectedOwner && (
          <button
            type="button"
            onClick={() => onSelectOwner(null)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 text-xs font-medium text-[#2F567E] hover:bg-sky-100"
          >
            正在查看：{selectedOwner}
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="px-4 py-10 text-center text-xs text-slate-400">
          {report.label} 暂无业务员成交记录。已完成订单及 AI 自动导入的成交订单会自动按业务员汇总显示在此处。
        </div>
      ) : (
        <>
          {/* Mobile Native Cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {rows.map((row) => {
              const isSelected = selectedOwner === row.owner_name;
              const delta = relativeDelta(row.profit_amount_cny, row.previous_profit_cny || 0);
              return (
                <div
                  key={`m-${row.owner_id}-${row.owner_name}`}
                  onClick={() => onSelectOwner(row.owner_name)}
                  className={`cursor-pointer p-3.5 transition ${isSelected ? "bg-sky-50/70" : "active:bg-slate-50"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          isSelected ? "bg-[#2F567E] text-white" : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {(row.owner_name || "未").slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          <span className="truncate">{row.owner_name}</span>
                          {row.ai_imported_orders > 0 && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-[#2F567E]">
                              AI {row.ai_imported_orders}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          成交 {row.sales_orders} 单 · 已核算 {row.finalized_orders}/{row.completed_orders} · {row.distinct_skus} 型号
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className={`text-sm font-bold tabular-nums ${profitTone(row.profit_amount_cny)}`}>
                        {cny(row.profit_amount_cny)}
                      </div>
                      <div className="flex items-center justify-end gap-1.5 text-[11px]">
                        <span className="text-slate-500">利润率 {percent(row.profit_margin)}</span>
                        {delta && (
                          <span className={delta.good ? "text-emerald-700 font-medium" : "text-rose-600 font-medium"}>
                            {delta.text}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] tabular-nums">
                    <div>
                      <span className="text-slate-400">销售额</span>
                      <div className="font-medium text-slate-800">{cny(row.revenue_cny)}</div>
                    </div>
                    <div>
                      <span className="text-slate-400">总成本</span>
                      <div className="font-medium text-slate-600">{cny(row.total_cost_cny)}</div>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-400">利润占比</span>
                      <div className="font-medium text-slate-700">{percent(row.profit_share_pct)}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="app-scroll hidden overflow-x-auto md:block">
            <table className="w-full min-w-[1080px] text-sm">
              <thead className="bg-slate-50/90 text-left text-xs text-slate-500">
                <tr className="whitespace-nowrap">
                  <th className="px-4 py-2.5">业务员</th>
                  <th className="px-3 py-2.5 text-right">{sortHeaderBtn("orders", "成交单数")}</th>
                  <th className="px-3 py-2.5 text-right">完成 / 已核算</th>
                  <th className="px-3 py-2.5 text-center">AI 导入</th>
                  <th className="px-3 py-2.5 text-right">型号 / 件数</th>
                  <th className="px-3 py-2.5 text-right">{sortHeaderBtn("revenue", "销售额 (CNY)")}</th>
                  <th className="px-3 py-2.5 text-right">总成本 (CNY)</th>
                  <th className="w-[235px] px-3 py-2.5">
                    {sortHeaderBtn("profit", report.period === "year" ? "年度利润 (CNY)" : "本月利润 (CNY)", "left")}
                  </th>
                  <th className="px-3 py-2.5 text-right">{sortHeaderBtn("avg", "单均利润")}</th>
                  <th className="px-3 py-2.5 text-right">{sortHeaderBtn("margin", "利润率")}</th>
                  <th className="px-3 py-2.5 text-right">占比</th>
                  <th className="px-4 py-2.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const isSelected = selectedOwner === row.owner_name;
                  const initial = (row.owner_name || "未").slice(0, 1).toUpperCase();
                  const delta = relativeDelta(row.profit_amount_cny, row.previous_profit_cny || 0);
                  return (
                    <tr
                      key={`${row.owner_id}-${row.owner_name}`}
                      onClick={() => onSelectOwner(row.owner_name)}
                      className={`cursor-pointer border-t border-slate-100 transition ${
                        isSelected ? "bg-sky-50/70" : "hover:bg-slate-50/80"
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                              isSelected ? "bg-[#2F567E] text-white" : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {initial}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                              <span className="truncate">{row.owner_name}</span>
                              {isSelected && (
                                <span className="rounded bg-[#2F567E] px-1.5 py-0.5 text-[10px] font-medium text-white">
                                  已筛选
                                </span>
                              )}
                            </div>
                            {(row.loss_orders || 0) > 0 && (
                              <span className="text-[10px] font-medium text-rose-600">
                                含亏损 {row.loss_orders} 单
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-700">
                        {row.sales_orders}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className="font-medium text-slate-800">{row.completed_orders}</span>
                        <span className="text-slate-400"> / {row.finalized_orders}</span>
                        {row.incomplete_orders > 0 && (
                          <div className="text-[10px] font-medium text-amber-600">
                            待核算 {row.incomplete_orders} 单
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        {row.ai_imported_orders > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded border border-sky-200/80 bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#2F567E]">
                            <Sparkles className="h-3 w-3" />
                            {row.ai_imported_orders}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-slate-600">
                        <div className="font-medium text-slate-800">{row.distinct_skus} 种</div>
                        <div className="text-[11px] text-slate-400">{formatQty(row.total_quantity)} 件</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-slate-800">
                        {cny(row.revenue_cny)}
                      </td>
                      <td
                        className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-slate-600"
                        title={`产品成本 ${cny(row.product_cost_cny)} · 实际运费 ${cny(row.freight_cost_cny)}`}
                      >
                        {cny(row.total_cost_cny)}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${row.profit_amount_cny < 0 ? "bg-rose-400" : "bg-emerald-500/80"}`}
                              style={{
                                width: `${Math.min(100, (Math.abs(row.profit_amount_cny) / maxAbsProfit) * 100)}%`,
                              }}
                            />
                          </div>
                          <div className="w-28 text-right">
                            <div className={`text-xs font-semibold tabular-nums ${profitTone(row.profit_amount_cny)}`}>
                              {cny(row.profit_amount_cny)}
                            </div>
                            {delta && (
                              <div
                                className={`text-[10px] font-medium tabular-nums ${delta.good ? "text-emerald-600" : "text-rose-500"}`}
                                title={`${report.previous_label}：${cny(row.previous_profit_cny || 0)}`}
                              >
                                较上期 {delta.text}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs tabular-nums text-slate-600">
                        {row.finalized_orders > 0 ? cny(row.avg_order_profit_cny || 0) : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums text-slate-700">
                        {percent(row.profit_margin)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-500">
                        {percent(row.profit_share_pct)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            onSelectOwner(row.owner_name);
                          }}
                          className={`inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium transition ${
                            isSelected
                              ? "border border-[#2F567E]/30 bg-white text-[#2F567E] hover:bg-slate-50"
                              : "border border-slate-200 bg-white text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                          }`}
                        >
                          {isSelected ? "取消筛选" : "看明细"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                <tr className="border-t-2 border-slate-200 bg-slate-50/90 text-xs font-semibold text-slate-900">
                  <td className="px-4 py-2.5">团队合计</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.sales_orders}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {totals.completed_orders} / {totals.finalized_orders}
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums text-[#2F567E]">
                    {totals.ai_imported_orders > 0 ? totals.ai_imported_orders : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                    {formatQty(totals.total_quantity)} 件
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{cny(totals.revenue_cny)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{cny(totals.total_cost_cny)}</td>
                  <td className={`px-3 py-2.5 text-right tabular-nums ${profitTone(totals.profit_amount_cny)}`}>
                    {cny(totals.profit_amount_cny)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">
                    {totals.finalized_orders > 0 ? cny(totals.profit_amount_cny / totals.finalized_orders) : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{percent(totalMargin)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">100%</td>
                  <td className="px-4 py-2.5" />
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

const CHART = { width: 960, height: 280, left: 64, right: 16, top: 16, bottom: 34 };

function TrendSection({
  report,
  selectedKey,
  onSelect,
}: {
  report: TradeBossReport;
  selectedKey: string | null;
  onSelect: (point: TradeBossTrendPoint, index: number) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [showCumulative, setShowCumulative] = useState(report.period === "month");
  const points = report.trend;
  const cumulative = useMemo(() => {
    let sum = 0;
    return points.map((point) => (sum += point.profit_amount_cny));
  }, [points]);

  const values = points.flatMap((point) => [point.revenue_cny, point.total_cost_cny, point.profit_amount_cny]);
  if (showCumulative) values.push(...cumulative);
  const rawMax = Math.max(0, ...values);
  const rawMin = Math.min(0, ...values);
  const step = niceStep((rawMax - rawMin || 1) / 4);
  const maxValue = Math.max(step, Math.ceil(rawMax / step) * step);
  const minValue = Math.floor(rawMin / step) * step;
  const ticks: number[] = [];
  for (let value = minValue; value <= maxValue + step / 2; value += step) ticks.push(value);

  const plotWidth = CHART.width - CHART.left - CHART.right;
  const plotHeight = CHART.height - CHART.top - CHART.bottom;
  const slot = plotWidth / Math.max(points.length, 1);
  const barWidth = Math.min(16, slot * 0.32);
  const y = (value: number) => CHART.top + ((maxValue - value) / (maxValue - minValue)) * plotHeight;
  const x = (index: number) => CHART.left + slot * index + slot / 2;
  const zero = y(0);
  const path = (series: number[]) =>
    series.map((value, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(" ");

  const active = hovered !== null ? points[hovered] : null;
  const hasData = points.some((point) => point.completed_orders > 0);
  const best = points.reduce<TradeBossTrendPoint | null>(
    (top, point) => (point.finalized_orders > 0 && (!top || point.profit_amount_cny > top.profit_amount_cny) ? point : top),
    null,
  );
  const activeSlots = points.filter((point) => point.finalized_orders > 0).length;
  const unit = report.period === "year" ? "月" : "天";
  const now = new Date();
  const todayKey =
    report.period === "year"
      ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
      : formatDate(now.toISOString());
  const elapsedSlots = Math.max(1, points.filter((point) => point.key <= todayKey).length || points.length);

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {report.label} {report.period === "year" ? "月度" : "每日"}经营趋势
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {report.start_date} 至 {report.end_date}，按成交日期计入账期；
            {report.period === "year" ? "点击柱子查看该月月报。" : "点击某天可筛选下方订单。"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#4A759E]" />
            销售额
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
            成本
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-emerald-600" />
            利润
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={showCumulative}
              onChange={(event) => setShowCumulative(event.target.checked)}
              className="h-3.5 w-3.5 accent-[#2F567E]"
            />
            <span className="h-0.5 w-4 border-t-2 border-dashed border-indigo-400" />
            累计利润
          </label>
        </div>
      </div>
      <div className="grid gap-px border-b border-slate-100 bg-slate-100 text-xs sm:grid-cols-3">
        <div className="bg-white px-4 py-2">
          <span className="text-slate-400">有利润入账的{unit}数：</span>
          <span className="font-semibold tabular-nums text-slate-800">
            {activeSlots} / {points.length}
          </span>
        </div>
        <div className="bg-white px-4 py-2">
          <span className="text-slate-400">利润最高：</span>
          <span className="font-semibold text-slate-800">
            {best ? `${best.label} · ${cny(best.profit_amount_cny)}` : "—"}
          </span>
        </div>
        <div className="bg-white px-4 py-2">
          <span className="text-slate-400">
            平均每{unit}利润{elapsedSlots < points.length ? `（已过 ${elapsedSlots} ${unit}）` : ""}：
          </span>
          <span className="font-semibold tabular-nums text-slate-800">
            {cny(report.summary.profit_amount_cny / elapsedSlots)}
          </span>
        </div>
      </div>
      <div className="relative overflow-x-auto px-2 py-3">
        <div className="relative min-w-[720px]">
          <svg
            viewBox={`0 0 ${CHART.width} ${CHART.height}`}
            className="h-auto w-full select-none"
            onMouseLeave={() => setHovered(null)}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={CHART.left}
                  x2={CHART.width - CHART.right}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke={tick === 0 ? "#94a3b8" : "#e2e8f0"}
                  strokeDasharray={tick === 0 ? undefined : "3 3"}
                />
                <text x={CHART.left - 8} y={y(tick) + 4} textAnchor="end" className="fill-slate-400 text-[11px]">
                  {compact(tick)}
                </text>
              </g>
            ))}
            {points.map((point, index) => {
              const center = x(index);
              const selected = selectedKey === point.key;
              const revenueTop = y(Math.max(0, point.revenue_cny));
              const costTop = y(Math.max(0, point.total_cost_cny));
              return (
                <g key={point.key}>
                  {(hovered === index || selected) && (
                    <rect
                      x={CHART.left + slot * index}
                      y={CHART.top}
                      width={slot}
                      height={plotHeight}
                      fill={selected ? "#e8f1f8" : "#f1f5f9"}
                    />
                  )}
                  {point.revenue_cny > 0 && (
                    <rect
                      x={center - barWidth - 1}
                      y={revenueTop}
                      width={barWidth}
                      height={Math.max(1.5, zero - revenueTop)}
                      rx={2}
                      fill="#4A759E"
                    />
                  )}
                  {point.total_cost_cny > 0 && (
                    <rect
                      x={center + 1}
                      y={costTop}
                      width={barWidth}
                      height={Math.max(1.5, zero - costTop)}
                      rx={2}
                      fill="#CBD5E1"
                    />
                  )}
                  {point.completed_orders > point.finalized_orders && (
                    <circle cx={center} cy={zero - 6} r={2.5} className="fill-amber-500" />
                  )}
                  {(report.period === "year" || points.length <= 16 || index % 2 === 0 || index === points.length - 1) && (
                    <text
                      x={center}
                      y={CHART.height - CHART.bottom + 18}
                      textAnchor="middle"
                      className={`text-[11px] ${selected ? "fill-[#2F567E] font-semibold" : "fill-slate-500"}`}
                    >
                      {report.period === "year" ? point.label : index + 1}
                    </text>
                  )}
                </g>
              );
            })}
            {showCumulative && (
              <path d={path(cumulative)} fill="none" stroke="#818cf8" strokeWidth={2} strokeDasharray="5 4" />
            )}
            <path d={path(points.map((point) => point.profit_amount_cny))} fill="none" stroke="#059669" strokeWidth={2} />
            {points.map((point, index) =>
              point.finalized_orders > 0 ? (
                <circle
                  key={point.key}
                  cx={x(index)}
                  cy={y(point.profit_amount_cny)}
                  r={hovered === index ? 4.5 : 3}
                  fill={point.profit_amount_cny < 0 ? "#e11d48" : "#059669"}
                  stroke="#fff"
                  strokeWidth={1.5}
                />
              ) : null,
            )}
            {points.map((point, index) => (
              <rect
                key={point.key}
                x={CHART.left + slot * index}
                y={CHART.top}
                width={slot}
                height={plotHeight + CHART.bottom}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHovered(index)}
                onClick={() => onSelect(point, index)}
              />
            ))}
            {!hasData && (
              <text x={CHART.width / 2} y={CHART.height / 2} textAnchor="middle" className="fill-slate-400 text-[13px]">
                {report.label} 没有已完成的订单
              </text>
            )}
          </svg>
          {active && hovered !== null && (
            <div
              className="pointer-events-none absolute top-1 z-10 w-56 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-lg"
              style={{
                left: `${(x(hovered) / CHART.width) * 100}%`,
                transform:
                  hovered < points.length / 4
                    ? "translateX(8px)"
                    : hovered > (points.length * 3) / 4
                      ? "translateX(calc(-100% - 8px))"
                      : "translateX(-50%)",
              }}
            >
              <div className="mb-1 font-semibold text-slate-800">
                {report.period === "year" ? `${report.year}年${active.label}` : active.key}
              </div>
              <TooltipRow label="完成订单" value={`${active.completed_orders} 单（已核算 ${active.finalized_orders}）`} />
              <TooltipRow label="销售额" value={cny(active.revenue_cny)} />
              <TooltipRow label="成本" value={cny(active.total_cost_cny)} />
              <TooltipRow label="利润" value={cny(active.profit_amount_cny)} tone={profitTone(active.profit_amount_cny)} />
              <TooltipRow label="利润率" value={percent(active.profit_margin)} />
              <TooltipRow label="累计利润" value={cny(cumulative[hovered])} />
              {active.completed_orders > active.finalized_orders && (
                <div className="mt-1 text-[11px] text-amber-600">
                  {active.completed_orders - active.finalized_orders} 单待补成本/汇率，未计入金额
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function TooltipRow({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex justify-between gap-3 py-0.5">
      <span className="text-slate-400">{label}</span>
      <span className={`font-medium tabular-nums ${tone || "text-slate-700"}`}>{value}</span>
    </div>
  );
}

function StackedBar({
  total,
  parts,
}: {
  total: number;
  parts: Array<{ label: string; value: number; color: string }>;
}) {
  return (
    <div className="flex h-6 w-full overflow-hidden rounded-md bg-slate-100">
      {parts.map((part) =>
        part.value > 0 && total > 0 ? (
          <div
            key={part.label}
            className={part.color}
            style={{ width: `${Math.min(100, (part.value / total) * 100)}%` }}
            title={`${part.label}：${cny(part.value)}（${percent((part.value / total) * 100)}）`}
          />
        ) : null,
      )}
    </div>
  );
}

function CompositionSection({ summary: s }: { summary: TradeBossPeriodSummary }) {
  const scale = Math.max(s.revenue_cny, s.total_cost_cny, 1);
  const otherRevenue = s.revenue_cny - s.goods_revenue_cny - s.freight_revenue_cny - s.fee_revenue_cny;
  const revenueParts = [
    { label: "商品收入", value: s.goods_revenue_cny, color: "bg-[#4A759E]" },
    { label: "运费收入", value: s.freight_revenue_cny, color: "bg-sky-400/80" },
    { label: "手续费收入", value: s.fee_revenue_cny, color: "bg-indigo-300" },
    ...(Math.abs(otherRevenue) >= 0.01
      ? [{ label: "订单总额调整", value: otherRevenue, color: "bg-sky-200" }]
      : []),
  ];
  const costParts = [
    { label: "产品成本", value: s.product_cost_cny, color: "bg-slate-500/85" },
    { label: "实际运费", value: s.freight_cost_cny, color: "bg-amber-400/80" },
    { label: "附加成本", value: s.additional_cost_cny, color: "bg-amber-200" },
  ];
  const freightProfit = s.freight_revenue_cny - s.freight_cost_cny;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">利润构成拆解</h3>
        <p className="mt-0.5 text-xs text-slate-400">
          {s.finalized_orders} 单已核算订单，按各订单报价汇率折算人民币。
        </p>
      </div>
      <div className="space-y-4 px-4 py-4">
        {[
          { title: "销售额", total: s.revenue_cny, parts: revenueParts },
          { title: "总成本", total: s.total_cost_cny, parts: costParts },
        ].map((row) => (
          <div key={row.title}>
            <div className="mb-1.5 flex items-baseline justify-between text-xs">
              <span className="font-semibold text-slate-700">{row.title}</span>
              <span className="font-semibold tabular-nums text-slate-900">{cny(row.total)}</span>
            </div>
            <div style={{ width: `${Math.max(2, (row.total / scale) * 100)}%` }}>
              <StackedBar total={row.total} parts={row.parts} />
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
              {row.parts.map((part) => (
                <span key={part.label} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-sm ${part.color}`} />
                  {part.label}
                  <span className="font-medium tabular-nums text-slate-700">{cny(part.value)}</span>
                  {row.total > 0 && <span className="text-slate-400">{percent((part.value / row.total) * 100)}</span>}
                </span>
              ))}
            </div>
          </div>
        ))}
        <div className="grid gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 text-xs sm:grid-cols-3">
          <div className="bg-white px-3 py-2">
            <div className="text-slate-400">净利润</div>
            <div className={`mt-0.5 text-sm font-semibold tabular-nums ${profitTone(s.profit_amount_cny)}`}>
              {cny(s.profit_amount_cny)}
            </div>
          </div>
          <div className="bg-white px-3 py-2">
            <div className="text-slate-400">商品毛利（货款 − 采购）</div>
            <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-800">
              {cny(s.goods_revenue_cny - s.product_cost_cny)}
            </div>
          </div>
          <div className="bg-white px-3 py-2">
            <div className="text-slate-400">运费利润</div>
            <div className={`mt-0.5 text-sm font-semibold tabular-nums ${profitTone(freightProfit)}`}>
              {cny(freightProfit)}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function OrderStatusSection({
  report,
  activeFilter,
  onSelectStatus,
}: {
  report: TradeBossReport;
  activeFilter: OrderFilter;
  onSelectStatus: (status: OrderFilter) => void;
}) {
  const s = report.summary;
  const even = Math.max(0, s.finalized_orders - s.profitable_orders - s.loss_orders);
  const slices: Array<{ label: string; value: number; color: string; filter?: OrderFilter }> = [
    { label: "盈利", value: s.profitable_orders, color: "#10b981", filter: "profit" },
    { label: "亏损", value: s.loss_orders, color: "#e11d48", filter: "loss" },
    { label: "持平", value: even, color: "#94a3b8" },
    { label: "待核算", value: s.incomplete_orders, color: "#f59e0b", filter: "pending" },
  ];
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">订单盈亏分布</h3>
        <p className="mt-0.5 text-xs text-slate-400">
          {report.label} 完成订单；点击右侧分类直接筛选下方明细。
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-6 px-4 py-4">
        <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0 -rotate-90">
          <circle cx={70} cy={70} r={radius} fill="none" stroke="#f1f5f9" strokeWidth={18} />
          {total > 0 &&
            slices.map((slice) => {
              const length = (slice.value / total) * circumference;
              const element = (
                <circle
                  key={slice.label}
                  cx={70}
                  cy={70}
                  r={radius}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={18}
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={-offset}
                  className={slice.filter ? "cursor-pointer transition-opacity hover:opacity-80" : ""}
                  onClick={() => {
                    if (slice.filter) onSelectStatus(slice.filter);
                  }}
                >
                  <title>{`${slice.label} ${slice.value} 单`}</title>
                </circle>
              );
              offset += length;
              return element;
            })}
          <text x={70} y={66} textAnchor="middle" transform="rotate(90 70 70)" className="fill-slate-900 text-[22px] font-semibold">
            {total}
          </text>
          <text x={70} y={86} textAnchor="middle" transform="rotate(90 70 70)" className="fill-slate-400 text-[11px]">
            完成订单
          </text>
        </svg>
        <div className="min-w-[160px] flex-1 space-y-1.5 text-sm">
          {slices.map((slice) => {
            const clickable = Boolean(slice.filter) && slice.value > 0;
            const isActive = Boolean(slice.filter && activeFilter === slice.filter);
            return (
              <button
                key={slice.label}
                type="button"
                disabled={!clickable}
                onClick={() => slice.filter && onSelectStatus(isActive ? "all" : slice.filter)}
                className={`flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1 text-left transition ${
                  isActive
                    ? "bg-[#2F567E]/10 ring-1 ring-[#2F567E]/30"
                    : clickable
                      ? "hover:bg-slate-50"
                      : "cursor-default"
                }`}
              >
                <span className="inline-flex items-center gap-2 text-slate-600">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: slice.color }} />
                  {slice.label}
                </span>
                <span className="tabular-nums">
                  <span className="font-semibold text-slate-900">{slice.value}</span>
                  <span className="ml-1.5 text-xs text-slate-400">
                    {total > 0 ? percent((slice.value / total) * 100) : "0%"}
                  </span>
                </span>
              </button>
            );
          })}
          <div className="border-t border-slate-100 pt-2 text-xs text-slate-500">
            进行中 <span className="font-semibold text-slate-700">{report.active_orders}</span> 单，完成后计入当月利润
          </div>
        </div>
      </div>
    </section>
  );
}

type RankTab = "customers" | "owners" | "products" | "suppliers";

function RankingSection({
  report,
  selectedCustomer,
  selectedOwner,
  selectedSKU,
  selectedSupplier,
  onSelectCustomer,
  onSelectOwner,
  onSelectSKU,
  onSelectSupplier,
}: {
  report: TradeBossReport;
  selectedCustomer: string | null;
  selectedOwner: string | null;
  selectedSKU: string | null;
  selectedSupplier: string | null;
  onSelectCustomer: (customer: string) => void;
  onSelectOwner: (owner: string) => void;
  onSelectSKU: (sku: string) => void;
  onSelectSupplier: (supplier: string) => void;
}) {
  const [tab, setTab] = useState<RankTab>("customers");
  const rows: TradeBossBreakdown[] =
    tab === "suppliers" ? report.suppliers || [] : report[tab] || [];
  const isSupplierTab = tab === "suppliers";
  const maxBar = Math.max(
    1,
    ...rows.map((row) => Math.abs(isSupplierTab ? row.cost_cny : row.profit_amount_cny)),
  );
  const tabs: Array<[RankTab, string]> = [
    ["customers", "客户"],
    ["owners", "业务员"],
    ["products", "产品 SKU"],
    ["suppliers", "供应商采购"],
  ];

  const isRowSelected = (label: string) => {
    if (tab === "customers") return selectedCustomer === label;
    if (tab === "owners") return selectedOwner === label;
    if (tab === "products") return selectedSKU === label;
    return selectedSupplier === label;
  };

  const handleRowClick = (label: string) => {
    if (tab === "customers") onSelectCustomer(label);
    else if (tab === "owners") onSelectOwner(label);
    else if (tab === "products") onSelectSKU(label);
    else onSelectSupplier(label);
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            {isSupplierTab && <Factory className="h-4 w-4 text-[#2F567E]" />}
            <h3 className="text-sm font-semibold text-slate-900">
              {isSupplierTab ? "供应商采购额排行 Top 10" : "利润排行 Top 10"}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            {isSupplierTab
              ? `${report.label} 按采购成本(CNY)排行，便于把控供应链集中度与采购议价空间；点击行可筛选下方明细。`
              : `${report.label} 已核算订单；点击任意客户/业务员/SKU 行可直接联动筛选下方订单明细。`}
          </p>
        </div>
        <div className="inline-flex overflow-x-auto rounded-lg bg-slate-100 p-0.5">
          {tabs.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={`h-7 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition ${
                tab === value ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="px-4 py-10 text-center text-xs text-slate-400">
          {isSupplierTab ? "该期间暂无已录入供应商采购记录" : "该期间暂无已核算订单"}
        </div>
      ) : (
        <>
          {/* Mobile Compact Ranking List */}
          <div className="divide-y divide-slate-100 md:hidden">
            {rows.map((row, index) => {
              const selected = isRowSelected(row.label);
              const primaryVal = isSupplierTab ? row.cost_cny : row.profit_amount_cny;
              return (
                <button
                  key={`m-${row.key}`}
                  type="button"
                  onClick={() => handleRowClick(row.label)}
                  className={`flex w-full flex-col gap-1.5 px-3.5 py-2.5 text-left transition ${
                    selected ? "bg-sky-50/70" : "active:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-4 text-xs font-semibold text-slate-400">{index + 1}</span>
                      <span className="truncate text-sm font-semibold text-slate-900">{row.label}</span>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-bold tabular-nums ${
                        isSupplierTab ? "text-[#2F567E]" : profitTone(row.profit_amount_cny)
                      }`}
                    >
                      {cny(primaryVal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                    <span>
                      {row.orders} 单
                      {(tab === "products" || isSupplierTab) && row.quantity ? ` · ${formatQty(row.quantity)} 件` : ""}
                    </span>
                    <span>
                      {isSupplierTab ? `关联毛利率 ${percent(row.profit_margin)}` : `销售额 ${cny(row.revenue_cny)} · ${percent(row.profit_margin)}`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Desktop Ranking Table */}
          <div className="app-scroll hidden overflow-x-auto md:block">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="w-10 px-4 py-2.5">#</th>
                  <th className="px-4 py-2.5">{tabs.find(([value]) => value === tab)?.[1]}</th>
                  <th className="px-4 py-2.5 text-right">订单数</th>
                  {(tab === "products" || isSupplierTab) && <th className="px-4 py-2.5 text-right">数量</th>}
                  <th className="px-4 py-2.5 text-right">{isSupplierTab ? "关联销售额" : "销售额"}</th>
                  <th className="w-[32%] px-4 py-2.5">{isSupplierTab ? "采购支出 (CNY)" : "利润 (CNY)"}</th>
                  <th className="px-4 py-2.5 text-right">{isSupplierTab ? "关联毛利率" : "利润率"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const selected = isRowSelected(row.label);
                  const primaryVal = isSupplierTab ? row.cost_cny : row.profit_amount_cny;
                  return (
                    <tr
                      key={row.key}
                      onClick={() => handleRowClick(row.label)}
                      className={`cursor-pointer border-t border-slate-100 transition ${
                        selected ? "bg-sky-50/70" : "hover:bg-slate-50/80"
                      }`}
                    >
                      <td className="px-4 py-2.5 text-xs text-slate-400">{index + 1}</td>
                      <td className="max-w-64 truncate px-4 py-2.5 font-medium text-slate-900" title={row.label}>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="truncate">{row.label}</span>
                          {selected && (
                            <span className="rounded bg-[#2F567E] px-1.5 py-0.5 text-[10px] font-medium text-white">
                              已筛选
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{row.orders}</td>
                      {(tab === "products" || isSupplierTab) && (
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {(row.quantity || 0).toLocaleString("zh-CN")}
                        </td>
                      )}
                      <td className="px-4 py-2.5 text-right tabular-nums">{cny(row.revenue_cny)}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${
                                isSupplierTab
                                  ? "bg-[#4A759E]"
                                  : row.profit_amount_cny < 0
                                    ? "bg-rose-400"
                                    : "bg-emerald-500/80"
                              }`}
                              style={{ width: `${(Math.abs(primaryVal) / maxBar) * 100}%` }}
                            />
                          </div>
                          <span
                            className={`w-32 text-right text-xs font-semibold tabular-nums ${
                              isSupplierTab ? "text-[#2F567E]" : profitTone(row.profit_amount_cny)
                            }`}
                          >
                            {cny(primaryVal)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{percent(row.profit_margin)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function YearTable({ report, onOpenMonth }: { report: TradeBossReport; onOpenMonth: (month: number) => void }) {
  const s = report.summary;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">{report.label} 年度月度对照表</h3>
        <p className="mt-0.5 text-xs text-slate-400">点击任意月份直接下钻进入该月月报。</p>
      </div>
      <div className="app-scroll overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="px-4 py-2.5">月份</th>
              <th className="px-4 py-2.5 text-right">完成 / 已核算</th>
              <th className="px-4 py-2.5 text-right">销售额</th>
              <th className="px-4 py-2.5 text-right">成本</th>
              <th className="px-4 py-2.5 text-right">利润</th>
              <th className="px-4 py-2.5 text-right">利润率</th>
              <th className="px-4 py-2.5 text-right">占全年利润</th>
            </tr>
          </thead>
          <tbody>
            {report.trend.map((point, index) => (
              <tr
                key={point.key}
                onClick={() => onOpenMonth(index + 1)}
                className="cursor-pointer border-t border-slate-100 hover:bg-sky-50/50"
              >
                <td className="px-4 py-2.5 font-semibold text-[#2F567E]">{point.label}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {point.completed_orders} / {point.finalized_orders}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">{cny(point.revenue_cny)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{cny(point.total_cost_cny)}</td>
                <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${profitTone(point.profit_amount_cny)}`}>
                  {cny(point.profit_amount_cny)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">{percent(point.profit_margin)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">
                  {s.profit_amount_cny !== 0 ? percent((point.profit_amount_cny / s.profit_amount_cny) * 100) : "—"}
                </td>
              </tr>
            ))}
            <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
              <td className="px-4 py-2.5">全年合计</td>
              <td className="px-4 py-2.5 text-right tabular-nums">
                {s.completed_orders} / {s.finalized_orders}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">{cny(s.revenue_cny)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">{cny(s.total_cost_cny)}</td>
              <td className={`px-4 py-2.5 text-right tabular-nums ${profitTone(s.profit_amount_cny)}`}>
                {cny(s.profit_amount_cny)}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">{percent(s.profit_margin)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums">100%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CurrencySection({ report }: { report: TradeBossReport }) {
  if (report.currencies.length === 0) return null;
  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">分币种经营汇总</h3>
        <p className="mt-0.5 text-xs text-slate-400">原币分别展示，不直接混加。</p>
      </div>
      <div className="app-scroll overflow-x-auto">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              {["币种", "订单数", "商品收入", "报价运费", "产品成本", "附加成本", "实际运费", "运费利润", "利润", "利润率"].map(
                (label, index) => (
                  <th key={label} className={`px-4 py-2.5 ${index > 0 ? "text-right" : ""}`}>
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {report.currencies.map((currency) => (
              <tr key={currency.currency} className="border-t border-slate-100">
                <td className="px-4 py-2.5 font-semibold text-slate-900">{currency.currency}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{currency.order_count}</td>
                {[
                  currency.goods_revenue,
                  currency.freight_revenue,
                  currency.product_cost,
                  currency.additional_cost,
                  currency.actual_freight_cost,
                ].map((value, index) => (
                  <td key={index} className="px-4 py-2.5 text-right tabular-nums">
                    {money(currency.currency, value)}
                  </td>
                ))}
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-[#2F567E]">
                  {money(currency.currency, currency.freight_profit)}
                </td>
                <td className={`px-4 py-2.5 text-right font-semibold tabular-nums ${profitTone(currency.profit_amount)}`}>
                  {money(currency.currency, currency.profit_amount)}
                </td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{percent(currency.profit_margin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function matchesOrderFilter(order: TradeBossOrderSummary, filter: OrderFilter) {
  switch (filter) {
    case "profit":
      return order.finalized && order.profit_amount_cny > 0;
    case "loss":
      return order.finalized && order.profit_amount_cny < 0;
    case "pending":
      return !order.finalized;
    default:
      return true;
  }
}

function matchesSourceFilter(order: TradeBossOrderSummary, source: OrderSourceFilter) {
  if (source === "all") return true;
  const normalized = order.source || "manual";
  return normalized === source;
}

function matchesOrderSearch(order: TradeBossOrderSummary, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (
    order.order_no.toLowerCase().includes(q) ||
    order.title.toLowerCase().includes(q) ||
    order.customer_name.toLowerCase().includes(q) ||
    order.owner_name.toLowerCase().includes(q)
  ) {
    return true;
  }
  return (order.items || []).some(
    (item) =>
      (item.sku || "").toLowerCase().includes(q) ||
      (item.product_name || "").toLowerCase().includes(q) ||
      (item.specification || "").toLowerCase().includes(q) ||
      (item.supplier_name || "").toLowerCase().includes(q),
  );
}

function sortOrders(orders: TradeBossOrderSummary[], sort: OrderSort) {
  const profitOr = (order: TradeBossOrderSummary, fallback: number) =>
    order.finalized ? order.profit_amount_cny : fallback;
  switch (sort) {
    case "profit_desc":
      return [...orders].sort((a, b) => profitOr(b, -Infinity) - profitOr(a, -Infinity));
    case "profit_asc":
      return [...orders].sort((a, b) => profitOr(a, Infinity) - profitOr(b, Infinity));
    case "margin":
      return [...orders].sort((a, b) => b.profit_margin - a.profit_margin);
    default:
      return orders;
  }
}

const DEFAULT_PAGE_SIZE = 30;

function OrdersSection({
  report,
  selectedKey,
  selectedOwner,
  selectedCustomer,
  selectedSKU,
  selectedSupplier,
  filter,
  onFilterChange,
  onSelectOwner,
  onClearSelectedKey,
  onClearCustomer,
  onClearSKU,
  onClearSupplier,
  onClearAll,
  onOpenOrder,
}: {
  report: TradeBossReport;
  selectedKey: string | null;
  selectedOwner: string | null;
  selectedCustomer: string | null;
  selectedSKU: string | null;
  selectedSupplier: string | null;
  filter: OrderFilter;
  onFilterChange: (next: OrderFilter) => void;
  onSelectOwner: (owner: string | null) => void;
  onClearSelectedKey: () => void;
  onClearCustomer: () => void;
  onClearSKU: () => void;
  onClearSupplier: () => void;
  onClearAll: () => void;
  onOpenOrder: (orderID: number) => void;
}) {
  const [sourceFilter, setSourceFilter] = useState<OrderSourceFilter>("all");
  const [sort, setSort] = useState<OrderSort>("date");
  const [viewMode, setViewMode] = useState<OrderViewMode>("orders");
  const [search, setSearch] = useState("");
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<number, boolean>>({});
  const [visibleLimit, setVisibleLimit] = useState(DEFAULT_PAGE_SIZE);

  useEffect(() => {
    setVisibleLimit(DEFAULT_PAGE_SIZE);
  }, [report.label, selectedKey, selectedOwner, selectedCustomer, selectedSKU, selectedSupplier, filter, sourceFilter, search, viewMode]);

  const ownerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const sp of report.salespersons || []) {
      if (sp.owner_name) names.add(sp.owner_name);
    }
    for (const order of report.orders) {
      if (order.owner_name) names.add(order.owner_name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [report.salespersons, report.orders]);

  const inScope = useMemo(
    () =>
      report.orders.filter((order) => {
        if (selectedKey && (order.trend_key || formatDate(order.completed_at)) !== selectedKey) {
          return false;
        }
        if (selectedOwner && order.owner_name !== selectedOwner) {
          return false;
        }
        if (selectedCustomer && (order.customer_name || "未命名客户") !== selectedCustomer) {
          return false;
        }
        if (selectedSKU) {
          const target = selectedSKU.toUpperCase();
          const hasSKU = (order.items || []).some(
            (it) => (it.sku || it.product_name || "").trim().toUpperCase() === target,
          );
          if (!hasSKU) return false;
        }
        if (selectedSupplier) {
          const target = selectedSupplier.toUpperCase();
          const hasSup = (order.items || []).some(
            (it) => (it.supplier_name || "").trim().toUpperCase() === target,
          );
          if (!hasSup) return false;
        }
        if (!matchesSourceFilter(order, sourceFilter)) {
          return false;
        }
        if (!matchesOrderSearch(order, search)) {
          return false;
        }
        return true;
      }),
    [report.orders, selectedKey, selectedOwner, selectedCustomer, selectedSKU, selectedSupplier, sourceFilter, search],
  );

  const rows = useMemo(
    () => sortOrders(inScope.filter((order) => matchesOrderFilter(order, filter)), sort),
    [inScope, filter, sort],
  );

  const flatModelRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const skuTarget = selectedSKU?.toUpperCase() || "";
    const supTarget = selectedSupplier?.toUpperCase() || "";
    const list: Array<{ order: TradeBossOrderSummary; item: TradeBossOrderItemSummary }> = [];
    for (const order of rows) {
      const items = order.items || [];
      const orderMatchesDirect =
        !q ||
        order.order_no.toLowerCase().includes(q) ||
        order.title.toLowerCase().includes(q) ||
        order.customer_name.toLowerCase().includes(q) ||
        order.owner_name.toLowerCase().includes(q);
      for (const item of items) {
        if (skuTarget && (item.sku || item.product_name || "").trim().toUpperCase() !== skuTarget) {
          continue;
        }
        if (supTarget && (item.supplier_name || "").trim().toUpperCase() !== supTarget) {
          continue;
        }
        if (
          orderMatchesDirect ||
          (item.sku || "").toLowerCase().includes(q) ||
          (item.product_name || "").toLowerCase().includes(q) ||
          (item.specification || "").toLowerCase().includes(q) ||
          (item.supplier_name || "").toLowerCase().includes(q)
        ) {
          list.push({ order, item });
        }
      }
    }
    return list;
  }, [rows, search, selectedSKU, selectedSupplier]);

  const modelTotals = useMemo(
    () =>
      flatModelRows.reduce(
        (acc, { item }) => ({
          quantity: acc.quantity + item.quantity,
          revenue_cny: acc.revenue_cny + item.revenue_cny,
          cost_cny: acc.cost_cny + item.purchase_cost_cny,
          profit_cny: acc.profit_cny + item.profit_cny,
        }),
        { quantity: 0, revenue_cny: 0, cost_cny: 0, profit_cny: 0 },
      ),
    [flatModelRows],
  );

  const visibleOrders = useMemo(() => rows.slice(0, visibleLimit), [rows, visibleLimit]);
  const visibleModelRows = useMemo(() => flatModelRows.slice(0, visibleLimit), [flatModelRows, visibleLimit]);

  const expandableIds = useMemo(
    () => visibleOrders.filter((order) => (order.items?.length || 0) > 0).map((order) => order.id),
    [visibleOrders],
  );
  const allExpanded =
    expandableIds.length > 0 && expandableIds.every((id) => Boolean(expandedOrderIds[id]));

  const toggleOrderExpand = (orderID: number) => {
    setExpandedOrderIds((prev) => ({ ...prev, [orderID]: !prev[orderID] }));
  };

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedOrderIds({});
    } else {
      const next: Record<number, boolean> = {};
      for (const id of expandableIds) next[id] = true;
      setExpandedOrderIds(next);
    }
  };

  const hasActiveCrossFilter = Boolean(
    selectedKey || selectedOwner || selectedCustomer || selectedSKU || selectedSupplier || filter !== "all" || sourceFilter !== "all" || search.trim(),
  );

  const filters: Array<[OrderFilter, string]> = [
    ["all", "全部"],
    ["profit", "盈利"],
    ["loss", "亏损"],
    ["pending", "待核算"],
  ];

  return (
    <section
      id="boss-orders-section"
      className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
    >
      <div className="space-y-2.5 border-b border-slate-200 px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {report.label} 完成订单与型号利润明细
              </h3>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                {rows.length} 单 · {flatModelRows.length} 条型号明细
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              点击订单行可展开查看各 SKU 型号售价、采购成本与单品毛利，或切换「产品型号明细表」平铺浏览。
            </p>
          </div>
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("orders")}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold ${
                viewMode === "orders" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              按订单展开
            </button>
            <button
              type="button"
              onClick={() => setViewMode("models")}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold ${
                viewMode === "models" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Package className="h-3.5 w-3.5" />
              产品型号明细表
            </button>
          </div>
        </div>

        {/* Active Cross-Filter Chips */}
        {hasActiveCrossFilter && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs">
            <span className="text-[11px] font-medium text-slate-400">当前筛选：</span>
            {selectedKey && (
              <button
                type="button"
                onClick={onClearSelectedKey}
                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-0.5 font-medium text-[#2F567E]"
              >
                日期：{selectedKey}
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedOwner && (
              <button
                type="button"
                onClick={() => onSelectOwner(null)}
                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-0.5 font-medium text-[#2F567E]"
              >
                业务员：{selectedOwner}
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedCustomer && (
              <button
                type="button"
                onClick={onClearCustomer}
                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-0.5 font-medium text-[#2F567E]"
              >
                客户：{selectedCustomer}
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedSKU && (
              <button
                type="button"
                onClick={onClearSKU}
                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-0.5 font-mono font-medium text-[#2F567E]"
              >
                SKU：{selectedSKU}
                <X className="h-3 w-3" />
              </button>
            )}
            {selectedSupplier && (
              <button
                type="button"
                onClick={onClearSupplier}
                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-0.5 font-medium text-[#2F567E]"
              >
                供应商：{selectedSupplier}
                <X className="h-3 w-3" />
              </button>
            )}
            {search.trim() && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-0.5 font-medium text-[#2F567E]"
              >
                关键词：{search.trim()}
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setSourceFilter("all");
                onClearAll();
              }}
              className="ml-auto text-[11px] font-semibold text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline"
            >
              重置全部筛选
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索订单号 / 客户 / 业务员 / SKU / 供应商…"
              className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-7 text-xs text-slate-700 outline-none placeholder:text-slate-400 focus:border-[#2F567E]"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600"
                aria-label="清除搜索"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <SelectDropdown
            size="sm"
            value={selectedOwner || ""}
            onChange={(next) => onSelectOwner(next || null)}
            ariaLabel="按业务员筛选"
            activeHighlight={Boolean(selectedOwner)}
            className="w-28"
            options={[
              { value: "", label: "全部业务员" },
              ...ownerOptions.map((owner) => ({ value: owner, label: owner })),
            ]}
          />

          <SelectDropdown
            size="sm"
            value={sourceFilter}
            onChange={(next) => setSourceFilter(next as OrderSourceFilter)}
            ariaLabel="按来源筛选"
            activeHighlight={sourceFilter !== "all"}
            searchable={false}
            className="w-28"
            options={[
              { value: "all", label: "全部来源" },
              { value: "ai_import", label: "AI 自动导入" },
              { value: "manual", label: "手工录入" },
              { value: "excel_import", label: "表格导入" },
              { value: "ordoro", label: "Ordoro" },
            ]}
          />

          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            {filters.map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => onFilterChange(value)}
                className={`h-7 rounded-md px-2 text-xs font-medium ${
                  filter === value ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500"
                }`}
              >
                {label} {inScope.filter((order) => matchesOrderFilter(order, value)).length}
              </button>
            ))}
          </div>

          <SelectDropdown
            size="sm"
            value={sort}
            onChange={(next) => setSort(next as OrderSort)}
            ariaLabel="排序方式"
            searchable={false}
            align="right"
            className="w-32"
            options={[
              { value: "date", label: "按完成时间" },
              { value: "profit_desc", label: "利润从高到低" },
              { value: "profit_asc", label: "利润从低到高" },
              { value: "margin", label: "利润率从高到低" },
            ]}
          />

          {viewMode === "orders" && expandableIds.length > 0 && (
            <button
              type="button"
              onClick={toggleExpandAll}
              className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:border-slate-300 hover:bg-slate-50"
            >
              {allExpanded ? "收起全部型号" : "展开全部型号"}
            </button>
          )}
        </div>
      </div>

      {viewMode === "models" ? (
        flatModelRows.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-slate-400">没有符合条件的订单型号明细</div>
        ) : (
          <>
            <div className="app-scroll max-h-[640px] overflow-auto">
              <table className="w-full min-w-[1180px] text-xs">
                <thead className="sticky top-0 z-[1] bg-slate-50 text-left text-slate-500">
                  <tr className="whitespace-nowrap">
                    <th className="px-3 py-2.5">成交日期</th>
                    <th className="px-3 py-2.5">订单号 / 来源</th>
                    <th className="px-3 py-2.5">业务员 / 客户</th>
                    <th className="px-3 py-2.5">型号 (SKU)</th>
                    <th className="px-3 py-2.5">品名 / 规格</th>
                    <th className="px-3 py-2.5 text-right">数量</th>
                    <th className="px-3 py-2.5 text-right">销售单价</th>
                    <th className="px-3 py-2.5 text-right">采购单价 / 供应商</th>
                    <th className="px-3 py-2.5 text-right">行销售额 (CNY)</th>
                    <th className="px-3 py-2.5 text-right">行成本 (CNY)</th>
                    <th className="px-3 py-2.5 text-right">行毛利 (CNY)</th>
                    <th className="px-3 py-2.5 text-right">毛利率</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleModelRows.map(({ order, item }) => (
                    <tr
                      key={`${order.id}-${item.order_item_id || item.line_no}`}
                      onClick={() => onOpenOrder(order.id)}
                      className="cursor-pointer border-t border-slate-100 hover:bg-sky-50/40"
                    >
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-slate-500">
                        {order.deal_date || formatDate(order.completed_at)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="whitespace-nowrap font-semibold text-[#2F567E]">{order.order_no}</span>
                          <OrderSourceBadge source={order.source} note={order.ai_import_note} />
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-800">{order.owner_name}</div>
                        <div className="max-w-36 truncate text-[11px] text-slate-400">{order.customer_name}</div>
                      </td>
                      <td className="px-3 py-2">
                        <span className="inline-flex rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                          {item.sku || "未填型号"}
                        </span>
                      </td>
                      <td className="max-w-52 px-3 py-2">
                        <div className="truncate font-medium text-slate-800" title={item.product_name}>
                          {item.product_name || "—"}
                        </div>
                        {item.specification && (
                          <div className="truncate text-[11px] text-slate-400" title={item.specification}>
                            {item.specification}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums text-slate-700">
                        {formatQty(item.quantity, item.unit)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-700">
                        {money(order.currency, item.sales_unit_price)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="whitespace-nowrap tabular-nums text-slate-700">
                          {item.purchase_unit_price > 0
                            ? money(item.purchase_currency || "CNY", item.purchase_unit_price)
                            : "—"}
                        </div>
                        {item.supplier_name && (
                          <div className="truncate text-[11px] text-slate-400">{item.supplier_name}</div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-800">
                        {cny(item.revenue_cny)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-600">
                        {cny(item.purchase_cost_cny)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">
                        {item.cost_complete ? (
                          <span className={profitTone(item.profit_cny)}>{cny(item.profit_cny)}</span>
                        ) : (
                          <span className="text-amber-600">待补成本</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-700">
                        {item.cost_complete ? percent(item.profit_margin) : "—"}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <td colSpan={5} className="px-3 py-2.5">
                      型号明细合计（筛选结果共 {flatModelRows.length} 条）
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatQty(modelTotals.quantity)}</td>
                    <td colSpan={2} className="px-3 py-2.5" />
                    <td className="px-3 py-2.5 text-right tabular-nums">{cny(modelTotals.revenue_cny)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{cny(modelTotals.cost_cny)}</td>
                    <td className={`px-3 py-2.5 text-right tabular-nums ${profitTone(modelTotals.profit_cny)}`}>
                      {cny(modelTotals.profit_cny)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {modelTotals.revenue_cny > 0
                        ? percent((modelTotals.profit_cny / modelTotals.revenue_cny) * 100)
                        : "0%"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {flatModelRows.length > visibleLimit && (
              <PaginationBar
                shown={visibleModelRows.length}
                total={flatModelRows.length}
                onMore={() => setVisibleLimit((n) => n + DEFAULT_PAGE_SIZE)}
                onAll={() => setVisibleLimit(flatModelRows.length)}
              />
            )}
          </>
        )
      ) : rows.length === 0 ? (
        <div className="px-4 py-10 text-center text-xs text-slate-400">没有符合条件的订单</div>
      ) : (
        <>
          {/* Mobile Native Order Cards */}
          <div className="divide-y divide-slate-100 md:hidden">
            {visibleOrders.map((order) => {
              const items = order.items || [];
              const isExpanded = Boolean(expandedOrderIds[order.id]);
              return (
                <div key={`m-ord-${order.id}`} className="p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenOrder(order.id)}
                          className="font-mono text-xs font-bold text-[#2F567E]"
                        >
                          {order.order_no}
                        </button>
                        <OrderSourceBadge source={order.source} note={order.ai_import_note} />
                      </div>
                      <div className="mt-0.5 truncate text-xs font-medium text-slate-800">
                        {order.customer_name} · {order.owner_name}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {order.deal_date || formatDate(order.completed_at)}
                        {order.title ? ` · ${order.title}` : ""}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      {order.finalized ? (
                        <>
                          <div className={`text-sm font-bold tabular-nums ${profitTone(order.profit_amount_cny)}`}>
                            {cny(order.profit_amount_cny)}
                          </div>
                          <div className="text-[11px] text-slate-500">利润率 {percent(order.profit_margin)}</div>
                        </>
                      ) : (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">
                          待核算
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-xs">
                    <div className="text-[11px] tabular-nums text-slate-500">
                      售 {money(order.currency, order.revenue)} · 成本 {money(order.currency, order.total_cost)}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {items.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleOrderExpand(order.id)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700"
                        >
                          {items.length} 型号
                          <ChevronDown className={`h-3 w-3 transition ${isExpanded ? "rotate-180" : ""}`} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenOrder(order.id)}
                        className="inline-flex h-7 items-center gap-0.5 rounded-md bg-[#2F567E]/10 px-2 text-[11px] font-semibold text-[#2F567E]"
                      >
                        详情
                      </button>
                    </div>
                  </div>
                  {isExpanded && items.length > 0 && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2">
                      {items.map((item) => (
                        <div
                          key={`m-item-${order.id}-${item.order_item_id || item.line_no}`}
                          className="flex items-start justify-between gap-2 rounded bg-white px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-slate-800">
                              {item.sku || item.product_name} × {formatQty(item.quantity, item.unit)}
                            </div>
                            <div className="truncate text-slate-400">
                              {item.supplier_name ? `${item.supplier_name} · ` : ""}
                              采 {item.purchase_unit_price > 0 ? money(item.purchase_currency || "CNY", item.purchase_unit_price) : "待补"}
                            </div>
                          </div>
                          <div className="shrink-0 text-right tabular-nums">
                            {item.cost_complete ? (
                              <>
                                <div className={`font-semibold ${profitTone(item.profit_cny)}`}>
                                  {cny(item.profit_cny)}
                                </div>
                                <div className="text-[10px] text-slate-400">{percent(item.profit_margin)}</div>
                              </>
                            ) : (
                              <span className="text-amber-600">待补成本</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Expandable Orders Table */}
          <div className="app-scroll hidden max-h-[640px] overflow-auto md:block">
            <table className="w-full min-w-[1100px] text-sm">
              <thead className="sticky top-0 z-[1] bg-slate-50 text-left text-xs text-slate-500">
                <tr className="whitespace-nowrap">
                  <th className="w-9 px-2 py-2.5" />
                  <th className="px-3 py-2.5">成交日期</th>
                  <th className="px-3 py-2.5">订单与型号概览</th>
                  <th className="px-3 py-2.5">客户 / 业务员</th>
                  <th className="px-3 py-2.5 text-right">销售额</th>
                  <th className="px-3 py-2.5 text-right">总成本</th>
                  <th className="px-3 py-2.5 text-right">利润（原币）</th>
                  <th className="px-3 py-2.5 text-right">人民币利润</th>
                  <th className="px-3 py-2.5 text-right">利润率</th>
                  <th className="w-16 px-3 py-2.5 text-right">详情</th>
                </tr>
              </thead>
              <tbody>
                {visibleOrders.map((order) => {
                  const items = order.items || [];
                  const isExpanded = Boolean(expandedOrderIds[order.id]);
                  const hasItems = items.length > 0;
                  return (
                    <Fragment key={order.id}>
                      <tr
                        className={`border-t border-slate-100 transition ${
                          isExpanded ? "bg-sky-50/40" : "hover:bg-slate-50/80"
                        } ${hasItems ? "cursor-pointer" : ""}`}
                        onClick={() => {
                          if (hasItems) toggleOrderExpand(order.id);
                          else onOpenOrder(order.id);
                        }}
                      >
                        <td className="px-2 py-2.5 text-center">
                          {hasItems ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                toggleOrderExpand(order.id);
                              }}
                              className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                              aria-label={isExpanded ? "收起型号明细" : "展开型号明细"}
                              title={isExpanded ? "收起型号明细" : "展开型号明细"}
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4 text-[#2F567E]" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </button>
                          ) : (
                            <span className="text-slate-300">·</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-slate-500">
                          {order.deal_date || formatDate(order.completed_at)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onOpenOrder(order.id);
                              }}
                              className="font-semibold text-[#2F567E] hover:underline"
                            >
                              {order.order_no}
                            </button>
                            <OrderSourceBadge source={order.source} note={order.ai_import_note} />
                            <span className="inline-flex items-center rounded border border-emerald-200/70 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-emerald-700">
                              已完成
                            </span>
                          </div>
                          {order.title && (
                            <div className="mt-0.5 max-w-80 truncate text-xs text-slate-500" title={order.title}>
                              {order.title}
                            </div>
                          )}
                          {hasItems && (
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              {items.slice(0, 3).map((item) => (
                                <span
                                  key={`${order.id}-chip-${item.order_item_id || item.line_no}`}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200/90 bg-slate-50 px-1.5 py-0.5 text-[10.5px] text-slate-700"
                                  title={`${item.sku || item.product_name} ${item.specification || ""} × ${item.quantity}`}
                                >
                                  <span className="font-mono font-semibold text-slate-800">
                                    {item.sku || item.product_name}
                                  </span>
                                  <span className="text-slate-400">×{formatQty(item.quantity)}</span>
                                </span>
                              ))}
                              {items.length > 3 && (
                                <span className="text-[10.5px] font-medium text-[#2F567E]">
                                  +{items.length - 3} 个型号
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-800">{order.customer_name}</div>
                          <div className="mt-0.5 text-xs text-slate-400">{order.owner_name}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {money(order.currency, order.revenue)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {money(order.currency, order.total_cost)}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${profitTone(order.profit_amount)}`}
                        >
                          {money(order.currency, order.profit_amount)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">
                          {order.finalized ? (
                            <span className={profitTone(order.profit_amount_cny)}>{cny(order.profit_amount_cny)}</span>
                          ) : (
                            <span className="text-amber-600" title={order.warnings.join("\n")}>
                              待核算
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                          {order.finalized ? percent(order.profit_margin) : <span className="text-slate-300">—</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenOrder(order.id);
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                            title="打开订单详情"
                          >
                            查看
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                      {isExpanded && hasItems && (
                        <tr className="border-t border-slate-100 bg-slate-50/70">
                          <td colSpan={10} className="px-6 py-3">
                            <div className="overflow-hidden rounded-lg border border-slate-200/90 bg-white">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3 py-2 text-xs">
                                <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-700">
                                  <Package className="h-3.5 w-3.5 text-[#2F567E]" />
                                  <span>订单型号利润明细（共 {items.length} 个型号）</span>
                                  {order.ai_import_note && (
                                    <span className="inline-flex items-center gap-1 rounded border border-sky-200/80 bg-sky-50 px-2 py-0.5 text-[11px] font-normal text-[#2F567E]">
                                      <Sparkles className="h-3 w-3 shrink-0" />
                                      {order.ai_import_note}
                                    </span>
                                  )}
                                </div>
                                {order.warnings.length > 0 && (
                                  <span className="text-[11px] text-amber-600">
                                    提示：{order.warnings.join("；")}
                                  </span>
                                )}
                              </div>
                              <div className="overflow-x-auto">
                                <table className="w-full min-w-[820px] text-xs">
                                  <thead className="bg-white text-left text-[11px] text-slate-400">
                                    <tr className="border-b border-slate-100">
                                      <th className="px-3 py-2">型号 (SKU)</th>
                                      <th className="px-3 py-2">品名 / 规格</th>
                                      <th className="px-3 py-2 text-right">数量</th>
                                      <th className="px-3 py-2 text-right">销售单价</th>
                                      <th className="px-3 py-2 text-right">采购单价 / 供应商</th>
                                      <th className="px-3 py-2 text-right">行销售额 (CNY)</th>
                                      <th className="px-3 py-2 text-right">行成本 (CNY)</th>
                                      <th className="px-3 py-2 text-right">行毛利 (CNY)</th>
                                      <th className="px-3 py-2 text-right">毛利率</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {items.map((item) => (
                                      <tr
                                        key={`${order.id}-item-${item.order_item_id || item.line_no}`}
                                        className="border-t border-slate-100 hover:bg-slate-50/50"
                                      >
                                        <td className="px-3 py-2">
                                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold text-slate-800">
                                            {item.sku || "未填型号"}
                                          </span>
                                        </td>
                                        <td className="px-3 py-2">
                                          <div className="font-medium text-slate-800">{item.product_name || "—"}</div>
                                          {item.specification && (
                                            <div className="text-[11px] text-slate-400">{item.specification}</div>
                                          )}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-700">
                                          {formatQty(item.quantity, item.unit)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-700">
                                          {money(order.currency, item.sales_unit_price)}
                                        </td>
                                        <td className="px-3 py-2 text-right">
                                          <div className="whitespace-nowrap tabular-nums text-slate-700">
                                            {item.purchase_unit_price > 0
                                              ? money(item.purchase_currency || "CNY", item.purchase_unit_price)
                                              : "—"}
                                          </div>
                                          {item.supplier_name && (
                                            <div className="text-[11px] text-slate-400">{item.supplier_name}</div>
                                          )}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-800">
                                          {cny(item.revenue_cny)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-600">
                                          {cny(item.purchase_cost_cny)}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">
                                          {item.cost_complete ? (
                                            <span className={profitTone(item.profit_cny)}>{cny(item.profit_cny)}</span>
                                          ) : (
                                            <span className="text-amber-600">待补成本</span>
                                          )}
                                        </td>
                                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-700">
                                          {item.cost_complete ? percent(item.profit_margin) : "—"}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > visibleLimit && (
            <PaginationBar
              shown={visibleOrders.length}
              total={rows.length}
              onMore={() => setVisibleLimit((n) => n + DEFAULT_PAGE_SIZE)}
              onAll={() => setVisibleLimit(rows.length)}
            />
          )}
        </>
      )}
    </section>
  );
}

function PaginationBar({
  shown,
  total,
  onMore,
  onAll,
}: {
  shown: number;
  total: number;
  onMore: () => void;
  onAll: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-500">
      <span>
        当前已显示 <strong className="font-semibold text-slate-800">{shown}</strong> / {total} 条
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onMore}
          className="h-7 rounded-md border border-slate-200 bg-white px-3 font-medium text-slate-700 hover:bg-slate-50"
        >
          加载更多 (+{Math.min(DEFAULT_PAGE_SIZE, total - shown)})
        </button>
        <button
          type="button"
          onClick={onAll}
          className="h-7 rounded-md border border-slate-200 bg-white px-3 font-medium text-[#2F567E] hover:bg-sky-50"
        >
          展开全部 ({total})
        </button>
      </div>
    </div>
  );
}
