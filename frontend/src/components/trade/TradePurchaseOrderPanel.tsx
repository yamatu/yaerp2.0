"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  ImagePlus,
  Layers,
  Link2,
  Loader2,
  PackageCheck,
  RotateCcw,
  ShoppingCart,
  Store,
  Truck,
  Warehouse,
} from "lucide-react";
import api from "@/lib/api";
import { requiredFieldClass, requiredFieldDataAttrs } from "@/lib/formValidation";
import { InlineQuotePriceTrigger } from "@/components/trade/InlineQuotePriceTrigger";
import { SupplierInlineSelect } from "@/components/trade/SupplierInlineSelect";
import {
  TradePurchaseBatchModal,
  type BatchPurchaseTarget,
} from "@/components/trade/TradePurchaseBatchModal";
import {
  DOMESTIC_SUPPLIER_CARRIERS,
  PURCHASE_CURRENCY_OPTIONS,
  PURCHASE_STATUS_OPTIONS,
  formatPurchaseMoney,
  getItemProcurementMeta,
  getOrderPurchaseProgress,
  purchaseStatusBadgeClass,
} from "@/components/trade/TradePurchaseHelpers";
import { getOrderReceivingProgress } from "@/lib/trade/completeness";
import { tradeItemDeclined, tradeItemExcluded, tradeItemUnavailable, tradeItemUnavailableReason } from "@/lib/tradeItems";
import { safeExternalHttpUrl } from "@/lib/tradeQuotePricing";
import type {
  TradeOrder,
  TradeOrderItem,
  TradeProcurementItemUpdate,
  TradePurchaseStatus,
  TradeQuoteSheetBatchSummary,
  TradeQuoteSheetMatch,
  TradeStage,
  TradeSupplier,
} from "@/types";

interface TradePurchaseOrderPanelProps {
  order: TradeOrder;
  viewStage: TradeStage;
  suppliers: TradeSupplier[];
  quoteMatches: Record<string, TradeQuoteSheetBatchSummary>;
  quoteBindingCount: number;
  loadingQuoteMatches: boolean;
  readOnly?: boolean;
  onUpdated: (order: TradeOrder) => void | Promise<void>;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
  onOpenQuotePicker: (item: TradeOrderItem) => void;
  onOpenShortageModal?: (item: TradeOrderItem) => void;
  onOpenItemImage: (item: TradeOrderItem) => void;
  onUploadItemImage?: (item: TradeOrderItem) => void;
  onAdvanceOrder?: (nextStage: TradeStage) => Promise<boolean> | void;
  onRefreshSuppliers?: () => void;
}

function skuLabel(item: TradeOrderItem): string {
  return (item.sku || item.product_name || `第 ${item.line_no} 行`).trim();
}

