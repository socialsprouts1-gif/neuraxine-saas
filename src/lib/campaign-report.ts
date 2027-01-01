// The campaign report, as numbers a person reads in one glance.
//
// Every figure is a share of everybody the campaign was for, the way a
// shop owner asks the question: "of the 2,000 I sent it to, how many got
// it, how many opened it, how many answered". Read as a share of the
// delivered instead and a campaign that reached half its list would look
// like a triumph.
//
// Pure, so the arithmetic is tested rather than eyeballed on a live
// campaign.

export interface CampaignCounts {
  total: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  pending: number;
}

export type TileKey = "all" | "sent" | "delivered" | "read" | "replied" | "failed";

/** What a stage looks like on a phone, so the report speaks WhatsApp. */
export type Tick = "none" | "single" | "double" | "blue" | "reply" | "cross";

export interface Tile {
  key: TileKey;
  label: string;
  count: number;
  /** Whole-number percentage of everybody the campaign was for. */
  percent: number;
  tick: Tick;
  /** One line on what this stage means, for the legend. */
  meaning: string;
}

/** A whole-number share. Nothing out of nothing is 0%, not NaN%. */
export function percentOf(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  const share = Math.round((Math.max(0, part) / whole) * 100);
  return Math.min(100, share);
}

/**
 * Counts read out of the database view, with nothing allowed to be
 * missing or negative. The view returns bigints, which arrive as strings.
 */
export function readCounts(row: Record<string, unknown> | null | undefined): CampaignCounts {
  const n = (value: unknown) => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  };
  return {
    total: n(row?.total),
    sent: n(row?.sent),
    delivered: n(row?.delivered),
    read: n(row?.read_count),
    replied: n(row?.replied),
    failed: n(row?.failed),
    pending: n(row?.pending),
  };
}

/** The six tiles across the top of the report, in the order they happen. */
export function reportTiles(counts: CampaignCounts): Tile[] {
  const of = (value: number) => percentOf(value, counts.total);
  return [
    {
      key: "all",
      label: "All",
      count: counts.total,
      percent: counts.total > 0 ? 100 : 0,
      tick: "none",
      meaning: "Everybody this campaign was for.",
    },
    {
      key: "sent",
      label: "Sent",
      count: counts.sent,
      percent: of(counts.sent),
      tick: "single",
      meaning: "One grey tick — it left your number.",
    },
    {
      key: "delivered",
      label: "Delivered",
      count: counts.delivered,
      percent: of(counts.delivered),
      tick: "double",
      meaning: "Two grey ticks — it reached their phone.",
    },
    {
      key: "read",
      label: "Read",
      count: counts.read,
      percent: of(counts.read),
      tick: "blue",
      meaning:
        "Two blue ticks — they opened it. People with read receipts switched off never show as read, so the true number is higher.",
    },
    {
      key: "replied",
      label: "Replied",
      count: counts.replied,
      percent: of(counts.replied),
      tick: "reply",
      meaning: "They wrote back after it arrived.",
    },
    {
      key: "failed",
      label: "Failed",
      count: counts.failed,
      percent: of(counts.failed),
      tick: "cross",
      meaning: "WhatsApp did not deliver it. The reasons are listed below.",
    },
  ];
}

/** One recipient's row, as far as the ticks are concerned. */
export interface RecipientState {
  status: string;
  delivered_at?: string | null;
  read_at?: string | null;
  replied_at?: string | null;
}

export type Stage = "failed" | "pending" | "read" | "delivered" | "sent";

/**
 * The furthest a single message got.
 *
 * Read beats delivered beats sent, whatever order the receipts arrived
 * in: Meta sometimes reports "read" before "delivered", and a row should
 * never look as though it went backwards. A reply proves the message
 * arrived even when no receipt ever did — somebody with receipts
 * switched off still has to have the message to answer it.
 */
export function stageOf(row: RecipientState): Stage {
  if (row.status === "failed") return "failed";
  if (row.status === "pending") return "pending";
  if (row.read_at || row.status === "read") return "read";
  if (row.delivered_at || row.status === "delivered" || row.replied_at) return "delivered";
  return "sent";
}

