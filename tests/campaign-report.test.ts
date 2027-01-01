import test from "node:test";
import assert from "node:assert/strict";
import {
  percentOf,
  readCounts,
  reportTiles,
  stageOf,
  tickFor,
  readFilter,
  inFilter,
  RECIPIENT_FILTERS,
  triggerLabel,
  reportVerdict,
  type CampaignCounts,
  type RecipientState,
} from "../src/lib/campaign-report.ts";

const counts = (over: Partial<CampaignCounts> = {}): CampaignCounts => ({
  total: 0,
  sent: 0,
  delivered: 0,
  read: 0,
  replied: 0,
  failed: 0,
  pending: 0,
  ...over,
});

test("a share is a whole number of the total", () => {
  assert.equal(percentOf(1, 3), 33);
  assert.equal(percentOf(2, 3), 67);
  assert.equal(percentOf(500, 2000), 25);
});

test("nothing out of nothing is 0%, never NaN or Infinity", () => {
  assert.equal(percentOf(0, 0), 0);
  assert.equal(percentOf(5, 0), 0);
  assert.equal(percentOf(Number.NaN, 10), 0);
  assert.equal(percentOf(3, Number.NaN), 0);
});

test("a share never goes past 100 or below 0", () => {
  assert.equal(percentOf(12, 10), 100);
  assert.equal(percentOf(-4, 10), 0);
});

test("the view's bigints arrive as strings and are read as numbers", () => {
  const read = readCounts({
    total: "2000",
    sent: "1980",
    delivered: "1900",
    read_count: "1200",
    replied: "80",
    failed: "20",
    pending: "0",
  });
  assert.deepEqual(read, {
    total: 2000,
    sent: 1980,
    delivered: 1900,
    read: 1200,
    replied: 80,
    failed: 20,
    pending: 0,
  });
});

test("a campaign with no row yet reads as all zeros", () => {
  assert.deepEqual(readCounts(null), counts());
  assert.deepEqual(readCounts(undefined), counts());
  assert.deepEqual(readCounts({}), counts());
});

test("garbage and negatives in the row become zero", () => {
  const read = readCounts({ total: "abc", sent: -3, delivered: null, read_count: 2.7 });
  assert.equal(read.total, 0);
  assert.equal(read.sent, 0);
  assert.equal(read.delivered, 0);
  assert.equal(read.read, 2);
});

test("the tiles run in the order a message travels", () => {
  const keys = reportTiles(counts({ total: 10 })).map((tile) => tile.key);
  assert.deepEqual(keys, ["all", "sent", "delivered", "read", "replied", "failed"]);
});

test("every tile is a share of everybody, not of the stage before it", () => {
  const tiles = reportTiles(
    counts({ total: 2000, sent: 1980, delivered: 1000, read: 500, replied: 40, failed: 20 })
  );
  const percent = Object.fromEntries(tiles.map((tile) => [tile.key, tile.percent]));
  assert.equal(percent.all, 100);
  assert.equal(percent.sent, 99);
  assert.equal(percent.delivered, 50);
  // Of the delivered this would be 50% — the honest figure is a quarter.
  assert.equal(percent.read, 25);
  assert.equal(percent.replied, 2);
  assert.equal(percent.failed, 1);
});

test("an empty campaign shows 0% everywhere, including All", () => {
  for (const tile of reportTiles(counts())) assert.equal(tile.percent, 0, tile.key);
});

test("the tiles speak WhatsApp: grey tick, two grey, two blue", () => {
  const ticks = Object.fromEntries(reportTiles(counts({ total: 1 })).map((t) => [t.key, t.tick]));
  assert.equal(ticks.sent, "single");
  assert.equal(ticks.delivered, "double");
  assert.equal(ticks.read, "blue");
  assert.equal(ticks.failed, "cross");
});

test("read beats delivered beats sent, whatever order receipts arrived", () => {
  assert.equal(stageOf({ status: "sent", delivered_at: "t", read_at: "t" }), "read");
  assert.equal(stageOf({ status: "read" }), "read");
  assert.equal(stageOf({ status: "sent", delivered_at: "t" }), "delivered");
  assert.equal(stageOf({ status: "delivered" }), "delivered");
  assert.equal(stageOf({ status: "sent" }), "sent");
});

test("a reply proves it arrived even with no receipt", () => {
  assert.equal(stageOf({ status: "sent", replied_at: "t" }), "delivered");
});

test("failed and pending are what they say, receipts or not", () => {
  assert.equal(stageOf({ status: "failed", delivered_at: "t" }), "failed");
  assert.equal(stageOf({ status: "pending" }), "pending");
});

