// The four things a dashboard was not answering.
//
// It showed how many messages went out, how many came in, how many
// contacts there are and how many bots are on. All true, and none of it
// is what somebody opens a dashboard to find out. The questions a
// business actually has are: am I getting paid, where are my leads
// stuck, when do my customers message me, and did the last broadcast
// land.
//
// All four are already in the database. This is the arithmetic, kept
// apart from the page so it can be tested — a dashboard that quietly
// miscounts is worse than one that shows less, because somebody acts on
// it.

import { utcToZoned } from "./appointments.ts";

// ---------------------------------------------------------------------
// When customers message.

export interface HourBucket {
  /** 0–23 in the business's own timezone. */
  hour: number;
  count: number;
}

export interface HourlyLoad {
  buckets: HourBucket[];
  /** The busiest hour, or null when nothing has arrived at all. */
  peak: HourBucket | null;
  total: number;
}

/**
 * Inbound messages by hour of day, in the business's own timezone.
 *
 * The timezone is the whole point. Counted in UTC, an Indian shop's
 * eleven o'clock rush shows up at half past five in the morning, and
 * the chart says to staff the night shift.
 *
 * Outbound is excluded deliberately: a broadcast of two thousand at
 * 9am would otherwise bury every hour a real customer wrote in.
 */
export function hourlyLoad(
  messages: readonly { direction: string; created_at: string }[],
  timeZone: string
): HourlyLoad {
  const buckets: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
  let total = 0;

  for (const message of messages) {
    if (message.direction !== "inbound") continue;

    const at = new Date(message.created_at);
    if (!Number.isFinite(at.getTime())) continue;

    const { hour } = utcToZoned(at, timeZone);
    if (hour < 0 || hour > 23) continue;

    buckets[hour].count += 1;
    total += 1;
  }

  // The earliest of a tie, so a quiet workspace does not appear to
  // change its busiest hour every time the page is opened.
  let peak: HourBucket | null = null;
  for (const bucket of buckets) {
    if (bucket.count > 0 && (!peak || bucket.count > peak.count)) peak = bucket;
  }

  return { buckets, peak, total };
}

/** "9am", "12pm", "5pm" — how a shop owner says an hour. */
export function hourLabel(hour: number): string {
  if (hour === 0) return "12am";
  if (hour === 12) return "12pm";
  return hour < 12 ? `${hour}am` : `${hour - 12}pm`;
}

// ---------------------------------------------------------------------
// Where the leads are.

/** The stages a lead moves through, before it is won or lost. */
export const OPEN_STAGES = ["new", "contacted", "qualified", "demo", "proposal"] as const;

export interface Pipeline {
  stages: Array<{ stage: string; count: number }>;
  won: number;
  lost: number;
  /** Everything still in play — what the stage bars add up to. */
  open: number;
}

/**
 * How many leads sit at each stage.
 *
 * Won and lost are kept out of the bars on purpose. They are outcomes,
 * not stages: a business with four hundred won deals would otherwise
 * get one enormous bar and five slivers, and the five slivers are the
 * only part anybody can act on today.
 */
export function pipeline(contacts: readonly { lead_stage?: string | null }[]): Pipeline {
  const counts = new Map<string, number>();
  for (const contact of contacts) {
    const stage = (contact.lead_stage ?? "new").trim().toLowerCase() || "new";
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }

  const stages = OPEN_STAGES.map((stage) => ({ stage, count: counts.get(stage) ?? 0 }));
  return {
    stages,
    won: counts.get("won") ?? 0,
    lost: counts.get("lost") ?? 0,
    open: stages.reduce((total, entry) => total + entry.count, 0),
  };
}

// ---------------------------------------------------------------------
// Whether the money arrived.

export interface MoneySplit {
  /** Everything received, across every invoice. */
  paidCents: number;
  /** Billed, not yet due. */
  awaitingCents: number;
  /** Billed, past its due date, still short. */
  overdueCents: number;
  /** paid + awaiting + overdue. Zero means nothing has been invoiced. */
  billedCents: number;
  /** How many invoices are overdue, for the sentence beside the bar. */
  overdueCount: number;
}

export interface InvoiceRow {
  status: string;
  total_cents: number | null;
  amount_paid_cents: number | null;
  due_on: string | null;
}

/**
 * Money received, money waiting, money late.
 *
 * Counted from the amounts rather than from the status column. A
 * part-paid invoice is a real and common thing — half the money is in
 * the bank and half is outstanding — and a status of "sent" says
 * neither.
 *
 * Cancelled invoices are left out entirely: they are not money anybody
 * is waiting for, and including them makes the outstanding figure a
 * number nobody recognises.
 */
export function moneySplit(
  invoices: readonly InvoiceRow[],
  today: string
): MoneySplit {
  let paidCents = 0;
  let awaitingCents = 0;
  let overdueCents = 0;
  let overdueCount = 0;

  for (const invoice of invoices) {
    if (invoice.status === "cancelled" || invoice.status === "draft") continue;

    const total = Math.max(0, Number(invoice.total_cents ?? 0));
    const paid = Math.max(0, Number(invoice.amount_paid_cents ?? 0));
    const owing = Math.max(0, total - paid);

    paidCents += Math.min(paid, total);
    if (owing === 0) continue;

    // Compared as date strings, which sort correctly in ISO and avoid
    // inventing a timezone for a date that has none.
    const late = Boolean(invoice.due_on) && invoice.due_on! < today;
    if (late) {
      overdueCents += owing;
      overdueCount += 1;
    } else {
      awaitingCents += owing;
    }
  }

  return {
    paidCents,
    awaitingCents,
    overdueCents,
    billedCents: paidCents + awaitingCents + overdueCents,
    overdueCount,
  };
}

// ---------------------------------------------------------------------
// Whether the last broadcast landed.

export interface BroadcastResult {
  name: string;
  total: number;
  /** Reached the handset. */
  delivered: number;
  /** Blue ticks. Always fewer: read receipts can be switched off. */
  read: number;
  replied: number;
  failed: number;
}

/** One step of the funnel, with its share of the whole. */
export interface FunnelStep {
  label: string;
  count: number;
  /** 0–1 of the total sent. */
  share: number;
}

/**
 * The last broadcast as four steps.
 *
 * Shares are of the total every time, not of the step before. "62% were
 * delivered and 40% read" is answerable; "62% then 65% of that" needs
 * arithmetic nobody does while standing at a counter.
 */
export function broadcastFunnel(result: BroadcastResult): FunnelStep[] {
  const of = (count: number) => (result.total > 0 ? count / result.total : 0);
  return [
    { label: "Sent", count: result.total, share: result.total > 0 ? 1 : 0 },
    { label: "Delivered", count: result.delivered, share: of(result.delivered) },
    { label: "Read", count: result.read, share: of(result.read) },
    { label: "Replied", count: result.replied, share: of(result.replied) },
  ];
}
