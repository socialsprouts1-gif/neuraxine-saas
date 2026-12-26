import test from "node:test";
import assert from "node:assert/strict";
import {
  COLOUR_SWATCHES,
  EDITOR_SECTIONS,
  blankItem,
  cleanPosted,
  getPath,
  setPath,
  type EditorField,
} from "../src/lib/website-editor.ts";
import { DEFAULT_LANDING, landingForBrand } from "../src/lib/landing-content.ts";
import { DEFAULT_HERO } from "../src/lib/site-content.ts";
import { contrast, parseHex, marketingTheme, brandThemeCss } from "../src/lib/brand.ts";

const BASE = { hero: DEFAULT_HERO, landing: DEFAULT_LANDING };

function partDefault(key: string): unknown {
  return key === "hero" ? DEFAULT_HERO : DEFAULT_LANDING[key as keyof typeof DEFAULT_LANDING];
}

function checkFields(fields: EditorField[], value: unknown, where: string) {
  for (const field of fields) {
    const found = getPath(value, field.path);
    assert.notEqual(found, undefined, `${where}.${field.path} is not on the page`);
    if (field.kind === "list") {
      assert.ok(Array.isArray(found), `${where}.${field.path} should be a list`);
      const sample = (found as unknown[])[0] ?? blankItem(field.fields);
      checkFields(field.fields ?? [], sample, `${where}.${field.path}[]`);
    }
    if (field.kind === "lines") assert.ok(Array.isArray(found), `${where}.${field.path} should be lines`);
    if (field.kind === "text" || field.kind === "textarea") {
      assert.equal(typeof found, "string", `${where}.${field.path} should be words`);
    }
  }
}

test("every box in the editor changes something that is really on the page", () => {
  for (const section of EDITOR_SECTIONS) {
    const value = partDefault(section.key);
    assert.ok(value, `${section.key} has no defaults`);
    if (section.showPath) assert.equal(typeof getPath(value, section.showPath), "boolean");
    checkFields(section.fields, value, section.key);
  }
});

test("every part has a plain title and a line saying where it is", () => {
  for (const section of EDITOR_SECTIONS) {
    assert.ok(section.title.length > 2);
    assert.ok(section.about.length > 10);
  }
});

test("a save for a part the editor does not offer is refused", () => {
  assert.equal(cleanPosted("brand", { name: "x" }, BASE), null);
  assert.equal(cleanPosted("__proto__", {}, BASE), null);
});

test("a saved part keeps only its own boxes", () => {
  const clean = cleanPosted("faq", { title: "Hi", injected: "<script>" }, BASE);
  assert.ok(clean);
  assert.equal(clean.title, "Hi");
  assert.equal("injected" in clean, false);
});

test("an agency's saved hero falls back to its own base, not the platform's", () => {
  const base = { hero: { ...DEFAULT_HERO, headline: "Acme headline" }, landing: landingForBrand(DEFAULT_LANDING, "Acme") };
  const clean = cleanPosted("hero", { subheadline: "New" }, base);
  assert.ok(clean);
  assert.equal(clean.headline, "Acme headline");
  assert.equal(clean.subheadline, "New");
});

test("dotted paths read and write without touching the original", () => {
  const hero = { primaryCta: { label: "Go", href: "/x" } };
  const next = setPath(hero, "primaryCta.label", "Start");
  assert.equal(getPath(next, "primaryCta.label"), "Start");
  assert.equal(getPath(next, "primaryCta.href"), "/x");
  assert.equal(hero.primaryCta.label, "Go");
});

test("a new list item starts with every box empty", () => {
  assert.deepEqual(
    blankItem([
      { path: "q", label: "Q", kind: "text" },
      { path: "a", label: "A", kind: "textarea" },
    ]),
    { q: "", a: "" }
  );
});

test("the ready-made colours are real colours", () => {
  for (const swatch of COLOUR_SWATCHES) assert.ok(parseHex(swatch.hex), swatch.name);
});

test("the home page colours stay readable whatever colour is picked", () => {
  const white = { r: 255, g: 255, b: 255 };
  for (const hex of ["#FFFF00", "#25D366", "#111827", "#CA8A04", ...COLOUR_SWATCHES.map((s) => s.hex)]) {
    const theme = marketingTheme(hex);
    assert.ok(theme, hex);
    // Text in the brand colour on the white page.
    assert.ok(contrast(parseHex(theme.ink)!, white) >= 4.5, `${hex} ink is unreadable`);
    // White button text on the deepest stop of the button.
    assert.ok(contrast(parseHex(theme.deep)!, white) >= 4.5, `${hex} button is unreadable`);
  }
  assert.equal(marketingTheme("nope"), null);
});

test("the agency colour reaches the public home page", () => {
  const css = brandThemeCss("#16A34A", "#0D9488");
  assert.ok(css.includes(".marketing{"), "the home page keeps the platform's colours");
  assert.ok(css.includes(".marketing .btn-primary"), "the buttons keep the platform's colours");
  assert.ok(css.includes("--accent-2:"), "the second colour is not used");
});
