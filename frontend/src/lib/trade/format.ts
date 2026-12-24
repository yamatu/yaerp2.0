import { formatUserDisplayName } from "@/lib/formatUserName";
import type { TradeOrder, TradeStage } from "@/types";

export function formatTradeMoney(amount: number | undefined | null, currency = "CNY", digits = 2): string {
  const num = Number(amount ?? 0);
  const formatted = (Number.isFinite(num) ? num : 0).toLocaleString("zh-CN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return currency ? `${currency} ${formatted}` : formatted;
}

export function formatTradeNumber(amount: number | undefined | null, digits = 2): string {
  const num = Number(amount ?? 0);
  return (Number.isFinite(num) ? num : 0).toLocaleString("zh-CN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatTradePercent(pct: number | undefined | null): string {
  const num = Number(pct ?? 0);
  return `${(Number.isFinite(num) ? num : 0).toFixed(1)}%`;
}

export interface RoleAwareOrderCsvOptions {
  rows: TradeOrder[];
  stageLabel: (stage: TradeStage) => string;
  formatDestination: (country?: string, port?: string) => string;
  formatDealDate: (value?: string) => string;
  canViewCustomerIdentity: boolean;
  canViewCustomerPricing: boolean;
}

/**
 * Builds role-masked CSV content for orders so procurement users never receive
 * misleading zeroed customer/selling-price columns.
 */
export function buildRoleAwareOrdersCsv(opts: RoleAwareOrderCsvOptions): string {
  const escapeCell = (val: unknown) => {
    const s = String(val ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const columns: Array<{ header: string; value: (o: TradeOrder) => unknown }> = [
    { header: "业务单号", value: (o) => o.order_no },
    { header: "订单标题", value: (o) => o.title },
  ];

  if (opts.canViewCustomerIdentity) {
    columns.push(
      { header: "客户名称", value: (o) => o.customer_name || "" },
      { header: "客户公司", value: (o) => o.customer_company || "" },
    );
  }

  columns.push(
    { header: "当前环节", value: (o) => opts.stageLabel(o.stage) },
    { header: "负责职位", value: (o) => o.required_position_name || "" },
    { header: "SKU数", value: (o) => o.item_count },
    { header: "SKU预览", value: (o) => o.sku_preview || "" },
    { header: "目的国家/港口", value: (o) => opts.formatDestination(o.destination_country, o.destination_port) },
    { header: "成交日期", value: (o) => (o.deal_date ? opts.formatDealDate(o.deal_date) : "") },
  );

  if (opts.canViewCustomerPricing) {
    columns.push(
      { header: "计价模板", value: (o) => (o.pricing_mode === "ordoro_bundled" ? "Ordoro整单打包" : "逐项明细") },
      { header: "币种", value: (o) => o.currency || "" },
      { header: "客户实付", value: (o) => o.total_amount || 0 },
      { header: "结汇汇率", value: (o) => o.quote_exchange_rate_cny || "" },
    );
  }

  columns.push(
    { header: "货代网点", value: (o) => o.forwarder_hub || "" },
    { header: "发往货代状态", value: (o) => o.forwarder_status || "" },
    { header: "国内快递", value: (o) => o.domestic_carrier || "" },
    { header: "国内单号", value: (o) => o.domestic_tracking_no || "" },
    { header: "国际物流", value: (o) => o.shipping_carrier || "" },
    { header: "国际运单号", value: (o) => o.shipping_tracking_no || "" },
    { header: "Ordoro单号", value: (o) => o.ordoro_order_number || "" },
    { header: "来源", value: (o) => (o.source === "ordoro" ? "Ordoro" : o.source === "ai_import" ? "AI自动导入" : "手工录入") },
    { header: "业务员", value: (o) => formatUserDisplayName(o.owner_name) || "" },
  );

  const lines = [
    columns.map((c) => escapeCell(c.header)).join(","),
    ...opts.rows.map((o) => columns.map((c) => escapeCell(c.value(o))).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n");
}
