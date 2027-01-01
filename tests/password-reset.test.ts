import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LINK_EXPIRED,
  MIN_PASSWORD,
  describeResetFailure,
  passwordProblem,
  sentMessage,
} from "../src/lib/password-reset.ts";

test("a new password has to be long enough and typed twice", () => {
  assert.equal(passwordProblem("a-good-password", "a-good-password"), null);
  assert.match(passwordProblem("", "") ?? "", /Choose a new password/);
  assert.match(passwordProblem("short", "short") ?? "", new RegExp(`${MIN_PASSWORD} characters`));
  assert.match(passwordProblem("longenough1", "longenough2") ?? "", /do not match/);
});

test("the sent message never says whether the account exists", () => {
  // Saying "no account with that email" hands anybody who asks a list of
  // which addresses are real.
  const message = sentMessage("someone@example.com");
  assert.match(message, /^If someone@example\.com has an account/);
  assert.ok(!/no account|not found|unknown/i.test(message));
});

test("the sent message still reads sensibly with nothing typed", () => {
  assert.match(sentMessage("   "), /If that address has an account/);
});

test("the rate limit is explained in seconds, not in security language", () => {
  const out = describeResetFailure(
    "For security purposes, you can only request this after 47 seconds."
  );
  assert.match(out, /Wait 47 seconds/);
  assert.ok(!/security purposes/i.test(out));
});

test("a rate limit with no number still says what to do", () => {
  assert.match(describeResetFailure("Email rate limit exceeded"), /Wait a minute/);
});

test("anything we have no better words for is passed through", () => {
  assert.equal(describeResetFailure("Signups not allowed for this instance"), "Signups not allowed for this instance");
  assert.match(describeResetFailure(""), /Try again in a moment/);
});

test("an expired link says how long they last and that only the newest works", () => {
  assert.match(LINK_EXPIRED, /expired/);
  assert.match(LINK_EXPIRED, /most recent/);
});
