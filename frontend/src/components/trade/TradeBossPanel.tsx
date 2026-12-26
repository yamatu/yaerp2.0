"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  LayoutGrid,
  Loader2,
  Printer,
  RefreshCw,
  Sparkles,
  Users,
} from "lucide-react";

import api from "@/lib/api";
import { subscribeDataChanged } from "@/lib/dataEvents";
import { saveOrDownloadBlob } from "@/lib/trade/pdfBridge";
import { wsClient } from "@/lib/ws";
import { currentSettlementMonth } from "@/lib/tradeSettlement";
import { MonthExchangeRateModal } from "@/components/trade/OrderSheetImportModal";
import { BossAnomalyBanner } from "@/components/trade/boss/BossAnomalyBanner";
import { BossCurrencyAndYear } from "@/components/trade/boss/BossCurrencyAndYear";
import { BossExecutiveKpis } from "@/components/trade/boss/BossExecutiveKpis";
import { BossOrderLedger } from "@/components/trade/boss/BossOrderLedger";
import { BossProfitWaterfall } from "@/components/trade/boss/BossProfitWaterfall";
import { BossRankingsGrid } from "@/components/trade/boss/BossRankingsGrid";
import { BossSalespersonPanel } from "@/components/trade/boss/BossSalespersonPanel";
import { BossTrendCharts } from "@/components/trade/boss/BossTrendCharts";
import {
  scrollToBossOrders,
  type OrderFilter,
} from "@/components/trade/boss/bossFormat";
import type { TradeBossPeriod, TradeBossReport, TradeStage } from "@/types";

const MONTHS = Array.from({ length: 12 }, (_, idx) => idx + 1);

type BossSectionTab = "overview" | "salespersons" | "rankings" | "orders" | "all";

function extractDownloadFilename(disposition: string | null, fallback: string) {
  if (!disposition) return fallback;
  const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (utf8) {
    try {
      return decodeURIComponent(utf8);
    } catch {
      return utf8;
    }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] || fallback;
}

