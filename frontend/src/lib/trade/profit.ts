import type { TradePricingMode } from "@/types";

export interface ClientProfitLineInput {
  quantity: number;
  cancelledQuantity?: number;
  cancelSettlement?: string;
  cancelFreightRefund?: number;
  salesPrice: number;
  freightAmount: number;
  purchasePrice: number;
  purchaseCurrency: string;
  costExchangeRate?: number;
}

export interface ClientProfitInput {
  pricingMode: TradePricingMode;
  ordoroGross: number;
  currency: string;
  rate: number;
  fee: number;
  quotedFreight?: number;
  actualFreightCNY: number;
  additionalCostOrderCur: number;
  creditApplied: number;
  lines: ClientProfitLineInput[];
}

export interface ClientProfitResult {
  isOrdoro: boolean;
  goods: number;
  freight: number;
  totalQty: number;
  effectiveQty: number;
  cancelledQty: number;
  netRevenue: number;
  netRevenueCNY: number;
  grossPayment: number;
  cashDue: number;
  productCostCNY: number;
  realFreightCNY: number;
  realAddCNY: number;
  totalCostCNY: number;
  profitCNY: number;
  margin: number;
  costKnown: boolean;
  rateMissing: boolean;
  cnyRate: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// Match buildTradeProfitSummary. Customer-paid fees are already in the Ordoro total.
export function calculateTradeProfitPreview(input: ClientProfitInput): ClientProfitResult {
  const cnyRate = input.currency.toUpperCase() === "CNY" ? 1 : Math.max(0, input.rate);
  const isOrdoro = input.pricingMode === "ordoro_bundled";
  const fee = Math.max(0, input.fee);
  const ordoroGross = Math.max(0, input.ordoroGross);

  let goods = 0;
  let freight = 0;
  let totalQty = 0;
  let effectiveQty = 0;
  let cancelledQty = 0;
  let shortageDeductExplicit = 0;
  let productCostCNY = 0;
  let costKnown = true;
  let activeLines = 0;

  const originalQty = input.lines.reduce((sum, l) => sum + Math.max(0, l.quantity), 0);
  for (const line of input.lines) {
    const origQty = Math.max(0, line.quantity);
    const cancelQty = Math.min(origQty, Math.max(0, line.cancelledQuantity ?? 0));
    const effQty = Math.max(0, origQty - cancelQty);
    const origFreight = Math.max(0, line.freightAmount);
    const refundFreight = Math.min(origFreight, Math.max(0, line.cancelFreightRefund ?? 0));
    const effFreight = Math.max(0, origFreight - refundFreight);

    totalQty += origQty;
    effectiveQty += effQty;
    cancelledQty += cancelQty;

    if (cancelQty > 0 || refundFreight > 0) {
      shortageDeductExplicit +=
        isOrdoro && line.salesPrice <= 0 && originalQty > 0
          ? round2((Math.max(0, ordoroGross - fee) * cancelQty) / originalQty)
          : round2(cancelQty * Math.max(0, line.salesPrice) + refundFreight);
    }

    if (effQty <= 0 && cancelQty > 0) continue;

    activeLines += 1;
    goods += effQty * Math.max(0, line.salesPrice);
    freight += effFreight;

    const unitPurchase = Math.max(0, line.purchasePrice);
    const purchase = effQty * unitPurchase;
    if (unitPurchase <= 0) costKnown = false;
    if (line.purchaseCurrency.toUpperCase() === "CNY") {
      productCostCNY += purchase;
    } else if (line.purchaseCurrency.toUpperCase() === input.currency.toUpperCase() && cnyRate > 0) {
      productCostCNY += purchase * cnyRate;
    } else if (line.costExchangeRate && line.costExchangeRate > 0 && cnyRate > 0) {
      productCostCNY += purchase * line.costExchangeRate * cnyRate;
    } else {
      costKnown = false;
    }
  }

  const cancelled = activeLines === 0 && cancelledQty > 0;
  if (!isOrdoro && !cancelled) freight += Math.max(0, input.quotedFreight || 0);
  const netRevenue = cancelled
    ? 0
    : isOrdoro
      ? Math.max(0, round2(ordoroGross - shortageDeductExplicit))
      : round2(goods + freight + fee);
  const grossPayment = netRevenue;
  const subtotal = Math.max(0, round2(netRevenue - fee));
  const displayGoods =
    isOrdoro && !goods && freight && freight <= subtotal ? round2(subtotal - freight) : goods;
  const displayFreight =
    isOrdoro && !freight && goods && goods <= subtotal ? round2(subtotal - goods) : freight;

  const cashDue = Math.max(0, grossPayment - Math.max(0, input.creditApplied));
  const netRevenueCNY = cnyRate > 0 ? netRevenue * cnyRate : 0;
  const realFreightCNY = activeLines > 0 ? Math.max(0, input.actualFreightCNY) : 0;
  const realAddCNY = activeLines > 0 && cnyRate > 0 ? Math.max(0, input.additionalCostOrderCur) * cnyRate : 0;
  if (!activeLines || ((isOrdoro || freight > 0) && !realFreightCNY)) costKnown = false;
  const totalCostCNY = productCostCNY + realFreightCNY + realAddCNY;
  const profitCNY = netRevenueCNY - totalCostCNY;

  return {
    isOrdoro,
    goods: displayGoods,
    freight: displayFreight,
    totalQty,
    effectiveQty,
    cancelledQty,
    netRevenue,
    netRevenueCNY,
    grossPayment,
    cashDue,
    productCostCNY,
    realFreightCNY,
    realAddCNY,
    totalCostCNY,
    profitCNY,
    margin: netRevenueCNY > 0 ? (profitCNY / netRevenueCNY) * 100 : 0,
    costKnown,
    rateMissing: cnyRate <= 0,
    cnyRate,
  };
}