test("a recipient's mark is the one their phone would show", () => {
  assert.deepEqual(tickFor({ status: "sent" }), { tick: "single", label: "Sent" });
  assert.deepEqual(tickFor({ status: "sent", delivered_at: "t" }), { tick: "double", label: "Delivered" });
  assert.deepEqual(tickFor({ status: "sent", delivered_at: "t", read_at: "t" }), { tick: "blue", label: "Read" });
  assert.deepEqual(tickFor({ status: "sent", read_at: "t", replied_at: "t" }), { tick: "reply", label: "Replied" });
  assert.deepEqual(tickFor({ status: "failed" }), { tick: "cross", label: "Failed" });
  assert.deepEqual(tickFor({ status: "pending" }), { tick: "clock", label: "Waiting to send" });
});

test("an unknown filter in the address bar falls back to all", () => {
  assert.equal(readFilter("read"), "read");
  assert.equal(readFilter("READ"), "all");
  assert.equal(readFilter("drop table"), "all");
  assert.equal(readFilter(undefined), "all");
  assert.equal(readFilter(["read"]), "all");
});

test("the stage tabs split the list exactly — nobody twice, nobody missing", () => {
  const rows: RecipientState[] = [
    { status: "pending" },
    { status: "failed" },
    { status: "sent" },
    { status: "sent", delivered_at: "t" },
    { status: "sent", delivered_at: "t", read_at: "t" },
    { status: "read", read_at: "t", replied_at: "t" },
    { status: "sent", replied_at: "t" },
  ];
  const stages = RECIPIENT_FILTERS.filter((filter) => filter !== "all" && filter !== "replied");
  for (const row of rows) {
    const homes = stages.filter((filter) => inFilter(row, filter));
    assert.equal(homes.length, 1, JSON.stringify(row));
  }
});

test("replied cuts across the stages", () => {
  assert.equal(inFilter({ status: "read", read_at: "t", replied_at: "t" }, "replied"), true);
  assert.equal(inFilter({ status: "read", read_at: "t", replied_at: "t" }, "read"), true);
  assert.equal(inFilter({ status: "read", read_at: "t" }, "replied"), false);
  assert.equal(inFilter({ status: "failed" }, "all"), true);
});

test("how the campaign was set off", () => {
  assert.equal(triggerLabel({ is_drip: true }), "Drip sequence");
  assert.equal(
    triggerLabel({ scheduled_at: "2026-12-20T10:00:00Z", created_at: "2026-12-18T10:00:00Z" }),
    "Scheduled"
  );
  // Scheduled for the moment it was made is just "now".
  assert.equal(
    triggerLabel({ scheduled_at: "2026-12-18T10:00:30Z", created_at: "2026-12-18T10:00:00Z" }),
    "Immediately"
  );
  assert.equal(triggerLabel({ scheduled_at: null, created_at: "2026-12-18T10:00:00Z" }), "Immediately");
  assert.equal(triggerLabel({ scheduled_at: "not a date", created_at: "also not" }), "Immediately");
});

test("the verdict says how it went in one sentence", () => {
  assert.equal(reportVerdict(counts()), "Nobody has been added to this campaign yet.");
  assert.equal(reportVerdict(counts({ total: 5, pending: 5 })), "Queued — nothing has gone out yet.");
  assert.equal(
    reportVerdict(counts({ total: 5, failed: 5 })),
    "Nothing was delivered. The reasons are listed below."
  );
  assert.equal(
    reportVerdict(counts({ total: 100, sent: 100, delivered: 90, read: 60 })),
    "90% reached the phone, 60% were opened."
  );
  assert.equal(
    reportVerdict(counts({ total: 100, sent: 100, delivered: 90, read: 60, replied: 5 })),
    "90% reached the phone, 60% were opened, 5% replied."
  );
});

test("a campaign still going says how many are left", () => {
  const verdict = reportVerdict(
    counts({ total: 3000, sent: 1000, delivered: 900, read: 300, pending: 2000 })
  );
  assert.match(verdict, /Still sending to 2,000 more\.$/);
});

test("who the campaign was for, in words", async () => {
  const { describeAudience } = await import("../src/lib/campaign-report.ts");
  assert.equal(describeAudience({ kind: "tag", value: "vip" }), "Tag: vip");
  assert.equal(describeAudience({ kind: "group", value: "g1" }), "Contact group");
  assert.equal(describeAudience({ kind: "group", value: "g1" }, "Diwali buyers"), "Group: Diwali buyers");
  assert.equal(describeAudience({ kind: "numbers", waIds: ["1", "2", "3"] }), "3 imported numbers");
  assert.equal(describeAudience({ kind: "numbers", waIds: ["1"] }), "1 imported number");
  assert.equal(describeAudience({ kind: "numbers" }), "0 imported numbers");
  assert.equal(describeAudience({ kind: "all" }), "All contacts");
  assert.equal(describeAudience(null), "—");
  assert.equal(describeAudience("nonsense"), "—");
});
