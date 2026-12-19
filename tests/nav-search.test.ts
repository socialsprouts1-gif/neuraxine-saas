import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_RESULTS, allDestinations, rankLinks, score, type NavLink } from "../src/lib/nav-search.ts";

const LINKS: NavLink[] = [
  { label: "Dashboard", href: "/overview", group: "Platform" },
  { label: "Inbox", href: "/inbox", group: "Platform" },
  { label: "WhatsApp Numbers", href: "/numbers", group: "Platform" },
  { label: "Settings", href: "/invoice/settings", group: "Business", parent: "Invoice" },
  { label: "Recurring", href: "/invoice/recurring", group: "Business", parent: "Invoice" },
  { label: "WA Pay", href: "/wa-pay", group: "Business" },
  { label: "Instagram", href: "/instagram", group: "Channels" },
  { label: "Settings", href: "/settings", group: "Account" },
];

test("an exact name wins", () => {
  const [first] = rankLinks(LINKS, "inbox");
  assert.equal(first.href, "/inbox");
});

test("a prefix beats a word buried in the middle", () => {
  // "What" should find WhatsApp Numbers, not something that merely
  // contains those letters somewhere.
  const [first] = rankLinks(LINKS, "what");
  assert.equal(first.href, "/numbers");
});

test("a word inside a name is found", () => {
  const [first] = rankLinks(LINKS, "pay");
  assert.equal(first.href, "/wa-pay");
});

test("the parent counts, so a child can be reached by its path", () => {
  const [first] = rankLinks(LINKS, "invoice rec");
  assert.equal(first.href, "/invoice/recurring");
});

test("scattered letters still find it, but only after everything better", () => {
  // "wapay" is nobody's spelling of "WA Pay" and should still land.
  const [first] = rankLinks(LINKS, "wapay");
  assert.equal(first.href, "/wa-pay");
});

test("two screens with the same name both survive, in menu order", () => {
  const hits = rankLinks(LINKS, "settings");
  assert.equal(hits.length, 2);
  // Invoice → Settings is listed first in the menu, so it stays first.
  assert.equal(hits[0].href, "/invoice/settings");
  assert.equal(hits[1].href, "/settings");
});

test("nothing matching returns nothing", () => {
  assert.deepEqual(rankLinks(LINKS, "zzzz"), []);
  assert.equal(score({ label: "Inbox", href: "/", group: "" }, "zzzz"), 0);
});

test("an empty query keeps the menu as it is", () => {
  const hits = rankLinks(LINKS, "   ");
  assert.equal(hits[0].href, "/overview");
  assert.ok(hits.length <= MAX_RESULTS);
});

test("the list is capped so it stays readable", () => {
  const many = Array.from({ length: 50 }, (_, index) => ({
    label: `Screen ${index}`,
    href: `/s${index}`,
    group: "Test",
  }));
  assert.equal(rankLinks(many, "screen").length, MAX_RESULTS);
  assert.equal(rankLinks(many, "screen", 3).length, 3);
});

test("the search also reaches screens that are not in the rail", () => {
  const rail: NavLink[] = [{ label: "Instagram", href: "/instagram", group: "Channels and bots" }];
  const all = allDestinations(rail);

  const [best] = rankLinks(all, "results");
  assert.equal(best.href, "/instagram/results");
  assert.equal(best.parent, "Instagram");
});

test("a screen that later joins the rail is not listed twice", () => {
  const rail: NavLink[] = [
    { label: "Instagram", href: "/instagram", group: "Channels and bots" },
    { label: "Instagram results", href: "/instagram/results", group: "Channels and bots" },
  ];
  const hrefs = allDestinations(rail).map((link) => link.href);
  assert.equal(hrefs.filter((href) => href === "/instagram/results").length, 1);
});
