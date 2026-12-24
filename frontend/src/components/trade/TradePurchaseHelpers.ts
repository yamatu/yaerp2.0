import { tradeItemExcluded } from "@/lib/tradeItems";
import type { TradeOrder, TradeOrderItem, TradePurchaseStatus } from "@/types";

export const PURCHASE_STATUS_OPTIONS: TradePurchaseStatus[] = [
  "待采购",
  "部分采购",
  "已采购",
  "没买到",
];

export const PURCHASE_CURRENCY_OPTIONS = [
  "CNY",
  "USD",
  "EUR",
  "HKD",
  "GBP",
  "JPY",
] as const;

export const DOMESTIC_SUPPLIER_CARRIERS = [
  "顺丰",
  "圆通",
  "中通",
  "韵达",
  "申通",
  "极兔",
  "京东",
  "德邦",
  "跨越",
  "EMS",
  "自提/送货",
] as const;

export function getItemEffectiveQty(item: TradeOrderItem): number {
  const orig = Math.max(0, Number(item.quantity) || 0);
  const cancelled = Math.min(orig, Math.max(0, Number(item.cancelled_quantity) || 0));
  return Math.max(0, orig - cancelled);
}

export function normalizePurchaseStatusClient(raw: unknown): TradePurchaseStatus {
  const text = String(raw || "").trim();
  if (["已采购", "已下单", "生产中", "已完成"].includes(text)) return "已采购";
  if (text === "部分采购") return "部分采购";
  if (text === "没买到") return "没买到";
  return "待采购";
}

export interface ItemProcurementMeta {
  status: TradePurchaseStatus;
  effQty: number;
  purchasedQty: number;
  supplierCarrier: string;
  supplierTrackingNo: string;
  purchaseOrderNo: string;
  purchaseDate: string;
  expectedArrivalDate: string;
  purchaseNote: string;
  shortageAlert: boolean;
  shortageNote: string;
}

export function getItemProcurementMeta(item: TradeOrderItem): ItemProcurementMeta {
  const wf = (item.workflow_data || {}) as Record<string, unknown>;
  const effQty = getItemEffectiveQty(item);
  const status = normalizePurchaseStatusClient(wf.purchase_status || item.status);
  const rawPurchasedQty = Number(wf.purchased_qty);
  let purchasedQty = Number.isFinite(rawPurchasedQty) && rawPurchasedQty > 0 ? rawPurchasedQty : 0;
  if (status === "已采购" && purchasedQty <= 0 && effQty > 0) {
    purchasedQty = effQty;
  }
  if (status === "没买到") {
    purchasedQty = 0;
  }
  return {
    status,
    effQty,
    purchasedQty,
    supplierCarrier: String(wf.supplier_carrier || "").trim(),
    supplierTrackingNo: String(wf.supplier_tracking_no || "").trim(),
    purchaseOrderNo: String(wf.purchase_order_no || "").trim(),
    purchaseDate: String(wf.purchase_date || "").trim(),
    expectedArrivalDate: String(wf.expected_arrival_date || "").trim(),
    purchaseNote: String(wf.purchase_note || "").trim(),
    shortageAlert: Boolean(wf.shortage_alert),
    shortageNote: String(wf.shortage_note || "").trim(),
  };
}

export interface OrderPurchaseProgress {
  totalItems: number;
  boughtItems: number;
  partialItems: number;
  pendingItems: number;
  notBoughtItems: number;
  missingCostItems: number;
  trackedItems: number;
  shortageAlertItems: number;
  totalQty: number;
  purchasedQty: number;
  costByCurrency: Array<{ currency: string; amount: number }>;
  pct: number;
  isAllBought: boolean;
}

export function getOrderPurchaseProgress(order: TradeOrder): OrderPurchaseProgress {
  const items = order.items || [];
  let totalItems = 0;
  let boughtItems = 0;
  let partialItems = 0;
  let pendingItems = 0;
  let notBoughtItems = 0;
  let missingCostItems = 0;
  let trackedItems = 0;
  let shortageAlertItems = 0;
  let totalQty = 0;
  let purchasedQty = 0;
  const costMap = new Map<string, number>();

  for (const item of items) {
    const meta = getItemProcurementMeta(item);
    if (meta.status === "没买到") {
      notBoughtItems += 1;
      continue;
    }
    if (tradeItemExcluded(item) || meta.effQty <= 0) {
      continue;
    }
    totalItems += 1;
    totalQty += meta.effQty;
    purchasedQty += Math.min(meta.purchasedQty, meta.effQty);
    if (meta.status === "已采购") boughtItems += 1;
    else if (meta.status === "部分采购") partialItems += 1;
    else pendingItems += 1;

    if ((item.purchase_price || 0) > 0) {
      const cur = (item.purchase_currency || "CNY").toUpperCase();
      costMap.set(cur, (costMap.get(cur) || 0) + item.purchase_price * meta.effQty);
    } else {
      missingCostItems += 1;
    }
    if (meta.supplierTrackingNo) trackedItems += 1;
    if (meta.shortageAlert) shortageAlertItems += 1;
  }

  const pct =
    totalItems === 0
      ? 0
      : totalQty > 0
        ? Math.min(100, Math.round((purchasedQty / totalQty) * 100))
        : Math.round((boughtItems / totalItems) * 100);

  return {
    totalItems,
    boughtItems,
    partialItems,
    pendingItems,
    notBoughtItems,
    missingCostItems,
    trackedItems,
    shortageAlertItems,
    totalQty,
    purchasedQty,
    costByCurrency: Array.from(costMap.entries()).map(([currency, amount]) => ({
      currency,
      amount,
    })),
    pct,
    isAllBought: totalItems > 0 && boughtItems === totalItems,
  };
}

export function formatPurchaseMoney(currency: string | undefined, amount: number): string {
  const cur = (currency || "CNY").toUpperCase();
  const sym = cur === "CNY" ? "¥" : cur === "USD" ? "$" : cur === "EUR" ? "€" : `${cur} `;
  return `${sym}${Number(amount || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function purchaseStatusBadgeClass(status: TradePurchaseStatus): string {
  switch (status) {
    case "已采购":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "部分采购":
      return "border-amber-200 bg-amber-50 text-amber-800";
    case "没买到":
      return "border-rose-200 bg-rose-50 text-rose-700";
    default:
      return "border-slate-200 bg-slate-100 text-slate-700";
  }
}