/** The mark a phone would show for this message, and its name. */
export function tickFor(row: RecipientState): { tick: Tick | "clock"; label: string } {
  const stage = stageOf(row);
  if (stage === "failed") return { tick: "cross", label: "Failed" };
  if (stage === "pending") return { tick: "clock", label: "Waiting to send" };
  if (row.replied_at) return { tick: "reply", label: "Replied" };
  if (stage === "read") return { tick: "blue", label: "Read" };
  if (stage === "delivered") return { tick: "double", label: "Delivered" };
  return { tick: "single", label: "Sent" };
}

/** Which recipients a filter tab keeps. */
export type RecipientFilter = "all" | Stage | "replied";

export const RECIPIENT_FILTERS: RecipientFilter[] = [
  "all",
  "read",
  "delivered",
  "sent",
  "replied",
  "failed",
  "pending",
];

/** Turn whatever came in the address bar into a filter, never an error. */
export function readFilter(value: unknown): RecipientFilter {
  return RECIPIENT_FILTERS.includes(value as RecipientFilter) ? (value as RecipientFilter) : "all";
}

/**
 * Whether one recipient belongs under a tab.
 *
 * The stage tabs are where each message stopped — "Delivered" is
 * delivered and not read — so they add up to the whole list without
 * overlapping. "Replied" cuts across them: a reply can come from any
 * stage past sent.
 */
export function inFilter(row: RecipientState, filter: RecipientFilter): boolean {
  if (filter === "all") return true;
  if (filter === "replied") return Boolean(row.replied_at);
  return stageOf(row) === filter;
}

/** How the campaign was set off, in words. */
export function triggerLabel(campaign: {
  is_drip?: boolean | null;
  scheduled_at?: string | null;
  created_at?: string | null;
}): string {
  if (campaign.is_drip) return "Drip sequence";
  if (campaign.scheduled_at && campaign.created_at) {
    // Scheduled for the moment it was made is "now" with extra steps.
    const gap = Date.parse(campaign.scheduled_at) - Date.parse(campaign.created_at);
    if (Number.isFinite(gap) && gap > 60_000) return "Scheduled";
  }
  return "Immediately";
}

/**
 * The one sentence under the headline: how the campaign did, said
 * plainly, so nobody has to work it out from six tiles.
 */
export function reportVerdict(counts: CampaignCounts): string {
  if (counts.total === 0) return "Nobody has been added to this campaign yet.";
  if (counts.pending === counts.total) return "Queued — nothing has gone out yet.";
  const delivered = percentOf(counts.delivered, counts.total);
  const read = percentOf(counts.read, counts.total);
  if (counts.sent === 0 && counts.failed > 0) {
    return "Nothing was delivered. The reasons are listed below.";
  }
  const parts = [`${delivered}% reached the phone`, `${read}% were opened`];
  if (counts.replied > 0) parts.push(`${percentOf(counts.replied, counts.total)}% replied`);
  const sentence = parts.join(", ") + ".";
  return counts.pending > 0 ? `${sentence} Still sending to ${counts.pending.toLocaleString("en-IN")} more.` : sentence;
}

/**
 * Who the campaign was for, in words. A group's name is passed in when
 * the caller has looked it up; without it the line still says "group".
 */
export function describeAudience(audience: unknown, groupName?: string | null): string {
  const value = audience as { kind?: string; value?: string; waIds?: unknown[] } | null;
  switch (value?.kind) {
    case "tag":
      return value.value ? `Tag: ${value.value}` : "Contacts with a tag";
    case "group":
      return groupName ? `Group: ${groupName}` : "Contact group";
    case "numbers": {
      const count = Array.isArray(value.waIds) ? value.waIds.length : 0;
      return `${count.toLocaleString("en-IN")} imported number${count === 1 ? "" : "s"}`;
    }
    case "all":
      return "All contacts";
    default:
      return "—";
  }
}
