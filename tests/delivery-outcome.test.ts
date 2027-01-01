import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  failureKindFor,
  plainFailure,
  failureHeading,
  codeFromStoredError,
  describeFailure,
} from "../src/lib/delivery-outcome.ts";

// The classification is the whole substance here. A code in the wrong
// bucket means a report that states something confidently and wrongly
// about two thousand people.

test("a number with no WhatsApp is recognised", () => {
  assert.equal(failureKindFor(131026), "not_on_whatsapp");
  assert.equal(failureKindFor(1013), "not_on_whatsapp");
});

test("the 24-hour window is its own cause", () => {
  // Distinct from a bad number: the number is fine, the timing is not,
  // and the fix is a template rather than correcting the list.
  assert.equal(failureKindFor(131047), "window_closed");
});

test("template failures are grouped together", () => {
  for (const code of [132000, 132001, 132015, 132016]) {
    assert.equal(failureKindFor(code), "template_problem", `code ${code}`);
  }
});

test("rate limits are not reported as broken numbers", () => {
  // These recipients are fine and the message should be sent again. Told
  // they are "not on WhatsApp", somebody deletes good numbers.
  assert.equal(failureKindFor(130429), "limit_reached");
  assert.equal(failureKindFor(80007), "limit_reached");
});

test("a token or account fault is a connection problem, not the contact's", () => {
  assert.equal(failureKindFor(190), "account_problem");
  assert.equal(failureKindFor(133010), "account_problem");
});

test("an unknown code falls through to unknown", () => {
  assert.equal(failureKindFor(999999), "unknown");
  assert.equal(failureKindFor(null), "unknown");
});

test("text is read only when there is no code", () => {
  assert.equal(failureKindFor(null, "This contact has no WhatsApp number."), "not_on_whatsapp");
  assert.equal(
    failureKindFor(null, "Outside the 24 hour window, so a template is needed."),
    "window_closed"
  );
  // A code always wins over the words around it.
  assert.equal(failureKindFor(131026, "something about a template"), "not_on_whatsapp");
});

test("the code is recovered from an error already stored", () => {
  // Existing rows hold a sentence, not a code, so old campaigns have to
  // be classifiable without re-sending anything.
  assert.equal(
    codeFromStoredError("WhatsApp could not deliver to this number (Meta error 131026)"),
    131026
  );
  assert.equal(
    codeFromStoredError("The template was sent with the wrong number of variables (Meta error 132000/2388023)"),
    132000
  );
  assert.equal(codeFromStoredError("No WhatsApp number for this recipient"), null);
  assert.equal(codeFromStoredError(null), null);
});

test("describeFailure turns a stored Meta sentence into a plain one", () => {
  const described = describeFailure(
    "WhatsApp could not deliver to this number — it may not have WhatsApp (Meta error 131026)"
  );
  assert.equal(described.kind, "not_on_whatsapp");
  assert.equal(described.message, "No WhatsApp on this number");
  // The point of the exercise: nothing technical survives.
  assert.ok(!described.message.includes("Meta"));
  assert.ok(!/\d/.test(described.message));
});

test("every cause has a short message and a heading", () => {
  const kinds = [
    "not_on_whatsapp",
    "number_invalid",
    "window_closed",
    "template_problem",
    "limit_reached",
    "billing",
    "account_problem",
    "temporary",
    "held_by_meta",
    "opted_out",
    "unknown",
  ] as const;

  for (const kind of kinds) {
    const message = plainFailure(kind);
    assert.ok(message.length > 0, kind);
    // Short enough for one line of a table.
    assert.ok(message.length <= 48, `${kind}: "${message}" is too long`);
    assert.ok(!message.toLowerCase().includes("meta"), `${kind} mentions Meta`);
    assert.ok(failureHeading(kind).length > 0, kind);
  }
});
