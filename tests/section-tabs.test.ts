import { strict as assert } from "node:assert";
import { test } from "node:test";
import { SECTIONS, tabsFor } from "../src/lib/section-tabs.ts";

test("a page finds the group it belongs to", () => {
  const tabs = tabsFor("/scheduled");
  assert.equal(tabs.length, 4);
  assert.ok(tabs.some((tab) => tab.href === "/templates"));
});

test("a page in no group gets no tabs", () => {
  assert.deepEqual(tabsFor("/inbox"), []);
  assert.deepEqual(tabsFor("/"), []);
});

test("matching is exact, not by prefix", () => {
  // /invoice/settings must not light the Invoices tab: it is a different
  // page, and the tab would lead somewhere the person is not.
  assert.deepEqual(tabsFor("/invoice/settings"), []);
  assert.equal(tabsFor("/invoice/list").length, 3);
});

test("no page appears in two groups", () => {
  const seen = new Set<string>();
  for (const tabs of Object.values(SECTIONS)) {
    for (const tab of tabs) {
      assert.ok(!seen.has(tab.href), `${tab.href} is in two groups`);
      seen.add(tab.href);
    }
  }
});

test("every tab has a label and an absolute path", () => {
  for (const [name, tabs] of Object.entries(SECTIONS)) {
    assert.ok(tabs.length >= 2, `${name} has fewer than two tabs`);
    for (const tab of tabs) {
      assert.ok(tab.label.trim().length > 0, `${name} has an unlabelled tab`);
      assert.ok(tab.href.startsWith("/"), `${tab.label} is not an absolute path`);
    }
  }
});
