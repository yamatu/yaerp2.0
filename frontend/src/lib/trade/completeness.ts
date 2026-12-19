import type { TradeOrder, TradeOrderItem, TradeOrderMissingField, TradeOrderProfitCheck } from "@/types";
import { tradeItemExcluded } from "@/lib/tradeItems";

export interface OrderReceivingItemGap {
  id: number;
  lineNo: number;
  sku: string;
  productName: string;
  expected: number;
  received: number;
  missingQty: number;
  isArrived: boolean;
  isPartial: boolean;
  receiptStatus: string;
}

export interface OrderReceivingProgress {
  totalItems: number;
  arrivedItems: number;
  missingItemCount: number;
  partialItemCount: number;
  totalQty: number;
  receivedQty: number;
  missingQty: number;
  pct: number;
  state: "complete" | "partial" | "pending" | "empty";
  items: OrderReceivingItemGap[];
  missingItems: OrderReceivingItemGap[];
}

export function getItemReceivingGap(item: TradeOrderItem): OrderReceivingItemGap | null {
  const origQty = Math.max(0, Number(item.quantity) || 0);
  const cancelledQty = Math.min(origQty, Math.max(0, Number(item.cancelled_quantity) || 0));
  const expected = Math.max(0, origQty - cancelledQty);
  const status = (item.status || "").trim();
  if (expected <= 0 || tradeItemExcluded(item) || status === "没买到") {
    return null;
  }
  const receiptStatus = String(item.workflow_data?.receipt_status || "").trim();
  const rawReceived = Math.max(0, Number(item.received_quantity) || 0);
  // If received_quantity was explicitly recorded as > 0 yet still below expected
  // (e.g. order quantity was raised after an earlier full receipt), do not mask the gap.
  const isArrived = rawReceived >= expected || (receiptStatus === "全部到货" && rawReceived === 0);
  const received = isArrived ? Math.max(rawReceived, expected) : Math.min(rawReceived, expected);
  const missingQty = isArrived ? 0 : Math.max(0, expected - received);
  const isPartial = !isArrived && received > 0;
  return {
    id: item.id,
    lineNo: item.line_no || 0,
    sku: (item.sku || "").trim() || (item.product_name || "").trim() || "未填型号",
    productName: (item.product_name || "").trim(),
    expected,
    received,
    missingQty,
    isArrived,
    isPartial,
    receiptStatus,
  };
}

export function getOrderReceivingProgress(order: TradeOrder): OrderReceivingProgress {
  const rawItems = order.items || [];
  const gaps: OrderReceivingItemGap[] = [];
  for (const item of rawItems) {
    const gap = getItemReceivingGap(item);
    if (gap) gaps.push(gap);
  }
  if (gaps.length === 0) {
    return {
      totalItems: 0,
      arrivedItems: 0,
      missingItemCount: 0,
      partialItemCount: 0,
      totalQty: 0,
      receivedQty: 0,
      missingQty: 0,
      pct: 0,
      state: "empty",
      items: [],
      missingItems: [],
    };
  }
  let arrivedItems = 0;
  let partialItemCount = 0;
  let totalQty = 0;
  let receivedQty = 0;
  let missingQty = 0;
  const missingItems: OrderReceivingItemGap[] = [];
  for (const g of gaps) {
    totalQty += g.expected;
    receivedQty += Math.min(g.received, g.expected);
    missingQty += g.missingQty;
    if (g.isArrived) {
      arrivedItems += 1;
    } else {
      missingItems.push(g);
      if (g.isPartial) partialItemCount += 1;
    }
  }
  const rawPct = totalQty > 0 ? Math.round((receivedQty / totalQty) * 100) : 0;
  const state: OrderReceivingProgress["state"] =
    missingItems.length === 0 ? "complete" : receivedQty > 0 ? "partial" : "pending";
  const pct = state === "complete" ? 100 : state === "partial" ? Math.min(99, Math.max(1, rawPct)) : 0;
  return {
    totalItems: gaps.length,
    arrivedItems,
    missingItemCount: missingItems.length,
    partialItemCount,
    totalQty,
    receivedQty,
    missingQty,
    pct,
    state,
    items: gaps,
    missingItems,
  };
}

export function getOrderProfitMissingFields(order: TradeOrder): TradeOrderMissingField[] {
  if (!order.profit_check || order.profit_check.complete) return [];
  return order.profit_check.missing_fields || [];
}

export function getOrderProfitCheck(order: TradeOrder): TradeOrderProfitCheck | null {
  return order.profit_check || null;
}

export function isOrderProfitIncomplete(order: TradeOrder): boolean {
  if (order.stage === "cancelled") return false;
  return getOrderProfitMissingFields(order).length > 0;
}

export function isCompletedOrderIncomplete(order: TradeOrder): boolean {
  return order.stage === "completed" && isOrderProfitIncomplete(order);
}
