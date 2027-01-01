// When a campaign message that did not arrive is worth sending again.
//
// Pure. The dispatcher and the delivery webhook ask this before giving
// up on a recipient, and the campaign report asks it to count who the
// "Send again" button would reach.
//
// Two rules hold everything else up:
//
// - Only a message WhatsApp refused is ever sent again. A message that
//   was sent and is simply not delivered yet (one grey tick) is still
//   being delivered: WhatsApp keeps trying for up to 30 days, and the
//   moment that phone comes back on, a second copy would arrive with the
//   first.
// - Only a refusal that a second try can change. A number with no
//   WhatsApp, or a person who turned offers off, fails the same way
//   every time, and repeating it to them is what lowers a business's
//   quality rating.

import { codeFromStoredError, failureKindFor, type FailureKind } from "./delivery-outcome.ts";

/** Sends per recipient, counting the first. */
export const MAX_ATTEMPTS = 3;

export type RetryWhen =
  /** WhatsApp was busy or the sending was too fast: minutes later. */
  | "soon"
  /** A limit that resets daily: a day later. */
  | "tomorrow"
  /** Something the business fixes first (billing, template, connection). */
  | "after_fix"
  /** Sending again cannot change the answer. */
  | "never";

export interface RetryPlan {
  when: RetryWhen;
  /** Sent again without anybody pressing anything. */
  automatic: boolean;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Sending too fast for WhatsApp: wait minutes, not a day. */
const THROUGHPUT_CODES = new Set([80007, 130429, 131056]);

export function retryPlanFor(kind: FailureKind, code: number | null): RetryPlan {
  switch (kind) {
    case "temporary":
      return { when: "soon", automatic: true };
    case "limit_reached":
      return code !== null && THROUGHPUT_CODES.has(code)
        ? { when: "soon", automatic: true }
        : { when: "tomorrow", automatic: true };
    case "held_by_meta":
      // 130472: the person is in a group Meta keeps all marketing from
      // while it tests. Meta's own advice is not to retry those.
      return code === 130472
        ? { when: "never", automatic: false }
        : { when: "tomorrow", automatic: true };
    case "billing":
    case "account_problem":
    case "template_problem":
      return { when: "after_fix", automatic: false };
    case "unknown":
      // Could be a reply that never came back from a message that did go
      // out, so never automatic; a person can choose to try again.
      return { when: "after_fix", automatic: false };
    case "not_on_whatsapp":
    case "number_invalid":
    case "opted_out":
    case "window_closed":
      return { when: "never", automatic: false };
  }
}

/**
 * How long to wait before the next automatic try, or null to stop.
 * `tries` is how many sends have been made, including the one that just
 * failed.
 */
export function nextTryDelay(plan: RetryPlan, tries: number): number | null {
  if (!plan.automatic || tries >= MAX_ATTEMPTS) return null;
  if (plan.when === "soon") return tries <= 1 ? 2 * MINUTE : 15 * MINUTE;
  if (plan.when === "tomorrow") return DAY;
  return null;
}

export interface RetryCandidate {
  status: string | null;
  error?: string | null;
  failure_kind?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
}

/** The cause stored on a failed recipient, worked out again if missing. */
export function storedKind(row: RetryCandidate): FailureKind {
  return (
    (row.failure_kind as FailureKind | null) ??
    failureKindFor(codeFromStoredError(row.error ?? null), row.error)
  );
}

/** Whether "Send again" may send this recipient another copy. */
export function canSendAgain(row: RetryCandidate): boolean {
  if (row.status !== "failed") return false;
  // Belt and braces: a receipt that says it arrived outranks a failure.
  if (row.delivered_at || row.read_at) return false;
  const kind = storedKind(row);
  return retryPlanFor(kind, codeFromStoredError(row.error ?? null)).when !== "never";
}

export interface RetrySummary {
  /** Failed, and worth another try. */
  canRetry: number;
  /** Failed for a reason another try cannot change. */
  cannot: number;
  /** The commonest reason in `cannot`, for the sentence under the button. */
  topCannot: FailureKind | null;
}

export function summariseRetries(rows: readonly RetryCandidate[]): RetrySummary {
  let canRetry = 0;
  let cannot = 0;
  const reasons = new Map<FailureKind, number>();
  for (const row of rows) {
    if (row.status !== "failed") continue;
    if (canSendAgain(row)) {
      canRetry += 1;
    } else {
      cannot += 1;
      const kind = storedKind(row);
      reasons.set(kind, (reasons.get(kind) ?? 0) + 1);
    }
  }
  let topCannot: FailureKind | null = null;
  let best = 0;
  for (const [kind, count] of reasons) {
    if (count > best) {
      best = count;
      topCannot = kind;
    }
  }
  return { canRetry, cannot, topCannot };
}

/**
 * Meta's failure on a delivery receipt, written the way a failed send is
 * stored, so the report and the retry rules read both the same way.
 */
export function receiptError(
  errors:
    | readonly {
        code?: unknown;
        title?: unknown;
        message?: unknown;
        error_data?: { details?: unknown };
      }[]
    | undefined,
): { text: string; code: number | null } {
  const first = errors?.[0];
  const code = typeof first?.code === "number" ? first.code : Number(first?.code) || null;
  const words = [first?.error_data?.details, first?.message, first?.title].find(
    (value): value is string => typeof value === "string" && value.trim() !== "",
  );
  const text = `${words?.trim() || "WhatsApp could not deliver this message"}${code ? ` (Meta error ${code})` : ""}`;
  return { text: text.slice(0, 500), code };
}
