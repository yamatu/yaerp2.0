/**
 * Pure state helpers for Trade workspace prominent period controls,
 * unmistakable active-filter chips, and instant-open order detail LRU caching.
 */

export type TradePeriodKind = "current" | "historical" | "all";

export interface TradePeriodDescriptor {
  kind: TradePeriodKind;
  isDefault: boolean;
  /** Short prominent status tag inside the pill (e.g. "本月", "历史账期", "跨月"). */
  badgeLabel: string;
  /** Formatted period text (e.g. "2026年12月", "2026年11月", "全部月份"). */
  monthLabel: string;
  /** Prominent one-click return button text when not on current month. */
  resetLabel: string;
  /** Compact accessible summary string. */
  summaryText: string;
}

export function formatTradeMonthLabel(month: string): string {
  if (month === "all") return "全部月份";
  const [year, monthNumber] = month.split("-").map(Number);
  if (!year || !monthNumber) return month;
  return `${year}年${monthNumber}月`;
}

export function describeTradePeriodMode(
  orderMonth: string,
  currentMonth: string,
): TradePeriodDescriptor {
  if (orderMonth === "all") {
    return {
      kind: "all",
      isDefault: false,
      badgeLabel: "跨月",
      monthLabel: "全部月份",
      resetLabel: "切回本月",
      summaryText: "全部月份",
    };
  }
  const monthLabel = formatTradeMonthLabel(orderMonth);
  if (orderMonth === currentMonth) {
    return {
      kind: "current",
      isDefault: true,
      badgeLabel: "本月",
      monthLabel,
      resetLabel: "",
      summaryText: `${monthLabel} · 本月`,
    };
  }
  return {
    kind: "historical",
    isDefault: false,
    badgeLabel: "历史账期",
    monthLabel,
    resetLabel: "回到本月",
    summaryText: `历史账期：${monthLabel}`,
  };
}

export type ActiveFilterChipTone = "amber" | "indigo" | "blue" | "cyan" | "rose";

export type ActiveFilterChipKey =
  | "month"
  | "search"
  | "mine"
  | "owner"
  | "customer"
  | "stage"
  | "receiving_sub"
  | "completed_sub"
  | "quick_filter"
  | "customer_credit";

export interface TradeActiveFilterChip {
  key: ActiveFilterChipKey;
  label: string;
  value: string;
  tone: ActiveFilterChipTone;
}

export const QUICK_FILTER_LABELS: Record<string, string> = {
  actionable: "待我处理",
  forwarder_pending: "待发货代",
  forwarder_shanghai: "上海货代",
  forwarder_ningbo: "宁波货代",
  urgent: "加急 / 高优",
  ordoro_linked: "已联 Ordoro",
  ordoro_unlinked: "未联 Ordoro",
  missing_rate: "缺结汇汇率",
};

export interface BuildTradeActiveFiltersInput {
  activeView: string;
  orderMonth: string;
  currentMonth: string;
  search: string;
  showOnlyMine: boolean;
  ownerFilter: number | "all";
  ownerLabel?: string;
  customerFilter: number | "all";
  customerLabel?: string;
  stageFilter: string;
  stageLabel?: string;
  receivingSubFilter?: "all" | "incomplete" | "complete";
  completedSubFilter?: "all" | "incomplete" | "complete";
  orderQuickFilter?: string;
  customerOnlyCredit?: boolean;
}