export function TradeBossPanel({
  settlementStartDay = 1,
  refreshVersion = 0,
  onOpenOrder,
  onOpenStage,
}: {
  settlementStartDay?: number;
  refreshVersion?: number;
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
  const [exportingFormat, setExportingFormat] = useState<"" | "xlsx" | "csv" | "sheet">("");
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [bossTab, setBossTab] = useState<BossSectionTab>("overview");

  // Shared cross-filters
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedOwner, setSelectedOwner] = useState<string | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<string | null>(null);
  const [selectedSKU, setSelectedSKU] = useState<string | null>(null);
  const [selectedSupplier, setSelectedSupplier] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<OrderFilter>("all");

  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setYear(activeCycle.year);
    setMonth(activeCycle.month);
  }, [activeCycle.year, activeCycle.month]);

  // Auto-refresh when AI, WS trade_order_updated, or Order drawer mutates trade resources
  useEffect(() => {
    const unsubData = subscribeDataChanged((detail) => {
      if (detail.resourcesChanged) {
        setReloadKey((k) => k + 1);
      }
    });
    let wsTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubWS = wsClient.on("trade_order_updated", () => {
      if (wsTimer) clearTimeout(wsTimer);
      wsTimer = setTimeout(() => {
        setReloadKey((k) => k + 1);
      }, 350);
    });
    return () => {
      unsubData();
      unsubWS();
      if (wsTimer) clearTimeout(wsTimer);
    };
  }, []);

  useEffect(() => {
    if (refreshVersion > 0) {
      setReloadKey((k) => k + 1);
    }
  }, [refreshVersion]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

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
      .then((res) => {
        if (cancelled) return;
        if (res.code !== 0 || !res.data) {
          throw new Error(res.message || "加载利润报表失败");
        }
        setReport(res.data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "加载利润报表失败");
        }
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

  const isFutureMonth = (y: number, m: number) =>
    y > activeCycle.year || (y === activeCycle.year && m > activeCycle.month);

  const selectYear = (y: number) => {
    setYear(y);
    if (isFutureMonth(y, month)) setMonth(activeCycle.month);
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

  const lastMonthDate = new Date(activeCycle.year, activeCycle.month - 2, 1);
  const isThisMonth = period === "month" && year === activeCycle.year && month === activeCycle.month;
  const isLastMonth =
    period === "month" &&
    year === lastMonthDate.getFullYear() &&
    month === lastMonthDate.getMonth() + 1;
  const isThisYear = period === "year" && year === activeCycle.year;

  const currentSettlementKey = `${year}-${String(month).padStart(2, "0")}`;

  const revealOrders = () => {
    setBossTab((cur) => (cur === "all" ? "all" : "orders"));
    scrollToBossOrders();
  };

  const jumpToStatusFilter = (next: OrderFilter) => {
    setStatusFilter(next);
    revealOrders();
  };

  const clearCrossFilter = (kind: "key" | "owner" | "customer" | "sku" | "supplier" | "all") => {
    if (kind === "all" || kind === "key") setSelectedKey(null);
    if (kind === "all" || kind === "owner") setSelectedOwner(null);
    if (kind === "all" || kind === "customer") setSelectedCustomer(null);
    if (kind === "all" || kind === "sku") setSelectedSKU(null);
    if (kind === "all" || kind === "supplier") setSelectedSupplier(null);
    if (kind === "all") setStatusFilter("all");
  };

  const downloadServerExport = async (format: "xlsx" | "csv") => {
    if (!report || exportingFormat) return;
    setExportMenuOpen(false);
    setExportingFormat(format);
    setError("");
    try {
      const query = new URLSearchParams({ period, year: String(year), format });
      if (period === "month") query.set("month", String(month));
      const res = await api.download(`/trade/boss-report/export?${query}`);
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || "导出报表失败");
      }
      const blob = await res.blob();
      const filename = extractDownloadFilename(
        res.headers.get("Content-Disposition"),
        `经营利润报表_${report.label}.${format}`,
      );
      await saveOrDownloadBlob(
        blob,
        filename,
        format === "xlsx"
          ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          : "text/csv;charset=utf-8",
        "save",
      );
      setNotice(`已导出 ${filename}（包含本期全部订单明细）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "导出失败");
    } finally {
      setExportingFormat("");
    }
  };

  const syncToOnlineSheet = async () => {
    if (!report || exportingFormat) return;
    setExportMenuOpen(false);
    setExportingFormat("sheet");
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
      setExportingFormat("");
    }
  };

  const handlePrint = () => {
    setExportMenuOpen(false);
    const prevTab = bossTab;
    setBossTab("all");
    window.setTimeout(() => {
      window.print();
      window.setTimeout(() => setBossTab(prevTab), 300);
    }, 120);
  };

  const askAIAnalyze = () => {
    if (!report || typeof window === "undefined") return;
    const prompt =
      period === "year"
        ? `请调用老板经营利润报表工具读取 ${year} 年全年经营数据，对比各位业务员的利润、毛利率、供应商采购占比与 AI 自动导入占比，列出高毛利和低毛利型号明细，并给出改进建议。`
        : `请调用老板经营利润报表工具读取 ${year} 年 ${month} 月的经营数据，分析每位业务员本月利润情况、供应商采购支出和订单型号毛利详情，指出待核算与亏损订单及改进建议。`;
    window.dispatchEvent(new CustomEvent("yaerp:ai-compose", { detail: { prompt, autoSend: false } }));
  };

  const navTabs: Array<{ id: BossSectionTab; label: string; icon: typeof BarChart3; count?: number }> = [
    { id: "overview", label: "经营总览", icon: BarChart3 },
    { id: "salespersons", label: "业务员绩效", icon: Users, count: report?.salespersons?.length },
    { id: "rankings", label: "排行与币种", icon: Coins, count: report?.currencies?.length },
    { id: "orders", label: "订单与型号明细", icon: Layers, count: report?.total_period_orders ?? report?.orders?.length },
    { id: "all", label: "全部展开", icon: LayoutGrid },
  ];

  const rateCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const c of report?.anomalies?.missing_rate_currencies || []) set.add(c);
    for (const c of report?.currencies || []) {
      if (c.currency && c.currency !== "CNY") set.add(c.currency);
    }
    return Array.from(set);
  }, [report]);

  return (
    <div className="space-y-3.5 p-3 sm:p-4 lg:p-5">
      {/* Executive Sticky Control Header */}
      <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          {/* Left: Title + Period Presets + Date Picker */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="mr-1">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold tracking-tight text-slate-900">经营利润报表</h2>
                {report && (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                    {report.start_date} ~ {report.end_date}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                实时多币种折算 · 利润瀑布桥 · 业务员/客户/SKU 钻取与异常预警
              </p>
            </div>

            {/* Quick Presets */}
            <div className="print:hidden inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setPeriod("month");
                  setYear(activeCycle.year);
                  setMonth(activeCycle.month);
                }}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  isThisMonth ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                本月
              </button>
              <button
                type="button"
                onClick={() => {
                  setPeriod("month");
                  setYear(lastMonthDate.getFullYear());
                  setMonth(lastMonthDate.getMonth() + 1);
                }}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  isLastMonth ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                上月
              </button>
              <button
                type="button"
                onClick={() => {
                  setPeriod("year");
                  setYear(activeCycle.year);
                }}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  isThisYear ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                本年
              </button>
            </div>

            {/* Stepper + Year / Month Selectors */}
            <div className="print:hidden inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1 py-0.5 text-xs">
              <button
                type="button"
                onClick={() => shift(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                title="上一期"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <select
                value={year}
                onChange={(e) => selectYear(Number(e.target.value))}
                className="h-7 rounded bg-transparent px-1.5 font-semibold text-slate-800 outline-none"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}年
                  </option>
                ))}
              </select>
              {period === "month" && (
                <select
                  value={month}
                  onChange={(e) => setMonth(Number(e.target.value))}
                  className="h-7 rounded bg-transparent px-1 font-semibold text-slate-800 outline-none"
                >
                  {MONTHS.map((m) => (
                    <option key={m} value={m} disabled={isFutureMonth(year, m)}>
                      {m}月
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => shift(1)}
                disabled={nextDisabled}
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35"
                title="下一期"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Right: Action Buttons */}
          <div className="print:hidden flex flex-wrap items-center gap-2">
            {period === "month" && (
              <button
                type="button"
                onClick={() => setRateModalOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
              >
                <Coins className="h-3.5 w-3.5 text-slate-500" />
                批量设汇率
              </button>
            )}

            <button
              type="button"
              onClick={askAIAnalyze}
              disabled={!report}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.06] px-2.5 text-xs font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/[0.12] disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI 经营诊断
            </button>

            {/* Export Dropdown */}
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                disabled={!report || Boolean(exportingFormat)}
                onClick={() => setExportMenuOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254769] disabled:opacity-50"
              >
                {exportingFormat ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                导出报表
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>

              {exportMenuOpen && (
                <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
                  <button
                    type="button"
                    onClick={() => void downloadServerExport("xlsx")}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <div>
                      <p className="font-semibold text-slate-900">完整财务 Excel (.xlsx)</p>
                      <p className="text-[10px] text-slate-400">5 张带公式报表 · 不限 500 单</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadServerExport("csv")}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <FileText className="h-4 w-4 text-sky-600" />
                    <div>
                      <p className="font-semibold text-slate-900">完整明细 CSV (.csv)</p>
                      <p className="text-[10px] text-slate-400">UTF-8 BOM · 含全部订单字段</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void syncToOnlineSheet()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <Layers className="h-4 w-4 text-[#2F567E]" />
                    <div>
                      <p className="font-semibold text-slate-900">同步到在线协同表格</p>
                      <p className="text-[10px] text-slate-400">生成可编辑工作簿供团队批注</p>
                    </div>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={handlePrint}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-4 w-4 text-slate-500" />
                    <div>
                      <p className="font-semibold text-slate-900">打印 / 另存 A4 PDF</p>
                      <p className="text-[10px] text-slate-400">自动展开全部模块适配打印</p>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              disabled={loading}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
              title="刷新报表"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Clean Section Navigation Tabs */}
        <div className="print:hidden mt-3 flex items-center gap-1 overflow-x-auto border-t border-slate-100 pt-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const active = bossTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBossTab(tab.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "bg-[#2F567E] text-white shadow-2xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
                {typeof tab.count === "number" && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                      active ? "bg-white/20 text-white" : "bg-slate-200/80 text-slate-600"
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Transient Feedback */}
      {notice && (
        <div className="print:hidden flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2 text-xs text-emerald-800">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice("")} className="font-semibold hover:underline">
            关闭
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Initial Loading Skeleton */}
      {loading && !report && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-slate-100/70" />
          ))}
        </div>
      )}

      {/* Report Content */}
      {report && (
        <div className={`space-y-3.5 transition-opacity ${loading ? "opacity-65" : "opacity-100"}`}>
          {/* Actionable Anomaly Alert Bar */}
          <BossAnomalyBanner
            anomalies={report.anomalies}
            period={period}
            activeFilter={statusFilter}
            onJumpFilter={jumpToStatusFilter}
            onOpenMonthRate={() => setRateModalOpen(true)}
          />

          {/* 2-Tier Executive KPI Strip (Always visible in Overview & All) */}
          {(bossTab === "overview" || bossTab === "all") && (
            <>
              <BossExecutiveKpis
                report={report}
                onJumpFilter={jumpToStatusFilter}
                onOpenStage={onOpenStage}
              />
              <BossProfitWaterfall summary={report.summary} />
              <BossTrendCharts
                period={period}
                trend={report.trend}
                monthlyTrend={report.monthly_trend}
                selectedKey={selectedKey}
                onSelectKey={(key) => {
                  setSelectedKey(key);
                  if (key) revealOrders();
                }}
                onOpenYearMonth={(nextY, nextM) => {
                  setPeriod("month");
                  setYear(nextY);
                  setMonth(nextM);
                }}
              />
            </>
          )}

          {/* Salesperson Performance & Inline Drill-Down */}
          {(bossTab === "salespersons" || bossTab === "overview" || bossTab === "all") && (
            <BossSalespersonPanel
              salespersons={report.salespersons || []}
              orders={report.orders}
              previousLabel={report.previous_label}
              selectedOwner={selectedOwner}
              onSelectOwner={(name) => {
                setSelectedOwner(name);
                if (name) revealOrders();
              }}
              onOpenOrder={onOpenOrder}
            />
          )}

          {/* Customer / SKU (Top & Bottom Alert) / Supplier Rankings + Currency & Year Tables */}
          {(bossTab === "rankings" || bossTab === "all") && (
            <>
              <BossRankingsGrid
                customers={report.customers}
                totalCustomers={report.total_customers}
                products={report.products}
                bottomProducts={report.bottom_products}
                totalProducts={report.total_products}
                suppliers={report.suppliers || []}
                totalSuppliers={report.total_suppliers}
                selectedCustomer={selectedCustomer}
                selectedSKU={selectedSKU}
                selectedSupplier={selectedSupplier}
                onSelectCustomer={(c) => {
                  setSelectedCustomer(c);
                  if (c) revealOrders();
                }}
                onSelectSKU={(s) => {
                  setSelectedSKU(s);
                  if (s) revealOrders();
                }}
                onSelectSupplier={(sup) => {
                  setSelectedSupplier(sup);
                  if (sup) revealOrders();
                }}
              />
              <BossCurrencyAndYear
                currencies={report.currencies}
                period={period}
                year={year}
                trend={report.trend}
                onOpenMonth={(m) => {
                  setPeriod("month");
                  setMonth(m);
                }}
              />
            </>
          )}

          {/* Complete Order & Flat SKU Ledger */}
          {(bossTab === "orders" || bossTab === "all") && (
            <BossOrderLedger
              orders={report.orders}
              totalPeriodOrders={report.total_period_orders}
              ordersTruncated={report.orders_truncated}
              selectedKey={selectedKey}
              selectedOwner={selectedOwner}
              selectedCustomer={selectedCustomer}
              selectedSKU={selectedSKU}
              selectedSupplier={selectedSupplier}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              onClearCrossFilter={clearCrossFilter}
              onOpenOrder={onOpenOrder}
            />
          )}
        </div>
      )}

      {/* Built-in Batch Month Exchange Rate Modal */}
      {rateModalOpen && period === "month" && (
        <MonthExchangeRateModal
          month={currentSettlementKey}
          currencies={rateCurrencies}
          missingCount={report?.anomalies?.missing_rate_orders || 0}
          onClose={() => setRateModalOpen(false)}
          onSaved={(updated) => {
            setRateModalOpen(false);
            setNotice(`已更新 ${updated} 笔 ${currentSettlementKey} 结算月订单的结汇汇率，报表已刷新。`);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}
