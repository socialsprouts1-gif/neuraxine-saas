// What the Instagram automations actually did, counted.
//
// The Comments screen is the log: one line per comment, newest first.
// A log answers "what happened to this one". It does not answer the
// question an owner actually has at the end of a week, which is "is this
// thing earning its keep" — and when the answer is no, "where is it
// stopping".
//
// Pure. The page hands it rows out of the database and gets back the
// shapes the screen draws, so the arithmetic is testable without a
// database and the screen has no arithmetic in it.

import { zonedDateKey } from "./appointments.ts";

/** How far back the screen looks. */
export const WINDOW_DAYS = 30;

/** How many days the bar strip draws. Shorter, so each bar is readable. */
export const CHART_DAYS = 14;

/** The clock the days are cut on when a workspace has not said otherwise. */
export const DEFAULT_ZONE = "Asia/Kolkata";

/** A row of instagram_comment_events, cut down to what gets counted. */
export interface CommentEvent {
  outcome: string;
  created_at: string;
}

/** A row of instagram_sends, cut down to what gets counted. */
export interface SendEvent {
  kind: string;
  created_at: string;
}

/** Outcomes that mean a message went out. */
const ANSWERED = new Set(["sent", "sent_with_errors"]);

/** Outcomes that mean it is still being worked on, so neither win nor loss. */
const IN_FLIGHT = new Set(["matching"]);

export interface Totals {
  /** Comments, mentions and button taps the automations saw. */
  seen: number;
  /** Of those, the ones that got a reply or a DM. */
  answered: number;
  /** Still being worked on at the moment the page was drawn. */
  waiting: number;
  /** Seen, finished, and nothing went out. */
  stalled: number;
}

export function totals(events: CommentEvent[]): Totals {
  let answered = 0;
  let waiting = 0;
  for (const event of events) {
    if (ANSWERED.has(event.outcome)) answered += 1;
    else if (IN_FLIGHT.has(event.outcome)) waiting += 1;
  }
  return {
    seen: events.length,
    answered,
    waiting,
    stalled: events.length - answered - waiting,
  };
}

/**
 * The share that got an answer, 0..1, or null when nothing has been
 * decided yet.
 *
 * Measured against the ones that finished, not against everything seen.
 * Counting a comment that arrived forty seconds ago as a miss would make
 * the number drop every time the page is opened during a busy hour,
 * which is the opposite of what it is for.
 */
export function answerRate(t: Totals): number | null {
  const decided = t.seen - t.waiting;
  if (decided <= 0) return null;
  return t.answered / decided;
}

/** A percentage for display, rounded to whole numbers. */
export function ratePercent(rate: number | null): string {
  if (rate === null) return "—";
  return `${Math.round(rate * 100)}%`;
}

export interface Day {
  /** YYYY-MM-DD in the workspace's own clock. */
  date: string;
  seen: number;
  answered: number;
}

/**
 * One entry per day, oldest first, including the days nothing happened.
 *
 * The empty days are the point: a strip with gaps in it shows a weekend,
 * or a campaign that ended, which a list of only the busy days hides.
 */
export function dailySeries(
  events: CommentEvent[],
  days: number = CHART_DAYS,
  now: Date = new Date(),
  zone: string = DEFAULT_ZONE
): Day[] {
  const span = Math.max(1, Math.floor(days));
  const out: Day[] = [];
  const index = new Map<string, Day>();

  for (let back = span - 1; back >= 0; back -= 1) {
    const at = new Date(now.getTime() - back * 24 * 60 * 60 * 1000);
    const day: Day = { date: zonedDateKey(at, zone), seen: 0, answered: 0 };
    // Two instants can land on the same local day across a DST change;
    // the first one wins rather than a duplicate column appearing.
    if (index.has(day.date)) continue;
    out.push(day);
    index.set(day.date, day);
  }

  for (const event of events) {
    const at = new Date(event.created_at);
    if (Number.isNaN(at.getTime())) continue;
    const day = index.get(zonedDateKey(at, zone));
    if (!day) continue;
    day.seen += 1;
    if (ANSWERED.has(event.outcome)) day.answered += 1;
  }

  return out;
}

