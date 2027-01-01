// How fast customers get an answer.
//
// The numbers come from one database function (reply_report, part 53),
// because counting reply times means pairing every customer message with
// the answer that followed it, and that is a job for the database, not
// for a page fetching rows. This file reads what it returns — defensively,
// so a missing field shows as zero rather than a broken page — and turns
// it into words a shop owner reads at a glance.
//
// Pure, so every rule here is tested.

/** The periods a report can cover, in days. */
export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

export function pickPeriod(value: string | string[] | undefined | null): Period {
  const days = Number(Array.isArray(value) ? value[0] : value);
  return (PERIODS as readonly number[]).includes(days) ? (days as Period) : 7;
}

export type BucketKey = "m1" | "m5" | "m30" | "h2" | "d1" | "over" | "none";

/** How long customers waited, in order, as the bars are drawn. */
export const BUCKETS: ReadonlyArray<{ key: BucketKey; label: string }> = [
  { key: "m1", label: "Under 1 minute" },
  { key: "m5", label: "1 to 5 minutes" },
  { key: "m30", label: "5 to 30 minutes" },
  { key: "h2", label: "30 minutes to 2 hours" },
  { key: "d1", label: "2 to 24 hours" },
  { key: "over", label: "More than a day" },
  { key: "none", label: "No answer" },
];

export interface TeamRow {
  userId: string;
  /** Messages this person sent in the period. */
  replies: number;
  /** Customer messages this person was first to answer. */
  answered: number;
  medianSeconds: number | null;
}

export interface WaitingChat {
  conversationId: string;
  channel: "whatsapp" | "instagram";
  name: string | null;
  waId: string | null;
  igUsername: string | null;
  lastInboundAt: string;
  assignedTo: string | null;
}

export interface DayRow {
  day: string;
  inbound: number;
  outbound: number;
}

export interface ReplyReport {
  /** When the database made the report; waits are counted to this. */
  generatedAt: number | null;
  /** Customer messages that started a turn and needed an answer. */
  turns: number;
  answered: number;
  medianSeconds: number | null;
  within5m: number;
  buckets: Record<BucketKey, number>;
  team: TeamRow[];
  sources: {
    team: number;
    automatic: number;
    broadcast: number;
    /** When replies started being tagged with who sent them. */
    trackingSince: string | null;
  };
  days: DayRow[];
  waiting: WaitingChat[];
  waitingTotal: number;
}

function count(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function seconds(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
      )
    : [];
}

/**
 * The database function's answer, read field by field. Null only when
 * there is no answer at all; anything partial is filled with zeros.
 */
export function readReplyReport(raw: unknown): ReplyReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  const bucketData = (
    data.buckets && typeof data.buckets === "object" ? data.buckets : {}
  ) as Record<string, unknown>;
  const sourceData = (
    data.sources && typeof data.sources === "object" ? data.sources : {}
  ) as Record<string, unknown>;

  const buckets = Object.fromEntries(
    BUCKETS.map(({ key }) => [key, count(bucketData[key])]),
  ) as Record<BucketKey, number>;

  const generated = Date.parse(text(data.generated_at) ?? "");
  return {
    generatedAt: Number.isFinite(generated) ? generated : null,
    turns: count(data.turns),
    answered: count(data.answered),
    medianSeconds: seconds(data.median_seconds),
    within5m: count(data.within_5m),
    buckets,
    team: list(data.team)
      .map((row) => ({
        userId: text(row.user_id) ?? "",
        replies: count(row.replies),
        answered: count(row.answered),
        medianSeconds: seconds(row.median_seconds),
      }))
      .filter((row) => row.userId)
      .sort((a, b) => b.replies - a.replies),
    sources: {
      team: count(sourceData.team),
      automatic: count(sourceData.automatic),
      broadcast: count(sourceData.broadcast),
      trackingSince: text(sourceData.tracking_since),
    },
    days: list(data.days)
      .map((row) => ({
        day: text(row.day) ?? "",
        inbound: count(row.inbound),
        outbound: count(row.outbound),
      }))
      .filter((row) => row.day),
    waiting: list(data.waiting)
      .map((row) => ({
        conversationId: text(row.conversation_id) ?? "",
        channel: (row.channel === "instagram" ? "instagram" : "whatsapp") as WaitingChat["channel"],
        name: text(row.name),
        waId: text(row.wa_id),
        igUsername: text(row.ig_username),
        lastInboundAt: text(row.last_inbound_at) ?? "",
        assignedTo: text(row.assigned_to),
      }))
      .filter((row) => row.conversationId && row.lastInboundAt),
    waitingTotal: count(data.waiting_total),
  };
}

/** A wait, said the way a person would say it. */
export function formatWait(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const total = Math.max(0, Math.round(value));
  if (total < 60) return `${total} sec`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(total / 3600);
  if (hours < 24) {
    const rest = Math.round((total - hours * 3600) / 60);
    return rest > 0 && rest < 60 ? `${hours} h ${rest} min` : `${hours} h`;
  }
  const days = Math.round(total / 86400);
  return days === 1 ? "1 day" : `${days} days`;
}

/** A whole-number share, never NaN. */
export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * What is left of WhatsApp's 24-hour reply window. After it closes, only
 * an approved template can reach the customer, which is the thing worth
 * knowing about a chat that is waiting.
 */
export function replyWindow(
  lastInboundAt: string,
  now: number = Date.now(),
): { open: boolean; label: string } {
  const left = Date.parse(lastInboundAt) + WINDOW_MS - now;
  if (!Number.isFinite(left) || left <= 0) {
    return { open: false, label: "Free reply window closed. Send a template." };
  }
  const minutes = Math.floor(left / 60000);
  if (minutes < 60) return { open: true, label: `${Math.max(1, minutes)} min left to reply free` };
  return { open: true, label: `${Math.floor(minutes / 60)} h left to reply free` };
}

/** How long ago, in a few words. */
export function waitedFor(since: string, now: number = Date.now()): string {
  const gone = (now - Date.parse(since)) / 1000;
  return Number.isFinite(gone) ? formatWait(Math.max(0, gone)) : "—";
}

/** The one sentence at the top of the page. */
export function headline(report: ReplyReport): string {
  if (report.turns === 0) return "No customer messages in this period yet.";
  const unanswered = report.buckets.none;
  const half =
    report.medianSeconds === null
      ? "Most customer messages have not had an answer yet."
      : `Half of your customers get an answer within ${formatWait(report.medianSeconds)}.`;
  if (unanswered === 0) return `${half} Every message was answered.`;
  return `${half} ${unanswered} ${unanswered === 1 ? "message" : "messages"} got no answer.`;
}

/** A label for the waiting list, never "ig:1784…". */
export function waitingName(chat: WaitingChat): string {
  if (chat.name) return chat.name;
  if (chat.waId && !chat.waId.startsWith("ig:")) return `+${chat.waId}`;
  if (chat.igUsername) return `@${chat.igUsername}`;
  return chat.channel === "instagram" ? "Instagram user" : "Customer";
}
