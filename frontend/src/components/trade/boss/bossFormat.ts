export type OrderFilter = "all" | "profit" | "low_margin" | "loss" | "freight_loss" | "pending";
export type OrderSourceFilter = "all" | "ai_import" | "manual" | "excel_import" | "ordoro";
export type OrderSort = "date" | "profit_desc" | "profit_asc" | "margin_desc" | "margin_asc" | "revenue_desc";
export type OrderViewMode = "orders" | "models";

export type Delta = { text: string; up: boolean; good: boolean } | null;

export function money(currency: string, value: number) {
  return `${currency} ${Number(value || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function cny(value: number) {
  return money("CNY", value);
}

export function cnySymbol(value: number) {
  const num = Number(value || 0);
  const formatted = Math.abs(num).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-¥${formatted}` : `¥${formatted}`;
}

export function percent(value: number) {
  return `${Number(value || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}%`;
}

export function compact(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1e8) return `${+(value / 1e8).toFixed(2)}亿`;
  if (abs >= 1e4) return `${+(value / 1e4).toFixed(1)}万`;
  return `${+value.toFixed(0)}`;
}

export function formatDate(value?: string) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10) || "-";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function niceStep(raw: number) {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    if (factor * power >= raw) return factor * power;
  }
  return 10 * power;
}

export function profitTone(value: number) {
  if (value < -0.005) return "text-rose-600";
  if (value > 0.005) return "text-emerald-700";
  return "text-slate-600";
}

export function marginTone(margin: number, finalized = true) {
  if (!finalized) return "text-slate-400";
  if (margin < 0) return "text-rose-600";
  if (margin < 10) return "text-amber-600";
  return "text-emerald-700";
}

export function sourceLabel(source?: string) {
  switch (source) {
    case "ai_import":
      return "AI 自动导入";
    case "excel_import":
      return "表格导入";
    case "ordoro":
      return "Ordoro";
    default:
      return "手工录入";
  }
}

export function pricingModeLabel(mode?: string) {
  return mode === "ordoro_bundled" ? "Ordoro总价" : "明细报价";
}

export function formatQty(value: number, unit?: string) {
  const formatted = Number(value || 0).toLocaleString("zh-CN", {
    maximumFractionDigits: 2,
  });
  return unit ? `${formatted} ${unit}` : formatted;
}

export function relativeDelta(current: number, previous: number, higherIsBetter = true): Delta {
  if (Math.abs(previous) < 0.005) return null;
  const change = ((current - previous) / Math.abs(previous)) * 100;
  if (!Number.isFinite(change)) return null;
  const up = change >= 0;
  return {
    text: `${up ? "+" : ""}${change.toFixed(1)}%`,
    up,
    good: up === higherIsBetter,
  };
}

export function pointDelta(current: number, previous: number): Delta {
  const change = current - previous;
  if (!Number.isFinite(change)) return null;
  const up = change >= 0;
  return {
    text: `${up ? "+" : ""}${change.toFixed(1)} pct`,
    up,
    good: up,
  };
}

export function scrollToBossOrders() {
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    document.getElementById("boss-orders-section")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, 50);
}
