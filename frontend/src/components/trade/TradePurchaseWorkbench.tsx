"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Check,
  CheckCheck,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePlus2,
  FileSpreadsheet,
  ImageOff,
  Layers,
  LayoutGrid,
  List as ListIcon,
  Loader2,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Sparkles,
  Store,
  Truck,
  Warehouse,
  X,
} from "lucide-react";
import { usePlatform } from "@/components/platform";
import api from "@/lib/api";
import { isReadOnlyImpersonation } from "@/lib/auth";
import { requiredFieldClass, requiredFieldDataAttrs } from "@/lib/formValidation";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { InlineQuotePriceTrigger } from "@/components/trade/InlineQuotePriceTrigger";
import { SupplierInlineSelect } from "@/components/trade/SupplierInlineSelect";
import {
  TradePurchaseBatchModal,
  type BatchPurchaseTarget,
} from "@/components/trade/TradePurchaseBatchModal";
import {
  PURCHASE_CURRENCY_OPTIONS,
  PURCHASE_STATUS_OPTIONS,
  formatPurchaseMoney,
  getItemProcurementMeta,
  getOrderPurchaseProgress,
  purchaseStatusBadgeClass,
} from "@/components/trade/TradePurchaseHelpers";
import { getItemReceivingGap, getOrderReceivingProgress } from "@/lib/trade/completeness";
import { tradeItemDeclined, tradeItemExcluded } from "@/lib/tradeItems";
import { safeExternalHttpUrl } from "@/lib/tradeQuotePricing";
import type {
  BatchTradeProcurementItemRef,
  BatchTradeProcurementResult,
  TradeOrder,
  TradeOrderItem,
  TradeProcurementItemUpdate,
  TradeProcurementQueueResponse,
  TradePurchaseStatus,
  TradeQuoteSheetBatchMatchResponse,
  TradeQuoteSheetBatchSummary,
  TradeQuoteSheetMatch,
  TradeSupplier,
} from "@/types";

type QueueTab =
  | "all"
  | "pending_purchase"
  | "partial_purchase"
  | "rework"
  | "pending_sourcing"
  | "arrival_shortage"
  | "shortage_alert"
  | "missing_cost";

type DisplayMode = "items" | "orders";

const QUOTE_STAGES = new Set(["inquiry", "supplier_quote", "quotation"]);

