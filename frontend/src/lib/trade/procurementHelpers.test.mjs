import assert from "node:assert/strict";
import test from "node:test";
import {
  SUPPLIER_WEBSITE_CHIPS,
  detectWebsiteNameFromUrl,
  formatSalespersonOptionLabel,
  mapCallableQuoteToDraftItem,
  resolveCustomerCooperationStage,
} from "./procurementHelpers.ts";

test("SUPPLIER_WEBSITE_CHIPS covers standard procurement channels", () => {
  assert.ok(SUPPLIER_WEBSITE_CHIPS.includes("淘宝"));
  assert.ok(SUPPLIER_WEBSITE_CHIPS.includes("1688"));
  assert.ok(SUPPLIER_WEBSITE_CHIPS.includes("闲鱼"));
  assert.ok(SUPPLIER_WEBSITE_CHIPS.includes("工控网"));
  assert.ok(SUPPLIER_WEBSITE_CHIPS.includes("品牌官网"));
  assert.ok(SUPPLIER_WEBSITE_CHIPS.includes("微信/线下"));
});

test("resolveCustomerCooperationStage honors explicit cooperation_stage and fallback", () => {
  assert.equal(
    resolveCustomerCooperationStage({
      cooperation_stage: "cooperating",
      confirmed_order_count: 0,
      order_count: 0,
    }),
    "cooperating",
  );
  assert.equal(
    resolveCustomerCooperationStage({
      cooperation_stage: "unconverted",
      confirmed_order_count: 3,
      order_count: 3,
    }),
    "unconverted",
  );
  assert.equal(
    resolveCustomerCooperationStage({
      confirmed_order_count: 1,
      order_count: 0,
    }),
    "cooperating",
  );
  assert.equal(
    resolveCustomerCooperationStage({
      confirmed_order_count: 0,
      order_count: 0,
    }),
    "unconverted",
  );
});

test("detectWebsiteNameFromUrl recognizes Taobao, 1688, Xianyu, and Gongkong", () => {
  assert.equal(detectWebsiteNameFromUrl("https://item.taobao.com/item.htm?id=123"), "淘宝");
  assert.equal(detectWebsiteNameFromUrl("https://detail.tmall.com/item.htm?id=456"), "淘宝");
  assert.equal(detectWebsiteNameFromUrl("https://detail.1688.com/offer/789.html"), "1688");
  assert.equal(detectWebsiteNameFromUrl("https://www.goofish.com/item?id=1"), "闲鱼");
  assert.equal(detectWebsiteNameFromUrl("https://2.taobao.com/item.htm?id=1"), "闲鱼");
  assert.equal(detectWebsiteNameFromUrl("https://www.gongkong.com/product/1"), "工控网");
  assert.equal(detectWebsiteNameFromUrl("https://example.com/part"), "");
});

test("formatSalespersonOptionLabel uses display_name and appends self marker", () => {
  assert.equal(
    formatSalespersonOptionLabel({ id: 5, username: "alice", display_name: "爱丽丝" }, 5),
    "爱丽丝（我）",
  );
  assert.equal(
    formatSalespersonOptionLabel({ id: 5, username: "alice", display_name: "爱丽丝" }, 9),
    "爱丽丝",
  );
});

test("mapCallableQuoteToDraftItem copies callable quote fields without any internal cost keys", () => {
  const mapped = mapCallableQuoteToDraftItem({
    id: 42,
    quote_code: "PQ-20261226-001",
    salesperson_id: 388,
    salesperson_name: "qa_sales",
    sku: "MDS-B-V2-2020",
    product_name: "Servo Drive",
    specification: "Original New",
    quantity: 2,
    unit: "台",
    callable_currency: "USD",
    callable_unit_price: 460,
    weight_kg: 3.4,
    public_notes: "现货3天发货",
    images: [
      {
        id: 1,
        attachment_id: 99,
        url: "/api/files/99",
        thumbnail_url: "/api/files/99?thumb=1",
        filename: "drive.jpg",
      },
    ],
    created_at: "2026-12-26T00:00:00Z",
    updated_at: "2026-12-26T00:00:00Z",
  });

  assert.equal(mapped.sku, "MDS-B-V2-2020");
  assert.equal(mapped.target_price, "460");
  assert.equal(mapped.weight_kg, "3.4");
  assert.equal(mapped.source_callable_quote_id, 42);
  assert.equal(mapped.images.length, 1);
  assert.equal(mapped.images[0].id, 99);
  assert.equal("cost_unit_price" in mapped, false);
  assert.equal("supplier_name" in mapped, false);
  assert.equal("supplier_link" in mapped, false);
  assert.equal("supplier_website_name" in mapped, false);
});
