import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountChecklist,
  countTemplates,
  limitFromTier,
  readStoredFacts,
  summarise,
  type HealthFacts,
} from "../src/lib/account-health.ts";

const healthy: HealthFacts = {
  checkedAt: "2026-12-29T10:00:00Z",
  reachable: true,
  numberStatus: "CONNECTED",
  nameStatus: "APPROVED",
  verifiedName: "Sharma Electronics",
  businessVerification: "verified",
  accountReview: "APPROVED",
  hasPaymentMethod: true,
  messagingLimit: "TIER_2K",
  quality: "GREEN",
  inbound: "on",
  canManageTemplates: true,
  templates: { approved: 4, pending: 0, rejected: 0, stuck: 0 },
};

const item = (facts: Partial<HealthFacts>, key: string) =>
  accountChecklist({ ...healthy, ...facts }).find((entry) => entry.key === key)!;

test("a healthy account is all done", () => {
  const items = accountChecklist(healthy);
  assert.equal(items.length, 10);
  assert.ok(
    items.every((entry) => entry.state === "done"),
    JSON.stringify(items.filter((e) => e.state !== "done")),
  );
  const summary = summarise(items);
  assert.equal(summary.tone, "green");
  assert.equal(summary.done, 10);
  assert.match(summary.headline, /healthy/);
});

test("a number Neura Chat can't open says only that, with a reconnect link", () => {
  const items = accountChecklist({
    checkedAt: healthy.checkedAt,
    reachable: false,
    reachProblem: "Access to this number was removed in Meta.",
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].state, "blocked");
  assert.equal(items[0].says, "Access to this number was removed in Meta.");
  assert.equal(items[0].link?.href, "/integrations");
  assert.equal(summarise(items).tone, "red");
});

test("business verification: each of Meta's answers becomes a plain next step", () => {
  assert.equal(item({ businessVerification: "rejected" }, "verification").state, "blocked");
  assert.equal(item({ businessVerification: "pending" }, "verification").state, "waiting");
  assert.equal(
    item({ businessVerification: "pending_need_more_info" }, "verification").state,
    "todo",
  );
  const unverified = item({ businessVerification: "not_verified" }, "verification");
  assert.equal(unverified.state, "todo");
  assert.match(unverified.says, /250/);
  assert.match(unverified.link!.href, /security/);
  assert.equal(item({ businessVerification: null }, "verification").state, "unknown");
});

test("account review pending is a wait, rejected is a blocker", () => {
  assert.equal(item({ accountReview: "PENDING" }, "review").state, "waiting");
  assert.equal(item({ accountReview: "REJECTED" }, "review").state, "blocked");
});

test("payment method: missing is a to-do, not knowing is not an alarm", () => {
  const missing = item({ hasPaymentMethod: false }, "payment");
  assert.equal(missing.state, "todo");
  assert.match(missing.says, /Replies to customers still work/);
  assert.equal(item({ hasPaymentMethod: null }, "payment").state, "unknown");
});

test("messaging limit reads Meta's tiers", () => {
  assert.equal(limitFromTier("TIER_250"), 250);
  assert.equal(limitFromTier("TIER_2K"), 2000);
  assert.equal(limitFromTier("tier_100k"), 100000);
  assert.equal(limitFromTier("TIER_UNLIMITED"), null);
  assert.equal(limitFromTier(null), undefined);
  assert.equal(limitFromTier("SOMETHING"), undefined);

  const low = item({ messagingLimit: "TIER_250", businessVerification: "not_verified" }, "limit");
  assert.equal(low.state, "todo");
  assert.match(low.fix!, /Verify your business/);
  const lowVerified = item({ messagingLimit: "TIER_250" }, "limit");
  assert.doesNotMatch(lowVerified.fix!, /Verify/);
  assert.match(item({ messagingLimit: "TIER_10K" }, "limit").says, /10,000/);
  assert.equal(item({ messagingLimit: "TIER_UNLIMITED" }, "limit").state, "done");
});

