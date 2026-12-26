"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowRightCircle,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  DollarSign,
  ImageOff,
  Loader2,
  MessageSquarePlus,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import {
  FOLLOWUP_STATUS_META,
  getFollowupUrgency,
} from "@/components/trade/TradeQuoteFollowupPanel";
import { cleanDisplayText, getDistinctCompanyName } from "@/lib/trade/customerDisplay";
import { formatSalespersonOptionLabel } from "@/lib/trade/procurementHelpers";
import { formatUserDisplayName } from "@/lib/formatUserName";
import type { TradeAccessProfile, TradeOrder, TradeSalespersonOption } from "@/types";

type QuoteSubFilter = "all" | "pending_sourcing" | "quoting" | "due_followup" | "lost";

const STAGE_BADGE: Record<string, { label: string; cls: string }> = {
  inquiry: { label: "客户询价", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  supplier_quote: { label: "待采购录价", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  quotation: { label: "对客报价/跟进", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  cancelled: { label: "已丢单/取消", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

function formatDateShort(raw?: string) {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "-";
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function collectQuotePhotos(order: TradeOrder) {
  const photos: Array<{ id: number; url: string; thumb: string; sku: string }> = [];
  const seen = new Set<number>();
  for (const it of order.items || []) {
    for (const img of it.images || []) {
      if (seen.has(img.attachment_id)) continue;
      seen.add(img.attachment_id);
      photos.push({
        id: img.attachment_id,
        url: img.url || img.thumbnail_url,
        thumb: img.thumbnail_url || img.url,
        sku: it.sku || it.product_name || "",
      });
    }
  }
  return photos;
}

interface TradeQuotesWorkspaceProps {
  quotes: TradeOrder[];
  loading: boolean;
  search: string;
  onSearchChange: (val: string) => void;
  tradeAccess: TradeAccessProfile | null;
  salespersons?: TradeSalespersonOption[];
  currentUserID?: number;
  readOnly?: boolean;
  onCreateQuote: () => void;
  onCreateProcurementQuote?: () => void;
  onAssignOwner?: (order: TradeOrder, nextOwnerID: number) => Promise<void> | void;
  onOpenDetail: (order: TradeOrder) => void;
  onOpenSupplierQuote: (order: TradeOrder) => void;
  onOpenFollowup: (order: TradeOrder) => void;
  onOpenConvert: (order: TradeOrder) => void;
}

export function TradeQuotesWorkspace({
  quotes,
  loading,
  search,
  onSearchChange,
  tradeAccess,
  salespersons = [],
  currentUserID,
  readOnly = false,
  onCreateQuote,
  onCreateProcurementQuote,
  onAssignOwner,
  onOpenDetail,
  onOpenSupplierQuote,
  onOpenFollowup,
  onOpenConvert,
}: TradeQuotesWorkspaceProps) {
  const [subFilter, setSubFilter] = useState<QuoteSubFilter>("all");
  const [expandedIDs, setExpandedIDs] = useState<Set<number>>(new Set());
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [workflowOpenMobile, setWorkflowOpenMobile] = useState(false);
  const [assigningOwnerOrderID, setAssigningOwnerOrderID] = useState<number | null>(null);

  useEffect(() => {
    if (!zoomPhoto) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setZoomPhoto(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomPhoto]);

  const stats = useMemo(() => {
    let active = 0;
    let pendingSourcing = 0;
    let quoting = 0;
    let dueFollowup = 0;
    let lost = 0;
    for (const q of quotes) {
      if (q.stage === "cancelled") {
        lost += 1;
        continue;
      }
      active += 1;
      if (q.stage === "inquiry" || q.stage === "supplier_quote") pendingSourcing += 1;
      if (q.stage === "quotation") quoting += 1;
      const urgency = getFollowupUrgency(q);
      if (urgency.level === "overdue" || urgency.level === "today") dueFollowup += 1;
    }
    return { active, pendingSourcing, quoting, dueFollowup, lost };
  }, [quotes]);

  const filtered = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return quotes.filter((q) => {
      if (subFilter === "pending_sourcing" && q.stage !== "inquiry" && q.stage !== "supplier_quote") {
        return false;
      }
      if (subFilter === "quoting" && q.stage !== "quotation") return false;
      if (subFilter === "lost" && q.stage !== "cancelled") return false;
      if (subFilter === "all" && q.stage === "cancelled" && !kw) return false;
      if (subFilter === "due_followup") {
        const u = getFollowupUrgency(q);
        if (u.level !== "overdue" && u.level !== "today") return false;
      }
      if (!kw) return true;
      const hay = [
        q.order_no,
        q.title,
        q.customer_name,
        q.customer_company,
        q.owner_name,
        q.sku_preview,
        q.last_followup_note,
        ...(q.items || []).flatMap((i) => [i.sku, i.product_name, i.specification]),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(kw);
    });
  }, [quotes, subFilter, search]);

  const toggleExpand = (id: number) => {
    setExpandedIDs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const quoteMetaById = useMemo(() => {
    const map = new Map<
      number,
      {
        photos: Array<{ id: number; url: string; thumb: string; sku: string }>;
        urgency: ReturnType<typeof getFollowupUrgency>;
      }
    >();
    for (const q of filtered) {
      map.set(q.id, {
        photos: collectQuotePhotos(q),
        urgency: getFollowupUrgency(q),
      });
    }
    return map;
  }, [filtered]);

  const canCreate = !readOnly && Boolean(tradeAccess?.can_create_orders);
  const canCreateProcurementQuote =
    !readOnly &&
    Boolean(onCreateProcurementQuote) &&
    Boolean(
      tradeAccess?.can_view_supplier_pricing ||
        tradeAccess?.is_admin ||
        tradeAccess?.is_manager,
    );
  const canAssignQuoteOwner =
    !readOnly &&
    Boolean(onAssignOwner) &&
    salespersons.length > 0 &&
    Boolean(
      tradeAccess?.is_admin ||
        tradeAccess?.is_manager ||
        tradeAccess?.can_view_supplier_pricing,
    );
  const canViewAnyCustomer = useMemo(
    () =>
      Boolean(
        tradeAccess?.can_view_customers ||
          tradeAccess?.is_admin ||
          tradeAccess?.is_manager ||
          quotes.some((q) => q.access?.can_view_customer),
      ),
    [tradeAccess, quotes],
  );

  const handleAssignOwner = async (quoteOrder: TradeOrder, nextOwnerID: number) => {
    if (!onAssignOwner || !nextOwnerID || nextOwnerID === quoteOrder.owner_id) return;
    setAssigningOwnerOrderID(quoteOrder.id);
    try {
      await onAssignOwner(quoteOrder, nextOwnerID);
    } finally {
      setAssigningOwnerOrderID(null);
    }
  };

  return (
    <div className="space-y-3">
      {/* Concise 3-step workflow bar (compact 1-row on desktop, collapsible on mobile) */}
      <div className="rounded-xl border border-[#2F567E]/20 bg-gradient-to-r from-[#2F567E]/[0.05] via-white to-amber-50/50 px-3 py-2">
        <div className="flex items-center justify-between gap-2 md:hidden">
          <span className="text-xs font-semibold text-[#2F567E]">
            询价 → 采购核价 → 业务员调用报价（下单自动转合作中）
          </span>
          <button
            type="button"
            onClick={() => setWorkflowOpenMobile((v) => !v)}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600"
          >
            {workflowOpenMobile ? "收起" : "说明"}
            <ChevronDown
              className={`h-3 w-3 transition-transform ${workflowOpenMobile ? "rotate-180" : ""}`}
            />
          </button>
        </div>
        <div
          className={`${workflowOpenMobile ? "mt-2 flex" : "hidden"} flex-col gap-1.5 text-xs md:flex md:flex-row md:flex-wrap md:items-center md:gap-2`}
        >
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 font-medium text-slate-700 ring-1 ring-slate-200/80">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-slate-800 text-[10px] font-bold text-white">
              1
            </span>
            业务员询价（新客户存于「未成交客户」）
          </span>
          <ArrowRight className="hidden h-3.5 w-3.5 text-slate-400 md:inline" />
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50/90 px-2.5 py-1 font-medium text-amber-900 ring-1 ring-amber-200/80">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-amber-600 text-[10px] font-bold text-white">
              2
            </span>
            采购核价（填成本 / 网站 / 淘宝链接 / 重量 / 对外价，选归属业务员）
          </span>
          <ArrowRight className="hidden h-3.5 w-3.5 text-slate-400 md:inline" />
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50/90 px-2.5 py-1 font-medium text-emerald-900 ring-1 ring-emerald-200/80">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white">
              3
            </span>
            业务员调用报价（不含成本）→ 下单自动转入「合作中」
          </span>
        </div>
      </div>
      {/* KPI / Pipeline filter bar */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {(
          [
            {
              key: "all" as const,
              label: "进行中报价",
              count: stats.active,
              tone: "text-[#2F567E]",
              activeCls: "border-[#2F567E] bg-[#2F567E]/5 ring-1 ring-[#2F567E]/25",
            },
            {
              key: "pending_sourcing" as const,
              label: "待采购录价",
              count: stats.pendingSourcing,
              tone: "text-amber-700",
              activeCls: "border-amber-400 bg-amber-50/70 ring-1 ring-amber-300",
            },
            {
              key: "quoting" as const,
              label: "对客报价 / 议价",
              count: stats.quoting,
              tone: "text-sky-700",
              activeCls: "border-sky-400 bg-sky-50/70 ring-1 ring-sky-300",
            },
            {
              key: "due_followup" as const,
              label: "今日/逾期跟进",
              count: stats.dueFollowup,
              tone: stats.dueFollowup > 0 ? "text-rose-600" : "text-slate-600",
              activeCls: "border-rose-400 bg-rose-50/70 ring-1 ring-rose-300",
            },
            {
              key: "lost" as const,
              label: "未成交 / 丢单",
              count: stats.lost,
              tone: "text-slate-500",
              activeCls: "border-slate-400 bg-slate-100/80 ring-1 ring-slate-300",
            },
          ]
        ).map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setSubFilter(card.key)}
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
              subFilter === card.key
                ? card.activeCls
                : "border-slate-200 bg-white hover:border-slate-300"
            }`}
          >
            <div>
              <div className="text-xs font-medium text-slate-500">{card.label}</div>
              <div className={`mt-0.5 text-xl font-bold tabular-nums ${card.tone}`}>
                {card.count}
              </div>
            </div>
            {card.key === "due_followup" && stats.dueFollowup > 0 && (
              <AlertTriangle className="h-4 w-4 text-rose-500" />
            )}
          </button>
        ))}
      </div>

      {/* Search + quick toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 text-sm focus-within:border-[#2F567E] focus-within:bg-white">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜索报价单号、型号 SKU、客户名、跟进备注..."
            className="min-w-0 flex-1 bg-transparent text-slate-800 outline-none placeholder:text-slate-400"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </label>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>共 {filtered.length} 条报价</span>
          {canCreateProcurementQuote && (
            <button
              type="button"
              onClick={onCreateProcurementQuote}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 shadow-2xs hover:bg-amber-100"
            >
              <Plus className="h-3.5 w-3.5" />
              新增采购核价
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={onCreateQuote}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建客户报价
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex h-52 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          正在加载客户报价...
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-14 text-center">
          <ClipboardList className="h-9 w-9 text-slate-300" />
          <div className="text-sm font-medium text-slate-600">
            {search.trim() ? "没有找到匹配的客户报价" : "当前分类暂无客户报价"}
          </div>
          <p className="max-w-md text-xs text-slate-400">
            客户询价与成交订单已完全分离：先在这里建报价单、上传客户发来的产品图、让采购录入并随时修改采购价，报价后登记客户跟进，付款后一键转入「成交订单」。
          </p>
          {canCreate && (
            <button
              type="button"
              onClick={onCreateQuote}
              className="mt-1 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建第一张客户报价
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] border-collapse text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500 shadow-[0_1px_0_#e2e8f0]">
                  <tr>
                    <th className="w-10 px-2.5 py-2.5" />
                    <th className="min-w-[200px] px-3 py-2.5">报价单 / 产品图</th>
                    <th className="min-w-[155px] px-3 py-2.5">
                      {canViewAnyCustomer ? "客户 / 询价业务员" : "询价业务员"}
                    </th>
                    <th className="min-w-[200px] px-3 py-2.5">询价型号</th>
                    <th className="w-36 px-3 py-2.5">报价进度</th>
                    {canViewAnyCustomer && <th className="min-w-[200px] px-3 py-2.5">业务员跟进 / 下次提醒</th>}
                    <th className="w-72 px-3 py-2.5 text-right">快捷操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((q) => {
                    const expanded = expandedIDs.has(q.id);
                    const meta = quoteMetaById.get(q.id);
                    const photos = meta?.photos || [];
                    const stageMeta = STAGE_BADGE[q.stage] || STAGE_BADGE.inquiry;
                    const urgency = meta?.urgency || getFollowupUrgency(q);
                    const fMeta =
                      q.followup_status && FOLLOWUP_STATUS_META[q.followup_status]
                        ? FOLLOWUP_STATUS_META[q.followup_status]
                        : null;
                    const isActiveQuote = q.stage !== "cancelled";
                    const rowCanViewCustomer = Boolean(q.access?.can_view_customer);
                    const rowCanViewSupplierPricing = Boolean(q.access?.can_view_supplier_pricing);
                    const canEditSupplier = !readOnly && Boolean(q.access?.can_edit_supplier_quotes);
                    const canManageFollowup = !readOnly && Boolean(q.access?.can_manage_followups);
                    const canConvert =
                      !readOnly &&
                      isActiveQuote &&
                      Boolean(
                        tradeAccess?.is_admin ||
                          tradeAccess?.is_manager ||
                          (currentUserID && q.owner_id === currentUserID && q.access?.can_view_customer_pricing),
                      );
                    const pricedItemCount = (q.items || []).filter((i) => (i.purchase_price || 0) > 0).length;
                    const totalItems = (q.items || []).length;

                    return (
                      <tr key={q.id} className="group border-t border-slate-100 align-top hover:bg-slate-50/70">
                        <td className="px-2.5 py-3">
                          <button
                            type="button"
                            onClick={() => toggleExpand(q.id)}
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                            title="展开型号与图片明细"
                          >
                            {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-start gap-2.5">
                            {photos.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => setZoomPhoto(photos[0].url)}
                                className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                                title="点击放大客户参考图"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={photos[0].thumb}
                                  alt={q.order_no}
                                  className="h-full w-full object-cover"
                                />
                                {photos.length > 1 && (
                                  <span className="absolute bottom-0 right-0 rounded-tl bg-slate-900/75 px-1 text-[9px] font-semibold text-white">
                                    {photos.length}图
                                  </span>
                                )}
                              </button>
                            ) : (
                              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-100 bg-slate-50 text-slate-300">
                                <ImageOff className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => onOpenDetail(q)}
                                className="font-mono text-xs font-bold text-[#2F567E] hover:underline"
                              >
                                {q.order_no}
                              </button>
                              <div className="mt-0.5 max-w-[200px] truncate text-xs font-medium text-slate-800" title={q.title}>
                                {q.title}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400">
                                询价 {formatDateShort(q.inquiry_date || q.created_at)}
                                {q.total_amount > 0 && q.access?.can_view_customer_pricing && (
                                  <span className="ml-2 font-semibold tabular-nums text-slate-700">
                                    {q.currency} {q.total_amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          {canViewAnyCustomer && (
                            rowCanViewCustomer ? (() => {
                              const primaryName = cleanDisplayText(q.customer_name);
                              const secondaryCompany = getDistinctCompanyName(primaryName, q.customer_company);
                              return (
                                <div className="mb-1">
                                  <div className="text-xs font-semibold text-slate-800">{primaryName}</div>
                                  {secondaryCompany && (
                                    <div className="max-w-[150px] truncate text-[11px] text-slate-400">{secondaryCompany}</div>
                                  )}
                                </div>
                              );
                            })() : (
                              <div className="mb-1 text-xs text-slate-400">受限客户</div>
                            )
                          )}
                          <div className="flex items-center gap-1 text-[11px] text-slate-600">
                            <UserCheck className="h-3 w-3 shrink-0 text-[#2F567E]" />
                            {canAssignQuoteOwner && isActiveQuote ? (
                              <div className="flex items-center gap-1">
                                <select
                                  aria-label={`修改 ${q.order_no} 询价业务员`}
                                  value={q.owner_id || 0}
                                  disabled={assigningOwnerOrderID === q.id}
                                  onChange={(e) => void handleAssignOwner(q, Number(e.target.value))}
                                  className="h-6 max-w-[125px] rounded border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-800 outline-none focus:border-[#2F567E] disabled:opacity-50"
                                >
                                  {q.owner_id > 0 &&
                                    !salespersons.some((sp) => sp.id === q.owner_id) && (
                                      <option value={q.owner_id}>
                                        {formatUserDisplayName(q.owner_name) || `用户 #${q.owner_id}`}
                                      </option>
                                    )}
                                  {salespersons.map((sp) => (
                                    <option key={sp.id} value={sp.id}>
                                      {formatSalespersonOptionLabel(sp, currentUserID)}
                                    </option>
                                  ))}
                                </select>
                                {assigningOwnerOrderID === q.id && (
                                  <Loader2 className="h-3 w-3 animate-spin text-[#2F567E]" />
                                )}
                              </div>
                            ) : (
                              <span className="rounded bg-[#2F567E]/8 px-1.5 py-0.5 font-semibold text-[#2F567E]">
                                询价：{formatUserDisplayName(q.owner_name) || "未分配"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            {(q.items || []).slice(0, expanded ? 50 : 3).map((item) => (
                              <span
                                key={item.id}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-700"
                              >
                                <span className="font-medium">{item.sku || item.product_name}</span>
                                <span className="text-[11px] text-slate-400">×{item.quantity}</span>
                                {rowCanViewSupplierPricing && (item.purchase_price || 0) > 0 && (
                                  <span className="rounded bg-emerald-50 px-1 text-[10px] font-semibold text-emerald-700 tabular-nums">
                                    {item.purchase_currency || "CNY"} {item.purchase_price}
                                  </span>
                                )}
                              </span>
                            ))}
                            {!expanded && totalItems > 3 && (
                              <button
                                type="button"
                                onClick={() => toggleExpand(q.id)}
                                className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-200"
                              >
                                +{totalItems - 3} 个型号
                              </button>
                            )}
                          </div>
                          {expanded && photos.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {photos.map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => setZoomPhoto(p.url)}
                                  className="h-12 w-12 overflow-hidden rounded-md border border-slate-200 bg-white"
                                  title={p.sku}
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={p.thumb} alt={p.sku} className="h-full w-full object-cover" />
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${stageMeta.cls}`}>
                            {stageMeta.label}
                          </span>
                          <div className="mt-1 space-y-0.5 text-[11px] text-slate-500">
                            {rowCanViewSupplierPricing && (
                              <div>
                                采购报价：
                                <strong className={pricedItemCount > 0 ? "text-emerald-700" : "text-amber-700"}>
                                  {q.supplier_quote_count || 0} 条 ({pricedItemCount}/{totalItems})
                                </strong>
                              </div>
                            )}
                            {q.access?.can_view_customer_pricing && (
                              <div>
                                对客轮次：<strong>{q.customer_quote_count || 0} 轮</strong>
                              </div>
                            )}
                          </div>
                        </td>
                        {canViewAnyCustomer && (
                          <td className="px-3 py-3">
                            <div className="flex flex-wrap items-center gap-1">
                              {fMeta ? (
                                <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${fMeta.badge}`}>
                                  {fMeta.label}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">尚未记录跟进</span>
                              )}
                              {urgency.level === "overdue" && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  {urgency.label}
                                </span>
                              )}
                              {urgency.level === "today" && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                  <CalendarClock className="h-2.5 w-2.5" />
                                  {urgency.label}
                                </span>
                              )}
                              {(urgency.level === "soon" || urgency.level === "scheduled") && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                  {urgency.label}
                                </span>
                              )}
                            </div>
                            {q.last_followup_note && (
                              <p
                                className="mt-1 line-clamp-2 max-w-[240px] text-xs text-slate-600"
                                title={q.last_followup_note}
                              >
                                {q.last_followup_note}
                              </p>
                            )}
                            {q.stage === "cancelled" && q.lost_reason && (
                              <p className="mt-1 text-xs text-rose-600">丢单原因：{q.lost_reason}</p>
                            )}
                          </td>
                        )}
                        <td className="px-3 py-3 text-right">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {canEditSupplier && isActiveQuote && (
                              <button
                                type="button"
                                onClick={() => onOpenSupplierQuote(q)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                                title="采购填写供应商报价成本、网站名称、淘宝链接、重量与对外可调用报价"
                              >
                                <DollarSign className="h-3 w-3" />
                                填写采购核价（成本/网站/淘宝链接/重量）
                              </button>
                            )}
                            {!canEditSupplier && isActiveQuote && (
                              <button
                                type="button"
                                onClick={() => onOpenDetail(q)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-[#2F567E]/30 bg-[#2F567E]/8 px-2 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E]/15"
                              >
                                <Sparkles className="h-3 w-3" />
                                调用核价 / 报客户
                              </button>
                            )}
                            {canManageFollowup && isActiveQuote && (
                              <button
                                type="button"
                                onClick={() => onOpenFollowup(q)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                              >
                                <MessageSquarePlus className="h-3 w-3" />
                                跟进
                              </button>
                            )}
                            {canConvert && (
                              <button
                                type="button"
                                onClick={() => onOpenConvert(q)}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2 text-xs font-semibold text-white hover:bg-emerald-700"
                                title="客户已付款，直接转为正式成交订单"
                              >
                                <ArrowRightCircle className="h-3 w-3" />
                                转订单
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenDetail(q)}
                              className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              详情
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Cards */}
          <div className="space-y-2.5 lg:hidden">
            {filtered.map((q) => {
              const meta = quoteMetaById.get(q.id);
              const photos = meta?.photos || [];
              const stageMeta = STAGE_BADGE[q.stage] || STAGE_BADGE.inquiry;
              const urgency = meta?.urgency || getFollowupUrgency(q);
              const fMeta =
                q.followup_status && FOLLOWUP_STATUS_META[q.followup_status]
                  ? FOLLOWUP_STATUS_META[q.followup_status]
                  : null;
              const isActiveQuote = q.stage !== "cancelled";
              const rowCanViewCustomer = Boolean(q.access?.can_view_customer);
              const rowCanViewSupplierPricing = Boolean(q.access?.can_view_supplier_pricing);
              const canEditSupplier = !readOnly && Boolean(q.access?.can_edit_supplier_quotes);
              const canManageFollowup = !readOnly && Boolean(q.access?.can_manage_followups);
              const canConvert =
                !readOnly &&
                isActiveQuote &&
                Boolean(
                  tradeAccess?.is_admin ||
                    tradeAccess?.is_manager ||
                    (currentUserID && q.owner_id === currentUserID && q.access?.can_view_customer_pricing),
                );

              return (
                <div
                  key={q.id}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenDetail(q)}
                          className="font-mono text-xs font-bold text-[#2F567E]"
                        >
                          {q.order_no}
                        </button>
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${stageMeta.cls}`}>
                          {stageMeta.label}
                        </span>
                        {fMeta && rowCanViewCustomer && (
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${fMeta.badge}`}>
                            {fMeta.label}
                          </span>
                        )}
                      </div>
                      {rowCanViewCustomer && (
                        <div className="mt-1 text-sm font-semibold text-slate-900">
                          {cleanDisplayText(q.customer_name)}
                        </div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="inline-flex items-center gap-1 rounded bg-[#2F567E]/8 px-1.5 py-0.5 text-[11px] font-semibold text-[#2F567E]">
                          <UserCheck className="h-3 w-3" />
                          询价业务员：
                        </span>
                        {canAssignQuoteOwner && isActiveQuote ? (
                          <select
                            aria-label={`修改 ${q.order_no} 询价业务员`}
                            value={q.owner_id || 0}
                            disabled={assigningOwnerOrderID === q.id}
                            onChange={(e) => void handleAssignOwner(q, Number(e.target.value))}
                            className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] font-semibold text-slate-800 outline-none focus:border-[#2F567E]"
                          >
                            {q.owner_id > 0 &&
                              !salespersons.some((sp) => sp.id === q.owner_id) && (
                                <option value={q.owner_id}>
                                  {formatUserDisplayName(q.owner_name) || `用户 #${q.owner_id}`}
                                </option>
                              )}
                            {salespersons.map((sp) => (
                              <option key={sp.id} value={sp.id}>
                                {formatSalespersonOptionLabel(sp, currentUserID)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-xs font-medium text-slate-700">
                            {formatUserDisplayName(q.owner_name) || "未分配"}
                          </span>
                        )}
                      </div>
                    </div>
                    {rowCanViewCustomer && urgency.level === "overdue" && (
                      <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                        {urgency.label}
                      </span>
                    )}
                    {rowCanViewCustomer && urgency.level === "today" && (
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        {urgency.label}
                      </span>
                    )}
                  </div>

                  {/* SKUs & reference photos */}
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(q.items || []).map((item) => (
                      <span
                        key={item.id}
                        className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700"
                      >
                        <span className="font-medium">{item.sku || item.product_name}</span>
                        <span className="text-slate-400">×{item.quantity}</span>
                        {rowCanViewSupplierPricing && (item.purchase_price || 0) > 0 && (
                          <span className="rounded bg-emerald-50 px-1 text-[10px] font-semibold text-emerald-700 tabular-nums">
                            {item.purchase_currency || "CNY"} {item.purchase_price}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>

                  {photos.length > 0 && (
                    <div className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
                      {photos.slice(0, 5).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setZoomPhoto(p.url)}
                          className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-200"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.thumb} alt={p.sku} className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  )}

                  {q.last_followup_note && rowCanViewCustomer && (
                    <div className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
                      <Sparkles className="mr-1 inline h-3 w-3 text-[#2F567E]" />
                      {q.last_followup_note}
                    </div>
                  )}
                  {q.stage === "cancelled" && q.lost_reason && rowCanViewCustomer && (
                    <div className="mt-1.5 rounded-lg bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
                      丢单原因：{q.lost_reason}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5">
                    {canEditSupplier && isActiveQuote && (
                      <button
                        type="button"
                        onClick={() => onOpenSupplierQuote(q)}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-900"
                      >
                        <DollarSign className="h-3.5 w-3.5" />
                        填写采购核价
                      </button>
                    )}
                    {!canEditSupplier && isActiveQuote && (
                      <button
                        type="button"
                        onClick={() => onOpenDetail(q)}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/8 px-2.5 text-xs font-semibold text-[#2F567E]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        调用核价 / 报客户
                      </button>
                    )}
                    {canManageFollowup && isActiveQuote && (
                      <button
                        type="button"
                        onClick={() => onOpenFollowup(q)}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-sky-700"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                        写跟进
                      </button>
                    )}
                    {canConvert && (
                      <button
                        type="button"
                        onClick={() => onOpenConvert(q)}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-semibold text-white"
                      >
                        <ArrowRightCircle className="h-3.5 w-3.5" />
                        转订单
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenDetail(q)}
                      className="inline-flex h-8 items-center justify-center rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700"
                    >
                      详情
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomPhoto(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomPhoto}
            alt="客户产品参考图"
            className="max-h-[85vh] max-w-[90vw] rounded-lg bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
