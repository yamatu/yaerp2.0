import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanDisplayText,
  collectDuplicateCustomerNameKeys,
  dedupeDisplayParts,
  formatCustomerLabel,
  formatCustomerSelectedLabel,
  formatCustomerSubtitle,
  formatSupplierSelectedLabel,
  formatSupplierSubtitle,
  getDistinctCompanyName,
  normalizeDisplayKey,
} from "./customerDisplay.ts";

test("cleanDisplayText collapses whitespace and self-duplicated middle-dot strings", () => {
  assert.equal(cleanDisplayText("  俄罗斯Dmitry  "), "俄罗斯Dmitry");
  assert.equal(cleanDisplayText("俄罗斯Dmitry · 俄罗斯Dmitry"), "俄罗斯Dmitry");
  assert.equal(cleanDisplayText("俄罗斯Dmitry · 俄罗斯dmitry"), "俄罗斯Dmitry");
  assert.equal(cleanDisplayText("Acme  Corp · acme corp · Branch"), "Acme Corp · Branch");
  assert.equal(cleanDisplayText("Dmitry · RusTech LLC"), "Dmitry · RusTech LLC");
  assert.equal(cleanDisplayText(""), "");
});

test("getDistinctCompanyName returns empty when company matches name case/space-insensitively", () => {
  assert.equal(getDistinctCompanyName("俄罗斯Dmitry", "俄罗斯Dmitry"), "");
  assert.equal(getDistinctCompanyName("俄罗斯Dmitry", "  俄罗斯dmitry  "), "");
  assert.equal(getDistinctCompanyName("俄罗斯Dmitry", "俄罗斯Dmitry · 俄罗斯Dmitry"), "");
  assert.equal(getDistinctCompanyName("俄罗斯Dmitry", ""), "");
  assert.equal(getDistinctCompanyName("Dmitry", "RusTech LLC"), "RusTech LLC");
});

test("formatCustomerLabel never renders X · X", () => {
  assert.equal(
    formatCustomerLabel({ name: "俄罗斯Dmitry", company_name: "俄罗斯Dmitry" }),
    "俄罗斯Dmitry",
  );
  assert.equal(
    formatCustomerLabel({ customer_name: "俄罗斯Dmitry", customer_company: "  俄罗斯dmitry " }),
    "俄罗斯Dmitry",
  );
  assert.equal(
    formatCustomerLabel({ customer_name: "Dmitry", customer_company: "RusTech LLC" }),
    "Dmitry · RusTech LLC",
  );
  assert.equal(
    formatCustomerLabel({ name: "俄罗斯Dmitry · 俄罗斯Dmitry", company_name: "俄罗斯Dmitry" }),
    "俄罗斯Dmitry",
  );
});

test("formatCustomerSelectedLabel fixes the combobox trigger duplication bug", () => {
  // Exact production repro: name == company_name == "俄罗斯Dmitry"
  assert.equal(
    formatCustomerSelectedLabel({
      name: "俄罗斯Dmitry",
      company_name: "俄罗斯Dmitry",
      customer_code: "CUS-000025",
    }),
    "俄罗斯Dmitry · CUS-000025",
  );

  // Distinct company is shown instead of code
  assert.equal(
    formatCustomerSelectedLabel({
      name: "Dmitry",
      company_name: "RusTech LLC",
      customer_code: "CUS-000025",
    }),
    "Dmitry · RusTech LLC",
  );

  // Duplicate visible customers across owners include owner disambiguator and never repeat name
  assert.equal(
    formatCustomerSelectedLabel(
      {
        name: "俄罗斯Dmitry",
        company_name: "俄罗斯Dmitry",
        customer_code: "CUS-000025",
        owner_name: "flora",
        country: "俄罗斯",
      },
      { hasDuplicateName: true },
    ),
    "俄罗斯Dmitry · 负责:Flora · 俄罗斯",
  );
});

test("formatCustomerSubtitle removes redundant company and contact equal to name", () => {
  // Production case where name == company_name == contact_name
  assert.equal(
    formatCustomerSubtitle({
      name: "俄罗斯Dmitry",
      company_name: "俄罗斯Dmitry",
      contact_name: "俄罗斯Dmitry",
      customer_code: "CUS-000025",
      phone: "+7 999 123 4567",
    }),
    "CUS-000025 · +7 999 123 4567",
  );

  // Duplicate names across owners surface owner & country/email clearly
  assert.equal(
    formatCustomerSubtitle(
      {
        name: "俄罗斯Dmitry",
        company_name: "俄罗斯Dmitry",
        contact_name: "俄罗斯Dmitry",
        customer_code: "CUS-000025",
        country: "俄罗斯",
        owner_name: "flora",
        email: "dmitry@example.ru",
      },
      { hasDuplicateName: true },
    ),
    "CUS-000025 · 俄罗斯 · 负责:Flora · dmitry@example.ru",
  );
});

test("collectDuplicateCustomerNameKeys detects normalized duplicates across owners", () => {
  const keys = collectDuplicateCustomerNameKeys([
    { name: "俄罗斯Dmitry" },
    { name: "  俄罗斯dmitry " },
    { name: "Unique Buyer" },
  ]);
  assert.equal(keys.has(normalizeDisplayKey("俄罗斯Dmitry")), true);
  assert.equal(keys.has(normalizeDisplayKey("Unique Buyer")), false);
});

test("dedupeDisplayParts excludes primary and collapses embedded duplicates", () => {
  assert.deepEqual(
    dedupeDisplayParts(
      ["俄罗斯Dmitry", "俄罗斯Dmitry · Moscow", "moscow", "dmitry@ru.test"],
      ["俄罗斯dmitry"],
    ),
    ["Moscow", "dmitry@ru.test"],
  );
});

test("supplier label helpers never repeat identical supplier company names", () => {
  assert.equal(
    formatSupplierSelectedLabel({
      name: "深圳华强北数控配件厂",
      company_name: "深圳华强北数控配件厂",
      supplier_code: "SUP-000001",
    }),
    "深圳华强北数控配件厂 · SUP-000001",
  );
  assert.equal(
    formatSupplierSubtitle({
      name: "深圳华强北数控配件厂",
      company_name: "深圳华强北数控配件厂",
      contact_name: "深圳华强北数控配件厂",
      supplier_code: "SUP-000001",
      phone: "13800000000",
    }),
    "SUP-000001 · 13800000000",
  );
});
