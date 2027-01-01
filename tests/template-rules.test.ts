import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTemplateRules, promoWordsIn, rulesSummary } from "../src/lib/template-rules.ts";
import type { TemplateSpec } from "../src/lib/template-spec.ts";

const spec = (patch: Partial<TemplateSpec>): TemplateSpec => ({
  name: "order_update",
  language: "en_US",
  category: "UTILITY",
  headerFormat: "NONE",
  headerText: "",
  headerMediaUrl: "",
  body: "Hi {{1}}, your order {{2}} has shipped and will reach you in two days.",
  footer: "",
  buttons: [],
  samples: ["Priya", "#4821"],
  cards: [],
  cardButtons: [],
  ...patch,
});

const levels = (patch: Partial<TemplateSpec>, existingBodies?: string[]) =>
  checkTemplateRules(spec(patch), { existingBodies }).map((issue) => issue.level);

test("a clean utility template has nothing to say", () => {
  assert.deepEqual(checkTemplateRules(spec({})), []);
  assert.equal(rulesSummary([]), "Looks good for Meta's review.");
});

test("a message starting or ending on a variable is refused", () => {
  assert.deepEqual(
    levels({
      body: "{{1}}, your order is ready for pickup at the counter today.",
      samples: ["Priya"],
    }),
    ["refused"],
  );
  assert.deepEqual(
    levels({
      body: "Your order is ready for pickup today. Collect it from {{1}}",
      samples: ["Baner"],
    }),
    ["refused"],
  );
});

test("promotional words in a utility template are flagged, and fine in marketing", () => {
  const body =
    "Hi {{1}}, your order {{2}} shipped. Use code FEST for 20% off your next order today.";
  const utility = checkTemplateRules(spec({ body }));
  assert.equal(utility[0].level, "risky");
  assert.match(utility[0].message, /% off/);
  assert.deepEqual(
    checkTemplateRules(
      spec({
        body,
        category: "MARKETING",
        buttons: [{ type: "QUICK_REPLY", text: "Stop offers" }],
      }),
    ),
    [],
  );
});

test("promo words match whole words only", () => {
  assert.deepEqual(promoWordsIn("Your offer letter"), ["offer"]);
  assert.deepEqual(promoWordsIn("We are offering classes"), []);
  assert.deepEqual(promoWordsIn("Wholesale rates attached"), []);
  assert.deepEqual(promoWordsIn("Flat ₹200 back"), ["flat"]);
  assert.deepEqual(promoWordsIn("You live in a flat in Baner"), []);
  assert.deepEqual(promoWordsIn("Get 30 % off"), ["% off"]);
});

test("asking for secrets is refused, but a postal PIN code is not", () => {
  assert.ok(
    levels({
      body: "Hi {{1}}, please share your UPI PIN so we can process order {{2}} today.",
    }).includes("refused"),
  );
  assert.ok(
    levels({
      body: "Hi {{1}}, please send your bank account number for the refund on {{2}} today.",
    }).includes("refused"),
  );
  assert.deepEqual(
    levels({ body: "Hi {{1}}, please share your PIN code so we can deliver order {{2}} today." }),
    [],
  );
});

test("too many variables for the words around them", () => {
  assert.ok(
    levels({
      body: "Hi {{1}} {{2}} at {{3}} on {{4}} ok.",
      samples: ["a1", "b2", "c3", "d4"],
    }).includes("risky"),
  );
});

test("variables side by side are flagged", () => {
  const issues = checkTemplateRules(
    spec({
      body: "Hello there {{1}} {{2}}, your appointment is booked for tomorrow morning at the clinic.",
      samples: ["Priya", "Shah"],
    }),
  );
  assert.ok(issues.some((issue) => /side by side/.test(issue.message)));
});

test("an exact copy of an existing template is refused, ignoring case and spacing", () => {
  assert.deepEqual(
    levels({}, ["hi {{1}},  your order {{2}} has shipped and will reach you in two days."]),
    ["refused"],
  );
  assert.deepEqual(levels({}, ["Something else entirely, {{1}}."]), []);
});

test("short links and example links are flagged", () => {
  assert.ok(
    levels({
      body: "Hi {{1}}, track order {{2}} at https://bit.ly/abc and reply with questions.",
    }).includes("risky"),
  );
  assert.ok(
    levels({
      buttons: [{ type: "URL", text: "Track", url: "https://example.com/track" }],
    }).includes("risky"),
  );
  assert.deepEqual(
    levels({ buttons: [{ type: "URL", text: "Track", url: "https://www.mystore.in/track" }] }),
    [],
  );
});

test("placeholder examples and examples with line breaks are flagged", () => {
  assert.ok(levels({ samples: ["test", "#4821"] }).includes("risky"));
  assert.ok(levels({ samples: ["Priya\nShah", "#4821"] }).includes("risky"));
});

test("Hindi text under an English language is flagged", () => {
  assert.ok(
    levels({ body: "नमस्ते {{1}}, आपका ऑर्डर {{2}} भेज दिया गया है। धन्यवाद।" }).includes("risky"),
  );
  assert.deepEqual(
    levels({ language: "hi", body: "नमस्ते {{1}}, आपका ऑर्डर {{2}} भेज दिया गया है। धन्यवाद।" }),
    [],
  );
});

test("marketing without a way to say no gets a tip, not a refusal", () => {
  const issues = checkTemplateRules(
    spec({
      category: "MARKETING",
      body: "Hi {{1}}, our new menu is here, and order {{2}} can be repeated anytime this week.",
    }),
  );
  assert.deepEqual(
    issues.map((issue) => issue.level),
    ["tip"],
  );
  assert.equal(rulesSummary(issues), "Looks good for Meta's review. A suggestion or two below.");
});

test("authentication is refused here, because Meta writes those itself", () => {
  assert.equal(checkTemplateRules(spec({ category: "AUTHENTICATION" }))[0].level, "refused");
});

test("shouting and emoji floods get tips", () => {
  assert.ok(
    levels({ body: "HI {{1}}, YOUR ORDER {{2}} HAS SHIPPED AND WILL REACH YOU SOON." }).includes(
      "tip",
    ),
  );
  assert.ok(
    levels({ body: "Hi {{1}}, your order {{2}} has shipped!!! It will reach you soon." }).includes(
      "tip",
    ),
  );
  assert.ok(
    levels({
      body: "Hi {{1}} 🎉🎉🎉🎉🎉🎉🎉🎉🎉, your order {{2}} has shipped and is coming.",
    }).includes("tip"),
  );
});

test("the most serious points come first, and the summary says so", () => {
  const issues = checkTemplateRules(
    spec({
      body: "{{1}} grab our SALE now!!! Order {{2}} ships today with the rest of your items.",
    }),
  );
  assert.equal(issues[0].level, "refused");
  assert.match(rulesSummary(issues), /turn this down/);
});
