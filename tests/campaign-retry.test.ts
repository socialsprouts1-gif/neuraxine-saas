import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_ATTEMPTS,
  canSendAgain,
  nextTryDelay,
  receiptError,
  retryPlanFor,
  summariseRetries,
} from "../src/lib/campaign-retry.ts";
import { failureKindFor } from "../src/lib/delivery-outcome.ts";

const MINUTE = 60_000;

test("busy WhatsApp is retried within minutes, then given up after three sends", () => {
  const plan = retryPlanFor("temporary", 131000);
  assert.deepEqual(plan, { when: "soon", automatic: true });
  assert.equal(nextTryDelay(plan, 1), 2 * MINUTE);
  assert.equal(nextTryDelay(plan, 2), 15 * MINUTE);
  assert.equal(nextTryDelay(plan, MAX_ATTEMPTS), null);
});

test("WhatsApp holding an offer back is retried a day later", () => {
  assert.equal(failureKindFor(131049), "held_by_meta");
  const plan = retryPlanFor("held_by_meta", 131049);
  assert.equal(plan.when, "tomorrow");
  assert.equal(nextTryDelay(plan, 1), 24 * 60 * MINUTE);
  // People Meta keeps out of marketing while it tests: not retried.
  assert.equal(retryPlanFor("held_by_meta", 130472).when, "never");
});

test("sending too fast waits minutes; a daily limit waits a day", () => {
  assert.equal(retryPlanFor("limit_reached", 130429).when, "soon");
  assert.equal(retryPlanFor("limit_reached", 131056).when, "soon");
  assert.equal(retryPlanFor("limit_reached", 131048).when, "tomorrow");
});

test("what a second try cannot change is never sent again", () => {
  for (const kind of ["not_on_whatsapp", "number_invalid", "opted_out", "window_closed"] as const) {
    assert.equal(retryPlanFor(kind, null).when, "never", kind);
    assert.equal(nextTryDelay(retryPlanFor(kind, null), 1), null, kind);
  }
  assert.equal(failureKindFor(131050), "opted_out");
  assert.equal(failureKindFor(null, "Contact opted out"), "opted_out");
});

test("problems the business fixes are retried by hand only", () => {
  for (const kind of ["billing", "account_problem", "template_problem", "unknown"] as const) {
    const plan = retryPlanFor(kind, null);
    assert.equal(plan.automatic, false, kind);
    assert.equal(plan.when, "after_fix", kind);
  }
});

test("Send again reaches only failed messages a second try can change", () => {
  assert.equal(canSendAgain({ status: "failed", failure_kind: "temporary" }), true);
  assert.equal(canSendAgain({ status: "failed", failure_kind: "billing" }), true);
  assert.equal(canSendAgain({ status: "failed", failure_kind: "not_on_whatsapp" }), false);
  assert.equal(canSendAgain({ status: "failed", error: "Contact opted out" }), false);
  // Old rows with only Meta's sentence are classified from the code in it.
  assert.equal(
    canSendAgain({ status: "failed", error: "Not delivered (Meta error 131049)" }),
    true,
  );
  assert.equal(
    canSendAgain({ status: "failed", error: "Not delivered (Meta error 131026)" }),
    false,
  );
  // One grey tick is still on its way: never a second copy.
  assert.equal(canSendAgain({ status: "sent" }), false);
  assert.equal(canSendAgain({ status: "pending" }), false);
  assert.equal(
    canSendAgain({
      status: "failed",
      failure_kind: "temporary",
      delivered_at: "2026-12-30T10:00:00Z",
    }),
    false,
  );
});

test("the summary counts who can be sent again and the commonest reason who can't", () => {
  const summary = summariseRetries([
    { status: "failed", failure_kind: "temporary" },
    { status: "failed", failure_kind: "held_by_meta" },
    { status: "failed", failure_kind: "not_on_whatsapp" },
    { status: "failed", failure_kind: "not_on_whatsapp" },
    { status: "failed", failure_kind: "opted_out" },
    { status: "sent" },
  ]);
  assert.deepEqual(summary, { canRetry: 2, cannot: 3, topCannot: "not_on_whatsapp" });
  assert.deepEqual(summariseRetries([]), { canRetry: 0, cannot: 0, topCannot: null });
});

test("a failed delivery receipt is stored the way a failed send is", () => {
  const { text, code } = receiptError([
    {
      code: 131049,
      title: "This message was not delivered to maintain healthy ecosystem engagement.",
      error_data: {
        details: "This message was not delivered to maintain healthy ecosystem engagement.",
      },
    },
  ]);
  assert.equal(code, 131049);
  assert.match(text, /\(Meta error 131049\)$/);
  assert.equal(failureKindFor(code, text), "held_by_meta");

  const bare = receiptError(undefined);
  assert.equal(bare.code, null);
  assert.equal(bare.text, "WhatsApp could not deliver this message");
  assert.equal(receiptError([{ code: "131026", message: "Message undeliverable" }]).code, 131026);
});
