import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateTradeProfitPreview } from "./profit.ts";
import { labelPartNumber, matchSupplierCosts } from "./parts.ts";

const line = {
  quantity: 3,
  salesPrice: 124,
  freightAmount: 208,
  purchasePrice: 600,
  purchaseCurrency: "CNY",
};
const example = {
  ordoroGross: 609,
  currency: "USD",
  rate: 7,
  fee: 29,
  actualFreightCNY: 500,
  additionalCostOrderCur: 0,
  creditApplied: 50,
  lines: [line],
};
for (const pricingMode of ["ordoro_bundled", "itemized"]) {
  const preview = (overrides = {}) => calculateTradeProfitPreview({ ...example, pricingMode, ...overrides });
  test(pricingMode + " counts PayPal surcharge once and credit only reduces cash due", () => {
    const result = preview();
    assert.equal(result.netRevenue, 609);
    assert.equal(result.cashDue, 559);
    assert.equal(result.profitCNY, 1963);
    assert.equal(result.costKnown, true);
    assert.equal(preview({ actualFreightCNY: 0 }).costKnown, false);
    assert.equal(preview({ rate: 0 }).rateMissing, true);
  });
  test(pricingMode + " refunds use effective quantities", () => {
    const partial = preview({ lines: [{ ...line, cancelledQuantity: 1, cancelFreightRefund: 10 }] });
    assert.equal(partial.netRevenue, 475);
    assert.equal(partial.productCostCNY, 1200);
    const full = preview({ lines: [{ ...line, cancelledQuantity: 3 }] });
    assert.equal(full.netRevenue, 0);
    assert.equal(full.profitCNY, 0);
  });
}
test("PI freight header and opaque Ordoro amount", () => {
  const pi = calculateTradeProfitPreview({
    ...example,
    pricingMode: "itemized",
    quotedFreight: 208,
    lines: [{ ...line, freightAmount: 0 }],
  });
  const gross = calculateTradeProfitPreview({
    ...example,
    pricingMode: "ordoro_bundled",
    lines: [{ ...line, salesPrice: 0, freightAmount: 0 }],
  });
  assert.equal(pi.profitCNY, 1963);
  assert.equal(pi.profitCNY, gross.profitCNY);
});
test("supplier costs match only unambiguous part numbers", () => {
  assert.equal(labelPartNumber("R32ENCPU **Sealed**"), "R32ENCPU");
  assert.equal(labelPartNumber("SEALED-A1"), "SEALED-A1");
  const items = ["R32ENCPU", "CPV10-GE-MP-8", "AB", "ab"].map((sku) => ({ sku, purchase_currency: "CNY" }));
  const result = matchSupplierCosts(
    items,
    [
      ["cpv10-ge-mp-8", "600"],
      ["R32ENCPU **Sealed**", "¥1,000.50"],
      ["AB", "4"],
      ["unknown", "5"],
      ["R32ENCPU", "8"],
    ],
    0,
    1,
  );
  assert.deepEqual(
    [...result.matches],
    [
      [1, "600"],
      [0, "1000.50"],
    ],
  );
  assert.equal(result.issues.length, 3);
});
