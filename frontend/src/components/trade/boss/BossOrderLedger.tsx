"use client";

import { Fragment, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Layers,
  Package,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { TradeBossOrderItemSummary, TradeBossOrderSummary } from "@/types";
import { formatUserDisplayName } from "@/lib/formatUserName";
import {
  cnySymbol,
  formatDate,
  formatQty,
  marginTone,
  money,
  percent,
  pricingModeLabel,
  profitTone,
  sourceLabel,
  type OrderFilter,
  type OrderSort,
  type OrderSourceFilter,
  type OrderViewMode,
} from "./bossFormat";

function OrderSourceBadge({ source, note }: { source?: string; note?: string }) {
  if (source === "ai_import") {
    return (
      <span
        className="inline-flex items-center gap-0.5 rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]"
        title={note || "由 AI 自动导入并防重校验"}
      >
        <Sparkles className="h-2.5 w-2.5 shrink-0" />
        AI导入
      </span>
    );
  }
  if (source === "ordoro") {
    return (
      <span className="inline-flex items-center rounded border border-indigo-200 bg-indigo-50/70 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
        Ordoro
      </span>
    );
  }
  if (source === "excel_import") {
    return (
      <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
        表格导入
      </span>
    );
  }
  return null;
}

interface BossOrderLedgerProps {
  orders: TradeBossOrderSummary[];
  totalPeriodOrders?: number;
  ordersTruncated?: boolean;
  selectedKey: string | null;
  selectedOwner: string | null;
  selectedCustomer: string | null;
  selectedSKU: string | null;
  selectedSupplier: string | null;
  statusFilter: OrderFilter;
  onStatusFilterChange: (next: OrderFilter) => void;
  onClearCrossFilter: (kind: "key" | "owner" | "customer" | "sku" | "supplier" | "all") => void;
  onOpenOrder: (orderID: number) => void;
}

export function BossOrderLedger({
  orders,
  totalPeriodOrders,
  ordersTruncated,
  selectedKey,
  selectedOwner,
  selectedCustomer,
  selectedSKU,
  selectedSupplier,
  statusFilter,
  onStatusFilterChange,
  onClearCrossFilter,
  onOpenOrder,
}: BossOrderLedgerProps) {
  const [viewMode, setViewMode] = useState<OrderViewMode>("orders");
  const [sourceFilter, setSourceFilter] = useState<OrderSourceFilter>("all");
  const [sortBy, setSortBy] = useState<OrderSort>("date");
  const [search, setSearch] = useState("");
  const [expandedOrderIds, setExpandedOrderIds] = useState<Set<number>>(() => new Set());
  const [visibleLimit, setVisibleLimit] = useState(50);

  const toggleExpand = (id: number) => {
    setExpandedOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = orders.filter((ord) => {
      if (selectedKey && ord.trend_key !== selectedKey) return false;
      if (selectedOwner && (ord.owner_name || "未分配") !== selectedOwner) return false;
      if (selectedCustomer && (ord.customer_name || "未命名客户") !== selectedCustomer) return false;
      if (selectedSKU) {
        const needle = selectedSKU.trim().toUpperCase();
        const matchSku = (ord.items || []).some(
          (it) => (it.sku || it.product_name || "").trim().toUpperCase() === needle,
        );
        if (!matchSku) return false;
      }
      if (selectedSupplier) {
        const needle = selectedSupplier.trim().toUpperCase();
        const matchSup = (ord.items || []).some(
          (it) => (it.supplier_name || "").trim().toUpperCase() === needle,
        );
        if (!matchSup) return false;
      }
      if (sourceFilter !== "all") {
        const normalized = ord.source || "manual";
        if (normalized !== sourceFilter) return false;
      }
      switch (statusFilter) {
        case "profit":
          if (!ord.finalized || ord.profit_amount_cny <= 0) return false;
          break;
        case "low_margin":
          if (!ord.finalized || ord.profit_amount_cny < 0 || ord.profit_margin >= 10) return false;
          break;
        case "loss":
          if (!ord.finalized || ord.profit_amount_cny >= 0) return false;
          break;
        case "freight_loss":
          if (!ord.finalized || ord.freight_profit_cny >= -0.005) return false;
          break;
        case "pending":
          if (ord.finalized) return false;
          break;
      }
      if (q) {
        const hay = [
          ord.order_no,
          ord.ordoro_order_number || "",
          ord.customer_name,
          ord.owner_name,
          ord.title,
          ...(ord.items || []).flatMap((it) => [it.sku, it.product_name, it.supplier_name || ""]),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case "profit_desc":
          return b.profit_amount_cny - a.profit_amount_cny;
        case "profit_asc":
          return a.profit_amount_cny - b.profit_amount_cny;
        case "margin_desc":
          return b.profit_margin - a.profit_margin;
        case "margin_asc":
          return a.profit_margin - b.profit_margin;
        case "revenue_desc":
          return b.revenue_cny - a.revenue_cny;
        default:
          return new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime();
      }
    });
    return list;
  }, [
    orders,
    selectedKey,
    selectedOwner,
    selectedCustomer,
    selectedSKU,
    selectedSupplier,
    sourceFilter,
    statusFilter,
    search,
    sortBy,
  ]);

  const flatItems = useMemo(() => {
    const rows: Array<{ order: TradeBossOrderSummary; item: TradeBossOrderItemSummary }> = [];
    for (const ord of filteredOrders) {
      for (const it of ord.items || []) {
        if (selectedSKU && (it.sku || it.product_name || "").trim().toUpperCase() !== selectedSKU.trim().toUpperCase()) {
          continue;
        }
        if (selectedSupplier && (it.supplier_name || "").trim().toUpperCase() !== selectedSupplier.trim().toUpperCase()) {
          continue;
        }
        rows.push({ order: ord, item: it });
      }
    }
    return rows;
  }, [filteredOrders, selectedSKU, selectedSupplier]);

  const filteredSummary = useMemo(() => {
    let rev = 0;
    let cost = 0;
    let prof = 0;
    let fin = 0;
    for (const o of filteredOrders) {
      if (o.finalized) {
        fin++;
        rev += o.revenue_cny;
        cost += o.total_cost_cny;
        prof += o.profit_amount_cny;
      }
    }
    return { rev, cost, prof, fin, margin: rev > 0 ? (prof / rev) * 100 : 0 };
  }, [filteredOrders]);

  const hasCrossFilters = Boolean(
    selectedKey || selectedOwner || selectedCustomer || selectedSKU || selectedSupplier,
  );

  const statusChips: Array<{ id: OrderFilter; label: string }> = [
    { id: "all", label: "全部" },
    { id: "profit", label: "盈利" },
    { id: "low_margin", label: "低毛利<10%" },
    { id: "loss", label: "亏损" },
    { id: "freight_loss", label: "运费倒挂" },
    { id: "pending", label: "待补成本/汇率" },
  ];

  const visibleOrders = filteredOrders.slice(0, visibleLimit);
  const visibleFlatItems = flatItems.slice(0, visibleLimit);

  return (
    <div id="boss-orders-section" className="rounded-xl border border-slate-200/90 bg-white shadow-2xs">
      {/* Header & Controls */}
      <div className="space-y-2.5 border-b border-slate-100 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Layers className="h-4 w-4 text-[#2F567E]" />
              订单与型号利润台账
            </h3>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
              命中 {filteredOrders.length} 单 · {flatItems.length} 个型号行
            </span>
            {filteredSummary.fin > 0 && (
              <span className="hidden text-[11px] text-slate-500 tabular-nums sm:inline">
                已核算合计：营收 <strong className="text-slate-800">{cnySymbol(filteredSummary.rev)}</strong> · 净利{" "}
                <strong className={profitTone(filteredSummary.prof)}>{cnySymbol(filteredSummary.prof)}</strong> (
                {percent(filteredSummary.margin)})
              </span>
            )}
          </div>

          {/* Orders vs Flat Models Switch */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("orders")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === "orders"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              按订单查看
            </button>
            <button
              type="button"
              onClick={() => setViewMode("models")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === "models"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <Package className="h-3.5 w-3.5" />
              按型号平铺
            </button>
          </div>
        </div>

        {/* Truncation Notice */}
        {ordersTruncated && (
          <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-1.5 text-[11px] text-[#2F567E]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              当前页面展示最近 {orders.length} 笔完成订单（本期共 {totalPeriodOrders} 笔）；如需查阅全部订单，请点击顶部「导出报表 → 完整 Excel / CSV」。
            </span>
          </div>
        )}

        {/* Active Cross-Filter Pills */}
        {hasCrossFilters && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">联动筛选：</span>
            {selectedKey && (
              <button
                type="button"
                onClick={() => onClearCrossFilter("key")}
                className="inline-flex items-center gap-1 rounded-md bg-[#2F567E]/10 px-2 py-0.5 font-medium text-[#2F567E]"
              >
                时段: {selectedKey} <X className="h-3 w-3" />
              </button>
            )}
            {selectedOwner && (
              <button
                type="button"
                onClick={() => onClearCrossFilter("owner")}
                className="inline-flex items-center gap-1 rounded-md bg-[#2F567E]/10 px-2 py-0.5 font-medium text-[#2F567E]"
              >
                业务员: {formatUserDisplayName(selectedOwner) || selectedOwner} <X className="h-3 w-3" />
              </button>
            )}
            {selectedCustomer && (
              <button
                type="button"
                onClick={() => onClearCrossFilter("customer")}
                className="inline-flex items-center gap-1 rounded-md bg-[#2F567E]/10 px-2 py-0.5 font-medium text-[#2F567E]"
              >
                客户: {selectedCustomer} <X className="h-3 w-3" />
              </button>
            )}
            {selectedSKU && (
              <button
                type="button"
                onClick={() => onClearCrossFilter("sku")}
                className="inline-flex items-center gap-1 rounded-md bg-[#2F567E]/10 px-2 py-0.5 font-medium text-[#2F567E]"
              >
                SKU: {selectedSKU} <X className="h-3 w-3" />
              </button>
            )}
            {selectedSupplier && (
              <button
                type="button"
                onClick={() => onClearCrossFilter("supplier")}
                className="inline-flex items-center gap-1 rounded-md bg-[#2F567E]/10 px-2 py-0.5 font-medium text-[#2F567E]"
              >
                供应商: {selectedSupplier} <X className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onClearCrossFilter("all")}
              className="text-slate-500 underline hover:text-slate-800"
            >
              全部清空
            </button>
          </div>
        )}

        {/* Search + Status Chips + Source + Sort */}
        <div className="print:hidden flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {statusChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  onStatusFilterChange(chip.id);
                  setVisibleLimit(50);
                }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  statusFilter === chip.id
                    ? "border-[#2F567E] bg-[#2F567E] text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-52 sm:flex-none">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜单号 / 客户 / 型号 / 供应商"
                className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-7 text-xs text-slate-800 outline-none transition focus:border-[#2F567E] focus:bg-white"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as OrderSourceFilter)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="all">全部来源</option>
              <option value="ordoro">Ordoro</option>
              <option value="ai_import">AI 自动导入</option>
              <option value="excel_import">表格导入</option>
              <option value="manual">手工录入</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as OrderSort)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
            >
              <option value="date">按成交时间</option>
              <option value="profit_desc">净利润从高到低</option>
              <option value="profit_asc">净利润从低到高</option>
              <option value="revenue_desc">营收从高到低</option>
              <option value="margin_desc">净利率从高到低</option>
              <option value="margin_asc">净利率从低到高</option>
            </select>
          </div>
        </div>
      </div>

      {/* MODE 1: BY ORDERS */}
      {viewMode === "orders" ? (
        filteredOrders.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">当前筛选条件下暂无订单记录</div>
        ) : (
          <>
            {/* Desktop Orders Table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 pl-4 pr-2">订单 / 日期</th>
                    <th className="px-2 py-2.5">客户 / 业务员</th>
                    <th className="px-2 py-2.5">口径 / 型号</th>
                    <th className="px-2 py-2.5 text-right">原币营收</th>
                    <th className="px-2 py-2.5 text-right">营收(CNY)</th>
                    <th className="px-2 py-2.5 text-right">总成本(CNY)</th>
                    <th className="px-2 py-2.5 text-right">运费毛利</th>
                    <th className="px-2 py-2.5 text-right">净利润(CNY)</th>
                    <th className="px-2 py-2.5 text-right">净利率</th>
                    <th className="py-2.5 pl-2 pr-4 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleOrders.map((ord) => {
                    const isExp = expandedOrderIds.has(ord.id);
                    return (
                      <Fragment key={ord.id}>
                        <tr
                          onClick={() => toggleExpand(ord.id)}
                          className={`cursor-pointer transition ${
                            isExp ? "bg-[#2F567E]/[0.04]" : "hover:bg-slate-50/80"
                          }`}
                        >
                          <td className="py-2.5 pl-4 pr-2">
                            <div className="flex items-center gap-1.5">
                              {isExp ? (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              )}
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-slate-900 tabular-nums">
                                    {ord.order_no}
                                  </span>
                                  <OrderSourceBadge source={ord.source} note={ord.ai_import_note} />
                                </div>
                                <p className="text-[10px] text-slate-400 tabular-nums">
                                  {formatDate(ord.deal_date || ord.completed_at)}
                                  {ord.ordoro_order_number ? ` · #${ord.ordoro_order_number}` : ""}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2.5">
                            <p className="max-w-[160px] truncate font-medium text-slate-800">
                              {ord.customer_name || "未命名客户"}
                            </p>
                            <p className="text-[10px] text-slate-400">{formatUserDisplayName(ord.owner_name) || "未分配"}</p>
                          </td>
                          <td className="px-2 py-2.5">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                ord.pricing_mode === "ordoro_bundled"
                                  ? "bg-indigo-50 text-indigo-700"
                                  : "bg-slate-100 text-slate-600"
                              }`}
                            >
                              {pricingModeLabel(ord.pricing_mode)}
                            </span>
                            <p className="mt-0.5 max-w-[180px] truncate text-[10px] text-slate-500">
                              {(ord.items || [])
                                .slice(0, 2)
                                .map((it) => `${it.sku || it.product_name}×${it.quantity}`)
                                .join(", ") || "无型号"}
                              {(ord.items || []).length > 2 ? ` 等${ord.items!.length}款` : ""}
                            </p>
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                            <div>{money(ord.currency, ord.revenue)}</div>
                            {ord.exchange_rate_cny && ord.exchange_rate_cny > 0 ? (
                              <div className="text-[10px] text-slate-400">
                                汇率 {ord.exchange_rate_cny.toFixed(4)}
                              </div>
                            ) : (
                              <div className="text-[10px] font-medium text-amber-600">缺汇率</div>
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-right font-medium tabular-nums text-slate-900">
                            {ord.cny_complete ? cnySymbol(ord.revenue_cny) : "-"}
                          </td>
                          <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                            {ord.finalized ? cnySymbol(ord.total_cost_cny) : "待补"}
                          </td>
                          <td
                            className={`px-2 py-2.5 text-right tabular-nums ${
                              ord.finalized ? profitTone(ord.freight_profit_cny) : "text-slate-400"
                            }`}
                          >
                            {ord.finalized ? cnySymbol(ord.freight_profit_cny) : "-"}
                          </td>
                          <td
                            className={`px-2 py-2.5 text-right font-bold tabular-nums ${
                              ord.finalized ? profitTone(ord.profit_amount_cny) : "text-amber-600"
                            }`}
                          >
                            {ord.finalized ? cnySymbol(ord.profit_amount_cny) : "待核算"}
                          </td>
                          <td
                            className={`px-2 py-2.5 text-right font-semibold tabular-nums ${marginTone(
                              ord.profit_margin,
                              ord.finalized,
                            )}`}
                          >
                            {ord.finalized ? percent(ord.profit_margin) : "-"}
                          </td>
                          <td className="py-2.5 pl-2 pr-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenOrder(ord.id);
                              }}
                              className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#2F567E] hover:border-[#2F567E]/40 hover:bg-sky-50/50"
                            >
                              详情
                              <ExternalLink className="h-3 w-3" />
                            </button>
                          </td>
                        </tr>

                        {/* Expanded Full Order Cost Decomposition + SKU Lines */}
                        {isExp && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={10} className="px-5 py-3.5">
                              <div className="space-y-3">
                                {/* Financial Equation Breakdown Strip */}
                                <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4 xl:grid-cols-6">
                                  <div className="rounded-lg border border-slate-200 bg-white p-2 tabular-nums">
                                    <span className="text-slate-400">货款 + 客户运费 + 手续费</span>
                                    <p className="mt-0.5 font-semibold text-slate-800">
                                      {money(ord.currency, ord.goods_revenue)} /{" "}
                                      {money(ord.currency, ord.freight_revenue)} /{" "}
                                      {money(ord.currency, ord.fee_revenue || 0)}
                                    </p>
                                  </div>
                                  <div className="rounded-lg border border-slate-200 bg-white p-2 tabular-nums">
                                    <span className="text-slate-400">采购成本 (CNY)</span>
                                    <p className="mt-0.5 font-semibold text-slate-800">
                                      {cnySymbol(ord.product_cost_cny || 0)}
                                    </p>
                                  </div>
                                  <div className="rounded-lg border border-slate-200 bg-white p-2 tabular-nums">
                                    <span className="text-slate-400">货代实际运费 (CNY)</span>
                                    <p className="mt-0.5 font-semibold text-slate-800">
                                      {cnySymbol(ord.freight_cost_cny || 0)}
                                    </p>
                                  </div>
                                  <div className="rounded-lg border border-slate-200 bg-white p-2 tabular-nums">
                                    <span className="text-slate-400">附加成本 (CNY)</span>
                                    <p className="mt-0.5 font-semibold text-slate-800">
                                      {cnySymbol(ord.additional_cost_cny || 0)}
                                    </p>
                                  </div>
                                  <div className="rounded-lg border border-slate-200 bg-white p-2 tabular-nums">
                                    <span className="text-slate-400">挂账抵扣 / 应收现款</span>
                                    <p className="mt-0.5 font-semibold text-slate-800">
                                      {money(ord.currency, ord.credit_applied || 0)} /{" "}
                                      {money(ord.currency, ord.cash_due ?? ord.revenue)}
                                    </p>
                                  </div>
                                  <div className="rounded-lg border border-slate-200 bg-white p-2 tabular-nums">
                                    <span className="text-slate-400">缺货退款 / 转挂账</span>
                                    <p className="mt-0.5 font-semibold text-slate-800">
                                      {money(ord.currency, ord.shortage_refunded || 0)} /{" "}
                                      {money(ord.currency, ord.shortage_credited || 0)}
                                    </p>
                                  </div>
                                </div>

                                {/* Warnings */}
                                {ord.warnings && ord.warnings.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-[11px] text-amber-800">
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                                    {ord.warnings.join("；")}
                                  </div>
                                )}

                                {/* SKU Lines Table */}
                                {ord.items && ord.items.length > 0 && (
                                  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                                    <table className="w-full text-left text-[11px]">
                                      <thead>
                                        <tr className="border-b border-slate-100 bg-slate-50 text-slate-500">
                                          <th className="px-3 py-1.5">型号 (SKU) / 品名</th>
                                          <th className="px-2 py-1.5">供应商</th>
                                          <th className="px-2 py-1.5 text-right">数量</th>
                                          <th className="px-2 py-1.5 text-right">采购单价</th>
                                          <th className="px-2 py-1.5 text-right">行营收(CNY)</th>
                                          <th className="px-2 py-1.5 text-right">行成本(CNY)</th>
                                          <th className="px-2 py-1.5 text-right">行毛利(CNY)</th>
                                          <th className="px-3 py-1.5 text-right">毛利率</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-100">
                                        {ord.items.map((it) => (
                                          <tr key={`${ord.id}-${it.order_item_id || it.line_no}`}>
                                            <td className="px-3 py-1.5">
                                              <span className="font-mono font-semibold text-slate-800">
                                                {it.sku || "-"}
                                              </span>
                                              {it.product_name && it.product_name !== it.sku && (
                                                <span className="ml-1.5 text-slate-500">{it.product_name}</span>
                                              )}
                                            </td>
                                            <td className="px-2 py-1.5 text-slate-600">{it.supplier_name || "-"}</td>
                                            <td className="px-2 py-1.5 text-right tabular-nums text-slate-700">
                                              {formatQty(it.quantity, it.unit)}
                                            </td>
                                            <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">
                                              {it.purchase_unit_price > 0
                                                ? `${it.purchase_currency || "CNY"} ${it.purchase_unit_price}`
                                                : "待补"}
                                            </td>
                                            <td className="px-2 py-1.5 text-right tabular-nums text-slate-800">
                                              {cnySymbol(it.revenue_cny)}
                                              {it.revenue_allocated && (
                                                <span
                                                  className="ml-1 rounded bg-indigo-50 px-1 py-0.5 text-[9px] text-indigo-700"
                                                  title="Ordoro总价模式未拆单价，按有效数量分摊"
                                                >
                                                  分摊
                                                </span>
                                              )}
                                            </td>
                                            <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">
                                              {cnySymbol(it.purchase_cost_cny)}
                                            </td>
                                            <td
                                              className={`px-2 py-1.5 text-right font-semibold tabular-nums ${profitTone(
                                                it.profit_cny,
                                              )}`}
                                            >
                                              {cnySymbol(it.profit_cny)}
                                            </td>
                                            <td
                                              className={`px-3 py-1.5 text-right tabular-nums ${marginTone(
                                                it.profit_margin,
                                                it.cost_complete,
                                              )}`}
                                            >
                                              {it.revenue_cny > 0 ? percent(it.profit_margin) : "-"}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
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

            {/* Mobile Orders Cards (< lg) */}
            <div className="divide-y divide-slate-100 lg:hidden">
              {visibleOrders.map((ord) => {
                const isExp = expandedOrderIds.has(ord.id);
                return (
                  <div key={ord.id} className="p-3.5">
                    <div
                      onClick={() => toggleExpand(ord.id)}
                      className="flex cursor-pointer items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900 tabular-nums">{ord.order_no}</span>
                          <OrderSourceBadge source={ord.source} />
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                            {pricingModeLabel(ord.pricing_mode)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-600">
                          {ord.customer_name} · {formatUserDisplayName(ord.owner_name) || "未分配"} · {formatDate(ord.deal_date || ord.completed_at)}
                        </p>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p
                          className={`text-sm font-bold ${
                            ord.finalized ? profitTone(ord.profit_amount_cny) : "text-amber-600"
                          }`}
                        >
                          {ord.finalized ? cnySymbol(ord.profit_amount_cny) : "待核算"}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {ord.finalized ? percent(ord.profit_margin) : "缺成本/汇率"}
                        </p>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                      <span>营收 {ord.cny_complete ? cnySymbol(ord.revenue_cny) : money(ord.currency, ord.revenue)}</span>
                      <span>成本 {ord.finalized ? cnySymbol(ord.total_cost_cny) : "待补"}</span>
                      <button
                        type="button"
                        onClick={() => onOpenOrder(ord.id)}
                        className="font-medium text-[#2F567E]"
                      >
                        打开详情 →
                      </button>
                    </div>

                    {isExp && (
                      <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px]">
                        <div className="grid grid-cols-2 gap-1 text-slate-600 tabular-nums">
                          <div>采购 {cnySymbol(ord.product_cost_cny || 0)}</div>
                          <div>运费 {cnySymbol(ord.freight_cost_cny || 0)}</div>
                          <div>附加 {cnySymbol(ord.additional_cost_cny || 0)}</div>
                          <div>运费净利 {cnySymbol(ord.freight_profit_cny)}</div>
                        </div>
                        {(ord.items || []).map((it) => (
                          <div
                            key={`${ord.id}-m-${it.order_item_id || it.line_no}`}
                            className="flex items-center justify-between rounded bg-white px-2 py-1.5"
                          >
                            <div className="min-w-0 pr-2">
                              <p className="truncate font-mono font-semibold text-slate-800">
                                {it.sku || it.product_name} × {formatQty(it.quantity)}
                              </p>
                              <p className="truncate text-[10px] text-slate-400">
                                {it.supplier_name || "无供应商"} · 成本 {cnySymbol(it.purchase_cost_cny)}
                              </p>
                            </div>
                            <span className={`shrink-0 font-bold tabular-nums ${profitTone(it.profit_cny)}`}>
                              {cnySymbol(it.profit_cny)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {filteredOrders.length > visibleLimit && (
              <div className="border-t border-slate-100 p-3 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + 50)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  加载更多（已显示 {visibleOrders.length} / {filteredOrders.length} 单）
                </button>
              </div>
            )}
          </>
        )
      ) : /* MODE 2: FLAT SKU ITEMS */
      flatItems.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-400">当前筛选条件下暂无型号明细</div>
      ) : (
        <>
          {/* Desktop Flat SKU Table */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 pl-4 pr-2">型号 (SKU) / 品名</th>
                  <th className="px-2 py-2.5">订单 / 日期</th>
                  <th className="px-2 py-2.5">客户 / 业务员</th>
                  <th className="px-2 py-2.5">供应商</th>
                  <th className="px-2 py-2.5 text-right">数量</th>
                  <th className="px-2 py-2.5 text-right">行营收(CNY)</th>
                  <th className="px-2 py-2.5 text-right">行成本(CNY)</th>
                  <th className="px-2 py-2.5 text-right">行毛利(CNY)</th>
                  <th className="py-2.5 pl-2 pr-4 text-right">毛利率</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleFlatItems.map(({ order, item }) => (
                  <tr
                    key={`${order.id}-${item.order_item_id || item.line_no}`}
                    onClick={() => onOpenOrder(order.id)}
                    className="cursor-pointer hover:bg-slate-50/80"
                  >
                    <td className="py-2.5 pl-4 pr-2">
                      <span className="font-mono font-semibold text-slate-900">{item.sku || "-"}</span>
                      {item.product_name && item.product_name !== item.sku && (
                        <p className="max-w-[200px] truncate text-[10px] text-slate-400">{item.product_name}</p>
                      )}
                    </td>
                    <td className="px-2 py-2.5 tabular-nums">
                      <span className="font-medium text-[#2F567E]">{order.order_no}</span>
                      <p className="text-[10px] text-slate-400">
                        {formatDate(order.deal_date || order.completed_at)} · {sourceLabel(order.source)}
                      </p>
                    </td>
                    <td className="px-2 py-2.5">
                      <p className="max-w-[140px] truncate text-slate-800">{order.customer_name}</p>
                      <p className="text-[10px] text-slate-400">{formatUserDisplayName(order.owner_name) || "未分配"}</p>
                    </td>
                    <td className="px-2 py-2.5 text-slate-600">{item.supplier_name || "-"}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                      {formatQty(item.quantity, item.unit)}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-800">
                      {cnySymbol(item.revenue_cny)}
                      {item.revenue_allocated && (
                        <span className="ml-1 rounded bg-indigo-50 px-1 py-0.5 text-[9px] text-indigo-700">
                          分摊
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-slate-600">
                      {cnySymbol(item.purchase_cost_cny)}
                    </td>
                    <td className={`px-2 py-2.5 text-right font-bold tabular-nums ${profitTone(item.profit_cny)}`}>
                      {cnySymbol(item.profit_cny)}
                    </td>
                    <td
                      className={`py-2.5 pl-2 pr-4 text-right font-semibold tabular-nums ${marginTone(
                        item.profit_margin,
                        item.cost_complete,
                      )}`}
                    >
                      {item.revenue_cny > 0 ? percent(item.profit_margin) : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Flat SKU Cards (< lg) */}
          <div className="divide-y divide-slate-100 lg:hidden">
            {visibleFlatItems.map(({ order, item }) => (
              <div
                key={`m-${order.id}-${item.order_item_id || item.line_no}`}
                onClick={() => onOpenOrder(order.id)}
                className="cursor-pointer space-y-1 p-3.5 text-xs active:bg-slate-50"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-mono font-semibold text-slate-900">
                      {item.sku || item.product_name}
                      <span className="ml-1.5 font-sans text-[11px] font-normal text-slate-500">
                        × {formatQty(item.quantity, item.unit)}
                      </span>
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      {order.order_no} · {order.customer_name} · {formatUserDisplayName(order.owner_name) || "未分配"}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p className={`font-bold ${profitTone(item.profit_cny)}`}>{cnySymbol(item.profit_cny)}</p>
                    <p className="text-[10px] text-slate-500">
                      {item.revenue_cny > 0 ? percent(item.profit_margin) : "-"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                  <span>
                    营收 {cnySymbol(item.revenue_cny)}
                    {item.revenue_allocated ? " (分摊)" : ""}
                  </span>
                  <span>成本 {cnySymbol(item.purchase_cost_cny)}</span>
                  <span className="truncate max-w-[100px]">{item.supplier_name || "—"}</span>
                </div>
              </div>
            ))}
          </div>

          {flatItems.length > visibleLimit && (
            <div className="border-t border-slate-100 p-3 text-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 50)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                加载更多型号（已显示 {visibleFlatItems.length} / {flatItems.length} 行）
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
