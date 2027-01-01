import { test } from "node:test";
import assert from "node:assert/strict";

import {
  formatWait,
  headline,
  percent,
  pickPeriod,
  readReplyReport,
  replyWindow,
  waitedFor,
  waitingName,
} from "../src/lib/reply-report.ts";

test("the period is 7, 30 or 90 days, and 7 when anything else is asked", () => {
  assert.equal(pickPeriod("30"), 30);
  assert.equal(pickPeriod("90"), 90);
  assert.equal(pickPeriod(["30", "7"]), 30);
  assert.equal(pickPeriod("365"), 7);
  assert.equal(pickPeriod(undefined), 7);
  assert.equal(pickPeriod("abc"), 7);
});

test("waits are said the way a person would say them", () => {
  assert.equal(formatWait(null), "—");
  assert.equal(formatWait(12.4), "12 sec");
  assert.equal(formatWait(90), "2 min");
  assert.equal(formatWait(59 * 60), "59 min");
  assert.equal(formatWait(3600), "1 h");
  assert.equal(formatWait(3600 + 20 * 60), "1 h 20 min");
  assert.equal(formatWait(86400), "1 day");
  assert.equal(formatWait(3 * 86400), "3 days");
});

test("a share is a whole number and never NaN", () => {
  assert.equal(percent(1, 3), 33);
  assert.equal(percent(5, 0), 0);
});

test("the report is read safely, filling gaps with zeros", () => {
  assert.equal(readReplyReport(null), null);
  assert.equal(readReplyReport([]), null);

  const report = readReplyReport({
    turns: "12",
    answered: 10,
    median_seconds: 42.5,
    within_5m: 8,
    buckets: { m1: 5, m5: 3, none: 2 },
    team: [
      { user_id: "u1", replies: 3, answered: 2, median_seconds: 100 },
      { user_id: "u2", replies: 7, answered: 5, median_seconds: null },
      { replies: 9 },
    ],
    sources: { team: 10, automatic: 20, tracking_since: "2026-12-28T00:00:00Z" },
    days: [{ day: "2026-12-27", inbound: 4, outbound: 5 }, { inbound: 1 }],
    waiting: [
      {
        conversation_id: "c1",
        channel: "instagram",
        name: null,
        wa_id: "ig:9",
        ig_username: "asha",
        last_inbound_at: "2026-12-28T09:00:00Z",
      },
      { conversation_id: "c2" },
    ],
    waiting_total: 3,
    generated_at: "2026-12-28T12:00:00+00:00",
  });
  assert.ok(report);
  assert.equal(report.generatedAt, Date.parse("2026-12-28T12:00:00Z"));
  assert.equal(readReplyReport({})?.generatedAt, null);
  assert.equal(report.turns, 12);
  assert.equal(report.medianSeconds, 42.5);
  assert.deepEqual(report.buckets, { m1: 5, m5: 3, m30: 0, h2: 0, d1: 0, over: 0, none: 2 });
  assert.deepEqual(
    report.team.map((row) => row.userId),
    ["u2", "u1"],
  );
  assert.equal(report.sources.broadcast, 0);
  assert.equal(report.days.length, 1);
  assert.equal(report.waiting.length, 1);
  assert.equal(report.waiting[0].channel, "instagram");
  assert.equal(report.waitingTotal, 3);
});

test("the reply window counts down, then says to use a template", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  assert.deepEqual(replyWindow("2026-12-28T11:00:00Z", now), {
    open: true,
    label: "23 h left to reply free",
  });
  assert.equal(replyWindow("2026-12-27T12:30:00Z", now).label, "30 min left to reply free");
  assert.equal(replyWindow("2026-12-27T11:00:00Z", now).open, false);
  assert.equal(replyWindow("not a date", now).open, false);
});

test("how long somebody has waited", () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  assert.equal(waitedFor("2026-12-28T11:40:00Z", now), "20 min");
  assert.equal(waitedFor("nonsense", now), "—");
  // No clock to count from says nothing rather than something wrong.
  assert.equal(waitedFor("2026-12-28T11:40:00Z", Number.NaN), "—");
  assert.equal(replyWindow("2026-12-28T11:40:00Z", Number.NaN).open, false);
});

test("the headline says how fast, and how many went unanswered", () => {
  const base = readReplyReport({ turns: 0 })!;
  assert.equal(headline(base), "No customer messages in this period yet.");

  const good = readReplyReport({ turns: 4, answered: 4, median_seconds: 30, buckets: { m1: 4 } })!;
  assert.equal(
    headline(good),
    "Half of your customers get an answer within 30 sec. Every message was answered.",
  );

  const some = readReplyReport({
    turns: 4,
    answered: 3,
    median_seconds: 600,
    buckets: { none: 1 },
  })!;
  assert.match(headline(some), /within 10 min\. 1 message got no answer\.$/);

  const none = readReplyReport({ turns: 2, answered: 0, buckets: { none: 2 } })!;
  assert.match(headline(none), /^Most customer messages have not had an answer yet\. 2 messages/);
});

test("waiting chats are named without internal ids", () => {
  const chat = {
    conversationId: "c",
    channel: "instagram" as const,
    name: null,
    waId: "ig:1",
    igUsername: null,
    lastInboundAt: "x",
    assignedTo: null,
  };
  assert.equal(waitingName(chat), "Instagram user");
  assert.equal(waitingName({ ...chat, igUsername: "asha" }), "@asha");
  assert.equal(
    waitingName({ ...chat, channel: "whatsapp", waId: "919876543210" }),
    "+919876543210",
  );
  assert.equal(waitingName({ ...chat, name: "Asha" }), "Asha");
});
