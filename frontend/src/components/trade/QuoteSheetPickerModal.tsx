"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  Calendar,
  Check,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  Search,
  Sparkles,
  Store,
  Tag,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { safeExternalHttpUrl } from "@/lib/tradeQuotePricing";
import type {
  TradeQuoteSheetBinding,
  TradeQuoteSheetMatch,
  TradeQuoteSheetSearchResponse,
} from "@/types";

function suggestShortKeyword(sku: string): string {
  const trimmed = sku.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(/[\s/_]+/).filter((p) => p.length >= 4);
  if (parts.length >= 2) {
    // Usually the last token in strings like "PLG SENSOR Tamagawa AU5589" is the core part no
    const last = parts[parts.length - 1];
    if (/[0-9]/.test(last) && last !== trimmed) return last;
  }
  const dashParts = trimmed.split("-").filter(Boolean);
  if (dashParts.length >= 3) {
    return dashParts.slice(0, 2).join("-");
  }
  return "";
}

export function QuoteSheetPickerModal({
  initialQuery = "",
  targetLabel,
  bindings = [],
  allowFillSales = false,
  canManageBindings = false,
  onSelect,
  onOpenBindings,
  onClose,
}: {
  initialQuery?: string;
  targetLabel?: string;
  bindings?: TradeQuoteSheetBinding[];
  allowFillSales?: boolean;
  canManageBindings?: boolean;
  onSelect?: (
    match: TradeQuoteSheetMatch,
    mode: "purchase_only" | "purchase_and_sales",
  ) => void;
  onOpenBindings?: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [sortBy, setSortBy] = useState<"newest" | "lowest" | "match">("newest");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [bindingFilter, setBindingFilter] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<TradeQuoteSheetSearchResponse | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runSearch = useCallback(
    async (q: string, sort: string, supplier: string, bindingId: number) => {
      const seq = ++searchSeqRef.current;
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set("q", q.trim());
        params.set("sort", sort);
        if (supplier.trim()) params.set("supplier", supplier.trim());
        if (bindingId > 0) params.set("binding_id", String(bindingId));
        params.set("limit", "80");

        const res = await api.get<TradeQuoteSheetSearchResponse>(
          `/trade/quote-sheets/search?${params.toString()}`,
        );
        if (!mountedRef.current || seq !== searchSeqRef.current) return;
        if (res.code !== 0 || !res.data) {
          setError(res.message || "查询关联报价表失败");
          return;
        }
        setData(res.data);
      } catch (err) {
        if (!mountedRef.current || seq !== searchSeqRef.current) return;
        setError(err instanceof Error ? err.message : "查询关联报价表失败");
      } finally {
        if (mountedRef.current && seq === searchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch(query, sortBy, supplierFilter, bindingFilter);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, sortBy, supplierFilter, bindingFilter, runSearch]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const shortHint = useMemo(() => suggestShortKeyword(query), [query]);

  const stats = useMemo(() => {
    if (!data || data.can_view_supplier_pricing !== true) return null;
    const matches = data.matches || [];
    const priced = matches.filter((m) => (m.supplier_price || 0) > 0);
    if (priced.length === 0) return null;
    let minItem = priced[0];
    let maxPrice = priced[0].supplier_price || 0;
    for (const item of priced) {
      const p = item.supplier_price || 0;
      if (p < (minItem.supplier_price || Infinity)) minItem = item;
      if (p > maxPrice) maxPrice = p;
    }
    return {
      minPrice: minItem.supplier_price || 0,
      minSupplier: data.can_view_supplier_details === true ? minItem.supplier_name || "" : "",
      minCurrency: minItem.supplier_currency || "CNY",
      maxPrice,
      latestDate: matches.find((m) => m.quote_date)?.quote_date || "",
    };
  }, [data]);

  const canViewProfit = Boolean(
    data &&
      (data.can_view_profit === true ||
        (data.can_view_profit === undefined &&
          data.can_manage_bindings === true &&
          data.can_view_supplier_pricing === true &&
          data.can_view_customer_pricing === true)),
  );
  const canViewSupplierDetails = Boolean(
    data && data.can_view_supplier_pricing === true && data.can_view_supplier_details === true,
  );

  const activeBindings = bindings.filter((b) => b.enabled);

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[92] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-600/10 text-teal-700">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                  从关联报价表选择历史价格
                </h2>
                {targetLabel && (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                    {targetLabel}
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-slate-500">
                同一型号在不同时间、不同供应商的历史报价会全部列出，点击即可一键回填
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {(canManageBindings || data?.can_manage_bindings) && onOpenBindings && (
              <button
                type="button"
                onClick={onOpenBindings}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Link2 className="h-3.5 w-3.5 text-[#2F567E]" />
                <span className="hidden sm:inline">管理关联表</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search & Filter Toolbar */}
        <div className="space-y-2.5 border-b border-slate-200 bg-slate-50/80 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSupplierFilter("");
                }}
                placeholder="输入型号 / SKU（如 MDS-B-V2-2020、AU5589），或空格组合关键词..."
                className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-9 text-sm font-medium outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/15"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setSupplierFilter("");
                    inputRef.current?.focus();
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSortBy("newest")}
                className={`inline-flex h-8 items-center gap-1 rounded-md px-2.5 font-semibold transition ${
                  sortBy === "newest"
                    ? "bg-[#2F567E] text-white"
                    : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                最新优先
              </button>
              {data?.can_view_supplier_pricing === true && (
                <button
                  type="button"
                  onClick={() => setSortBy("lowest")}
                  className={`inline-flex h-8 items-center gap-1 rounded-md px-2.5 font-semibold transition ${
                    sortBy === "lowest"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <ArrowDownWideNarrow className="h-3.5 w-3.5" />
                  最低采购价
                </button>
              )}
              <button
                type="button"
                onClick={() => setSortBy("match")}
                className={`inline-flex h-8 items-center gap-1 rounded-md px-2.5 font-semibold transition ${
                  sortBy === "match"
                    ? "bg-slate-800 text-white"
                    : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                最匹配
              </button>
            </div>
          </div>

          {/* Quick trim chip + Sheet filter + Supplier filter */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {shortHint && (
              <button
                type="button"
                onClick={() => setQuery(shortHint)}
                className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-1 font-medium text-sky-700 hover:bg-sky-100"
              >
                搜核心型号：{shortHint}
              </button>
            )}
            {activeBindings.length > 1 && data?.can_manage_bindings && (
              <>
                <button
                  type="button"
                  onClick={() => setBindingFilter(0)}
                  className={`rounded-full border px-2.5 py-1 font-medium ${
                    bindingFilter === 0
                      ? "border-slate-800 bg-slate-800 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  全部报价表 ({activeBindings.length})
                </button>
                {activeBindings.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBindingFilter(b.id)}
                    className={`max-w-[200px] truncate rounded-full border px-2.5 py-1 font-medium ${
                      bindingFilter === b.id
                        ? "border-[#2F567E] bg-[#2F567E] text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </>
            )}
            {canViewSupplierDetails && data && data.suppliers.length > 1 && (
              <>
                <span className="ml-1 text-slate-400">按供应商筛选：</span>
                <button
                  type="button"
                  onClick={() => setSupplierFilter("")}
                  className={`rounded-full border px-2 py-0.5 font-medium ${
                    !supplierFilter
                      ? "border-teal-600 bg-teal-600 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  全部 ({data.suppliers.length}家)
                </button>
                {data.suppliers.slice(0, 10).map((sup) => (
                  <button
                    key={sup}
                    type="button"
                    onClick={() =>
                      setSupplierFilter((cur) => (cur === sup ? "" : sup))
                    }
                    className={`max-w-[140px] truncate rounded-full border px-2 py-0.5 font-medium ${
                      supplierFilter === sup
                        ? "border-teal-600 bg-teal-600 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {sup}
                  </button>
                ))}
              </>
            )}
          </div>

          {/* Summary Insight Strip (strictly gated on supplier pricing permission) */}
          {stats && data && data.can_view_supplier_pricing === true && data.matches.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-teal-200/80 bg-teal-50/70 px-3 py-1.5 text-xs text-teal-900">
              <span>
                共匹配 <strong>{data.total}</strong> 条历史记录
              </span>
              <span className="tabular-nums">
                采购价区间：
                <strong>
                  {stats.minCurrency} {stats.minPrice.toLocaleString("zh-CN")}
                </strong>
                {stats.maxPrice > stats.minPrice && (
                  <>
                    {" "}
                    ~{" "}
                    <strong>
                      {stats.minCurrency} {stats.maxPrice.toLocaleString("zh-CN")}
                    </strong>
                  </>
                )}
              </span>
              {canViewSupplierDetails && stats.minSupplier && (
                <span>
                  最低价供应商：<strong>{stats.minSupplier}</strong>
                </span>
              )}
              {stats.latestDate && (
                <span>
                  最近报价日期：<strong>{stats.latestDate}</strong>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Results */}
        <div className="min-h-[280px] flex-1 overflow-y-auto p-4 sm:p-5">
          {error && (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex h-52 flex-col items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-[#2F567E]" />
              正在检索关联报价表...
            </div>
          ) : data && data.binding_count === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-12 text-center">
              <FileSpreadsheet className="h-10 w-10 text-slate-300" />
              <div className="mt-3 text-sm font-bold text-slate-800">
                还没有关联任何历史报价表
              </div>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                先关联您的《博睿凯外贸销售统计表》等询价工作表，以后录单时会自动列出同型号在不同日期、不同供应商的历史报价。
              </p>
              {(canManageBindings || data.can_manage_bindings) && onOpenBindings && (
                <button
                  type="button"
                  onClick={onOpenBindings}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#244465]"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  立即关联报价表
                </button>
              )}
            </div>
          ) : !data || data.matches.length === 0 ? (
            data?.require_specific_sku && query.trim().length < (data.min_query_length || 3) ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#2F567E]/30 bg-[#2F567E]/[0.03] px-6 py-12 text-center">
                <Search className="h-9 w-9 text-[#2F567E]/60" />
                <div className="mt-3 text-sm font-bold text-slate-800">
                  按具体产品型号定向查询历史参考价
                </div>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                  {data.notice ||
                    "请输入至少 3 位具体产品型号（如 MDS-B-V2-2020、CIPR-GA70...），系统将仅返回该型号的历史参考价；不支持浏览整张报价总表。"}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 py-12 text-center">
                <Search className="h-8 w-8 text-slate-300" />
                <div className="mt-2.5 text-sm font-semibold text-slate-700">
                  在已关联报价表中未找到「{query || "相关型号"}」的历史报价
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  可以尝试输入型号的核心字母/数字段（至少 3 位）重新查询。
                </p>
              </div>
            )
          ) : (
            <div className="space-y-2.5">
              {data.matches.map((item, idx) => {
                const isExact = item.match_type === "exact";
                const canFillPurchase =
                  Boolean(onSelect) &&
                  data.can_view_supplier_pricing &&
                  ((item.supplier_price || 0) > 0 || Boolean(item.supplier_name));
                const canFillBoth =
                  Boolean(onSelect) &&
                  allowFillSales &&
                  data.can_view_customer_pricing &&
                  (item.sales_price || 0) > 0;
                const canFillSalesOnly =
                  Boolean(onSelect) &&
                  !data.can_view_supplier_pricing &&
                  data.can_view_customer_pricing &&
                  (item.sales_price || 0) > 0;

                return (
                  <div
                    key={`${item.sheet_id}-${item.row_number}-${idx}`}
                    className={`rounded-xl border p-3.5 transition ${
                      isExact
                        ? "border-emerald-200/90 bg-white hover:border-emerald-400 hover:shadow-xs"
                        : "border-slate-200 bg-white hover:border-[#2F567E]/40 hover:shadow-xs"
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-2">
                        {/* Line 1: Match badge + SKU + Date + Source */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                              isExact
                                ? "bg-emerald-100 text-emerald-800"
                                : item.match_type === "prefix"
                                  ? "bg-sky-100 text-sky-800"
                                  : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {isExact
                              ? "型号精确匹配"
                              : item.match_type === "prefix"
                                ? "前缀匹配"
                                : "模糊匹配"}
                          </span>
                          <span className="break-all font-mono text-sm font-bold text-slate-950">
                            {item.sku}
                          </span>
                          {item.quote_date && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                              <Calendar className="h-3 w-3 text-slate-400" />
                              {item.quote_date}
                              {item.date_inherited && (
                                <span className="text-[10px] text-slate-400">同批</span>
                              )}
                            </span>
                          )}
                          {item.workbook_id > 0 && item.sheet_id > 0 ? (
                            <a
                              href={`/sheets/${item.workbook_id}/${item.sheet_id}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-[#2F567E]"
                              title="打开原表格核对上下文"
                            >
                              <span className="max-w-[200px] truncate">
                                {item.binding_label || `${item.workbook_name} · ${item.sheet_name}`}
                              </span>
                              {item.row_number > 0 && <span>第 {item.row_number} 行</span>}
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              定向型号参考（总表受保护）
                            </span>
                          )}
                        </div>

                        {/* Line 2: Supplier Price + Supplier Name/Link + Selling Quote + Meta */}
                        <div className="flex flex-wrap items-center gap-2.5">
                          {data.can_view_supplier_pricing && (
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1">
                              <span className="text-[11px] font-medium text-emerald-700">
                                {data.can_view_supplier_details === false ? "历史采购参考价" : "供应商价"}
                              </span>
                              <span className="text-sm font-bold tabular-nums text-emerald-900">
                                {item.supplier_price
                                  ? `${item.supplier_currency || "CNY"} ${item.supplier_price.toLocaleString("zh-CN")}`
                                  : "未填金额"}
                              </span>
                            </div>
                          )}

                          {canViewSupplierDetails &&
                            (item.supplier_name || item.supplier_website_name || item.supplier_link) &&
                            (() => {
                              const safeLink = safeExternalHttpUrl(item.supplier_link);
                              if (safeLink) {
                                return (
                                  <div className="inline-flex flex-wrap items-center gap-1.5">
                                    {item.supplier_website_name && (
                                      <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                        {item.supplier_website_name}
                                      </span>
                                    )}
                                    <a
                                      href={safeLink}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-sky-50/70 px-2.5 py-1 text-xs font-semibold text-[#2F567E] hover:bg-sky-100/80 hover:underline"
                                      title={`打开供应商/商品链接：${safeLink}`}
                                    >
                                      <Store className="h-3.5 w-3.5 shrink-0" />
                                      <span className="max-w-[260px] truncate">
                                        {item.supplier_name || "打开商品链接"}
                                      </span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </a>
                                  </div>
                                );
                              }
                              return (
                                <div className="inline-flex flex-wrap items-center gap-1.5">
                                  {item.supplier_website_name && (
                                    <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                      {item.supplier_website_name}
                                    </span>
                                  )}
                                  {item.supplier_name && (
                                    <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800">
                                      <Store className="h-3.5 w-3.5 text-[#2F567E]" />
                                      {item.supplier_name}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                          {data.can_view_customer_pricing && (item.sales_price || 0) > 0 && (
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.05] px-2.5 py-1 text-xs">
                              <Tag className="h-3.5 w-3.5 text-[#2F567E]" />
                              <span className="text-slate-600">历史加利润对客价</span>
                              <strong className="tabular-nums text-[#2F567E]">
                                {item.sales_currency || "USD"}{" "}
                                {item.sales_price?.toLocaleString("zh-CN")}
                              </strong>
                            </div>
                          )}

                          {item.lead_time && (
                            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              交期 {item.lead_time}
                            </span>
                          )}

                          {canViewProfit && item.profit && (
                            <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700">
                              表内利润 {item.profit}
                            </span>
                          )}
                          {item.customer_name && (
                            <span className="text-xs text-slate-500">
                              客户：{item.customer_name}
                            </span>
                          )}
                          {item.quantity && (
                            <span className="text-xs text-slate-500">
                              数量：{item.quantity}
                            </span>
                          )}
                          {item.weight_kg && (
                            <span className="text-xs text-slate-500">
                              重量：{item.weight_kg}
                            </span>
                          )}
                          {item.order_status && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                              {item.order_status}
                            </span>
                          )}
                        </div>

                        {/* Line 3: Notes (crucial for distinguishing duplicate SKU quotes!) */}
                        {item.notes && (
                          <div className="rounded-lg border border-amber-200/80 bg-amber-50/75 px-2.5 py-1.5 text-xs text-amber-950">
                            <span className="font-semibold text-amber-800">备注：</span>
                            {item.notes}
                          </div>
                        )}
                      </div>

                      {/* Selection actions */}
                      {onSelect && (
                        <div className="flex shrink-0 flex-row gap-2 sm:flex-col sm:items-end">
                          {canFillPurchase && (
                            <button
                              type="button"
                              onClick={() => onSelect(item, "purchase_only")}
                              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#244465] sm:flex-initial"
                            >
                              <Check className="h-3.5 w-3.5" />
                              选用采购价与供应商
                            </button>
                          )}
                          {canFillBoth && (
                            <button
                              type="button"
                              onClick={() => onSelect(item, "purchase_and_sales")}
                              className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-3 text-[11px] font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/12 sm:flex-initial"
                            >
                              采购 + 对客价一起填
                            </button>
                          )}
                          {canFillSalesOnly && (
                            <button
                              type="button"
                              onClick={() => onSelect(item, "purchase_and_sales")}
                              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#244465] sm:flex-initial"
                            >
                              <Check className="h-3.5 w-3.5" />
                              选用对客参考价
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-500 sm:px-5">
          <span>
            {data
              ? `当前已启用 ${data.binding_count} 张关联报价表 · 显示 ${data.matches.length}/${data.total} 条`
              : "正在加载..."}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-slate-200 bg-white px-3.5 font-semibold text-slate-700 hover:bg-slate-100"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
