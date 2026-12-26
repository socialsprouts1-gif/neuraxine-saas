import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alertKey,
  digitsOf,
  isCutOffMessage,
  problemFromInbound,
  problemFromMetaError,
  problemFromStatus,
  readAccountNotice,
  UNREADABLE_LOGIN,
} from "../src/lib/number-problems.ts";

test("a number the login can no longer see is a cut-off that says how to reconnect", () => {
  const problem = problemFromMetaError(100, 33, "fallback");
  assert.equal(problem.kind, "lost_access");
  assert.equal(problem.cutOff, true);
  assert.match(problem.message, /Connect or reconnect a number/);
  assert.ok(isCutOffMessage(problem.message));
});

test("a dead login and lost permissions are cut-offs too", () => {
  assert.equal(problemFromMetaError(190, null, "x").kind, "login_expired");
  assert.equal(problemFromMetaError(10, null, "x").kind, "lost_access");
  assert.equal(problemFromMetaError(200, null, "x").kind, "lost_access");
  assert.equal(UNREADABLE_LOGIN.cutOff, true);
});

test("a passing error at Meta is recorded in its own words and never treated as a cut-off", () => {
  const problem = problemFromMetaError(2, null, "Meta is temporarily unavailable.");
  assert.equal(problem.kind, "meta_error");
  assert.equal(problem.cutOff, false);
  assert.equal(problem.message, "Meta is temporarily unavailable.");
  assert.equal(isCutOffMessage(problem.message), false);
});

test("statuses: connected or missing is fine; switched off, moved and banned cut customers off", () => {
  assert.equal(problemFromStatus("CONNECTED"), null);
  assert.equal(problemFromStatus(undefined), null);
  assert.equal(problemFromStatus(""), null);
  for (const status of ["PENDING", "DISCONNECTED", "UNVERIFIED", "DELETED", "MIGRATED", "BANNED"]) {
    assert.equal(problemFromStatus(status)?.cutOff, true, status);
    assert.ok(isCutOffMessage(problemFromStatus(status)?.message), status);
  }
  for (const status of ["FLAGGED", "RESTRICTED", "RATE_LIMITED", "SOMETHING_NEW"]) {
    assert.equal(problemFromStatus(status)?.cutOff, false, status);
  }
  assert.match(problemFromStatus("PENDING")!.message, /Register number/);
});

test("customers' messages switched off or sent elsewhere are cut-offs", () => {
  assert.equal(problemFromInbound("on"), null);
  assert.equal(problemFromInbound("unknown"), null);
  assert.equal(problemFromInbound("off")?.cutOff, true);
  assert.equal(problemFromInbound("elsewhere")?.cutOff, true);
});

test("Meta removing our access to an account is read, named and treated as a cut-off", () => {
  for (const event of ["PARTNER_APP_UNINSTALLED", "PARTNER_REMOVED", "ACCOUNT_OFFBOARDED", "ACCOUNT_DELETED"]) {
    const notice = readAccountNotice("account_update", { event, phone_number: "917447739348" });
    assert.equal(notice.event, event);
    assert.equal(notice.phoneDigits, "917447739348");
    assert.equal(notice.problem?.kind, "account_removed", event);
    assert.equal(notice.problem?.cutOff, true, event);
    assert.ok(isCutOffMessage(notice.problem?.message), event);
  }
});

test("a disabled account cuts off; a warning of one does not; reinstating says nothing", () => {
  const disabled = readAccountNotice("account_update", {
    event: "DISABLED_UPDATE",
    ban_info: { waba_ban_state: "DISABLE" },
  });
  assert.equal(disabled.problem?.cutOff, true);
  const scheduled = readAccountNotice("account_update", {
    event: "DISABLED_UPDATE",
    ban_info: { waba_ban_state: "SCHEDULE_FOR_DISABLE" },
  });
  assert.equal(scheduled.problem?.cutOff, false);
  const back = readAccountNotice("account_update", {
    event: "DISABLED_UPDATE",
    ban_info: { waba_ban_state: "REINSTATE" },
  });
  assert.equal(back.problem, null);
});

test("violations, restrictions and quality flags are warnings, not cut-offs", () => {
  const violation = readAccountNotice("account_update", {
    event: "ACCOUNT_VIOLATION",
    violation_info: { violation_type: "SCAM" },
  });
  assert.equal(violation.problem?.cutOff, false);
  assert.match(violation.problem!.message, /scam/);
  assert.equal(readAccountNotice("account_update", { event: "ACCOUNT_RESTRICTION" }).problem?.cutOff, false);
  const flagged = readAccountNotice("phone_number_quality_update", {
    display_phone_number: "+91 74477 39348",
    event: "FLAGGED",
  });
  assert.equal(flagged.phoneDigits, "917447739348");
  assert.equal(flagged.problem?.cutOff, false);
});

test("notices that are news, not problems, are kept without a problem", () => {
  assert.equal(readAccountNotice("account_update", { event: "VERIFIED_ACCOUNT" }).problem, null);
  assert.equal(readAccountNotice("account_update", { event: "PARTNER_APP_INSTALLED" }).problem, null);
  assert.equal(readAccountNotice("phone_number_quality_update", { event: "UPGRADE" }).problem, null);
  assert.equal(readAccountNotice("some_new_field", null).problem, null);
  assert.equal(readAccountNotice("account_update", "garbage").event, null);
});

test("ordinary card notes are never mistaken for a cut-off", () => {
  assert.equal(isCutOffMessage(null), false);
  assert.equal(isCutOffMessage(""), false);
  assert.equal(isCutOffMessage("This number sends fine, but templates cannot be created."), false);
});

test("the owner is emailed once per number, per kind of problem, per month", () => {
  const dec = new Date("2026-12-21T03:00:00Z");
  const jan = new Date("2027-01-02T03:00:00Z");
  assert.equal(alertKey("abc", "lost_access", dec), "number-alert:abc:lost_access:2026-12");
  assert.notEqual(alertKey("abc", "lost_access", dec), alertKey("abc", "lost_access", jan));
  assert.notEqual(alertKey("abc", "lost_access", dec), alertKey("abc", "messages_off", dec));
});

test("phone digits ignore spaces, plus signs and dashes", () => {
  assert.equal(digitsOf("+91 74477 39348"), "917447739348");
  assert.equal(digitsOf(null), "");
});

test("a disconnected number sets its id aside so the same number can be connected again", async () => {
  const { setAsideNumberId, isSetAside } = await import("../src/lib/number-problems.ts");
  const at = new Date("2026-12-21T04:00:00Z");
  const aside = setAsideNumberId("898094333393091", at);
  assert.notEqual(aside, "898094333393091");
  assert.ok(aside.endsWith(":898094333393091"));
  assert.ok(isSetAside(aside));
  assert.equal(isSetAside("898094333393091"), false);
  assert.equal(isSetAside(null), false);
  // Disconnecting twice leaves it as it is.
  assert.equal(setAsideNumberId(aside, new Date()), aside);
  // Twice at different times never collides.
  assert.notEqual(setAsideNumberId("1", at), setAsideNumberId("1", new Date(at.getTime() + 1)));
});
