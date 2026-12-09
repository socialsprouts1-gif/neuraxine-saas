import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  broadcastFunnel,
  hourLabel,
  hourlyLoad,
  moneySplit,
  pipeline,
} from "../src/lib/dashboard-analytics.ts";

// A dashboard that quietly miscounts is worse than one that shows less,
// because somebody acts on it.

// ---------------------------------------------------------------------
// Busiest hours.

test("hours are counted in the business's timezone, not UTC", () => {
  // The whole reason this takes a timezone. 05:30 UTC is 11am in India,
  // and counted in UTC the chart tells a Pune shop to staff the dawn.
  const load = hourlyLoad(
    [{ direction: "inbound", created_at: "2026-09-22T05:30:00.000Z" }],
    "Asia/Kolkata"
  );
  assert.equal(load.peak?.hour, 11);
  assert.equal(load.buckets[11].count, 1);
  assert.equal(load.buckets[5].count, 0);
});

test("outbound is left out, so one broadcast cannot invent a rush hour", () => {
  const messages = [
    ...Array.from({ length: 2000 }, () => ({
      direction: "outbound",
      created_at: "2026-09-22T03:30:00.000Z",
    })),
    { direction: "inbound", created_at: "2026-09-22T11:30:00.000Z" },
  ];
  const load = hourlyLoad(messages, "Asia/Kolkata");
  assert.equal(load.total, 1);
  assert.equal(load.peak?.hour, 17);
});

test("a workspace with no inbound messages has no peak", () => {
  // Rather than hour zero, which would be drawn as a real finding.
  const load = hourlyLoad([], "Asia/Kolkata");
  assert.equal(load.peak, null);
  assert.equal(load.total, 0);
  assert.equal(load.buckets.length, 24);
});

test("an unreadable timestamp is skipped, not counted as midnight", () => {
  const load = hourlyLoad(
    [
      { direction: "inbound", created_at: "not a date" },
      { direction: "inbound", created_at: "2026-09-22T11:30:00.000Z" },
    ],
    "Asia/Kolkata"
  );
  assert.equal(load.total, 1);
  assert.equal(load.buckets[0].count, 0);
});

test("hours read the way somebody says them", () => {
  assert.equal(hourLabel(0), "12am");
  assert.equal(hourLabel(9), "9am");
  assert.equal(hourLabel(12), "12pm");
  assert.equal(hourLabel(13), "1pm");
  assert.equal(hourLabel(23), "11pm");
});

// ---------------------------------------------------------------------
// Pipeline.

test("won and lost are kept out of the stage bars", () => {
  // Four hundred won deals against five live ones would draw one
  // enormous bar and five slivers, and the slivers are the only part
  // anybody can act on today.
  const result = pipeline([
    ...Array.from({ length: 400 }, () => ({ lead_stage: "won" })),
    { lead_stage: "new" },
    { lead_stage: "new" },
    { lead_stage: "qualified" },
    { lead_stage: "lost" },
  ]);

  assert.equal(result.won, 400);
  assert.equal(result.lost, 1);
  assert.equal(result.open, 3);
  assert.deepEqual(
    result.stages.map((entry) => [entry.stage, entry.count]),
    [["new", 2], ["contacted", 0], ["qualified", 1], ["demo", 0], ["proposal", 0]]
  );
});

test("a contact with no stage counts as new", () => {
  const result = pipeline([{ lead_stage: null }, {}, { lead_stage: "  " }]);
  assert.equal(result.stages[0].count, 3);
});

test("a stage stored in another case still lands in its bar", () => {
  const result = pipeline([{ lead_stage: "Qualified" }, { lead_stage: "QUALIFIED" }]);
  assert.equal(result.stages[2].count, 2);
});

// ---------------------------------------------------------------------
// Money.

const TODAY = "2026-09-22";

test("a part-paid invoice counts on both sides", () => {
  // Half the money is in the bank and half is outstanding. A status
  // column says neither, which is why this counts the amounts.
  const split = moneySplit(
    [{ status: "partly_paid", total_cents: 10000, amount_paid_cents: 4000, due_on: "2026-10-01" }],
    TODAY
  );
  assert.equal(split.paidCents, 4000);
  assert.equal(split.awaitingCents, 6000);
  assert.equal(split.overdueCents, 0);
});

test("past its due date and still short is overdue", () => {
  const split = moneySplit(
    [{ status: "sent", total_cents: 10000, amount_paid_cents: 0, due_on: "2026-09-01" }],
    TODAY
  );
  assert.equal(split.overdueCents, 10000);
  assert.equal(split.overdueCount, 1);
  assert.equal(split.awaitingCents, 0);
});

test("due today is not yet overdue", () => {
  const split = moneySplit(
    [{ status: "sent", total_cents: 5000, amount_paid_cents: 0, due_on: TODAY }],
    TODAY
  );
  assert.equal(split.awaitingCents, 5000);
  assert.equal(split.overdueCents, 0);
});

test("an invoice with no due date is waiting, never late", () => {
  // Calling it overdue would be inventing a deadline nobody set.
  const split = moneySplit(
    [{ status: "sent", total_cents: 7000, amount_paid_cents: 0, due_on: null }],
    TODAY
  );
  assert.equal(split.awaitingCents, 7000);
  assert.equal(split.overdueCents, 0);
});

test("cancelled and draft invoices are not money anybody is waiting for", () => {
  const split = moneySplit(
    [
      { status: "cancelled", total_cents: 99999, amount_paid_cents: 0, due_on: "2026-01-01" },
      { status: "draft", total_cents: 88888, amount_paid_cents: 0, due_on: "2026-01-01" },
    ],
    TODAY
  );
  assert.equal(split.billedCents, 0);
  assert.equal(split.overdueCount, 0);
});

test("an overpayment cannot make the total exceed what was billed", () => {
  // A rounding slip or a duplicate payment would otherwise draw a bar
  // longer than the whole.
  const split = moneySplit(
    [{ status: "paid", total_cents: 1000, amount_paid_cents: 1500, due_on: null }],
    TODAY
  );
  assert.equal(split.paidCents, 1000);
  assert.equal(split.billedCents, 1000);
});

test("negative or missing amounts do not drag the totals below zero", () => {
  const split = moneySplit(
    [{ status: "sent", total_cents: null, amount_paid_cents: -500, due_on: null }],
    TODAY
  );
  assert.equal(split.paidCents, 0);
  assert.equal(split.awaitingCents, 0);
  assert.equal(split.billedCents, 0);
});

// ---------------------------------------------------------------------
// Broadcast.

test("each step is a share of the whole, not of the step before", () => {
  // "62% delivered, 40% read" is answerable standing at a counter.
  // "62%, then 65% of that" is arithmetic nobody does.
  const steps = broadcastFunnel({
    name: "Diwali offer",
    total: 100,
    delivered: 62,
    read: 40,
    replied: 8,
    failed: 38,
  });

  assert.deepEqual(steps.map((step) => step.label), ["Sent", "Delivered", "Read", "Replied"]);
  assert.equal(steps[1].share, 0.62);
  assert.equal(steps[2].share, 0.4);
  assert.equal(steps[3].share, 0.08);
});

test("a broadcast that reached nobody divides by nothing", () => {
  const steps = broadcastFunnel({
    name: "Empty",
    total: 0,
    delivered: 0,
    read: 0,
    replied: 0,
    failed: 0,
  });
  for (const step of steps) {
    assert.equal(step.share, 0);
    assert.ok(Number.isFinite(step.share));
  }
});
