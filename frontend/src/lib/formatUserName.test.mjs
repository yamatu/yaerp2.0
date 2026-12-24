import assert from "node:assert/strict";
import test from "node:test";
import { formatUserDisplayName } from "./formatUserName.ts";

test("formatUserDisplayName capitalizes lowercase Latin usernames", () => {
  assert.equal(formatUserDisplayName("janice"), "Janice");
  assert.equal(formatUserDisplayName("flora"), "Flora");
  assert.equal(formatUserDisplayName("calara"), "Calara");
  assert.equal(formatUserDisplayName("bob"), "Bob");
  assert.equal(formatUserDisplayName("admin"), "Admin");
});

test("formatUserDisplayName handles multi-word, hyphenated, and padded names", () => {
  assert.equal(formatUserDisplayName("  janice  "), "Janice");
  assert.equal(formatUserDisplayName("john doe"), "John Doe");
  assert.equal(formatUserDisplayName("mary-jane watson"), "Mary-Jane Watson");
  assert.equal(formatUserDisplayName("张 janice"), "张 Janice");
});

test("formatUserDisplayName preserves Chinese characters and existing uppercase", () => {
  assert.equal(formatUserDisplayName("Janice"), "Janice");
  assert.equal(formatUserDisplayName("McDonald"), "McDonald");
  assert.equal(formatUserDisplayName("IT支持"), "IT支持");
  assert.equal(formatUserDisplayName("张伟"), "张伟");
  assert.equal(formatUserDisplayName("张伟 · 运营"), "张伟 · 运营");
});

test("formatUserDisplayName returns empty string for blank or nullish inputs", () => {
  assert.equal(formatUserDisplayName(""), "");
  assert.equal(formatUserDisplayName("   "), "");
  assert.equal(formatUserDisplayName(null), "");
  assert.equal(formatUserDisplayName(undefined), "");
});
