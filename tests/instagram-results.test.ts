import { test } from "node:test";
import assert from "node:assert/strict";

import {
  answerRate,
  dailySeries,
  dayLabel,
  peak,
  ratePercent,
  sendTotals,
  spanLabel,
  stalls,
  totals,
  verdict,
  windowStart,
  type CommentEvent,
} from "../src/lib/instagram-results.ts";

function event(outcome: string, created_at: string): CommentEvent {
  return { outcome, created_at };
}

test("totals split answered, waiting and stalled", () => {
  const t = totals([
    event("sent", "2026-01-10T06:00:00Z"),
    event("sent_with_errors", "2026-01-10T06:00:00Z"),
    event("matching", "2026-01-10T06:00:00Z"),
    event("no_rule", "2026-01-10T06:00:00Z"),
    event("failed", "2026-01-10T06:00:00Z"),
  ]);
  assert.deepEqual(t, { seen: 5, answered: 2, waiting: 1, stalled: 2 });
});

test("the answer rate ignores the ones still being worked on", () => {
  // One answered, one stalled, three still running. Counting the three
  // as misses would read 20%; the honest number is half of what finished.
  const t = totals([
    event("sent", "2026-01-10T06:00:00Z"),
    event("no_rule", "2026-01-10T06:00:00Z"),
    event("matching", "2026-01-10T06:00:00Z"),
    event("matching", "2026-01-10T06:00:00Z"),
    event("matching", "2026-01-10T06:00:00Z"),
  ]);
  assert.equal(answerRate(t), 0.5);
  assert.equal(ratePercent(answerRate(t)), "50%");
});

test("the answer rate is unknown rather than zero when nothing has finished", () => {
  assert.equal(answerRate({ seen: 0, answered: 0, waiting: 0, stalled: 0 }), null);
  assert.equal(answerRate({ seen: 2, answered: 0, waiting: 2, stalled: 0 }), null);
  assert.equal(ratePercent(null), "—");
});

test("the day strip keeps the quiet days", () => {
  const now = new Date("2026-01-10T12:00:00Z");
  const days = dailySeries(
    [
      event("sent", "2026-01-10T06:00:00Z"),
      event("no_rule", "2026-01-10T07:00:00Z"),
      event("sent", "2026-01-08T06:00:00Z"),
    ],
    4,
    now,
    "UTC"
  );
  assert.deepEqual(days, [
    { date: "2026-01-07", seen: 0, answered: 0 },
    { date: "2026-01-08", seen: 1, answered: 1 },
    { date: "2026-01-09", seen: 0, answered: 0 },
    { date: "2026-01-10", seen: 2, answered: 1 },
  ]);
});

test("the day strip cuts days on the workspace's own clock", () => {
  // 20:00 UTC on the 9th is 01:30 on the 10th in India. A strip cut on
  // UTC would file this comment under the wrong day for every Indian
  // business on the product, which is nearly all of them.
  const now = new Date("2026-01-10T12:00:00Z");
  const days = dailySeries([event("sent", "2026-01-09T20:00:00Z")], 2, now, "Asia/Kolkata");
  assert.deepEqual(days, [
    { date: "2026-01-09", seen: 0, answered: 0 },
    { date: "2026-01-10", seen: 1, answered: 1 },
  ]);
});

test("the day strip ignores rows from outside the window and unreadable dates", () => {
  const now = new Date("2026-01-10T12:00:00Z");
  const days = dailySeries(
    [
      event("sent", "2025-12-01T06:00:00Z"),
      event("sent", "not a date"),
      event("sent", "2026-01-10T06:00:00Z"),
    ],
    3,
    now,
    "UTC"
  );
  assert.equal(days.length, 3);
  assert.equal(days.reduce((sum, day) => sum + day.seen, 0), 1);
});

test("peak finds the tallest bar, and is zero for an empty strip", () => {
  assert.equal(peak(dailySeries([], 5, new Date("2026-01-10T12:00:00Z"), "UTC")), 0);
  assert.equal(
    peak([
      { date: "a", seen: 2, answered: 1 },
      { date: "b", seen: 7, answered: 7 },
    ]),
    7
  );
});

test("stalls are plain English, commonest first, and never leak a code", () => {
  const list = stalls([
    event("sent", "2026-01-10T06:00:00Z"),
    event("matching", "2026-01-10T06:00:00Z"),
    event("no_rule", "2026-01-10T06:00:00Z"),
    event("no_rule", "2026-01-10T06:00:00Z"),
    event("not_following_yet", "2026-01-10T06:00:00Z"),
  ]);
  assert.deepEqual(
    list.map((s) => [s.label, s.count]),
    [
      ["Nothing was set up to answer this", 2],
      ["They do not follow the account yet", 1],
    ]
  );
  for (const stall of list) assert.ok(!stall.label.includes("_"), stall.label);
});

test("an outcome nobody has a sentence for still reads as a sentence", () => {
  const [only] = stalls([event("some_new_outcome", "2026-01-10T06:00:00Z")]);
  assert.equal(only.label, "Something else stopped it");
  assert.equal(only.outcome, "some_new_outcome");
});

test("sends split private messages from public replies", () => {
  const t = sendTotals([
    { kind: "dm", created_at: "2026-01-10T06:00:00Z" },
    { kind: "private_reply", created_at: "2026-01-10T06:00:00Z" },
    { kind: "followup", created_at: "2026-01-10T06:00:00Z" },
    { kind: "comment_reply", created_at: "2026-01-10T06:00:00Z" },
  ]);
  assert.deepEqual(t, { messages: 3, publicReplies: 1 });
});

test("the verdict says something true at both ends", () => {
  assert.match(verdict({ seen: 0, answered: 0, waiting: 0, stalled: 0 }), /Nothing has come in/);
  assert.match(verdict({ seen: 3, answered: 0, waiting: 3, stalled: 0 }), /still being worked on/);
  assert.match(verdict({ seen: 10, answered: 10, waiting: 0, stalled: 0 }), /Almost everything/);
  assert.match(verdict({ seen: 10, answered: 7, waiting: 0, stalled: 3 }), /Most of what/);
  assert.match(verdict({ seen: 10, answered: 3, waiting: 0, stalled: 7 }), /Some of what/);
  assert.match(verdict({ seen: 10, answered: 0, waiting: 0, stalled: 10 }), /Nothing that came in/);
});

test("the window start is the right number of days back", () => {
  const now = new Date("2026-01-31T00:00:00Z");
  assert.equal(windowStart(now, 30), "2026-01-01T00:00:00.000Z");
});

test("a day label is built from the key, not from the reader's clock", () => {
  // Built as an instant in the reader's timezone, "2026-01-01" in a
  // negative-offset browser prints 31 Dec. The key was already cut on
  // the workspace's clock; it must not cross midnight twice.
  assert.equal(dayLabel("2026-01-01"), "1 Jan");
  assert.equal(dayLabel("2025-12-28"), "28 Dec");
  assert.equal(dayLabel("nonsense"), "nonsense");
});

test("the span reads first to last, and collapses to one day", () => {
  assert.equal(
    spanLabel([
      { date: "2025-12-28", seen: 0, answered: 0 },
      { date: "2026-01-10", seen: 0, answered: 0 },
    ]),
    "28 Dec – 10 Jan"
  );
  assert.equal(spanLabel([{ date: "2026-01-10", seen: 1, answered: 1 }]), "10 Jan");
  assert.equal(spanLabel([]), "");
});
