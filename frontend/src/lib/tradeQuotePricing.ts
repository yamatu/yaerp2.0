import type { TradePricingConfig, TradeQuoteAdjustMode } from "@/types";

export const DEFAULT_TRADE_PRICING_CONFIG: TradePricingConfig = {
  default_usd_cny_rate: 7.2,
  default_markup_percent: 15,
  monthly_exchange_rates: {},
  allow_sales_sku_lookup: true,
};

export function currentYearMonth(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function safeExternalHttpUrl(raw?: string | null): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const candidate = trimmed.toLowerCase().startsWith("www.") ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.host) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export function resolveMonthlyExchangeRate(
  config?: TradePricingConfig | null,
  currency = "USD",
  month?: string,
): number {
  const cur = (currency || "USD").trim().toUpperCase();
  if (cur === "CNY") return 1;
  const cfg = config || DEFAULT_TRADE_PRICING_CONFIG;
  const m = (month || currentYearMonth()).trim();
  const map = cfg.monthly_exchange_rates || {};
  if (map[m] && map[m][cur] > 0) return map[m][cur];
  const months = Object.keys(map).sort().reverse();
  for (const mk of months) {
    if (map[mk]?.[cur] > 0) return map[mk][cur];
  }
  switch (cur) {
    case "USD":
      return cfg.default_usd_cny_rate > 0 ? cfg.default_usd_cny_rate : 7.2;
    case "EUR":
      return 7.8;
    case "GBP":
      return 9.1;
    case "HKD":
      return 0.92;
    case "JPY":
      return 0.048;
    case "AUD":
      return 4.7;
    case "CAD":
      return 5.2;
    default:
      return cfg.default_usd_cny_rate > 0 ? cfg.default_usd_cny_rate : 7.2;
  }
}

export function roundQuote2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value > 0 && value < 1) return Math.round(value * 10000) / 10000;
  return Math.round(value * 100) / 100;
}

export function roundMoney2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function tradeQuoteAdjustModeLabel(mode?: string): string {
  switch ((mode || "").trim()) {
    case "supplier_bargain_keep_price":
      return "砍供应商价·保原报价";
    case "cut_margin_only":
      return "客户嫌贵·仅降利润%";
    case "supplier_bargain_keep_margin":
      return "砍供应商价·保原利润%";
    case "both_cut":
      return "供应商与利润双砍";
    default:
      return "首次报价";
  }
}

export interface QuotePricingCalcResult {
  costCurrency: string;
  costUnitPrice: number;
  costCNY: number;
  quoteCurrency: string;
  exchangeRate: number;
  baseCostInQuote: number;
  markupPercent: number;
  quotedUnitPrice: number;
  quotedUnitCNY: number;
  profitUnitCNY: number;
  profitUnitQuote: number;
  profitTotalCNY: number;
  profitTotalQuote: number;
  grossMarginPercent: number;
}

export function calculateSupplierQuotePricing(params: {
  costCurrency: string;
  costUnitPrice: number;
  quoteCurrency: string;
  exchangeRate: number;
  markupPercent?: number;
  quotedUnitPrice?: number;
  mode?: TradeQuoteAdjustMode | string;
  lockedQuotedUnitPrice?: number;
  preferQuotedPrice?: boolean;
  quantity?: number;
  config?: TradePricingConfig | null;
}): QuotePricingCalcResult {
  const costCur = (params.costCurrency || "CNY").trim().toUpperCase();
  const quoteCur = (params.quoteCurrency || "USD").trim().toUpperCase();
  const costUnit = Number.isFinite(params.costUnitPrice) ? Math.max(0, params.costUnitPrice) : 0;
  const qty = params.quantity && params.quantity > 0 ? params.quantity : 1;
  const rate =
    quoteCur === "CNY"
      ? 1
      : params.exchangeRate > 0
        ? params.exchangeRate
        : resolveMonthlyExchangeRate(params.config, quoteCur);

  const costRateToCNY =
    costCur === "CNY"
      ? 1
      : costCur === quoteCur
        ? rate
        : resolveMonthlyExchangeRate(params.config, costCur);
  const costCNY = costUnit * costRateToCNY;
  const baseCostInQuote = rate > 0 ? costCNY / rate : 0;

  let markup = Number.isFinite(params.markupPercent) ? (params.markupPercent as number) : 0;
  let quoted = Number.isFinite(params.quotedUnitPrice) ? Math.max(0, params.quotedUnitPrice as number) : 0;

  if (costUnit > 0 && rate > 0) {
    if (params.mode === "supplier_bargain_keep_price") {
      const locked = (params.lockedQuotedUnitPrice || 0) > 0 ? params.lockedQuotedUnitPrice! : quoted;
      quoted = roundQuote2(locked);
      markup = costCNY > 0 ? roundMoney2(((quoted * rate) / costCNY - 1) * 100) : 0;
    } else if (params.preferQuotedPrice && quoted > 0) {
      quoted = roundQuote2(quoted);
      markup = costCNY > 0 ? roundMoney2(((quoted * rate) / costCNY - 1) * 100) : 0;
    } else {
      quoted = roundQuote2(baseCostInQuote * (1 + markup / 100));
    }
  } else {
    quoted = 0;
  }

  const quotedUnitCNY = roundMoney2(quoted * rate);
  const profitUnitCNY = quoted > 0 ? roundMoney2(quotedUnitCNY - costCNY) : 0;
  const profitUnitQuote = quoted > 0 && rate > 0 ? roundMoney2(profitUnitCNY / rate) : 0;
  const profitTotalCNY = roundMoney2(profitUnitCNY * qty);
  const profitTotalQuote = roundMoney2(profitUnitQuote * qty);
  const grossMarginPercent = quotedUnitCNY > 0 ? roundMoney2((profitUnitCNY / quotedUnitCNY) * 100) : 0;

  return {
    costCurrency: costCur,
    costUnitPrice: costUnit,
    costCNY: roundMoney2(costCNY),
    quoteCurrency: quoteCur,
    exchangeRate: rate,
    baseCostInQuote: roundMoney2(baseCostInQuote),
    markupPercent: roundMoney2(markup),
    quotedUnitPrice: quoted,
    quotedUnitCNY,
    profitUnitCNY,
    profitUnitQuote,
    profitTotalCNY,
    profitTotalQuote,
    grossMarginPercent,
  };
}