const STAGE_LABEL: Record<string, { label: string; cls: string }> = {
  inquiry: { label: "待寻源", cls: "border-amber-200 bg-amber-50 text-amber-800" },
  supplier_quote: { label: "供应商询价", cls: "border-pink-200 bg-pink-50 text-pink-700" },
  quotation: { label: "报价中", cls: "border-sky-200 bg-sky-50 text-sky-700" },
  purchase: { label: "采购中", cls: "border-violet-200 bg-violet-50 text-violet-700" },
  receiving: { label: "仓库到货", cls: "border-cyan-200 bg-cyan-50 text-cyan-700" },
  inspection: { label: "质检中", cls: "border-teal-200 bg-teal-50 text-teal-700" },
  packing: { label: "装箱中", cls: "border-orange-200 bg-orange-50 text-orange-700" },
  forwarder: { label: "发往货代", cls: "border-indigo-200 bg-indigo-50 text-indigo-700" },
  shipment: { label: "国际发货", cls: "border-blue-200 bg-blue-50 text-blue-700" },
  completed: { label: "已完成", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
};

const PRIORITY_BADGE: Record<string, string> = {
  urgent: "bg-rose-100 text-rose-700",
  high: "bg-amber-100 text-amber-800",
  normal: "bg-slate-100 text-slate-600",
  low: "bg-slate-100 text-slate-500",
};

interface QueueRow {
  key: string;
  order: TradeOrder;
  item: TradeOrderItem;
  sku: string;
  isQuoteStage: boolean;
  isPurchaseStage: boolean;
  isReceivingStage: boolean;
  meta: ReturnType<typeof getItemProcurementMeta>;
  receivingGap: ReturnType<typeof getItemReceivingGap>;
  needsSourcing: boolean;
  needsPurchase: boolean;
  isPartialPurchase: boolean;
  hasArrivalGap: boolean;
  missingCost: boolean;
}

interface ConsolidatedFormalPoResult {
  id: number;
  po_no: string;
  supplier_name?: string;
  total_amount?: number;
  currency?: string;
  status?: string;
  scorecard_warning?: string;
}

interface TradePurchaseWorkbenchProps {
  suppliers: TradeSupplier[];
  readOnly?: boolean;
  refreshSignal?: number;
  onOpenOrderDetail: (order: TradeOrder, focusStage?: TradeOrder["stage"]) => void;
  onOpenSupplierQuoteModal: (order: TradeOrder) => void;
  onOpenQuoteSheetLookup: (sku?: string) => void;
  onRefreshGlobalData: () => void | Promise<void>;
  onRefreshSuppliers: () => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

export function TradePurchaseWorkbench({
  suppliers,
  readOnly = false,
  refreshSignal = 0,
  onOpenOrderDetail,
  onOpenSupplierQuoteModal,
  onOpenQuoteSheetLookup,
  onRefreshGlobalData,
  onRefreshSuppliers,
  onNotice,
  onError,
}: TradePurchaseWorkbenchProps) {
  const { isModuleEnabled, can, isAdmin } = usePlatform();
  const effectiveReadOnly = Boolean(readOnly || isReadOnlyImpersonation());
  const canConsolidateFormalPO =
    !effectiveReadOnly &&
    isModuleEnabled("procurement") &&
    (isAdmin || can("procurement", "create"));

  const [queueData, setQueueData] = useState<TradeProcurementQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<QueueTab>("all");
  const [displayMode, setDisplayMode] = useState<DisplayMode>("items");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [savingItemKey, setSavingItemKey] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [consolidateModalOpen, setConsolidateModalOpen] = useState(false);
  const [consolidateSupplierId, setConsolidateSupplierId] = useState(0);
  const [consolidateCurrency, setConsolidateCurrency] = useState("CNY");
  const [consolidateExpectedDate, setConsolidateExpectedDate] = useState("");
  const [consolidatePaymentTerms, setConsolidatePaymentTerms] = useState("");
  const [consolidateNotes, setConsolidateNotes] = useState("");
  const [consolidateAutoSubmit, setConsolidateAutoSubmit] = useState(false);
  const [consolidateBusy, setConsolidateBusy] = useState(false);
  const [consolidateError, setConsolidateError] = useState("");
  const [lastConsolidatedPo, setLastConsolidatedPo] =
    useState<ConsolidatedFormalPoResult | null>(null);
  const [quoteMatches, setQuoteMatches] = useState<Record<string, TradeQuoteSheetBatchSummary>>({});
  const [quoteBindingCount, setQuoteBindingCount] = useState(0);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState("");
  const [trackingEditKey, setTrackingEditKey] = useState<string | null>(null);
  const [trackingDraft, setTrackingDraft] = useState({ carrier: "", trackingNo: "", eta: "", note: "" });

  const loadQueue = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await api.get<TradeProcurementQueueResponse>("/trade/procurement/queue");
        if (res.code !== 0 || !res.data) {
          throw new Error(res.message || "加载采购工作台失败");
        }
        setQueueData(res.data);
      } catch (err) {
        onError(err instanceof Error ? err.message : "加载采购工作台失败");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onError],
  );

  useEffect(() => {
    void loadQueue(false);
  }, [loadQueue]);

  useEffect(() => {
    if (refreshSignal > 0) {
      void loadQueue(true);
    }
  }, [loadQueue, refreshSignal]);

  useEffect(() => {
    if (!consolidateModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !consolidateBusy) setConsolidateModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [consolidateBusy, consolidateModalOpen]);

  useEffect(() => {
    if (!zoomPhoto) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomPhoto(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomPhoto]);

  const orders = useMemo(() => queueData?.orders || [], [queueData]);
  const summary = queueData?.summary;

  // Batch match quote sheets for all unique SKUs in the procurement queue
  const queueSkuKey = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      for (const it of o.items || []) {
        const sku = (it.sku || it.product_name || "").trim();
        if (sku.length >= 2) set.add(sku);
      }
    }
    return Array.from(set).sort().join("|");
  }, [orders]);

  useEffect(() => {
    if (!queueSkuKey) {
      setQuoteMatches({});
      return;
    }
    const skus = queueSkuKey.split("|").filter(Boolean).slice(0, 120);
    if (skus.length === 0) return;
    let cancelled = false;
    setLoadingMatches(true);
    void api
      .post<TradeQuoteSheetBatchMatchResponse>("/trade/quote-sheets/batch-match", {
        skus,
        per_sku_limit: 5,
      })
      .then((res) => {
        if (cancelled) return;
        if (res.code === 0 && res.data) {
          setQuoteBindingCount(res.data.binding_count || 0);
          setQuoteMatches(res.data.results || {});
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingMatches(false);
      });
    return () => {
      cancelled = true;
    };
  }, [queueSkuKey]);

  const supplierIdByName = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of suppliers) {
      map.set(s.name.trim().toLowerCase(), s.id);
      if (s.company_name) map.set(s.company_name.trim().toLowerCase(), s.id);
    }
    return map;
  }, [suppliers]);

  // Build flat item-level queue rows
  const allRows = useMemo<QueueRow[]>(() => {
    const rows: QueueRow[] = [];
    for (const order of orders) {
      const isQuoteStage = QUOTE_STAGES.has(order.stage);
      const isPurchaseStage = order.stage === "purchase";
      const isReceivingStage = order.stage === "receiving";
      for (const item of order.items || []) {
        if (tradeItemDeclined(item)) continue;
        const meta = getItemProcurementMeta(item);
        if (meta.effQty <= 0 && (item.cancelled_quantity || 0) > 0) continue;
        if (tradeItemExcluded(item) && !isPurchaseStage) continue;

        const receivingGap = isReceivingStage ? getItemReceivingGap(item) : null;
        const missingCost = meta.status !== "没买到" && !(item.purchase_price > 0);
        const needsSourcing = isQuoteStage && (order.stage === "supplier_quote" || order.stage === "inquiry" || missingCost);
        const needsPurchase = isPurchaseStage && meta.status !== "已采购" && meta.status !== "没买到";
        const isPartialPurchase = isPurchaseStage && meta.status === "部分采购";
        const hasArrivalGap = Boolean(receivingGap && !receivingGap.isArrived);

        const relevant =
          needsSourcing ||
          isPurchaseStage ||
          Boolean(order.rework_required) ||
          hasArrivalGap ||
          meta.shortageAlert ||
          missingCost;
        if (!relevant) continue;

        rows.push({
          key: `${order.id}:${item.id}`,
          order,
          item,
          sku: (item.sku || item.product_name || `第 ${item.line_no} 行`).trim(),
          isQuoteStage,
          isPurchaseStage,
          isReceivingStage,
          meta,
          receivingGap,
          needsSourcing,
          needsPurchase,
          isPartialPurchase,
          hasArrivalGap,
          missingCost,
        });
      }
    }
    return rows;
  }, [orders]);

  const filteredRows = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return allRows.filter((row) => {
      if (activeTab === "pending_purchase" && !row.needsPurchase && !row.isPurchaseStage) return false;
      if (activeTab === "partial_purchase" && !row.isPartialPurchase) return false;
      if (activeTab === "rework" && !row.order.rework_required) return false;
      if (activeTab === "pending_sourcing" && !row.needsSourcing) return false;
      if (activeTab === "arrival_shortage" && !row.hasArrivalGap) return false;
      if (activeTab === "shortage_alert" && !row.meta.shortageAlert) return false;
      if (activeTab === "missing_cost" && !row.missingCost) return false;
      if (!kw) return true;
      const hay = [
        row.order.order_no,
        row.order.owner_name,
        row.sku,
        row.item.product_name,
        row.item.specification,
        row.item.supplier_name,
        row.meta.supplierTrackingNo,
        row.meta.supplierCarrier,
        row.meta.purchaseOrderNo,
        row.meta.purchaseNote,
        row.meta.shortageNote,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(kw);
    });
  }, [activeTab, allRows, search]);

  const filteredOrders = useMemo(() => {
    const orderIds = new Set(filteredRows.map((r) => r.order.id));
    return orders.filter((o) => orderIds.has(o.id));
  }, [filteredRows, orders]);

  const selectableRows = useMemo(
    () => filteredRows.filter((r) => !r.isQuoteStage && r.order.access?.can_edit_procurement && r.meta.status !== "没买到"),
    [filteredRows],
  );

  const selectedRows = useMemo(
    () => selectableRows.filter((r) => selectedKeys.has(r.key)),
    [selectableRows, selectedKeys],
  );

  const selectedTargets = useMemo<BatchPurchaseTarget[]>(() => {
    return selectedRows.map((r) => ({
      order_id: r.order.id,
      order_no: r.order.order_no,
      order_stage: r.order.stage,
      order_item_id: r.item.id,
      sku: r.sku,
    }));
  }, [selectedRows]);

  const distinctSelectedSuppliers = useMemo(() => {
    const groups = new Map<string, { name: string; count: number; supplierId: number }>();
    for (const r of selectedRows) {
      const name = (r.item.supplier_name || "").trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const prev = groups.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        groups.set(key, {
          name,
          count: 1,
          supplierId: supplierIdByName.get(key) || 0,
        });
      }
    }
    return Array.from(groups.values());
  }, [selectedRows, supplierIdByName]);

  const hasConflictingSuppliers = distinctSelectedSuppliers.length > 1;

  const openConsolidatePoModal = () => {
    if (selectedRows.length === 0) {
      onNotice("请先在下方列表勾选同一供应商的待采购明细，再点击「合并生成正式 PO」。");
      return;
    }
    const singleSupplier =
      distinctSelectedSuppliers.length === 1 ? distinctSelectedSuppliers[0] : null;
    const firstCurrency =
      (selectedRows.find((r) => r.item.purchase_currency)?.item.purchase_currency || "CNY").toUpperCase();
    setConsolidateSupplierId(singleSupplier?.supplierId || 0);
    setConsolidateCurrency(firstCurrency);
    setConsolidateExpectedDate("");
    setConsolidatePaymentTerms("");
    setConsolidateNotes("");
    setConsolidateAutoSubmit(false);
    setConsolidateError("");
    setConsolidateModalOpen(true);
  };

  const handleConsolidateFormalPo = async () => {
    if (consolidateBusy || selectedRows.length === 0) return;
    if (hasConflictingSuppliers) {
      setConsolidateError("所选明细包含多个不同供应商，请先筛选仅保留同一供应商的明细。");
      return;
    }
    if (consolidateSupplierId <= 0) {
      setConsolidateError("请先选择一个已建档的正式供应商。");
      return;
    }
    setConsolidateBusy(true);
    setConsolidateError("");
    try {
      const res = await api.post<ConsolidatedFormalPoResult>(
        "/erp/buying/purchase-orders/consolidate-from-trade",
        {
          supplier_id: consolidateSupplierId,
          trade_order_item_ids: selectedRows.map((r) => r.item.id),
          expected_date: consolidateExpectedDate.trim() || undefined,
          currency: consolidateCurrency.trim().toUpperCase() || undefined,
          payment_terms: consolidatePaymentTerms.trim() || undefined,
          auto_submit: consolidateAutoSubmit,
          notes: consolidateNotes.trim() || undefined,
        },
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "合并生成正式 PO 失败");
      }
      const po = res.data;
      setLastConsolidatedPo(po);
      setConsolidateModalOpen(false);
      setSelectedKeys(new Set());
      const warnText = po.scorecard_warning ? `（${po.scorecard_warning}）` : "";
      onNotice(`已合并生成正式采购订单 ${po.po_no}${warnText}`);
      await loadQueue(true);
      await onRefreshGlobalData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "合并生成正式 PO 失败";
      setConsolidateError(msg);
      onError(msg);
    } finally {
      setConsolidateBusy(false);
    }
  };

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    const allSelected =
      selectableRows.length > 0 && selectableRows.every((r) => selectedKeys.has(r.key));
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(selectableRows.map((r) => r.key)));
    }
  };

  const patchOrderInQueue = (updated: TradeOrder) => {
    setQueueData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        orders: prev.orders.map((o) => (o.id === updated.id ? updated : o)),
      };
    });
  };

  const patchSingleItem = async (
    row: QueueRow,
    patch: TradeProcurementItemUpdate,
    successMsg?: string,
    opts?: { refreshSuppliers?: boolean; advanceIfReady?: boolean },
  ) => {
    setSavingItemKey(row.key);
    try {
      const res = await api.put<TradeOrder>(`/trade/orders/${row.order.id}/procurement`, {
        items: [patch],
        advance_if_ready: Boolean(opts?.advanceIfReady),
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存采购信息失败");
      }
      patchOrderInQueue(res.data);
      if (opts?.refreshSuppliers) onRefreshSuppliers();
      if (successMsg) onNotice(successMsg);
      void loadQueue(true);
      void onRefreshGlobalData();
    } catch (err) {
      onError(err instanceof Error ? err.message : "保存采购信息失败");
    } finally {
      setSavingItemKey(null);
    }
  };

  const applyQuoteMatchToRow = async (row: QueueRow, match: TradeQuoteSheetMatch) => {
    const nextPrice = match.supplier_price && match.supplier_price > 0 ? match.supplier_price : row.item.purchase_price;
    const nextCurrency = (match.supplier_currency || row.item.purchase_currency || "CNY").toUpperCase();
    const nextSupplier = (match.supplier_name || "").trim() || row.item.supplier_name || "";
    const nextLink = safeExternalHttpUrl(match.supplier_link) || row.item.supplier_link || "";
    await patchSingleItem(
      row,
      {
        order_item_id: row.item.id,
        supplier_name: nextSupplier,
        supplier_link: nextLink,
        purchase_currency: nextCurrency,
        purchase_price: nextPrice,
        auto_create_supplier: Boolean(nextSupplier),
      },
      `已套用报价表价格：${row.sku} · ${nextSupplier || "供应商"} ${formatPurchaseMoney(nextCurrency, nextPrice)}`,
      { refreshSuppliers: true },
    );
  };

  const handleBatchQuickAction = async (mode: "mark_bought" | "mark_bought_and_advance" | "apply_lowest") => {
    if (selectedTargets.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      if (mode === "apply_lowest") {
        const items: BatchTradeProcurementItemRef[] = [];
        for (const t of selectedTargets) {
          const row = allRows.find((r) => r.order.id === t.order_id && r.item.id === t.order_item_id);
          if (!row) continue;
          const sum = quoteMatches[row.sku];
          const valid = (sum?.top_matches || []).filter((m) => (m.supplier_price ?? 0) > 0);
          if (valid.length === 0) continue;
          const lowest = [...valid].sort((a, b) => (a.supplier_price ?? 9e9) - (b.supplier_price ?? 9e9))[0];
          if (!lowest) continue;
          items.push({
            order_id: row.order.id,
            order_item_id: row.item.id,
            supplier_name: (lowest.supplier_name || "").trim() || row.item.supplier_name || "",
            supplier_link: safeExternalHttpUrl(lowest.supplier_link) || row.item.supplier_link || "",
            purchase_currency: (lowest.supplier_currency || row.item.purchase_currency || "CNY").toUpperCase(),
            purchase_price: lowest.supplier_price,
          });
        }
        if (items.length === 0) {
          onNotice("所选型号在关联报价表中暂无匹配的历史底价。");
          return;
        }
        const res = await api.post<BatchTradeProcurementResult>("/trade/orders/batch-procurement", {
          items,
          auto_create_supplier: true,
        });
        if (res.code !== 0 || !res.data) throw new Error(res.message || "批量同步最低价失败");
        onNotice(`已按报价表历史最低价填充 ${res.data.updated_items} 项（${res.data.updated_orders} 笔订单）。`);
        if (res.data.created_suppliers?.length) onRefreshSuppliers();
      } else {
        const res = await api.post<BatchTradeProcurementResult>("/trade/orders/batch-procurement", {
          items: selectedTargets.map((t) => ({
            order_id: t.order_id,
            order_item_id: t.order_item_id,
          })),
          purchase_status: "已采购",
          advance_ready_orders: mode === "mark_bought_and_advance",
        });
        if (res.code !== 0 || !res.data) throw new Error(res.message || "批量采购更新失败");
        onNotice(
          `已批量标记 ${res.data.updated_items} 项为「已采购」${
            res.data.advanced_orders > 0 ? `，自动推进 ${res.data.advanced_orders} 笔订单至「仓库到货」` : ""
          }。`,
        );
      }
      setSelectedKeys(new Set());
      await loadQueue(true);
      await onRefreshGlobalData();
    } catch (err) {
      onError(err instanceof Error ? err.message : "批量操作失败");
    } finally {
      setBulkBusy(false);
    }
  };

  const handleAdvanceSingleOrder = async (order: TradeOrder) => {
    if (!order.next_stage || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await api.post<TradeOrder>(`/trade/orders/${order.id}/advance`, {
        to_stage: order.next_stage,
        note: "采购工作台一键推进",
      });
      if (res.code !== 0) throw new Error(res.message || "推进订单失败");
      onNotice(`${order.order_no} 已推进至下一环节。`);
      await loadQueue(true);
      await onRefreshGlobalData();
    } catch (err) {
      onError(err instanceof Error ? err.message : "推进订单失败");
    } finally {
      setBulkBusy(false);
    }
  };

  const copyTracking = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((c) => (c === key ? "" : c)), 1500);
    } catch {
      onError("复制失败");
    }
  };

  const kpiCards: Array<{
    key: QueueTab;
    label: string;
    count: number;
    sub?: string;
    tone: string;
    activeCls: string;
  }> = [
    {
      key: "all",
      label: "全部待办",
      count: summary?.total_orders ?? orders.length,
      sub: `${allRows.length} 型号`,
      tone: "text-[#2F567E]",
      activeCls: "border-[#2F567E] bg-[#2F567E]/6 ring-1 ring-[#2F567E]/25",
    },
    {
      key: "pending_purchase",
      label: "待采购下单",
      count: summary?.pending_purchase_orders ?? 0,
      sub: `${summary?.pending_purchase_items ?? 0} 项待采`,
      tone: "text-violet-700",
      activeCls: "border-violet-400 bg-violet-50/70 ring-1 ring-violet-200",
    },
    {
      key: "partial_purchase",
      label: "部分采购",
      count: summary?.partial_purchase_items ?? 0,
      sub: "分批补齐",
      tone: (summary?.partial_purchase_items ?? 0) > 0 ? "text-amber-700" : "text-slate-500",
      activeCls: "border-amber-400 bg-amber-50/70 ring-1 ring-amber-200",
    },
    {
      key: "rework",
      label: "异常重采",
      count: summary?.rework_orders ?? 0,
      sub: "仓库/质检退回",
      tone: (summary?.rework_orders ?? 0) > 0 ? "text-rose-600" : "text-slate-500",
      activeCls: "border-rose-400 bg-rose-50/70 ring-1 ring-rose-200",
    },
    {
      key: "pending_sourcing",
      label: "待寻源录价",
      count: summary?.pending_sourcing_orders ?? 0,
      sub: `${summary?.pending_sourcing_items ?? 0} 项询价`,
      tone: "text-pink-700",
      activeCls: "border-pink-400 bg-pink-50/70 ring-1 ring-pink-200",
    },
    {
      key: "arrival_shortage",
      label: "到货缺件追踪",
      count: summary?.arrival_shortage_orders ?? 0,
      sub: `${summary?.arrival_shortage_items ?? 0} 项未齐`,
      tone: (summary?.arrival_shortage_orders ?? 0) > 0 ? "text-cyan-700" : "text-slate-500",
      activeCls: "border-cyan-400 bg-cyan-50/70 ring-1 ring-cyan-200",
    },
    {
      key: "shortage_alert",
      label: "缺货预警",
      count: summary?.shortage_alert_items ?? 0,
      sub: "已通知业务员",
      tone: (summary?.shortage_alert_items ?? 0) > 0 ? "text-rose-600" : "text-slate-500",
      activeCls: "border-rose-400 bg-rose-50/70 ring-1 ring-rose-200",
    },
    {
      key: "missing_cost",
      label: "待补采购价",
      count: summary?.missing_cost_items ?? 0,
      sub: `${summary?.missing_cost_orders ?? 0} 笔订单`,
      tone: (summary?.missing_cost_items ?? 0) > 0 ? "text-amber-700" : "text-slate-500",
      activeCls: "border-amber-400 bg-amber-50/70 ring-1 ring-amber-200",
    },
  ];

  return (
    <div className="space-y-3 p-3">
      {/* Cross-Month Banner + KPI Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2F567E]/15 bg-[#2F567E]/[0.03] px-3.5 py-2 text-xs text-slate-600">
        <div className="flex items-center gap-2">
          <ShoppingCart className="h-4 w-4 shrink-0 text-[#2F567E]" />
          <span>
            <strong className="text-slate-900">跨月全量采购队列</strong>
            ：自动汇总全部账期的待寻源、待采购、部分采购、异常重采、到货缺件与待补采购价任务，月初不漏单。
          </span>
        </div>
        <button
          type="button"
          onClick={() => void loadQueue(true)}
          disabled={refreshing}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
          刷新队列
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {kpiCards.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => {
              setActiveTab(card.key);
              setSelectedKeys(new Set());
            }}
            className={`rounded-xl border px-3 py-2 text-left transition ${
              activeTab === card.key
                ? card.activeCls
                : "border-slate-200/80 bg-white hover:border-slate-300"
            }`}
          >
            <div className="truncate text-[11px] font-medium text-slate-500">{card.label}</div>
            <div className={`mt-0.5 text-lg font-bold tabular-nums leading-tight ${card.tone}`}>
              {card.count}
            </div>
            {card.sub && <div className="truncate text-[10px] text-slate-400">{card.sub}</div>}
          </button>
        ))}
      </div>

      {/* Search + Mode Switcher Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white p-2.5">
        <label className="flex h-9 min-w-[200px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 text-sm focus-within:border-[#2F567E] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2F567E]/12">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索单号、型号 SKU、供应商、国内快递单号、1688 单号或采购备注..."
            className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="text-slate-400 hover:text-slate-700"
              aria-label="清空搜索"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500 tabular-nums">
            显示 <strong className="text-slate-900">{filteredRows.length}</strong> 项 /{" "}
            <strong className="text-slate-900">{filteredOrders.length}</strong> 单
          </span>
          {canConsolidateFormalPO && (
            <button
              type="button"
              onClick={openConsolidatePoModal}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cyan-300 bg-cyan-50 px-2.5 text-xs font-semibold text-cyan-800 transition hover:bg-cyan-100"
              title="将勾选的同供应商待采外贸明细一键合并生成标准采购订单 PO"
            >
              <FilePlus2 className="h-3.5 w-3.5 shrink-0" />
              合并生成正式 PO
              {selectedRows.length > 0 && (
                <span className="rounded-full bg-cyan-700 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums">
                  {selectedRows.length}
                </span>
              )}
            </button>
          )}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
            <button
              type="button"
              onClick={() => setDisplayMode("items")}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition ${
                displayMode === "items"
                  ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <ListIcon className="h-3.5 w-3.5" />
              SKU 采购队列
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode("orders")}
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition ${
                displayMode === "orders"
                  ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              按订单分组
            </button>
          </div>
        </div>
      </div>

      {/* Formal PO consolidation success banner (module-gated) */}
      {canConsolidateFormalPO && lastConsolidatedPo && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900">
          <div className="flex flex-wrap items-center gap-2">
            <CheckCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              已成功合并生成正式采购订单{" "}
              <strong className="font-mono">{lastConsolidatedPo.po_no}</strong>
              {lastConsolidatedPo.supplier_name ? ` · ${lastConsolidatedPo.supplier_name}` : ""}
              {lastConsolidatedPo.scorecard_warning ? `（${lastConsolidatedPo.scorecard_warning}）` : ""}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={`/erp/buying?tab=purchase_orders&id=${lastConsolidatedPo.id}`}
              className="inline-flex items-center gap-1 font-semibold text-[#2F567E] hover:underline"
            >
              查看正式 PO
              <ExternalLink className="h-3 w-3" />
            </Link>
            <button
              type="button"
              onClick={() => setLastConsolidatedPo(null)}
              aria-label="关闭提示"
              className="text-emerald-700/70 hover:text-emerald-900"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Multi-Select Batch Procurement Action Bar */}
      {!readOnly && selectedTargets.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900 px-3.5 py-2.5 text-xs text-white shadow-sm">
          <div className="flex items-center gap-2">
            <span>
              已选 <strong className="font-bold tabular-nums">{selectedTargets.length}</strong> 个型号
            </span>
            <span className="text-slate-400">
              （{new Set(selectedTargets.map((t) => t.order_id)).size} 笔订单）
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {canConsolidateFormalPO && (
              <button
                type="button"
                disabled={bulkBusy || consolidateBusy}
                onClick={openConsolidatePoModal}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-cyan-600 px-2.5 font-semibold text-white hover:bg-cyan-700 disabled:opacity-40"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                合并生成正式 PO
              </button>
            )}
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => setBatchModalOpen(true)}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 font-semibold text-white hover:bg-[#254566] disabled:opacity-40"
            >
              <Layers className="h-3.5 w-3.5" />
              批量设供应商 / 快递单号
            </button>
            {quoteBindingCount > 0 && (
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => void handleBatchQuickAction("apply_lowest")}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-teal-600 px-2.5 font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                批量填报价表最低价
              </button>
            )}
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBatchQuickAction("mark_bought")}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              批量标记已采购
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBatchQuickAction("mark_bought_and_advance")}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-white px-2.5 font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-40"
            >
              <PackageCheck className="h-3.5 w-3.5" />
              已采并推进齐套订单
            </button>
            <button
              type="button"
              onClick={() => setSelectedKeys(new Set())}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
              取消
            </button>
          </div>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="flex h-56 items-center justify-center rounded-xl border border-slate-200 bg-white text-sm text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          正在加载跨月采购工作台...
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-14 text-center">
          <PackageCheck className="h-10 w-10 text-emerald-400" />
          <div className="text-sm font-semibold text-slate-700">
            {search.trim() ? "没有找到匹配的采购任务" : "当前分类下所有采购任务均已处理完毕"}
          </div>
          <p className="max-w-md text-xs text-slate-400">
            所有待寻源询价、待采购下单、部分采购、异常重采与仓库到货缺件任务都会实时汇总到这里。
          </p>
          {activeTab !== "all" && (
            <button
              type="button"
              onClick={() => setActiveTab("all")}
              className="mt-1 inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-[#2F567E] hover:bg-slate-50"
            >
              查看全部待办
            </button>
          )}
        </div>
      ) : displayMode === "orders" ? (
        /* Order-Grouped View */
        <div className="grid gap-3 lg:grid-cols-2">
          {filteredOrders.map((order) => {
            const prog = getOrderPurchaseProgress(order);
            const recProg = order.stage === "receiving" ? getOrderReceivingProgress(order) : null;
            const stMeta = STAGE_LABEL[order.stage] || STAGE_LABEL.purchase;
            const isQuote = QUOTE_STAGES.has(order.stage);
            const canAdvance = Boolean(!readOnly && order.stage === "purchase" && order.can_advance && order.next_stage);
            return (
              <article
                key={order.id}
                className={`flex flex-col justify-between rounded-xl border bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                  order.rework_required ? "border-rose-300" : "border-slate-200/80"
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenOrderDetail(order)}
                          className="font-mono text-sm font-bold text-[#2F567E] hover:underline"
                        >
                          {order.order_no}
                        </button>
                        <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${stMeta.cls}`}>
                          {stMeta.label}
                        </span>
                        {order.rework_required && (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                            <RotateCcw className="h-2.5 w-2.5" />
                            异常重采
                          </span>
                        )}
                        {(order.priority === "urgent" || order.priority === "high") && (
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${PRIORITY_BADGE[order.priority]}`}>
                            {order.priority === "urgent" ? "紧急" : "高优"}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        业务员：{formatUserDisplayName(order.owner_name) || "-"} · {order.settlement_month || "报价阶段"}
                        {prog.costByCurrency.length > 0 && (
                          <span className="ml-2 font-mono font-semibold text-slate-800">
                            采{" "}
                            {prog.costByCurrency
                              .map((c) => formatPurchaseMoney(c.currency, c.amount))
                              .join(" + ")}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right">
                      {recProg && recProg.state !== "empty" ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-800">
                          <Warehouse className="h-3 w-3" />
                          到货 {recProg.receivedQty}/{recProg.totalQty} (缺 {recProg.missingItemCount}项)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700">
                          已采 {prog.boughtItems}/{prog.totalItems} 项 ({prog.pct}%)
                        </span>
                      )}
                    </div>
                  </div>

                  {order.rework_required && order.rework_reason && (
                    <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800">
                      退回原因：{order.rework_reason}
                    </div>
                  )}

                  <div className="mt-2.5 divide-y divide-slate-100 rounded-lg border border-slate-100 bg-slate-50/40">
                    {(order.items || []).slice(0, 6).map((item) => {
                      const meta = getItemProcurementMeta(item);
                      const gap = order.stage === "receiving" ? getItemReceivingGap(item) : null;
                      const sku = (item.sku || item.product_name || `#${item.line_no}`).trim();
                      return (
                        <div key={item.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                          <div className="min-w-0 flex-1">
                            <span className="font-mono font-semibold text-slate-800">{sku}</span>
                            <span className="ml-1.5 text-slate-400">×{meta.effQty}</span>
                            {item.supplier_name && (
                              <span className="ml-2 text-slate-500">{item.supplier_name}</span>
                            )}
                            {meta.supplierTrackingNo && (
                              <span className="ml-2 font-mono text-[11px] text-[#2F567E]">
                                {meta.supplierCarrier} {meta.supplierTrackingNo}
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.purchase_price > 0 ? (
                              <span className="font-mono font-semibold text-emerald-700">
                                {formatPurchaseMoney(item.purchase_currency, item.purchase_price)}
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium text-amber-600">待录底价</span>
                            )}
                            {gap ? (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  gap.isArrived
                                    ? "bg-emerald-50 text-emerald-700"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                {gap.isArrived ? "已齐" : `缺${gap.missingQty}`}
                              </span>
                            ) : (
                              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${purchaseStatusBadgeClass(meta.status)}`}>
                                {meta.status}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {(order.items || []).length > 6 && (
                      <div className="px-2.5 py-1 text-center text-[11px] text-slate-400">
                        还有 {(order.items || []).length - 6} 个型号，点击详情查看全部
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2.5">
                  {isQuote && order.access?.can_edit_supplier_quotes && !readOnly && (
                    <button
                      type="button"
                      onClick={() => onOpenSupplierQuoteModal(order)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                    >
                      <Store className="h-3.5 w-3.5" />
                      录入供应商报价
                    </button>
                  )}
                  {canAdvance && (
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={() => void handleAdvanceSingleOrder(order)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                      推进到仓库到货
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenOrderDetail(order)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
                  >
                    打开处理
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Flat SKU Item-Level Procurement Queue (Desktop Table + Mobile Cards) */
        <>
          {/* Mobile Cards (< lg) */}
          <div className="space-y-2.5 lg:hidden">
            {filteredRows.map((row) => {
              const cover = (row.item.images || [])[0];
              const stMeta = STAGE_LABEL[row.order.stage] || STAGE_LABEL.purchase;
              const isSaving = savingItemKey === row.key;
              const matchedSupId =
                supplierIdByName.get((row.item.supplier_name || "").trim().toLowerCase()) || 0;
              const canEdit = Boolean(!readOnly && !row.isQuoteStage && row.order.access?.can_edit_procurement);

              return (
                <article
                  key={row.key}
                  className={`rounded-xl border bg-white p-3 ${
                    row.meta.shortageAlert || row.order.rework_required
                      ? "border-rose-300"
                      : "border-slate-200/80"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {cover ? (
                      <button
                        type="button"
                        onClick={() => setZoomPhoto(cover.url || cover.thumbnail_url)}
                        className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={cover.thumbnail_url || cover.url} alt="" className="h-full w-full object-cover" />
                      </button>
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-slate-100 bg-slate-50 text-slate-300">
                        <ImageOff className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenOrderDetail(row.order)}
                          className="font-mono text-xs font-bold text-[#2F567E] hover:underline"
                        >
                          {row.order.order_no}
                        </button>
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${stMeta.cls}`}>
                          {stMeta.label}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-sm font-bold text-slate-900">
                          {row.sku}
                        </span>
                        <span className="shrink-0 text-xs font-semibold tabular-nums text-[#2F567E]">
                          ×{row.meta.effQty} {row.item.unit || "件"}
                        </span>
                      </div>
                      {row.item.specification && (
                        <div className="truncate text-xs text-slate-400">{row.item.specification}</div>
                      )}
                    </div>
                  </div>

                  {row.isQuoteStage ? (
                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                      <span className="text-xs text-slate-500">
                        {row.item.purchase_price > 0
                          ? `已录底价 ${formatPurchaseMoney(row.item.purchase_currency, row.item.purchase_price)}`
                          : "报价阶段待录入供应商底价"}
                      </span>
                      {!readOnly && row.order.access?.can_edit_supplier_quotes && (
                        <button
                          type="button"
                          onClick={() => onOpenSupplierQuoteModal(row.order)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white"
                        >
                          录入报价
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5">
                      {canEdit && (
                        <>
                          <SupplierInlineSelect
                            suppliers={suppliers}
                            value={matchedSupId}
                            pendingName={matchedSupId ? "" : row.item.supplier_name || ""}
                            onChange={(_id, sup) =>
                              void patchSingleItem(row, {
                                order_item_id: row.item.id,
                                supplier_name: sup?.name || "",
                              })
                            }
                            onUseName={(name) =>
                              void patchSingleItem(
                                row,
                                { order_item_id: row.item.id, supplier_name: name, auto_create_supplier: true },
                                undefined,
                                { refreshSuppliers: true },
                              )
                            }
                          />
                          <div className="flex items-center gap-1.5">
                            <select
                              value={(row.item.purchase_currency || "CNY").toUpperCase()}
                              disabled={isSaving}
                              onChange={(e) =>
                                void patchSingleItem(row, {
                                  order_item_id: row.item.id,
                                  purchase_currency: e.target.value,
                                })
                              }
                              className="h-8 w-[78px] shrink-0 rounded-md border border-slate-200 bg-white pl-2 pr-1 text-xs font-semibold"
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
                              defaultValue={row.item.purchase_price > 0 ? String(row.item.purchase_price) : ""}
                              key={`${row.key}-mp-${row.item.purchase_price}`}
                              placeholder={row.missingCost ? "必填采购价" : "采购单价"}
                              {...requiredFieldDataAttrs(false, row.missingCost)}
                              onBlur={(e) => {
                                const val = e.target.value.trim() === "" ? 0 : Number(e.target.value);
                                if (!Number.isFinite(val) || val < 0 || val === (row.item.purchase_price || 0)) return;
                                void patchSingleItem(row, { order_item_id: row.item.id, purchase_price: val });
                              }}
                              className={`h-8 min-w-0 flex-1 rounded-md border px-2 text-right font-mono text-sm font-semibold outline-none transition ${requiredFieldClass({
                                missing: row.missingCost,
                                normalClass: "border-slate-200 bg-white focus:border-[#2F567E]",
                              })}`}
                            />
                            <select
                              value={row.meta.status}
                              disabled={isSaving}
                              onChange={(e) =>
                                void patchSingleItem(row, {
                                  order_item_id: row.item.id,
                                  purchase_status: e.target.value as TradePurchaseStatus,
                                })
                              }
                              className={`h-8 rounded-md border px-1.5 text-xs font-semibold ${purchaseStatusBadgeClass(row.meta.status)}`}
                            >
                              {PURCHASE_STATUS_OPTIONS.filter(
                                (st) => st !== "没买到" || row.isPurchaseStage || row.isReceivingStage,
                              ).map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </div>
                          <InlineQuotePriceTrigger
                            sku={row.sku}
                            currentPrice={row.item.purchase_price || 0}
                            currentSupplier={row.item.supplier_name || ""}
                            summary={quoteMatches[row.sku]}
                            bindingCount={quoteBindingCount}
                            loading={loadingMatches}
                            align="left"
                            onApplyMatch={(match) => applyQuoteMatchToRow(row, match)}
                            onOpenFullPicker={() => onOpenQuoteSheetLookup(row.sku)}
                          />
                        </>
                      )}
                      {row.receivingGap && !row.receivingGap.isArrived && (
                        <div className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">
                          仓库到货进度：已到 {row.receivingGap.received}/{row.receivingGap.expected} · 缺{" "}
                          {row.receivingGap.missingQty} 件
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-1">
                        <span className="truncate font-mono text-[11px] text-slate-500">
                          {row.meta.supplierTrackingNo
                            ? `${row.meta.supplierCarrier || "国内快递"} ${row.meta.supplierTrackingNo}`
                            : row.meta.purchaseNote || "无快递单号"}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenOrderDetail(row.order)}
                          className="inline-flex h-7 items-center gap-0.5 text-xs font-semibold text-[#2F567E]"
                        >
                          详情
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Desktop High-Efficiency Workbench Table (>= lg) */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200/80 bg-white lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1160px] border-collapse text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500 shadow-[0_1px_0_#e2e8f0]">
                  <tr>
                    <th className="w-9 px-2 py-2.5 text-center">
                      <input
                        type="checkbox"
                        aria-label="全选可批量采购项"
                        checked={
                          selectableRows.length > 0 &&
                          selectableRows.every((r) => selectedKeys.has(r.key))
                        }
                        onChange={toggleSelectAll}
                        className="h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                      />
                    </th>
                    <th className="min-w-[148px] whitespace-nowrap px-2.5 py-2.5">订单 / 阶段</th>
                    <th className="min-w-[185px] whitespace-nowrap px-2.5 py-2.5">型号 SKU / 产品图</th>
                    <th className="w-[76px] min-w-[76px] whitespace-nowrap px-2.5 py-2.5 text-right">需采数量</th>
                    <th className="min-w-[185px] whitespace-nowrap px-2.5 py-2.5">供应商 & 链接</th>
                    <th className="min-w-[196px] whitespace-nowrap px-2.5 py-2.5">采购底价 / 报价表参考</th>
                    <th className="min-w-[126px] whitespace-nowrap px-2.5 py-2.5">采购 / 到货进度</th>
                    <th className="min-w-[168px] whitespace-nowrap px-2.5 py-2.5">国内发货单号 / 备注</th>
                    <th className="min-w-[72px] whitespace-nowrap px-2.5 py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row) => {
                    const cover = (row.item.images || [])[0];
                    const stMeta = STAGE_LABEL[row.order.stage] || STAGE_LABEL.purchase;
                    const isSaving = savingItemKey === row.key;
                    const canSelect = Boolean(
                      !readOnly &&
                        !row.isQuoteStage &&
                        row.order.access?.can_edit_procurement &&
                        row.meta.status !== "没买到",
                    );
                    const canEdit = Boolean(
                      !readOnly && !row.isQuoteStage && row.order.access?.can_edit_procurement,
                    );
                    const matchedSupId =
                      supplierIdByName.get((row.item.supplier_name || "").trim().toLowerCase()) || 0;
                    const safeLink = safeExternalHttpUrl(row.item.supplier_link);

                    return (
                      <tr
                        key={row.key}
                        className={`align-top transition hover:bg-slate-50/70 ${
                          selectedKeys.has(row.key)
                            ? "bg-[#2F567E]/[0.04]"
                            : row.meta.shortageAlert || row.order.rework_required
                              ? "bg-rose-50/25"
                              : ""
                        }`}
                      >
                        <td className="px-2.5 py-2.5 text-center">
                          {canSelect && (
                            <input
                              type="checkbox"
                              aria-label={`选择 ${row.order.order_no} ${row.sku}`}
                              checked={selectedKeys.has(row.key)}
                              onChange={() => toggleSelectKey(row.key)}
                              className="mt-1 h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                            />
                          )}
                        </td>

                        {/* Order & Stage */}
                        <td className="px-2.5 py-2.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onOpenOrderDetail(row.order)}
                              className="font-mono text-xs font-bold text-[#2F567E] hover:underline"
                            >
                              {row.order.order_no}
                            </button>
                            {(row.order.priority === "urgent" || row.order.priority === "high") && (
                              <span className={`rounded px-1 py-0.5 text-[10px] font-semibold ${PRIORITY_BADGE[row.order.priority]}`}>
                                {row.order.priority === "urgent" ? "急" : "高"}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${stMeta.cls}`}>
                              {stMeta.label}
                            </span>
                            {row.order.rework_required && (
                              <span
                                className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700"
                                title={row.order.rework_reason || "采购异常待重采"}
                              >
                                退回重采
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-400">
                            {formatUserDisplayName(row.order.owner_name) || "-"}
                            {row.order.settlement_month ? ` · ${row.order.settlement_month}` : ""}
                          </div>
                        </td>

                        {/* SKU & Photo */}
                        <td className="px-2.5 py-2.5">
                          <div className="flex items-start gap-2">
                            {cover ? (
                              <button
                                type="button"
                                onClick={() => setZoomPhoto(cover.url || cover.thumbnail_url)}
                                className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 hover:border-[#2F567E]"
                                title="点击放大产品图"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={cover.thumbnail_url || cover.url} alt="" className="h-full w-full object-cover" />
                              </button>
                            ) : (
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-100 bg-slate-50 text-slate-300">
                                <ImageOff className="h-4 w-4" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <span className="font-mono text-xs font-bold text-slate-900">
                                  {row.sku}
                                </span>
                                {isSaving && <Loader2 className="h-3 w-3 animate-spin text-[#2F567E]" />}
                              </div>
                              {row.item.specification && (
                                <div className="mt-0.5 max-w-[180px] truncate text-[11px] text-slate-500" title={row.item.specification}>
                                  {row.item.specification}
                                </div>
                              )}
                              {row.meta.shortageAlert && (
                                <div className="mt-1 inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  {row.meta.shortageNote || "已缺货预警"}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Effective Quantity */}
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums">
                          <div className="whitespace-nowrap text-xs font-bold text-slate-900">
                            {row.meta.effQty} {row.item.unit || "件"}
                          </div>
                          {(row.item.cancelled_quantity || 0) > 0 && (
                            <div className="whitespace-nowrap text-[10px] font-medium text-amber-700">
                              已退 {row.item.cancelled_quantity}
                            </div>
                          )}
                        </td>

                        {/* Supplier Combobox + Link */}
                        <td className="px-2.5 py-2.5">
                          {canEdit ? (
                            <div className="space-y-1">
                              <SupplierInlineSelect
                                suppliers={suppliers}
                                value={matchedSupId}
                                pendingName={matchedSupId ? "" : row.item.supplier_name || ""}
                                onChange={(_id, sup) =>
                                  void patchSingleItem(row, {
                                    order_item_id: row.item.id,
                                    supplier_name: sup?.name || "",
                                  })
                                }
                                onUseName={(name) =>
                                  void patchSingleItem(
                                    row,
                                    { order_item_id: row.item.id, supplier_name: name, auto_create_supplier: true },
                                    undefined,
                                    { refreshSuppliers: true },
                                  )
                                }
                              />
                              {safeLink && (
                                <a
                                  href={safeLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-[#2F567E] hover:underline"
                                >
                                  打开商品链接
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              )}
                            </div>
                          ) : (
                            <div className="text-xs text-slate-700">
                              {row.item.supplier_name || (
                                <span className="text-slate-400">待寻源指定</span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Purchase Price + Quote Sheet Trigger */}
                        <td className="px-2.5 py-2.5">
                          {canEdit ? (
                            <div>
                              <div className="flex items-center gap-1">
                                <select
                                  aria-label="采购币种"
                                  value={(row.item.purchase_currency || "CNY").toUpperCase()}
                                  disabled={isSaving}
                                  onChange={(e) =>
                                    void patchSingleItem(row, {
                                      order_item_id: row.item.id,
                                      purchase_currency: e.target.value,
                                    })
                                  }
                                  className="h-8 w-[78px] shrink-0 rounded-md border border-slate-200 bg-white pl-2 pr-1 text-xs font-semibold outline-none focus:border-[#2F567E]"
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
                                  defaultValue={row.item.purchase_price > 0 ? String(row.item.purchase_price) : ""}
                                  key={`${row.key}-dp-${row.item.purchase_price}`}
                                  placeholder={row.missingCost ? "必填底价" : "底价"}
                                  {...requiredFieldDataAttrs(false, row.missingCost)}
                                  onBlur={(e) => {
                                    const raw = e.target.value.trim();
                                    const val = raw === "" ? 0 : Number(raw);
                                    if (!Number.isFinite(val) || val < 0 || val === (row.item.purchase_price || 0)) return;
                                    void patchSingleItem(row, {
                                      order_item_id: row.item.id,
                                      purchase_price: val,
                                    });
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                                  }}
                                  className={`h-8 w-24 rounded-md border px-2 text-right font-mono text-xs font-semibold outline-none transition focus:border-[#2F567E] ${requiredFieldClass({
                                    missing: row.missingCost,
                                    normalClass: "border-slate-200 bg-white",
                                  })}`}
                                />
                              </div>
                              <InlineQuotePriceTrigger
                                sku={row.sku}
                                currentPrice={row.item.purchase_price || 0}
                                currentSupplier={row.item.supplier_name || ""}
                                summary={quoteMatches[row.sku]}
                                bindingCount={quoteBindingCount}
                                loading={loadingMatches}
                                align="left"
                                onApplyMatch={(match) => applyQuoteMatchToRow(row, match)}
                                onOpenFullPicker={() => onOpenQuoteSheetLookup(row.sku)}
                              />
                            </div>
                          ) : (
                            <div className="text-xs">
                              {row.item.purchase_price > 0 ? (
                                <span className="font-mono font-semibold text-emerald-700">
                                  {formatPurchaseMoney(row.item.purchase_currency, row.item.purchase_price)}
                                </span>
                              ) : (
                                <span className="font-medium text-amber-700">待录报价</span>
                              )}
                              {quoteMatches[row.sku]?.min_supplier_price ? (
                                <div className="mt-0.5 text-[10.5px] text-teal-700">
                                  报价表最低{" "}
                                  {formatPurchaseMoney(
                                    quoteMatches[row.sku].latest_supplier_currency,
                                    quoteMatches[row.sku].min_supplier_price || 0,
                                  )}
                                </div>
                              ) : null}
                            </div>
                          )}
                        </td>

                        {/* Purchase / Arrival Progress */}
                        <td className="px-2.5 py-2.5">
                          {row.isQuoteStage ? (
                            <button
                              type="button"
                              disabled={readOnly || !row.order.access?.can_edit_supplier_quotes}
                              onClick={() => onOpenSupplierQuoteModal(row.order)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-40"
                            >
                              <FileSpreadsheet className="h-3.5 w-3.5" />
                              录入报价
                            </button>
                          ) : row.receivingGap ? (
                            <div className="space-y-1">
                              <span
                                className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                  row.receivingGap.isArrived
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : row.receivingGap.isPartial
                                      ? "border-amber-200 bg-amber-50 text-amber-800"
                                      : "border-rose-200 bg-rose-50 text-rose-700"
                                }`}
                              >
                                {row.receivingGap.isArrived
                                  ? `✓ 已齐 ${row.receivingGap.received}/${row.receivingGap.expected}`
                                  : `已到 ${row.receivingGap.received}/${row.receivingGap.expected} · 缺${row.receivingGap.missingQty}`}
                              </span>
                            </div>
                          ) : canEdit ? (
                            <div className="space-y-1">
                              <select
                                aria-label="采购状态"
                                value={row.meta.status}
                                disabled={isSaving}
                                onChange={(e) => {
                                  const nextStatus = e.target.value as TradePurchaseStatus;
                                  const nextQty =
                                    nextStatus === "已采购"
                                      ? row.meta.effQty
                                      : nextStatus === "待采购" || nextStatus === "没买到"
                                        ? 0
                                        : Math.max(1, Math.floor(row.meta.effQty / 2));
                                  void patchSingleItem(row, {
                                    order_item_id: row.item.id,
                                    purchase_status: nextStatus,
                                    purchased_qty: nextQty,
                                  });
                                }}
                                className={`h-8 w-full rounded-md border px-2 text-xs font-semibold outline-none ${purchaseStatusBadgeClass(row.meta.status)}`}
                              >
                                {PURCHASE_STATUS_OPTIONS.filter(
                                  (st) => st !== "没买到" || row.isPurchaseStage || row.isReceivingStage,
                                ).map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                              {row.meta.status === "部分采购" && row.meta.effQty > 1 && (
                                <div className="flex items-center gap-1 whitespace-nowrap text-[11px] text-amber-800">
                                  <span className="shrink-0">已采</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={row.meta.effQty}
                                    defaultValue={row.meta.purchasedQty}
                                    key={`${row.key}-pq-${row.meta.purchasedQty}`}
                                    onBlur={(e) => {
                                      const val = Math.max(0, Number(e.target.value) || 0);
                                      if (val === row.meta.purchasedQty) return;
                                      void patchSingleItem(row, {
                                        order_item_id: row.item.id,
                                        purchased_qty: val,
                                      });
                                    }}
                                    className="h-6 w-12 shrink-0 rounded border border-amber-300 bg-white px-1 text-right font-mono text-[11px] font-bold"
                                  />
                                  <span className="shrink-0 tabular-nums">/{row.meta.effQty}</span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${purchaseStatusBadgeClass(row.meta.status)}`}>
                              {row.meta.status}
                            </span>
                          )}
                        </td>

                        {/* Domestic Tracking / Notes */}
                        <td className="px-2.5 py-2.5 text-xs">
                          {trackingEditKey === row.key && canEdit ? (
                            <div className="space-y-1 rounded-lg border border-[#2F567E]/30 bg-sky-50/40 p-1.5">
                              <div className="flex gap-1">
                                <input
                                  value={trackingDraft.carrier}
                                  onChange={(e) => setTrackingDraft((d) => ({ ...d, carrier: e.target.value }))}
                                  placeholder="快递"
                                  className="h-7 w-14 rounded border border-slate-200 bg-white px-1.5 text-[11px]"
                                />
                                <input
                                  value={trackingDraft.trackingNo}
                                  onChange={(e) => setTrackingDraft((d) => ({ ...d, trackingNo: e.target.value }))}
                                  placeholder="单号"
                                  className="h-7 min-w-0 flex-1 rounded border border-slate-200 bg-white px-1.5 font-mono text-[11px]"
                                />
                              </div>
                              <input
                                value={trackingDraft.note}
                                onChange={(e) => setTrackingDraft((d) => ({ ...d, note: e.target.value }))}
                                placeholder="备注"
                                className="h-7 w-full rounded border border-slate-200 bg-white px-1.5 text-[11px]"
                              />
                              <div className="flex justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => setTrackingEditKey(null)}
                                  className="h-6 rounded border border-slate-200 bg-white px-2 text-[10px] text-slate-600"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTrackingEditKey(null);
                                    void patchSingleItem(row, {
                                      order_item_id: row.item.id,
                                      supplier_carrier: trackingDraft.carrier.trim(),
                                      supplier_tracking_no: trackingDraft.trackingNo.trim(),
                                      purchase_note: trackingDraft.note.trim(),
                                    });
                                  }}
                                  className="h-6 rounded bg-[#2F567E] px-2 text-[10px] font-semibold text-white"
                                >
                                  保存
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              {row.meta.supplierTrackingNo ? (
                                <div className="flex items-center gap-1">
                                  <span className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-medium text-slate-600">
                                    {row.meta.supplierCarrier || "快递"}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void copyTracking(row.key, row.meta.supplierTrackingNo)}
                                    className="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold text-[#2F567E] hover:underline"
                                    title="点击复制单号"
                                  >
                                    {row.meta.supplierTrackingNo}
                                    {copiedKey === row.key ? (
                                      <Check className="h-3 w-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-2.5 w-2.5 opacity-60" />
                                    )}
                                  </button>
                                </div>
                              ) : null}
                              {row.meta.purchaseNote && (
                                <div className="max-w-[175px] truncate text-[11px] text-slate-500" title={row.meta.purchaseNote}>
                                  {row.meta.purchaseNote}
                                </div>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTrackingEditKey(row.key);
                                    setTrackingDraft({
                                      carrier: row.meta.supplierCarrier,
                                      trackingNo: row.meta.supplierTrackingNo,
                                      eta: row.meta.expectedArrivalDate,
                                      note: row.meta.purchaseNote,
                                    });
                                  }}
                                  className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-slate-400 hover:text-[#2F567E]"
                                >
                                  <Truck className="h-3 w-3" />
                                  {row.meta.supplierTrackingNo || row.meta.purchaseNote ? "编辑单号/备注" : "+ 填单号/备注"}
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Row Actions */}
                        <td className="px-2.5 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() =>
                                  void patchSingleItem(
                                    row,
                                    {
                                      order_item_id: row.item.id,
                                      shortage_alert: !row.meta.shortageAlert,
                                      shortage_note: !row.meta.shortageAlert ? "供应商缺货/交期异常，请与客户确认" : "",
                                    },
                                    !row.meta.shortageAlert
                                      ? `已发送 ${row.sku} 缺货预警给业务员与管理员。`
                                      : `已取消 ${row.sku} 缺货预警。`,
                                  )
                                }
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition ${
                                  row.meta.shortageAlert
                                    ? "border-rose-300 bg-rose-50 text-rose-700"
                                    : "border-slate-200 bg-white text-slate-400 hover:border-rose-300 hover:text-rose-600"
                                }`}
                                title={row.meta.shortageAlert ? "取消缺货预警" : "发送缺货预警通知业务员"}
                              >
                                <BellRing className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenOrderDetail(row.order)}
                              className="inline-flex h-7 items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                            >
                              详情
                              <ChevronRight className="h-3 w-3" />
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
        </>
      )}

      {/* Consolidate Formal PO Modal (module-gated by procurement) */}
      {canConsolidateFormalPO && consolidateModalOpen && selectedRows.length > 0 && (
        <div
          className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4"
          onClick={() => {
            if (!consolidateBusy) setConsolidateModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="合并生成正式采购订单"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-4 py-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <FilePlus2 className="h-4 w-4 text-[#2F567E]" />
                  合并生成正式采购订单 (PO)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  将选中的 {selectedRows.length} 项待采明细（跨{" "}
                  {new Set(selectedRows.map((r) => r.order.id)).size} 笔外贸订单）合并为 1 张正式 PO 并双向回写。
                </p>
              </div>
              <button
                type="button"
                disabled={consolidateBusy}
                onClick={() => setConsolidateModalOpen(false)}
                aria-label="关闭弹窗"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
              {hasConflictingSuppliers && (
                <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      当前勾选明细包含 {distinctSelectedSuppliers.length} 个不同供应商，正式 PO 仅支持同一供应商合并。点击下方快捷筛选仅保留单一供应商：
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {distinctSelectedSuppliers.map((sup) => (
                      <button
                        key={sup.name}
                        type="button"
                        onClick={() => {
                          const kept = selectedRows
                            .filter(
                              (r) =>
                                (r.item.supplier_name || "").trim().toLowerCase() ===
                                sup.name.toLowerCase(),
                            )
                            .map((r) => r.key);
                          setSelectedKeys(new Set(kept));
                          setConsolidateSupplierId(sup.supplierId || 0);
                          setConsolidateError("");
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        仅保留「{sup.name}」({sup.count}项)
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  目标供应商 <span className="text-rose-500">*</span>
                </label>
                <SupplierInlineSelect
                  suppliers={suppliers}
                  value={consolidateSupplierId}
                  pendingName={
                    consolidateSupplierId
                      ? ""
                      : distinctSelectedSuppliers.length === 1
                        ? distinctSelectedSuppliers[0].name
                        : ""
                  }
                  onChange={(id) => {
                    setConsolidateSupplierId(id);
                    setConsolidateError("");
                  }}
                  onUseName={(name) => {
                    const matchedId = supplierIdByName.get(name.trim().toLowerCase()) || 0;
                    if (matchedId > 0) {
                      setConsolidateSupplierId(matchedId);
                      setConsolidateError("");
                    } else {
                      setConsolidateSupplierId(0);
                      setConsolidateError(
                        `供应商「${name}」尚未建档，请从下拉列表选择已建档的正式供应商。`,
                      );
                    }
                  }}
                />
                {consolidateSupplierId === 0 && distinctSelectedSuppliers.length === 1 && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    原填写的供应商「{distinctSelectedSuppliers[0].name}」未匹配到正式供应商主档，请在上方下拉选择已建档供应商。
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">采购币种</label>
                  <select
                    value={consolidateCurrency}
                    onChange={(e) => setConsolidateCurrency(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold outline-none focus:border-[#2F567E]"
                  >
                    {PURCHASE_CURRENCY_OPTIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">预计到货日期</label>
                  <input
                    type="date"
                    value={consolidateExpectedDate}
                    onChange={(e) => setConsolidateExpectedDate(e.target.value)}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">付款条款</label>
                  <input
                    value={consolidatePaymentTerms}
                    onChange={(e) => setConsolidatePaymentTerms(e.target.value)}
                    placeholder="如：款到发货 / 月结30天"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">合并采购备注</label>
                <input
                  value={consolidateNotes}
                  onChange={(e) => setConsolidateNotes(e.target.value)}
                  placeholder="选填，默认自动记录合并的外贸订单数量与明细数"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={consolidateAutoSubmit}
                  onChange={(e) => setConsolidateAutoSubmit(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                />
                <span>生成后立即提交为正式采购订单（不勾选则保存为草稿供复核）</span>
              </label>

              <div className="overflow-hidden rounded-xl border border-slate-200/80">
                <div className="bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
                  待合并明细清单（{selectedRows.length} 项）
                </div>
                <div className="max-h-44 divide-y divide-slate-100 overflow-y-auto">
                  {selectedRows.map((row) => (
                    <div
                      key={row.key}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-mono font-bold text-[#2F567E]">
                          {row.order.order_no}
                        </span>
                        <span className="mx-1.5 text-slate-300">/</span>
                        <span className="font-mono font-semibold text-slate-800">{row.sku}</span>
                        {row.item.supplier_name && (
                          <span className="ml-2 text-slate-400">{row.item.supplier_name}</span>
                        )}
                      </div>
                      <div className="shrink-0 font-mono tabular-nums text-slate-700">
                        ×{row.meta.effQty}
                        {row.item.purchase_price > 0
                          ? ` · ${formatPurchaseMoney(row.item.purchase_currency, row.item.purchase_price)}`
                          : " · 待录价"}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {consolidateError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                  <span>{consolidateError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-3">
              <button
                type="button"
                disabled={consolidateBusy}
                onClick={() => setConsolidateModalOpen(false)}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={
                  consolidateBusy ||
                  hasConflictingSuppliers ||
                  consolidateSupplierId <= 0
                }
                onClick={() => void handleConsolidateFormalPo()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-45"
              >
                {consolidateBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {consolidateBusy ? "正在合并生成..." : "确认合并生成正式 PO"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Modal */}
      {batchModalOpen && selectedTargets.length > 0 && (
        <TradePurchaseBatchModal
          targets={selectedTargets}
          suppliers={suppliers}
          onClose={() => setBatchModalOpen(false)}
          onSuccess={async (res) => {
            setSelectedKeys(new Set());
            if (res.created_suppliers?.length) onRefreshSuppliers();
            onNotice(
              `批量采购完成：更新 ${res.updated_items} 项（${res.updated_orders} 笔订单）${
                res.advanced_orders > 0 ? `，自动推进 ${res.advanced_orders} 笔至仓库到货` : ""
              }。`,
            );
            await loadQueue(true);
            await onRefreshGlobalData();
          }}
        />
      )}

      {/* Photo Zoom Lightbox */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <button
            type="button"
            onClick={() => setZoomPhoto(null)}
            className="absolute right-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            aria-label="关闭大图"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomPhoto}
            alt="产品参考图"
            className="max-h-[88dvh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