export function buildTradeActiveFilterChips(
  input: BuildTradeActiveFiltersInput,
): TradeActiveFilterChip[] {
  const chips: TradeActiveFilterChip[] = [];
  const isOrders = input.activeView === "orders";
  const isCustomers = input.activeView === "customers";

  if (isOrders && input.orderMonth !== input.currentMonth) {
    if (input.orderMonth === "all") {
      chips.push({
        key: "month",
        label: "账期",
        value: "全部月份",
        tone: "indigo",
      });
    } else {
      chips.push({
        key: "month",
        label: "账期",
        value: formatTradeMonthLabel(input.orderMonth),
        tone: "amber",
      });
    }
  }

  const trimmedSearch = input.search.trim();
  if (trimmedSearch) {
    chips.push({
      key: "search",
      label: "关键词",
      value: trimmedSearch,
      tone: "blue",
    });
  }

  if (input.showOnlyMine) {
    chips.push({
      key: "mine",
      label: "负责范围",
      value: "仅看我的",
      tone: "blue",
    });
  }

  if (isOrders && input.ownerFilter !== "all") {
    chips.push({
      key: "owner",
      label: "业务员",
      value: (input.ownerLabel || "").trim() || `#${input.ownerFilter}`,
      tone: "blue",
    });
  }

  if (isOrders && input.customerFilter !== "all") {
    chips.push({
      key: "customer",
      label: "客户",
      value: (input.customerLabel || "").trim() || `#${input.customerFilter}`,
      tone: "blue",
    });
  }

  if (isOrders && input.stageFilter !== "all") {
    chips.push({
      key: "stage",
      label: "环节",
      value: (input.stageLabel || "").trim() || input.stageFilter,
      tone: input.stageFilter === "cancelled" ? "rose" : "cyan",
    });
  }

  if (
    isOrders &&
    input.stageFilter === "receiving" &&
    input.receivingSubFilter &&
    input.receivingSubFilter !== "all"
  ) {
    chips.push({
      key: "receiving_sub",
      label: "到货进度",
      value: input.receivingSubFilter === "incomplete" ? "未到齐" : "已到齐",
      tone: input.receivingSubFilter === "incomplete" ? "amber" : "cyan",
    });
  }

  if (
    isOrders &&
    input.stageFilter === "completed" &&
    input.completedSubFilter &&
    input.completedSubFilter !== "all"
  ) {
    chips.push({
      key: "completed_sub",
      label: "利润配置",
      value: input.completedSubFilter === "incomplete" ? "待补全" : "已齐全",
      tone: input.completedSubFilter === "incomplete" ? "amber" : "cyan",
    });
  }

  if (
    isOrders &&
    input.orderQuickFilter &&
    input.orderQuickFilter !== "all"
  ) {
    chips.push({
      key: "quick_filter",
      label: "快捷视图",
      value: QUICK_FILTER_LABELS[input.orderQuickFilter] || input.orderQuickFilter,
      tone: "indigo",
    });
  }

  if (isCustomers && input.customerOnlyCredit) {
    chips.push({
      key: "customer_credit",
      label: "客户筛选",
      value: "仅看有挂账余额",
      tone: "amber",
    });
  }

  return chips;
}

/**
 * Small bounded LRU + TTL cache for hydrated TradeOrder detail records.
 * Enables 0ms instant re-opening of recently viewed orders with background revalidation,
 * while invalidating cleanly on any write, refresh, or real-time WebSocket update.
 */
export class TradeOrderDetailCache<T> {
  private entries = new Map<number, { value: T; cachedAt: number }>();
  private maxSize: number;
  private ttlMs: number;

  constructor(maxSize = 25, ttlMs = 30_000) {
    this.maxSize = Math.max(1, maxSize);
    this.ttlMs = Math.max(1_000, ttlMs);
  }

  get(orderId: number, now = Date.now()): T | null {
    const hit = this.entries.get(orderId);
    if (!hit) return null;
    if (now - hit.cachedAt > this.ttlMs) {
      this.entries.delete(orderId);
      return null;
    }
    // Refresh recency for LRU ordering
    this.entries.delete(orderId);
    this.entries.set(orderId, hit);
    return hit.value;
  }

  set(orderId: number, value: T, now = Date.now()): void {
    if (this.entries.has(orderId)) {
      this.entries.delete(orderId);
    }
    this.entries.set(orderId, { value, cachedAt: now });
    while (this.entries.size > this.maxSize) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  invalidate(orderId: number): void {
    this.entries.delete(orderId);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
