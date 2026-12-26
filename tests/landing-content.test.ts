import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LANDING,
  LANDING_KEYS,
  buildLanding,
  cleanSection,
  landingForBrand,
  splitLinks,
  splitNumbers,
  splitTags,
  swapPlatformName,
  withDays,
  initialsOf,
  paletteAt,
} from "../src/lib/landing-content.ts";
import { buildSiteContent, DEFAULT_SITE_CONTENT } from "../src/lib/site-content.ts";

test("no saved rows renders the page exactly as it was", () => {
  assert.deepEqual(buildLanding([]), DEFAULT_LANDING);
  assert.deepEqual(buildSiteContent([]).landing, DEFAULT_SITE_CONTENT.landing);
});

test("every part of the page has defaults", () => {
  for (const key of LANDING_KEYS) assert.ok(DEFAULT_LANDING[key], key);
});

test("a saved section changes only what it carries", () => {
  const landing = buildLanding([{ key: "features", value: { title: "Sell more" } }]);
  assert.equal(landing.features.title, "Sell more");
  assert.equal(landing.features.subtitle, DEFAULT_LANDING.features.subtitle);
  assert.deepEqual(landing.features.items, DEFAULT_LANDING.features.items);
  assert.deepEqual(landing.faq, DEFAULT_LANDING.faq);
});

test("a deleted item stays deleted", () => {
  const faq = cleanSection("faq", DEFAULT_LANDING.faq, {
    items: [{ q: "Only one?", a: "Yes." }],
  });
  assert.deepEqual(faq.items, [{ q: "Only one?", a: "Yes." }]);
});

test("a hidden section stays hidden", () => {
  const landing = buildLanding([{ key: "how", value: { show: false } }]);
  assert.equal(landing.how.show, false);
});

test("anything that is not words falls back rather than breaking the page", () => {
  const features = cleanSection("features", DEFAULT_LANDING.features, {
    title: 42,
    show: "yes",
    items: [{ title: "Real", text: null, tags: ["not", "a", "string"] }, "junk"],
  });
  assert.equal(features.title, DEFAULT_LANDING.features.title);
  assert.equal(features.show, true);
  assert.deepEqual(features.items[0], { title: "Real", text: "", tags: "" });
  // A stray string in a list of objects becomes an empty item, not a crash.
  assert.deepEqual(features.items[1], { title: "", text: "", tags: "" });
});

test("reviews can be added although the default list is empty", () => {
  const reviews = cleanSection("reviews", DEFAULT_LANDING.reviews, {
    items: [{ name: "Asha Rao", role: "Owner, Rao Sweets", text: "Great.", result: "2x orders" }],
  });
  assert.equal(reviews.items.length, 1);
  assert.equal(reviews.items[0].name, "Asha Rao");
});

test("lists and words are capped", () => {
  const long = "x".repeat(10_000);
  const faq = cleanSection("faq", DEFAULT_LANDING.faq, {
    helpTitle: long,
    items: Array.from({ length: 100 }, () => ({ q: "q", a: "a" })),
  });
  assert.ok(faq.helpTitle.length <= 4000);
  assert.ok(faq.items.length <= 40);
});

test("a row for an unknown part is ignored", () => {
  const landing = buildLanding([{ key: "nope", value: { title: "x" } }]);
  assert.deepEqual(landing, DEFAULT_LANDING);
});

test("an agency's copy never says the platform's name", () => {
  const mine = landingForBrand(DEFAULT_LANDING, "Acme Chat");
  const text = JSON.stringify(mine);
  assert.ok(!/neura\s?chat/i.test(text), "the platform name leaked");
  assert.ok(text.includes("Acme Chat"));
});

test("an agency's copy drops the pitch to agencies and the platform pages", () => {
  const mine = landingForBrand(DEFAULT_LANDING, "Acme");
  assert.ok(!mine.features.items.some((item) => /white.?label/i.test(item.title)));
  assert.ok(!mine.useCases.items.some((item) => /agenc/i.test(item.tab)));
  assert.ok(!mine.faq.items.some((item) => /agenc/i.test(item.q)));
  assert.ok(!mine.nav.links.some((link) => link.href === "/claude"));
  assert.equal(mine.compare.show, false);
});

test("the name swap catches both spellings", () => {
  assert.equal(
    swapPlatformName("NeuraChat and Neura Chat and neurachat", "Acme"),
    "Acme and Acme and Acme"
  );
  assert.equal(swapPlatformName("Neura Chat", "  "), "us");
});

test("the trial length goes into a label", () => {
  assert.equal(withDays("Start {days}-day free trial", 14), "Start 14-day free trial");
  assert.equal(withDays("No number here", 14), "No number here");
});

test("the simple fields become what the page draws", () => {
  assert.deepEqual(splitTags("GPT, Claude, ,Gemini"), ["GPT", "Claude", "Gemini"]);
  assert.deepEqual(splitNumbers("45% Cart recovery\n3x Repeat buys\n"), [
    { value: "45%", label: "Cart recovery" },
    { value: "3x", label: "Repeat buys" },
  ]);
  assert.deepEqual(splitLinks("Pricing | /pricing\nAbout"), [
    { label: "Pricing", href: "/pricing" },
    { label: "About", href: "#" },
  ]);
});

test("avatars and colours never come out empty", () => {
  assert.equal(initialsOf("Asha Rao Kumar"), "AR");
  assert.equal(initialsOf("  "), "?");
  assert.equal(paletteAt([], 7), paletteAt(["#7C3AED", "#2563EB", "#C026D3", "#B45309", "#DB2777"], 7));
  assert.equal(paletteAt(["#111111"], 5), "#111111");
});
