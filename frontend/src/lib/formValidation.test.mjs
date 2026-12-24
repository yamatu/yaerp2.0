import assert from "node:assert/strict";
import test from "node:test";
import {
  FIELD_FLASH_CLASS,
  REQUIRED_ERROR_RING_CLASS,
  REQUIRED_MISSING_RING_CLASS,
  REQUIRED_NORMAL_RING_CLASS,
  collectMissingCount,
  isBlank,
  isNonNegativeNumber,
  isPositiveNumber,
  requiredFieldClass,
  requiredFieldDataAttrs,
  scrollAndFocusFirstInvalid,
} from "./formValidation.ts";

test("requiredFieldClass prioritizes error > missing > normal and respects disabled", () => {
  assert.equal(requiredFieldClass(), REQUIRED_NORMAL_RING_CLASS);
  assert.equal(
    requiredFieldClass({ missing: true }),
    REQUIRED_MISSING_RING_CLASS,
  );
  assert.equal(
    requiredFieldClass({ missing: true, error: true }),
    REQUIRED_ERROR_RING_CLASS,
  );
  assert.equal(
    requiredFieldClass({ error: true, normalClass: "border-gray-200" }),
    REQUIRED_ERROR_RING_CLASS,
  );
  assert.equal(
    requiredFieldClass({ missing: true, error: true, disabled: true, normalClass: "border-custom" }),
    "border-custom",
  );
});

test("requiredFieldDataAttrs emits semantic attributes only when active", () => {
  assert.deepEqual(requiredFieldDataAttrs(false, false), {});
  assert.deepEqual(requiredFieldDataAttrs(false, true), {
    "data-field-missing": "true",
  });
  assert.deepEqual(requiredFieldDataAttrs(true, false), {
    "aria-invalid": true,
    "data-field-error": "true",
  });
  assert.deepEqual(requiredFieldDataAttrs(true, true), {
    "aria-invalid": true,
    "data-field-error": "true",
    "data-field-missing": "true",
  });
});

test("primitive validation helpers handle strings, numbers, and nullish values", () => {
  assert.equal(isBlank(null), true);
  assert.equal(isBlank(undefined), true);
  assert.equal(isBlank("   "), true);
  assert.equal(isBlank(Number.NaN), true);
  assert.equal(isBlank(0), false);
  assert.equal(isBlank("ok"), false);

  assert.equal(isPositiveNumber(null), false);
  assert.equal(isPositiveNumber(""), false);
  assert.equal(isPositiveNumber("0"), false);
  assert.equal(isPositiveNumber(-1), false);
  assert.equal(isPositiveNumber("12.5"), true);
  assert.equal(isPositiveNumber(1), true);

  assert.equal(isNonNegativeNumber(""), false);
  assert.equal(isNonNegativeNumber(-0.1), false);
  assert.equal(isNonNegativeNumber("0"), true);
  assert.equal(isNonNegativeNumber(3.5), true);

  assert.equal(collectMissingCount([true, false, true, null, undefined]), 2);
  assert.equal(collectMissingCount([false, false]), 0);
});

function createMockElement(opts = {}) {
  const classes = new Set();
  const attrs = opts.attrs || {};
  const calls = [];
  const el = {
    tagName: opts.tagName || "INPUT",
    disabled: Boolean(opts.disabled),
    offsetWidth: 100,
    getAttribute: (name) => attrs[name] ?? null,
    getClientRects: () => (opts.hidden ? [] : [{ width: 100, height: 36 }]),
    querySelector: (selector) => (opts.inner ? opts.inner : null),
    scrollIntoView: (arg) => calls.push(["scrollIntoView", arg]),
    focus: (arg) => calls.push(["focus", arg]),
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      has: (c) => classes.has(c),
    },
    _calls: calls,
    _classes: classes,
  };
  return el;
}

test("scrollAndFocusFirstInvalid skips hidden controls, focuses inner input, and flashes", () => {
  const hiddenInput = createMockElement({ tagName: "INPUT", hidden: true });
  const innerInput = createMockElement({ tagName: "INPUT" });
  const wrapperDiv = createMockElement({ tagName: "DIV", inner: innerInput });
  const missingInput = createMockElement({ tagName: "INPUT" });

  const mockRoot = {
    querySelectorAll(selector) {
      if (selector.includes("data-field-error")) {
        return [hiddenInput, wrapperDiv];
      }
      if (selector.includes("data-field-missing")) {
        return [missingInput];
      }
      return [];
    },
  };

  const focused = scrollAndFocusFirstInvalid(mockRoot, { flashMs: 10 });
  assert.equal(focused, innerInput);
  assert.equal(hiddenInput._calls.length, 0);
  assert.equal(wrapperDiv._calls[0][0], "scrollIntoView");
  assert.equal(innerInput._calls[0][0], "focus");
  assert.equal(innerInput._classes.has(FIELD_FLASH_CLASS), true);

  // When preferMissing is true, focuses missing control first.
  const focusedMissing = scrollAndFocusFirstInvalid(mockRoot, {
    preferMissing: true,
    flashMs: 10,
  });
  assert.equal(focusedMissing, missingInput);
  assert.equal(missingInput._calls[0][0], "scrollIntoView");
  assert.equal(missingInput._calls[1][0], "focus");
});
