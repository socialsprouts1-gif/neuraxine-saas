import { test } from "node:test";
import assert from "node:assert/strict";
import {
  draftToSpec,
  parseWriterDraft,
  writerRepairPrompt,
  writerSystemPrompt,
  writerUserPrompt,
} from "../src/lib/template-writer.ts";
import { validateTemplate } from "../src/lib/template-spec.ts";

const answer = JSON.stringify({
  name: "Order Shipped",
  category: "utility",
  header: "Your order is on the way",
  body: "Hi {{1}}, your order {{2}} has shipped and will reach you by {{3}}.",
  footer: "",
  quick_replies: ["Track order", "Talk to us"],
  samples: ["Priya", "#4821", "Friday"],
});

test("reads a clean answer into a draft", () => {
  const parsed = parseWriterDraft(answer);
  assert.ok(parsed.ok);
  assert.equal(parsed.draft.name, "order_shipped");
  assert.equal(parsed.draft.category, "UTILITY");
  assert.deepEqual(parsed.draft.quickReplies, ["Track order", "Talk to us"]);
  assert.deepEqual(parsed.draft.samples, ["Priya", "#4821", "Friday"]);
});

test("copes with a code fence or a sentence around the JSON", () => {
  assert.ok(parseWriterDraft("Here you go:\n```json\n" + answer + "\n```").ok);
});

test("refuses answers that are not a template", () => {
  assert.equal(parseWriterDraft("Sorry, I cannot help.").ok, false);
  assert.equal(parseWriterDraft("{not json}").ok, false);
  assert.equal(parseWriterDraft(JSON.stringify({ name: "x", body: "" })).ok, false);
});

test("keeps the draft inside Meta's limits", () => {
  const parsed = parseWriterDraft(
    JSON.stringify({
      name: "",
      category: "AUTHENTICATION",
      header: "x".repeat(90),
      body: "Hi {{1}}, " + "word ".repeat(400),
      footer: "y".repeat(90),
      quick_replies: ["One", "Two", "Three", "Four", "A label that is far too long for a button"],
      samples: ["Priya", 42],
    }),
  );
  assert.ok(parsed.ok);
  assert.equal(parsed.draft.name, "new_template");
  // A passcode template cannot be written here, so it never comes back as one.
  assert.equal(parsed.draft.category, "UTILITY");
  assert.equal(parsed.draft.header.length, 60);
  assert.equal(parsed.draft.footer.length, 60);
  assert.ok(parsed.draft.body.length <= 1024);
  assert.equal(parsed.draft.quickReplies.length, 3);
  assert.deepEqual(parsed.draft.samples, ["Priya", "42"]);
});

test("a draft opens as a valid builder template", () => {
  const parsed = parseWriterDraft(answer);
  assert.ok(parsed.ok);
  const spec = draftToSpec(parsed.draft, "en_US");
  assert.equal(spec.headerFormat, "TEXT");
  assert.equal(spec.buttons.length, 2);
  assert.deepEqual(validateTemplate(spec), { ok: true });
});

test("the prompts carry the request and the rules", () => {
  assert.match(writerSystemPrompt(), /must not start with a variable/);
  assert.match(writerSystemPrompt(), /Stop offers/);
  const user = writerUserPrompt({
    idea: "remind patients about tomorrow's appointment",
    category: "auto",
    language: "hi",
    industry: "Clinics & doctors",
    businessName: "Sunrise Clinic",
  });
  assert.match(user, /tomorrow's appointment/);
  assert.match(user, /Hindi, in Devanagari script/);
  assert.match(user, /choose UTILITY if the rules allow it/);
  assert.match(user, /Sunrise Clinic/);
  assert.match(writerRepairPrompt(["It ends with a variable."]), /- It ends with a variable\./);
});
