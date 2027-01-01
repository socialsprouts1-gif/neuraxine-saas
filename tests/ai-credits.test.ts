import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWANCE_SPENT,
  creditsLeft,
  describeAllowance,
  isMetered,
  readGrant,
  runningLow,
} from "../src/lib/ai-credits.ts";

test("what is left is never negative", () => {
  assert.equal(creditsLeft({ granted: 200, used: 50 }), 150);
  assert.equal(creditsLeft({ granted: 200, used: 200 }), 0);
  // Should not happen, but a counter that has drifted must not print a
  // minus sign at a business owner.
  assert.equal(creditsLeft({ granted: 200, used: 500 }), 0);
});

test("only the platform's own key is charged", () => {
  // A workspace on its own key is spending its own money. Counting that
  // would be both pointless and a lie about what the number means.
  assert.equal(isMetered("platform"), true);
  assert.equal(isMetered("assistant"), false);
  assert.equal(isMetered("workspace"), false);
});

test("a workspace on its own key is told nothing at all", () => {
  assert.equal(describeAllowance({ granted: 200, used: 10 }, true), null);
});

test("a workspace on the allowance is told what is left", () => {
  const line = describeAllowance({ granted: 500, used: 188 }, false);
  assert.match(line ?? "", /312/);
  assert.match(line ?? "", /replies left/);
});

test("one left reads as a reply, not replies", () => {
  assert.match(describeAllowance({ granted: 10, used: 9 }, false) ?? "", /1 AI reply left/);
});

test("an empty allowance says what to do about it", () => {
  const line = describeAllowance({ granted: 200, used: 200 }, false);
  assert.equal(line, ALLOWANCE_SPENT);
  assert.match(line ?? "", /your own API key/);
});

test("running low is a warning, running out is not", () => {
  assert.equal(runningLow({ granted: 200, used: 180 }), true);
  assert.equal(runningLow({ granted: 200, used: 174 }), false);
  // Spent is its own state with its own message, not "low".
  assert.equal(runningLow({ granted: 200, used: 200 }), false);
});

test("a grant has to be a whole number of replies", () => {
  assert.deepEqual(readGrant(500), { amount: 500 });
  assert.deepEqual(readGrant("500"), { amount: 500 });
  assert.deepEqual(readGrant(" -250 "), { amount: -250 });
  assert.ok("error" in readGrant(0));
  assert.ok("error" in readGrant(""));
  assert.ok("error" in readGrant("many"));
  assert.ok("error" in readGrant(1.5));
});

test("a slip of the keyboard is caught before it is granted", () => {
  // 5000000 typed instead of 500 is a year of somebody else's AI bill.
  const result = readGrant(5_000_000);
  assert.ok("error" in result);
  assert.match((result as { error: string }).error, /check the number/);
});