const DAY_LABEL = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/**
 * "12 Jan" out of a YYYY-MM-DD key.
 *
 * Built in UTC on purpose. The key was already cut on the workspace's
 * own clock; turning it back into an instant in the reader's timezone
 * would move it across midnight a second time and print the wrong day.
 */
export function dayLabel(key: string): string {
  const [year, month, day] = key.split("-").map(Number);
  if (!year || !month || !day) return key;
  return DAY_LABEL.format(new Date(Date.UTC(year, month - 1, day)));
}

/**
 * "28 Dec – 10 Jan" for a whole strip.
 *
 * The span belongs in the heading rather than on the bars: a month
 * printed under a bar is wider than the bar is on a phone, and it
 * collides with its neighbour exactly when the strip is hardest to read
 * already.
 */
export function spanLabel(days: Day[]): string {
  if (days.length === 0) return "";
  const first = dayLabel(days[0].date);
  const last = dayLabel(days[days.length - 1].date);
  return first === last ? first : `${first} – ${last}`;
}

/** The tallest bar in a strip, so every bar can be drawn against it. */
export function peak(days: Day[]): number {
  let top = 0;
  for (const day of days) if (day.seen > top) top = day.seen;
  return top;
}

/**
 * Why the ones that stalled stalled, in plain words, commonest first.
 *
 * Deliberately no error codes and no outcome names: "nothing was set up
 * to answer this" is something an owner can act on, "no_rule" is
 * something they have to ask somebody about.
 */
const STALL_LABELS: Record<string, string> = {
  no_rule: "Nothing was set up to answer this",
  not_following_yet: "They do not follow the account yet",
  failed: "Instagram refused the message",
  tap_unreadable: "A button tap we could not read",
  tap_no_automation: "The automation behind a button was deleted",
  tap_switched_off: "The automation behind a button is switched off",
};

export interface Stall {
  outcome: string;
  label: string;
  count: number;
}

export function stalls(events: CommentEvent[]): Stall[] {
  const counts = new Map<string, number>();
  for (const event of events) {
    if (ANSWERED.has(event.outcome) || IN_FLIGHT.has(event.outcome)) continue;
    counts.set(event.outcome, (counts.get(event.outcome) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([outcome, count]) => ({
      outcome,
      label: STALL_LABELS[outcome] ?? "Something else stopped it",
      count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** What went out, split the way a person thinks about it. */
export interface SendTotals {
  /** Private messages: the DM a comment earns, and the follow-ups. */
  messages: number;
  /** Public replies written under the comment itself. */
  publicReplies: number;
}

export function sendTotals(sends: SendEvent[]): SendTotals {
  let messages = 0;
  let publicReplies = 0;
  for (const send of sends) {
    if (send.kind === "comment_reply") publicReplies += 1;
    else messages += 1;
  }
  return { messages, publicReplies };
}

/**
 * The sentence under the headline number.
 *
 * One line that says whether the thing is working, rather than a figure
 * the reader has to interpret on their own.
 */
export function verdict(t: Totals): string {
  if (t.seen === 0) {
    return "Nothing has come in yet. The moment somebody comments, it is counted here.";
  }
  const rate = answerRate(t);
  if (rate === null) {
    return "Everything that came in is still being worked on.";
  }
  if (rate >= 0.9) return "Almost everything that came in got an answer.";
  if (rate >= 0.6) return "Most of what came in got an answer.";
  if (rate > 0) return "Some of what came in got an answer. The rest is below.";
  return "Nothing that came in got an answer. The reasons are below.";
}

/** The window's first instant, for the database query. */
export function windowStart(now: Date = new Date(), days: number = WINDOW_DAYS): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}
