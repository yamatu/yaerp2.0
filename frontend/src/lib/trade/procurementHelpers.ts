import type {
  TradeCallableQuote,
  TradeCustomer,
  TradeSalespersonOption,
} from "../../types";

function capitalizeDisplayName(name?: string | null): string {
  if (!name) return "";
  const trimmed = name.trim();
  if (!trimmed) return "";
  return trimmed.replace(/(^|[\s-])([a-z])/g, (_, sep: string, ch: string) => {
    return `${sep}${ch.toUpperCase()}`;
  });
}

export const SUPPLIER_WEBSITE_CHIPS = [
  "淘宝",
  "1688",
  "闲鱼",
  "工控网",
  "品牌官网",
  "微信/线下",
] as const;

export function resolveCustomerCooperationStage(
  customer: Pick<TradeCustomer, "cooperation_stage" | "confirmed_order_count" | "order_count">,
): "cooperating" | "unconverted" {
  if (customer.cooperation_stage === "cooperating") return "cooperating";
  if (customer.cooperation_stage === "unconverted") return "unconverted";
  if ((customer.confirmed_order_count || 0) > 0) return "cooperating";
  if ((customer.order_count || 0) > 0) return "cooperating";
  return "unconverted";
}

export function detectWebsiteNameFromUrl(rawUrl: string): string {
  const value = (rawUrl || "").trim().toLowerCase();
  if (!value) return "";
  if (
    value.includes("taobao.com") ||
    value.includes("tmall.com") ||
    value.includes("tb.cn")
  ) {
    return value.includes("2.taobao.com") ? "闲鱼" : "淘宝";
  }
  if (value.includes("1688.com")) return "1688";
  if (value.includes("goofish.com")) return "闲鱼";
  if (value.includes("gongkong.com")) return "工控网";
  return "";
}

export function formatSalespersonOptionLabel(
  option: Pick<TradeSalespersonOption, "id" | "username" | "display_name">,
  currentUserId?: number,
): string {
  const base =
    (option.display_name || "").trim() ||
    capitalizeDisplayName(option.username) ||
    `用户 #${option.id}`;
  return currentUserId && option.id === currentUserId ? `${base}（我）` : base;
}

export interface CallableQuoteMappedItem {
  sku: string;
  product_name: string;
  specification: string;
  quantity: string;
  unit: string;
  target_price: string;
  weight_kg: string;
  description: string;
  source_callable_quote_id: number;
  source_quote_code: string;
  images: Array<{ id: number; preview: string }>;
}

/**
 * Pure mapper from a zero-cost TradeCallableQuote into an inquiry/order draft item.
 * Guarantees no supplier/cost/website/link/profit keys are ever mapped or exposed.
 */
export function mapCallableQuoteToDraftItem(
  quote: TradeCallableQuote,
): CallableQuoteMappedItem {
  return {
    sku: (quote.sku || quote.product_name || "").trim(),
    product_name: (quote.product_name || quote.sku || "").trim(),
    specification: (quote.specification || "").trim(),
    quantity: String(quote.quantity && quote.quantity > 0 ? quote.quantity : 1),
    unit: (quote.unit || "件").trim() || "件",
    target_price:
      quote.callable_unit_price > 0 ? String(quote.callable_unit_price) : "",
    weight_kg: quote.weight_kg > 0 ? String(quote.weight_kg) : "",
    description: (quote.public_notes || "").trim(),
    source_callable_quote_id: quote.id,
    source_quote_code: quote.quote_code || "",
    images: (quote.images || [])
      .filter((img) => img.attachment_id > 0)
      .map((img) => ({
        id: img.attachment_id,
        preview: img.thumbnail_url || img.url,
      })),
  };
}
