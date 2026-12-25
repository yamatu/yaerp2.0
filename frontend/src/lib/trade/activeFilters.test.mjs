import assert from "node:assert/strict";
import test from "node:test";
import {
  TradeOrderDetailCache,
  buildTradeActiveFilterChips,
  describeTradePeriodMode,
} from "./activeFilters.ts";

test("describeTradePeriodMode distinguishes current, historical, and all months unmistakably", () => {
  const current = describeTradePeriodMode("2026-12", "2026-12");
  assert.equal(current.kind, "current");
  assert.equal(current.isDefault, true);
  assert.equal(current.badgeLabel, "本月");
  assert.equal(current.monthLabel, "2026年12月");
  assert.equal(current.resetLabel, "");

  const historical = describeTradePeriodMode("2026-11", "2026-12");
  assert.equal(historical.kind, "historical");
  assert.equal(historical.isDefault, false);
  assert.equal(historical.badgeLabel, "历史账期");
  assert.equal(historical.monthLabel, "2026年11月");
  assert.equal(historical.resetLabel, "回到本月");

  const all = describeTradePeriodMode("all", "2026-12");
  assert.equal(all.kind, "all");
  assert.equal(all.isDefault, false);
  assert.equal(all.badgeLabel, "跨月");
  assert.equal(all.monthLabel, "全部月份");
  assert.equal(all.resetLabel, "切回本月");
});

test("buildTradeActiveFilterChips returns empty array when on current month with no filters", () => {
  const chips = buildTradeActiveFilterChips({
    activeView: "orders",
    orderMonth: "2026-12",
    currentMonth: "2026-12",
    search: "   ",
    showOnlyMine: false,
    ownerFilter: "all",
    customerFilter: "all",
    stageFilter: "all",
    receivingSubFilter: "all",
    completedSubFilter: "all",
    orderQuickFilter: "all",
  });
  assert.deepEqual(chips, []);
});

test("buildTradeActiveFilterChips surfaces non-default month and every active filter chip", () => {
  const chips = buildTradeActiveFilterChips({
    activeView: "orders",
    orderMonth: "2026-11",
    currentMonth: "2026-12",
    search: "6SL3352",
    showOnlyMine: false,
    ownerFilter: 7,
    ownerLabel: "Janice",
    customerFilter: 15,
    customerLabel: "肯尼亚Naresh",
    stageFilter: "receiving",
    stageLabel: "到货",
    receivingSubFilter: "incomplete",
    completedSubFilter: "all",
    orderQuickFilter: "urgent",
  });

  assert.equal(chips.length, 7);
  assert.deepEqual(
    chips.map((c) => `${c.key}:${c.label}=${c.value}`),
    [
      "month:账期=2026年11月",
      "search:关键词=6SL3352",
      "owner:业务员=Janice",
      "customer:客户=肯尼亚Naresh",
      "stage:环节=到货",
      "receiving_sub:到货进度=未到齐",
      "quick_filter:快捷视图=加急 / 高优",
    ],
  );
  assert.equal(chips[0].tone, "amber");
  assert.equal(chips[5].tone, "amber");
});

test("buildTradeActiveFilterChips handles all-months, completed missing-profit, and customers view", () => {
  const completedChips = buildTradeActiveFilterChips({
    activeView: "orders",
    orderMonth: "all",
    currentMonth: "2026-12",
    search: "",
    showOnlyMine: true,
    ownerFilter: "all",
    customerFilter: "all",
    stageFilter: "completed",
    stageLabel: "完成",
    completedSubFilter: "incomplete",
  });
  assert.deepEqual(
    completedChips.map((c) => `${c.key}:${c.value}`),
    ["month:全部月份", "mine:仅看我的", "stage:完成", "completed_sub:待补全"],
  );
  assert.equal(completedChips[0].tone, "indigo");

  // Sub-filters belonging to another stage must not leak
  const noLeakChips = buildTradeActiveFilterChips({
    activeView: "orders",
    orderMonth: "2026-12",
    currentMonth: "2026-12",
    search: "",
    showOnlyMine: false,
    ownerFilter: "all",
    customerFilter: "all",
    stageFilter: "purchase",
    stageLabel: "采购",
    receivingSubFilter: "incomplete",
    completedSubFilter: "incomplete",
  });
  assert.deepEqual(
    noLeakChips.map((c) => c.key),
    ["stage"],
  );

  // Customers view excludes order-only filters and includes credit-only filter
  const customerChips = buildTradeActiveFilterChips({
    activeView: "customers",
    orderMonth: "2026-11",
    currentMonth: "2026-12",
    search: "Naresh",
    showOnlyMine: true,
    ownerFilter: 7,
    customerFilter: 15,
    stageFilter: "receiving",
    customerOnlyCredit: true,
  });
  assert.deepEqual(
    customerChips.map((c) => c.key),
    ["search", "mine", "customer_credit"],
  );
});

test("TradeOrderDetailCache supports LRU eviction, TTL expiration, and invalidation", () => {
  const cache = new TradeOrderDetailCache(2, 5_000);
  const t0 = 1_000_000;

  cache.set(1, { id: 1, stage: "purchase" }, t0);
  cache.set(2, { id: 2, stage: "receiving" }, t0 + 10);
  // Touch order 1 so order 2 becomes oldest
  assert.deepEqual(cache.get(1, t0 + 20), { id: 1, stage: "purchase" });

  // Inserting order 3 evicts order 2
  cache.set(3, { id: 3, stage: "shipment" }, t0 + 30);
  assert.equal(cache.size, 2);
  assert.equal(cache.get(2, t0 + 40), null);
  assert.deepEqual(cache.get(1, t0 + 40), { id: 1, stage: "purchase" });
  assert.deepEqual(cache.get(3, t0 + 40), { id: 3, stage: "shipment" });

  // TTL expiration
  assert.equal(cache.get(1, t0 + 6_000), null);

  // Single invalidation & clear
  cache.invalidate(3);
  assert.equal(cache.get(3, t0 + 100), null);
  cache.set(4, { id: 4, stage: "completed" }, t0 + 200);
  cache.clear();
  assert.equal(cache.size, 0);
});
