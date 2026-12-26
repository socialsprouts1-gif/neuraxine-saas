import { strict as assert } from "node:assert";
import { test } from "node:test";
import { diagnoseWabaMismatch } from "../src/lib/waba-mismatch.ts";

// This decides whether the app silently corrects somebody's account id
// or tells them to go and fix it. Correcting the wrong one would create
// templates on a stranger's account, so the "only when unambiguous" rule
// is the whole substance.

test("one other account means the stored id was simply wrong", () => {
  const verdict = diagnoseWabaMismatch("1554188030070611", ["999888777666555"]);
  assert.equal(verdict.kind, "use_instead");
  assert.ok(verdict.kind === "use_instead" && verdict.wabaId === "999888777666555");
});

test("two others is never guessed at", () => {
  // Picking one would create templates on an account the business did
  // not choose, which is worse than an error message.
  const verdict = diagnoseWabaMismatch("111", ["222", "333"]);
  assert.equal(verdict.kind, "ambiguous");
  assert.ok(verdict.kind === "ambiguous" && verdict.wabaIds.length === 2);
  assert.ok(verdict.kind === "ambiguous" && verdict.message.includes("222"));
});

test("a stored id the token does cover is not the problem", () => {
  const verdict = diagnoseWabaMismatch("111", ["111", "222"]);
  assert.equal(verdict.kind, "stored_is_fine");
});

test("a token covering nothing says so plainly", () => {
  const verdict = diagnoseWabaMismatch("111", []);
  assert.equal(verdict.kind, "none");
  assert.ok(verdict.kind === "none" && /reconnect/i.test(verdict.message));
});

test("no answer from Meta is not reported as no accounts", () => {
  // null and [] mean different things. Telling somebody their token
  // manages nothing, when Meta simply would not answer, sends them to
  // reconnect a connection that was fine.
  assert.deepEqual(diagnoseWabaMismatch("111", null), { kind: "unknown" });
});

test("the stored id being blank still resolves to the one real account", () => {
  const verdict = diagnoseWabaMismatch("", ["222"]);
  assert.equal(verdict.kind, "use_instead");
  assert.ok(verdict.kind === "use_instead" && verdict.wabaId === "222");
});

test("whitespace around a stored id does not make it a mismatch", () => {
  const verdict = diagnoseWabaMismatch("  111  ", ["111"]);
  assert.equal(verdict.kind, "stored_is_fine");
});

test("no message speaks in Graph", () => {
  const verdicts = [
    diagnoseWabaMismatch("111", ["222"]),
    diagnoseWabaMismatch("111", ["222", "333"]),
    diagnoseWabaMismatch("111", []),
  ];
  for (const verdict of verdicts) {
    const message = "message" in verdict ? verdict.message : "";
    assert.ok(message.length > 0);
    for (const jargon of ["granular_scopes", "debug_token", "subcode", "100/33", "asset"]) {
      assert.ok(
        !message.toLowerCase().includes(jargon.toLowerCase()),
        `"${jargon}" leaked into: ${message}`
      );
    }
  }
});
