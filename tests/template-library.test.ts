import { test } from "node:test";
import assert from "node:assert/strict";
import { INDUSTRIES, LIBRARY, libraryFor, libraryToSpec } from "../src/lib/template-library.ts";
import { validateTemplate, variablesIn } from "../src/lib/template-spec.ts";
import { checkTemplateRules } from "../src/lib/template-rules.ts";

test("every ready-made template passes the form check", () => {
  for (const item of LIBRARY) {
    const result = validateTemplate(libraryToSpec(item));
    assert.deepEqual(result, { ok: true }, `${item.name}: ${JSON.stringify(result)}`);
  }
});

test("every ready-made template passes Meta's review rules without a single note", () => {
  for (const item of LIBRARY) {
    const issues = checkTemplateRules(libraryToSpec(item));
    assert.deepEqual(
      issues,
      [],
      `${item.name}: ${issues.map((issue) => issue.message).join(" | ")}`,
    );
  }
});

test("each template has exactly one example per variable", () => {
  for (const item of LIBRARY) {
    assert.equal(item.samples.length, variablesIn(item.body).length, item.name);
  }
});

test("names are unique per language, so two picks never collide", () => {
  const seen = new Set<string>();
  for (const item of LIBRARY) {
    const key = `${item.name}:${item.language}`;
    assert.ok(!seen.has(key), `duplicate ${key}`);
    seen.add(key);
  }
});

test("every kind of business has templates, and every template a kind of business", () => {
  const keys = new Set(INDUSTRIES.map((industry) => industry.key));
  for (const item of LIBRARY) assert.ok(keys.has(item.industry), item.name);
  for (const industry of INDUSTRIES) {
    assert.ok(libraryFor(industry.key).length >= 2, `${industry.key} has too few`);
  }
});

test("English comes before other languages in a list", () => {
  const retail = libraryFor("retail");
  const firstOther = retail.findIndex((item) => item.language !== "en_US");
  assert.ok(firstOther > 0);
  assert.ok(retail.slice(firstOther).every((item) => item.language !== "en_US"));
  assert.equal(libraryFor("all").length, LIBRARY.length);
});

test("a picked template opens as a complete builder template", () => {
  const item = LIBRARY.find((entry) => entry.name === "festive_sale")!;
  const spec = libraryToSpec(item);
  assert.equal(spec.headerFormat, "TEXT");
  assert.equal(spec.headerText, "Our festive sale is live");
  assert.deepEqual(
    spec.buttons.map((button) => button.text),
    ["Show me", "Stop offers"],
  );
  assert.deepEqual(spec.cards, []);
  // A copy, so editing the builder never edits the library.
  spec.samples.push("x");
  assert.notEqual(spec.samples.length, item.samples.length);
});
