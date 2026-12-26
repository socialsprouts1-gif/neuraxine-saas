import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BRAND_MARK,
  INTERACTIVE_BODY_LIMIT,
  TEXT_LIMIT,
  bodyLimitFor,
  brandBody,
  brandingApplies,
} from "../src/lib/trial-branding.ts";

test("only a finished trial or a finished subscription is marked", () => {
  assert.equal(brandingApplies("trial_expired"), true);
  assert.equal(brandingApplies("trialing"), false);
  assert.equal(brandingApplies("active"), false);
  assert.equal(brandingApplies("none"), false);
});

test("a card that bounced is never marked", () => {
  // Somebody who has paid, whose renewal failed. Watermarking their
  // customers over that is how a paying business is lost rather than
  // collected from — the banner asks them to fix the card instead.
  assert.equal(brandingApplies("past_due"), false);
});

test("the mark goes on the end, set off from the answer", () => {
  const out = brandBody("Your order has shipped.", TEXT_LIMIT);
  assert.ok(out.startsWith("Your order has shipped."));
  assert.ok(out.endsWith(BRAND_MARK));
  assert.match(out, /\n\n— /);
});

test("marking twice does not stack", () => {
  const once = brandBody("Hello", TEXT_LIMIT);
  assert.equal(brandBody(once, TEXT_LIMIT), once);
  assert.equal(once.split(BRAND_MARK).length - 1, 1);
});

test("a long message gives way, the mark never does", () => {
  const long = "x".repeat(TEXT_LIMIT);
  const out = brandBody(long, TEXT_LIMIT);
  assert.ok(out.length <= TEXT_LIMIT, `${out.length}`);
  assert.ok(out.endsWith(BRAND_MARK), "the mark was trimmed instead of the body");
  assert.ok(out.includes("…"), "the body was cut without saying so");
});

test("an interactive body is held to its own tighter ceiling", () => {
  assert.equal(bodyLimitFor(true), INTERACTIVE_BODY_LIMIT);
  assert.equal(bodyLimitFor(false), TEXT_LIMIT);
  const out = brandBody("y".repeat(2000), bodyLimitFor(true));
  assert.ok(out.length <= INTERACTIVE_BODY_LIMIT, `${out.length}`);
  assert.ok(out.endsWith(BRAND_MARK));
});

test("a limit too small for the mark leaves the message alone", () => {
  // A bare watermark with no answer in front of it is worse than no
  // watermark: the customer asked a question and got an advert.
  const body = "Yes, we are open.";
  assert.equal(brandBody(body, 20), body);
});

test("an empty body is never sent as an advert with nothing above it", () => {
  const out = brandBody("   ", TEXT_LIMIT);
  assert.equal(out, BRAND_MARK);
  assert.ok(!out.startsWith("\n"));
});

test("the mark fits inside an interactive message with room to spare", () => {
  // The thing that would bite silently: a mark longer than the ceiling
  // means every button message from a free workspace goes out unmarked.
  assert.ok(BRAND_MARK.length < INTERACTIVE_BODY_LIMIT / 2, `${BRAND_MARK.length}`);
});

test("an agency's client carries the agency's name, never the platform's", async () => {
  const { brandMarkFor, markName, BRAND_MARK } = await import("../src/lib/trial-branding.ts");
  assert.equal(brandMarkFor(null), BRAND_MARK);
  assert.equal(
    brandMarkFor({ name: "ummclothing", nameAccent: "", domain: "ummclothing.in" }),
    "This chatbot was created with ummclothing · ummclothing.in"
  );
  assert.equal(brandMarkFor({ name: "Acme", nameAccent: "Chat", domain: null }), "This chatbot was created with Acme Chat");
  // A brand row that could not be read still never says Neura Chat.
  assert.doesNotMatch(brandMarkFor({ name: "", domain: "" }), /neura/i);
  assert.equal(markName(null), "Neura Chat");
  assert.equal(markName({ name: "ummclothing" }), "ummclothing");
});