test("quality: yellow is a to-do, red a blocker, unrated is fine", () => {
  assert.equal(item({ quality: "YELLOW" }, "quality").state, "todo");
  assert.equal(item({ quality: "RED" }, "quality").state, "blocked");
  assert.equal(item({ quality: "UNKNOWN" }, "quality").state, "done");
});

test("number status and display name", () => {
  assert.equal(item({ numberStatus: "PENDING" }, "number").state, "todo");
  assert.equal(item({ numberStatus: "RESTRICTED" }, "number").state, "blocked");
  assert.equal(item({ numberStatus: "FLAGGED" }, "number").state, "todo");
  assert.equal(item({ nameStatus: "PENDING_REVIEW" }, "name").state, "waiting");
  const declined = item({ nameStatus: "DECLINED" }, "name");
  assert.equal(declined.state, "todo");
  assert.match(declined.says, /Sharma Electronics/);
});

test("customer messages going nowhere are a blocker; a repair says so", () => {
  assert.equal(item({ inbound: "off" }, "inbound").state, "blocked");
  assert.equal(item({ inbound: "elsewhere" }, "inbound").state, "blocked");
  assert.match(
    item({ inbound: "on", inboundFixed: true }, "inbound").says,
    /switched them back on/,
  );
});

test("templates: no permission, rejections and stuck ones each say what to do", () => {
  assert.equal(item({ canManageTemplates: false }, "templates").state, "blocked");
  const rejected = item(
    { templates: { approved: 1, pending: 0, rejected: 2, stuck: 0 } },
    "templates",
  );
  assert.equal(rejected.state, "todo");
  assert.match(rejected.says, /2 templates were rejected/);
  const stuck = item(
    { templates: { approved: 0, pending: 1, rejected: 0, stuck: 1 } },
    "templates",
  );
  assert.match(stuck.fix!, /Sync with Meta/);
  assert.match(
    item({ templates: { approved: 0, pending: 0, rejected: 0, stuck: 0 } }, "templates").says,
    /None are approved yet/,
  );
});

test("the summary puts blockers first and counts the waits", () => {
  const items = accountChecklist({
    ...healthy,
    quality: "YELLOW",
    accountReview: "REJECTED",
    nameStatus: "PENDING_REVIEW",
  });
  const summary = summarise(items);
  assert.equal(summary.tone, "red");
  assert.equal(summary.toFix[0].key, "review");
  assert.equal(summary.toFix[1].key, "quality");
  assert.equal(summary.waiting, 1);
  assert.match(summary.headline, /1 thing is stopping messages/);

  const waitingOnly = summarise(accountChecklist({ ...healthy, accountReview: "PENDING" }));
  assert.equal(waitingOnly.tone, "amber");
  assert.match(waitingOnly.headline, /Waiting for Meta/);
});

test("stored snapshots are read back defensively", () => {
  assert.equal(readStoredFacts(null), null);
  assert.equal(readStoredFacts([]), null);
  assert.equal(readStoredFacts({ reachable: true }), null);
  const read = readStoredFacts({
    ...healthy,
    inbound: "sideways",
    hasPaymentMethod: "yes",
    templates: { approved: "4", rejected: 1 },
  });
  assert.ok(read);
  assert.equal(read.inbound, null);
  assert.equal(read.hasPaymentMethod, null);
  assert.deepEqual(read.templates, { approved: 0, pending: 0, rejected: 1, stuck: 0 });
  assert.deepEqual(readStoredFacts(JSON.parse(JSON.stringify(healthy))), {
    ...healthy,
    reachProblem: null,
    inboundFixed: null,
  });
});

test("template counts flag pending ones older than two days", () => {
  const now = Date.parse("2026-12-29T10:00:00Z");
  const counts = countTemplates(
    [
      { status: "approved" },
      { status: "APPROVED" },
      { status: "rejected" },
      { status: "pending", updated_at: "2026-12-28T10:00:00Z" },
      { status: "pending", updated_at: "2026-12-13T10:00:00Z" },
      { status: "paused" },
    ],
    now,
  );
  assert.deepEqual(counts, { approved: 2, pending: 2, rejected: 1, stuck: 1 });
});