export function TradePurchaseOrderPanel({
  order,
  viewStage,
  suppliers,
  quoteMatches,
  quoteBindingCount,
  loadingQuoteMatches,
  readOnly = false,
  onUpdated,
  onNotice,
  onError,
  onOpenQuotePicker,
  onOpenShortageModal,
  onOpenItemImage,
  onUploadItemImage,
  onAdvanceOrder,
  onRefreshSuppliers,
}: TradePurchaseOrderPanelProps) {
  const canEditProcurement = Boolean(!readOnly && order.access?.can_edit_procurement && order.stage !== "cancelled");
  const isPurchaseView = viewStage === "purchase";
  const isReceivingView = viewStage === "receiving";
  const isPostPurchaseSupplement =
    !isPurchaseView &&
    canEditProcurement &&
    ["receiving", "inspection", "packing", "forwarder", "shipment", "completed"].includes(viewStage);

  const [supplementExpanded, setSupplementExpanded] = useState(false);
  const [savingItemId, setSavingItemId] = useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [editingLinkItemId, setEditingLinkItemId] = useState<number | null>(null);
  const [linkDraft, setLinkDraft] = useState("");
  const [shortageAlertItemId, setShortageAlertItemId] = useState<number | null>(null);
  const [shortageNoteDraft, setShortageNoteDraft] = useState("");
  const [expandedDetailIds, setExpandedDetailIds] = useState<Record<number, boolean>>({});
  const [quickLocation, setQuickLocation] = useState("");
  const [receivingAllBusy, setReceivingAllBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");

  // Reset per-order transient editors when switching orders
  useEffect(() => {
    setSupplementExpanded(false);
    setEditingLinkItemId(null);
    setShortageAlertItemId(null);
    setExpandedDetailIds({});
    setQuickLocation("");
  }, [order.id]);

  const progress = useMemo(() => getOrderPurchaseProgress(order), [order]);
  const receivingProgress = useMemo(() => getOrderReceivingProgress(order), [order]);

  const supplierIdByName = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of suppliers) {
      map.set(s.name.trim().toLowerCase(), s.id);
      if (s.company_name) map.set(s.company_name.trim().toLowerCase(), s.id);
    }
    return map;
  }, [suppliers]);

  const activeItems = useMemo(
    () =>
      (order.items || []).filter((it) => {
        const meta = getItemProcurementMeta(it);
        return meta.effQty > 0 && !tradeItemDeclined(it) && !(tradeItemUnavailable(it) && tradeItemUnavailableReason(it) !== "没买到");
      }),
    [order.items],
  );

  const incomingTrackings = useMemo(() => {
    if (!order.access?.can_view_incoming_tracking) return [];
    const list: Array<{ itemId: number; lineNo: number; sku: string; carrier: string; trackingNo: string; eta: string; received: number; expected: number }> = [];
    for (const item of order.items || []) {
      const meta = getItemProcurementMeta(item);
      if (!meta.supplierTrackingNo && !meta.expectedArrivalDate) continue;
      list.push({
        itemId: item.id,
        lineNo: item.line_no,
        sku: skuLabel(item),
        carrier: meta.supplierCarrier,
        trackingNo: meta.supplierTrackingNo,
        eta: meta.expectedArrivalDate,
        received: item.received_quantity || 0,
        expected: meta.effQty,
      });
    }
    return list;
  }, [order.access?.can_view_incoming_tracking, order.items]);

  const lowestMatchCandidates = useMemo(() => {
    if (!canEditProcurement) return [];
    const list: Array<{ item: TradeOrderItem; match: TradeQuoteSheetMatch }> = [];
    for (const item of activeItems) {
      if ((item.purchase_price || 0) > 0) continue;
      const summary = quoteMatches[skuLabel(item)];
      if (!summary?.top_matches?.length) continue;
      const valid = summary.top_matches.filter((m) => (m.supplier_price ?? 0) > 0);
      if (valid.length === 0) continue;
      const lowest = [...valid].sort((a, b) => (a.supplier_price ?? 9e9) - (b.supplier_price ?? 9e9))[0];
      if (lowest) list.push({ item, match: lowest });
    }
    return list;
  }, [activeItems, canEditProcurement, quoteMatches]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? "" : curr)), 1600);
    } catch {
      onError("复制失败，请手动复制。");
    }
  };

  const patchItems = async (
    items: TradeProcurementItemUpdate[],
    successMsg?: string,
    options?: { advanceIfReady?: boolean; refreshSuppliers?: boolean },
  ) => {
    if (items.length === 0) return;
    if (items.length === 1) setSavingItemId(items[0].order_item_id);
    else setBulkBusy(true);
    try {
      const res = await api.put<TradeOrder>(`/trade/orders/${order.id}/procurement`, {
        items,
        advance_if_ready: Boolean(options?.advanceIfReady),
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存采购信息失败");
      }
      await onUpdated(res.data);
      if (options?.refreshSuppliers && onRefreshSuppliers) onRefreshSuppliers();
      if (successMsg) onNotice(successMsg);
    } catch (err) {
      onError(err instanceof Error ? err.message : "保存采购信息失败");
    } finally {
      setSavingItemId(null);
      setBulkBusy(false);
    }
  };

  const handleApplyQuoteMatch = async (item: TradeOrderItem, match: TradeQuoteSheetMatch) => {
    const nextPrice = match.supplier_price && match.supplier_price > 0 ? match.supplier_price : item.purchase_price;
    const nextCurrency = (match.supplier_currency || item.purchase_currency || "CNY").toUpperCase();
    const nextSupplier = (match.supplier_name || "").trim() || item.supplier_name || "";
    const nextLink = safeExternalHttpUrl(match.supplier_link) || item.supplier_link || "";
    const parsedWeight = match.weight_kg ? Number(match.weight_kg.replace(/[^\d.]/g, "")) : 0;
    const update: TradeProcurementItemUpdate = {
      order_item_id: item.id,
      supplier_name: nextSupplier,
      supplier_link: nextLink,
      purchase_currency: nextCurrency,
      purchase_price: nextPrice,
      auto_create_supplier: Boolean(nextSupplier),
    };
    if (Number.isFinite(parsedWeight) && parsedWeight > 0) {
      update.weight_kg = parsedWeight;
    }
    await patchItems(
      [update],
      `已套用报价表价格：${skuLabel(item)} · ${nextSupplier || "供应商"} ${formatPurchaseMoney(nextCurrency, nextPrice)}`,
      { refreshSuppliers: true },
    );
  };

  const handleApplyAllLowestMatches = async () => {
    if (lowestMatchCandidates.length === 0) return;
    const updates: TradeProcurementItemUpdate[] = lowestMatchCandidates.map(({ item, match }) => ({
      order_item_id: item.id,
      supplier_name: (match.supplier_name || "").trim() || item.supplier_name || "",
      supplier_link: safeExternalHttpUrl(match.supplier_link) || item.supplier_link || "",
      purchase_currency: (match.supplier_currency || item.purchase_currency || "CNY").toUpperCase(),
      purchase_price: match.supplier_price || item.purchase_price,
      auto_create_supplier: true,
    }));
    await patchItems(
      updates,
      `已按关联报价表历史最低价自动填充 ${updates.length} 个型号的供应商与采购单价。`,
      { refreshSuppliers: true },
    );
  };

  const handleMarkAllPurchased = async (advanceIfReady = false) => {
    const pending = activeItems.filter((it) => {
      const meta = getItemProcurementMeta(it);
      return meta.status !== "已采购" && meta.status !== "没买到";
    });
    if (pending.length === 0) {
      if (advanceIfReady && order.stage === "purchase" && order.next_stage && onAdvanceOrder) {
        await onAdvanceOrder(order.next_stage);
      } else {
        onNotice("当前所有有效型号均已标记为「已采购」。");
      }
      return;
    }
    const updates: TradeProcurementItemUpdate[] = pending.map((it) => ({
      order_item_id: it.id,
      purchase_status: "已采购",
      purchased_qty: getItemProcurementMeta(it).effQty,
    }));
    await patchItems(
      updates,
      advanceIfReady
        ? `已将 ${updates.length} 项标记为「已采购」并尝试交接下一环节。`
        : `已将 ${updates.length} 项一键标记为「已采购」。`,
      { advanceIfReady },
    );
  };

  const handleReceiveAll = async (advanceIfReady: boolean) => {
    if (receivingAllBusy) return;
    setReceivingAllBusy(true);
    try {
      const res = await api.post<TradeOrder>(`/trade/orders/${order.id}/receiving/receive-all`, {
        warehouse_location: quickLocation.trim(),
        advance_if_ready: advanceIfReady,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "一键登记全部到货失败");
      }
      await onUpdated(res.data);
      onNotice(
        advanceIfReady
          ? `${order.order_no} 已全部登记到齐并交接下一环节。`
          : `${order.order_no} 所有有效产品已登记为「全部到货」。`,
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "一键登记全部到货失败");
    } finally {
      setReceivingAllBusy(false);
    }
  };

  const batchTargets: BatchPurchaseTarget[] = useMemo(
    () =>
      activeItems
        .filter((it) => getItemProcurementMeta(it).status !== "没买到")
        .map((it) => ({
          order_id: order.id,
          order_no: order.order_no,
          order_stage: order.stage,
          order_item_id: it.id,
          sku: skuLabel(it),
        })),
    [activeItems, order.id, order.order_no, order.stage],
  );

  // Receiving Stage Handoff Card
  if (isReceivingView) {
    const canOperateReceiving = Boolean(
      !readOnly && order.stage === "receiving" && order.can_operate_stage,
    );
    const hasMissing = receivingProgress.missingItemCount > 0;
    return (
      <div className="mt-4 space-y-3">
        <section className="rounded-xl border border-cyan-200/80 bg-cyan-50/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Warehouse className="h-4 w-4 text-cyan-700" />
                  采购 → 仓库到货交接
                </span>
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    receivingProgress.state === "complete"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : receivingProgress.state === "partial"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
                >
                  {receivingProgress.state === "complete"
                    ? `✓ 已全部到齐 (${receivingProgress.receivedQty}/${receivingProgress.totalQty} 件)`
                    : `已到 ${receivingProgress.receivedQty}/${receivingProgress.totalQty} 件 · 缺 ${receivingProgress.missingItemCount} 型号`}
                </span>
              </div>
              {hasMissing && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs text-amber-900">
                  <span className="font-medium text-amber-800">待补齐型号：</span>
                  {receivingProgress.missingItems.map((m) => (
                    <span
                      key={m.id}
                      className="rounded border border-amber-200 bg-white px-1.5 py-0.5 font-mono text-[11px]"
                    >
                      {m.sku} (缺 {m.missingQty})
                    </span>
                  ))}
                </div>
              )}
            </div>

            {canOperateReceiving && hasMissing && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={quickLocation}
                  onChange={(e) => setQuickLocation(e.target.value)}
                  placeholder="库位（选填，如 A-02）"
                  className="h-8 w-36 rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                />
                <button
                  type="button"
                  disabled={receivingAllBusy}
                  onClick={() => void handleReceiveAll(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-3 text-xs font-semibold text-[#2F567E] hover:bg-sky-50 disabled:opacity-40"
                >
                  {receivingAllBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="h-3.5 w-3.5" />
                  )}
                  一键全部到齐
                </button>
                {order.next_stage && (
                  <button
                    type="button"
                    disabled={receivingAllBusy}
                    onClick={() => void handleReceiveAll(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-40"
                  >
                    <PackageCheck className="h-3.5 w-3.5" />
                    到齐并推进下一步
                  </button>
                )}
              </div>
            )}
          </div>

          {incomingTrackings.length > 0 && (
            <div className="mt-3 rounded-lg border border-cyan-200/70 bg-white p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                <Truck className="h-3.5 w-3.5 text-[#2F567E]" />
                采购已登记的在途国内快递（收货对照）
              </div>
              <div className="flex flex-wrap gap-2">
                {incomingTrackings.map((tr) => (
                  <div
                    key={tr.itemId}
                    className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-1 text-xs"
                  >
                    <span className="font-mono font-semibold text-slate-800">{tr.sku}</span>
                    {tr.carrier && (
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 ring-1 ring-slate-200">
                        {tr.carrier}
                      </span>
                    )}
                    {tr.trackingNo && (
                      <button
                        type="button"
                        onClick={() => void copyText(`tr-${tr.itemId}`, tr.trackingNo)}
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[#2F567E] hover:underline"
                        title="点击复制国内快递单号"
                      >
                        {tr.trackingNo}
                        {copiedKey === `tr-${tr.itemId}` ? (
                          <Check className="h-3 w-3 text-emerald-600" />
                        ) : (
                          <Copy className="h-3 w-3 opacity-60" />
                        )}
                      </button>
                    )}
                    {tr.eta && (
                      <span className="text-[11px] text-slate-500">预计 {tr.eta}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {isPostPurchaseSupplement && (
          <div className="rounded-xl border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setSupplementExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span className="flex items-center gap-2">
                <ShoppingCart className="h-3.5 w-3.5 text-[#2F567E]" />
                采购成本 / 供应商与在途单号维护
                {progress.missingCostItems > 0 && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                    缺采购价 {progress.missingCostItems} 项
                  </span>
                )}
              </span>
              {supplementExpanded ? (
                <ChevronUp className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              )}
            </button>
            {supplementExpanded && (
              <div className="border-t border-slate-100 p-3">
                {renderProcurementEditor()}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Post-purchase stage (inspection / packing / forwarder / shipment / completed) missing-cost supplement banner
  if (isPostPurchaseSupplement) {
    if (progress.missingCostItems === 0 && !supplementExpanded) {
      return (
        <div className="mt-3 flex items-center justify-end">
          <button
            type="button"
            onClick={() => setSupplementExpanded(true)}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
          >
            <Store className="h-3.5 w-3.5" />
            维护采购价 / 供应商单号
          </button>
        </div>
      );
    }
    return (
      <section className="mt-4 overflow-hidden rounded-xl border border-amber-200/90 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50/70 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-amber-900">
            <ShoppingCart className="h-4 w-4 text-amber-700" />
            {progress.missingCostItems > 0
              ? `当前订单还有 ${progress.missingCostItems} 个型号缺少采购单价，无需退回即可直接补录`
              : "维护本单采购成本、供应商链接与国内单号"}
          </div>
          <button
            type="button"
            onClick={() => setSupplementExpanded((v) => !v)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 font-semibold text-amber-800 hover:bg-amber-100"
          >
            {supplementExpanded ? "收起采购补录" : "立即补录采购信息"}
            {supplementExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
        {supplementExpanded && (
          <div className="border-t border-amber-100 p-3">{renderProcurementEditor()}</div>
        )}
      </section>
    );
  }

  if (!isPurchaseView) return null;

  function renderProcurementEditor() {
    return (
      <div className="space-y-3">
        {/* Progress & Quick Actions Header */}
        <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <ShoppingCart className="h-4 w-4 text-[#2F567E]" />
                  采购执行面板
                </span>
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    progress.isAllBought
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-violet-200 bg-violet-50 text-violet-700"
                  }`}
                >
                  已采 {progress.boughtItems}/{progress.totalItems} 项 ({progress.pct}%)
                </span>
                {progress.partialItems > 0 && (
                  <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                    部分采购 {progress.partialItems}
                  </span>
                )}
                {progress.shortageAlertItems > 0 && (
                  <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">
                    缺货预警 {progress.shortageAlertItems}
                  </span>
                )}
                {progress.costByCurrency.length > 0 && (
                  <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#2F567E] ring-1 ring-slate-200">
                    采购总额{" "}
                    {progress.costByCurrency
                      .map((c) => formatPurchaseMoney(c.currency, c.amount))
                      .join(" + ")}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <div className="h-1.5 w-36 overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all ${
                      progress.isAllBought ? "bg-emerald-500" : "bg-[#2F567E]"
                    }`}
                    style={{ width: `${progress.pct}%` }}
                  />
                </div>
                <span className="text-[11px] text-slate-500">
                  已填国内快递 {progress.trackedItems}/{progress.totalItems} 项
                  {progress.missingCostItems > 0 ? ` · 待填底价 ${progress.missingCostItems} 项` : ""}
                </span>
              </div>
            </div>

            {canEditProcurement && (
              <div className="flex flex-wrap items-center gap-1.5">
                {lowestMatchCandidates.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleApplyAllLowestMatches()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 disabled:opacity-40"
                    title="按关联报价表历史最低价自动填入未报价型号的供应商与采购单价"
                  >
                    {bulkBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                    )}
                    最低价同步 ({lowestMatchCandidates.length})
                  </button>
                )}
                {batchTargets.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setBatchModalOpen(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:border-[#2F567E]/40 hover:text-[#2F567E] disabled:opacity-40"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    批量填供应商/单号
                  </button>
                )}
                {progress.pendingItems + progress.partialItems > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleMarkAllPurchased(false)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-40"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    全部已采购
                  </button>
                )}
                {order.stage === "purchase" && order.can_operate_stage && order.next_stage && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => void handleMarkAllPurchased(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white transition hover:bg-[#254566] disabled:opacity-40"
                    title="全部标记已采购并推进至下一环节（若缺必填项将提示）"
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                    采齐交接下一环节
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Rich Item-Level Procurement Cards */}
        <div className="space-y-2.5">
          {(order.items || []).map((item) => {
            const meta = getItemProcurementMeta(item);
            const cover = (item.images || [])[0];
            const isSaving = savingItemId === item.id;
            const isExcluded = tradeItemDeclined(item) || (meta.effQty <= 0 && (item.cancelled_quantity || 0) > 0);
            const isNotBought = meta.status === "没买到";
            const matchedSupplierId =
              supplierIdByName.get((item.supplier_name || "").trim().toLowerCase()) || 0;
            const safeLink = safeExternalHttpUrl(item.supplier_link);
            const sku = skuLabel(item);
            const subtotal = meta.effQty * (item.purchase_price || 0);
            const detailsOpen = Boolean(
              expandedDetailIds[item.id] ||
                meta.supplierTrackingNo ||
                meta.purchaseOrderNo ||
                meta.purchaseNote ||
                meta.expectedArrivalDate,
            );
            const canEditLine = canEditProcurement && !isExcluded;

            return (
              <article
                key={item.id}
                className={`rounded-xl border p-3 transition ${
                  isExcluded || isNotBought
                    ? "border-slate-200 bg-slate-50/70 opacity-85"
                    : meta.shortageAlert
                      ? "border-rose-300 bg-rose-50/30"
                      : meta.status === "已采购"
                        ? "border-emerald-200/80 bg-white"
                        : "border-slate-200 bg-white"
                }`}
              >
                {/* Row Header: Image + SKU + Qty + Status + Shortage Action */}
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-2.5">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (cover) onOpenItemImage(item);
                        else if (onUploadItemImage && order.access?.can_manage_item_images) onUploadItemImage(item);
                      }}
                      className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-slate-300 hover:border-[#2F567E]/40"
                      title={cover ? "查看产品图" : "上传产品图"}
                    >
                      {cover ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={cover.thumbnail_url || cover.url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <ImagePlus className="h-4 w-4" />
                      )}
                      {(item.images || []).length > 1 && (
                        <span className="absolute bottom-0 right-0 rounded-tl bg-slate-900/75 px-1 text-[9px] font-semibold text-white">
                          {(item.images || []).length}
                        </span>
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500">
                          #{item.line_no}
                        </span>
                        <span
                          className={`break-all font-mono text-sm font-bold ${
                            isExcluded || isNotBought ? "text-slate-400 line-through" : "text-slate-900"
                          }`}
                        >
                          {sku}
                        </span>
                        <span className="shrink-0 whitespace-nowrap rounded-md bg-[#2F567E]/10 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-[#2F567E]">
                          {(item.cancelled_quantity || 0) > 0
                            ? `需采 ${meta.effQty} / 原 ${item.quantity} ${item.unit || "件"}`
                            : `${meta.effQty} ${item.unit || "件"}`}
                        </span>
                        {meta.shortageAlert && (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700"
                            title={meta.shortageNote || "采购已发起缺货预警"}
                          >
                            <AlertTriangle className="h-3 w-3" />
                            缺货预警{meta.shortageNote ? `：${meta.shortageNote}` : ""}
                          </span>
                        )}
                        {(item.cancelled_quantity || 0) > 0 && (
                          <span className="shrink-0 whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            缺货取消 {item.cancelled_quantity}
                          </span>
                        )}
                        {isSaving && (
                          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-[#2F567E]">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            保存中...
                          </span>
                        )}
                        {onUploadItemImage && order.access?.can_manage_item_images && !readOnly && (
                          <button
                            type="button"
                            onClick={() => onUploadItemImage(item)}
                            className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[10px] font-medium text-slate-600 transition hover:border-[#2F567E]/40 hover:bg-white hover:text-[#2F567E]"
                            title={`为 ${sku} 上传产品图片`}
                          >
                            <ImagePlus className="h-3 w-3 shrink-0" />
                            <span>{cover ? "补图" : "传图"}</span>
                          </button>
                        )}
                      </div>
                      {(item.specification || (item.product_name && item.product_name !== item.sku)) && (
                        <div className="mt-0.5 truncate text-xs text-slate-500">
                          {[item.product_name !== item.sku ? item.product_name : "", item.specification]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Status + Partial Purchased Qty + Shortage Action */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canEditLine ? (
                      <>
                        <select
                          aria-label={`第 ${item.line_no} 行采购状态`}
                          value={meta.status}
                          disabled={isSaving}
                          {...requiredFieldDataAttrs(
                            false,
                            order.stage === "purchase" && meta.status !== "已采购" && meta.status !== "没买到",
                          )}
                          onChange={(e) => {
                            const nextStatus = e.target.value as TradePurchaseStatus;
                            const nextQty =
                              nextStatus === "已采购"
                                ? meta.effQty
                                : nextStatus === "没买到" || nextStatus === "待采购"
                                  ? 0
                                  : meta.purchasedQty > 0 && meta.purchasedQty < meta.effQty
                                    ? meta.purchasedQty
                                    : Math.max(1, Math.floor(meta.effQty / 2));
                            void patchItems([
                              {
                                order_item_id: item.id,
                                purchase_status: nextStatus,
                                purchased_qty: nextQty,
                              },
                            ]);
                          }}
                          className={`h-8 rounded-lg border px-2 text-xs font-semibold outline-none transition ${purchaseStatusBadgeClass(meta.status)} ${
                            order.stage === "purchase" && meta.status !== "已采购" && meta.status !== "没买到"
                              ? "border-rose-400! ring-1 ring-rose-300/60"
                              : ""
                          }`}
                        >
                          {PURCHASE_STATUS_OPTIONS.filter(
                            (st) =>
                              st !== "没买到" ||
                              order.stage === "purchase" ||
                              order.stage === "receiving",
                          ).map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>

                        {!isNotBought && meta.effQty > 1 && (
                          <label className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50/70 px-2 text-xs text-slate-600">
                            <span>已采</span>
                            <input
                              type="number"
                              min={0}
                              max={meta.effQty}
                              step="any"
                              defaultValue={meta.purchasedQty}
                              key={`${item.id}-pqty-${meta.purchasedQty}`}
                              onBlur={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                if (val === meta.purchasedQty) return;
                                void patchItems([
                                  {
                                    order_item_id: item.id,
                                    purchased_qty: val,
                                  },
                                ]);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                              }}
                              className="w-12 rounded border border-slate-200 bg-white px-1 py-0.5 text-right font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E]"
                            />
                            <span className="text-slate-400">/{meta.effQty}</span>
                          </label>
                        )}

                        {onOpenShortageModal ? (
                          <button
                            type="button"
                            onClick={() => onOpenShortageModal(item)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800"
                            title="登记缺货退款或转客户挂账"
                          >
                            <RotateCcw className="h-3 w-3" />
                            缺货处理
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setShortageAlertItemId(shortageAlertItemId === item.id ? null : item.id);
                              setShortageNoteDraft(meta.shortageNote || "");
                            }}
                            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition ${
                              meta.shortageAlert
                                ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                : "border-slate-200 bg-white text-slate-600 hover:border-rose-300 hover:text-rose-700"
                            }`}
                            title="向业务员与管理员发送缺货/断货通知"
                          >
                            <BellRing className="h-3 w-3" />
                            {meta.shortageAlert ? "已预警" : "缺货预警"}
                          </button>
                        )}
                      </>
                    ) : (
                      <span
                        className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${purchaseStatusBadgeClass(meta.status)}`}
                      >
                        {meta.status}
                        {meta.status === "部分采购" ? ` (${meta.purchasedQty}/${meta.effQty})` : ""}
                      </span>
                    )}
                  </div>
                </div>

                {/* Inline Shortage Alert Composer for Procurement-only users */}
                {shortageAlertItemId === item.id && canEditLine && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 text-xs">
                    <input
                      value={shortageNoteDraft}
                      onChange={(e) => setShortageNoteDraft(e.target.value)}
                      placeholder="说明缺货情况，例如：仅采购到 6 件，剩余 4 件工厂停产需客户确认退款或替代型号"
                      className="h-8 min-w-[200px] flex-1 rounded-md border border-rose-200 bg-white px-2.5 text-xs outline-none focus:border-rose-400"
                    />
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => {
                        setShortageAlertItemId(null);
                        void patchItems(
                          [
                            {
                              order_item_id: item.id,
                              shortage_alert: true,
                              shortage_note: shortageNoteDraft.trim() || "供应商缺货/断货，请尽快与客户确认",
                            },
                          ],
                          `已向业务员与管理员发送 ${sku} 缺货预警通知。`,
                        );
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-md bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      <BellRing className="h-3 w-3" />
                      发送缺货预警
                    </button>
                    {meta.shortageAlert && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => {
                          setShortageAlertItemId(null);
                          void patchItems(
                            [{ order_item_id: item.id, shortage_alert: false }],
                            `已解除 ${sku} 缺货预警。`,
                          );
                        }}
                        className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        解除预警
                      </button>
                    )}
                  </div>
                )}

                {/* Main Procurement Fields Grid */}
                {!isExcluded && !isNotBought && (
                  <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-slate-100 pt-2.5 sm:grid-cols-2 lg:grid-cols-12">
                    {/* Supplier & Product Link */}
                    <div className="space-y-1 lg:col-span-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                        <span>供应商</span>
                        <div className="flex items-center gap-1.5">
                          {safeLink && (
                            <a
                              href={safeLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 font-semibold text-[#2F567E] hover:underline"
                            >
                              商品链接
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {canEditLine && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingLinkItemId(editingLinkItemId === item.id ? null : item.id);
                                setLinkDraft(item.supplier_link || "");
                              }}
                              className="inline-flex items-center gap-0.5 text-slate-400 hover:text-[#2F567E]"
                              title="编辑 1688 / 淘宝 / 供应商商品链接"
                            >
                              <Link2 className="h-3 w-3" />
                              {safeLink ? "改链接" : "加链接"}
                            </button>
                          )}
                        </div>
                      </div>
                      {canEditLine ? (
                        <SupplierInlineSelect
                          suppliers={suppliers}
                          value={matchedSupplierId}
                          pendingName={matchedSupplierId ? "" : item.supplier_name || ""}
                          onChange={(_id, sup) => {
                            const nextName = sup?.name || "";
                            const patch: TradeProcurementItemUpdate = {
                              order_item_id: item.id,
                              supplier_name: nextName,
                            };
                            if (sup?.default_currency && !(item.purchase_price > 0)) {
                              patch.purchase_currency = sup.default_currency.toUpperCase();
                            }
                            void patchItems([patch]);
                          }}
                          onUseName={(name) => {
                            void patchItems(
                              [
                                {
                                  order_item_id: item.id,
                                  supplier_name: name,
                                  auto_create_supplier: true,
                                },
                              ],
                              undefined,
                              { refreshSuppliers: true },
                            );
                          }}
                        />
                      ) : (
                        <div className="flex h-8 items-center rounded-md border border-slate-100 bg-slate-50 px-2 text-sm text-slate-700">
                          {item.supplier_name || "-"}
                        </div>
                      )}
                      {editingLinkItemId === item.id && canEditLine && (
                        <div className="flex items-center gap-1 pt-1">
                          <input
                            value={linkDraft}
                            onChange={(e) => setLinkDraft(e.target.value)}
                            placeholder="https://detail.1688.com/..."
                            className="h-7 min-w-0 flex-1 rounded border border-slate-200 px-2 text-xs outline-none focus:border-[#2F567E]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setEditingLinkItemId(null);
                              void patchItems([{ order_item_id: item.id, supplier_link: linkDraft.trim() }]);
                            }}
                            className="h-7 rounded bg-[#2F567E] px-2 text-[11px] font-semibold text-white"
                          >
                            保存
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Currency + Purchase Unit Price + Quote Sheet Trigger */}
                    <div className="space-y-1 lg:col-span-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          采购单价 / 币种
                          {canEditLine && !isNotBought && !(item.purchase_price > 0) && (
                            <span className="rounded bg-rose-50 px-1 py-0.5 text-[10px] font-semibold text-rose-600">
                              待填
                            </span>
                          )}
                        </span>
                        {item.purchase_price > 0 && (
                          <span className="font-mono font-semibold text-slate-700">
                            小计 {formatPurchaseMoney(item.purchase_currency, subtotal)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label={`第 ${item.line_no} 行采购币种`}
                          value={(item.purchase_currency || "CNY").toUpperCase()}
                          disabled={!canEditLine || isSaving}
                          onChange={(e) =>
                            void patchItems([
                              { order_item_id: item.id, purchase_currency: e.target.value },
                            ])
                          }
                          className="h-8 w-[78px] shrink-0 rounded-md border border-slate-200 bg-white pl-2 pr-1 text-xs font-semibold text-slate-700 outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                        >
                          {PURCHASE_CURRENCY_OPTIONS.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          disabled={!canEditLine || isSaving}
                          defaultValue={item.purchase_price > 0 ? String(item.purchase_price) : ""}
                          key={`${item.id}-price-${item.purchase_price}`}
                          placeholder={canEditLine && !isNotBought ? "必填底价..." : "输入底价..."}
                          {...requiredFieldDataAttrs(false, canEditLine && !isNotBought && !(item.purchase_price > 0))}
                          onBlur={(e) => {
                            const raw = e.target.value.trim();
                            const parsed = raw === "" ? 0 : Number(raw);
                            if (!Number.isFinite(parsed) || parsed < 0) return;
                            if (parsed === (item.purchase_price || 0)) return;
                            void patchItems([
                              { order_item_id: item.id, purchase_price: parsed },
                            ]);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                          }}
                          className={`h-8 min-w-0 flex-1 rounded-md border px-2 text-right font-mono text-sm font-semibold outline-none transition focus:border-[#2F567E] disabled:bg-slate-50 ${
                            canEditLine && !isNotBought && !(item.purchase_price > 0)
                              ? requiredFieldClass({
                                  missing: true,
                                  normalClass: "border-slate-200 bg-white text-slate-900",
                                }) + " text-rose-900 placeholder:text-rose-400"
                              : "border-slate-200 bg-white text-slate-900"
                          }`}
                        />
                      </div>
                      {canEditLine && (
                        <InlineQuotePriceTrigger
                          sku={sku}
                          currentPrice={item.purchase_price || 0}
                          currentSupplier={item.supplier_name || ""}
                          summary={quoteMatches[sku]}
                          bindingCount={quoteBindingCount}
                          loading={loadingQuoteMatches}
                          align="left"
                          onApplyMatch={(match) => handleApplyQuoteMatch(item, match)}
                          onOpenFullPicker={() => onOpenQuotePicker(item)}
                        />
                      )}
                    </div>

                    {/* Domestic Tracking & Notes Toggle */}
                    <div className="space-y-1 sm:col-span-2 lg:col-span-4">
                      <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Truck className="h-3 w-3 text-slate-400" />
                          国内发货单号 / 采购备注
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDetailIds((prev) => ({
                              ...prev,
                              [item.id]: !detailsOpen,
                            }))
                          }
                          className="text-[11px] font-semibold text-[#2F567E] hover:underline"
                        >
                          {detailsOpen ? "收起扩展" : "填快递/备注"}
                        </button>
                      </div>
                      {!detailsOpen ? (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDetailIds((prev) => ({ ...prev, [item.id]: true }))
                          }
                          className="flex h-8 w-full items-center justify-between rounded-md border border-dashed border-slate-200 bg-slate-50/60 px-2.5 text-xs text-slate-400 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                        >
                          <span>点击登记国内快递单号、预计到仓日、采购备注</span>
                          <ChevronDown className="h-3.5 w-3.5" />
                        </button>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <input
                              list={`carriers-${item.id}`}
                              disabled={!canEditLine || isSaving}
                              defaultValue={meta.supplierCarrier}
                              key={`${item.id}-car-${meta.supplierCarrier}`}
                              placeholder="快递公司"
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v === meta.supplierCarrier) return;
                                void patchItems([{ order_item_id: item.id, supplier_carrier: v }]);
                              }}
                              className="h-8 w-24 shrink-0 rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                            />
                            <datalist id={`carriers-${item.id}`}>
                              {DOMESTIC_SUPPLIER_CARRIERS.map((c) => (
                                <option key={c} value={c} />
                              ))}
                            </datalist>
                            <input
                              disabled={!canEditLine || isSaving}
                              defaultValue={meta.supplierTrackingNo}
                              key={`${item.id}-trk-${meta.supplierTrackingNo}`}
                              placeholder="国内快递单号（同步仓库）"
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v === meta.supplierTrackingNo) return;
                                void patchItems([{ order_item_id: item.id, supplier_tracking_no: v }]);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                              }}
                              className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 font-mono text-xs outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                            />
                            {meta.supplierTrackingNo && (
                              <button
                                type="button"
                                onClick={() => void copyText(`p-trk-${item.id}`, meta.supplierTrackingNo)}
                                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:text-[#2F567E]"
                                title="复制快递单号"
                              >
                                {copiedKey === `p-trk-${item.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="date"
                              disabled={!canEditLine || isSaving}
                              defaultValue={meta.expectedArrivalDate}
                              key={`${item.id}-eta-${meta.expectedArrivalDate}`}
                              title="预计到仓日期"
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v === meta.expectedArrivalDate) return;
                                void patchItems([{ order_item_id: item.id, expected_arrival_date: v }]);
                              }}
                              className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] text-slate-700 outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                            />
                            <input
                              disabled={!canEditLine || isSaving}
                              defaultValue={meta.purchaseOrderNo}
                              key={`${item.id}-po-${meta.purchaseOrderNo}`}
                              placeholder="1688/工厂单号"
                              onBlur={(e) => {
                                const v = e.target.value.trim();
                                if (v === meta.purchaseOrderNo) return;
                                void patchItems([{ order_item_id: item.id, purchase_order_no: v }]);
                              }}
                              className="h-7 rounded-md border border-slate-200 bg-white px-2 font-mono text-[11px] outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                            />
                          </div>
                          <input
                            disabled={!canEditLine || isSaving}
                            defaultValue={meta.purchaseNote}
                            key={`${item.id}-note-${meta.purchaseNote}`}
                            placeholder="采购备注（货期 / 含税 / 替换说明）"
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              if (v === meta.purchaseNote) return;
                              void patchItems([{ order_item_id: item.id, purchase_note: v }]);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                            }}
                            className="h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-[11px] outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>

        {batchModalOpen && (
          <TradePurchaseBatchModal
            targets={batchTargets}
            suppliers={suppliers}
            onClose={() => setBatchModalOpen(false)}
            onSuccess={async (res) => {
              const refreshed = await api.get<TradeOrder>(`/trade/orders/${order.id}`);
              if (refreshed.code === 0 && refreshed.data) {
                await onUpdated(refreshed.data);
              }
              if (res.created_suppliers?.length && onRefreshSuppliers) onRefreshSuppliers();
              onNotice(
                `批量更新完成：已更新 ${res.updated_items} 项${res.advanced_orders > 0 ? "，并已自动推进至下一环节" : ""}。`,
              );
            }}
          />
        )}
      </div>
    );
  }

  return <div className="mt-4">{renderProcurementEditor()}</div>;
}
