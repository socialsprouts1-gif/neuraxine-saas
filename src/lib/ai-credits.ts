// The platform's own AI allowance, handed out workspace by workspace.
//
// A workspace that has never pasted an API key still gets AI replies —
// they run on the platform operator's key, and the operator pays for
// them. Before this there was no meter and no tap: one busy workspace on
// a free trial could spend more in a week than a year of its own
// subscription was worth.
//
// Counted in replies rather than tokens, deliberately. The operator hands
// out a number a person can reason about, a business owner reading "312
// AI replies left" knows what it means, and nobody has to explain what a
// token is to either of them.
//
// Pure. The balance arithmetic and the sentences live here so both the
// admin screen and the send path say the same thing.

export interface AiCredits {
  granted: number;
  used: number;
}

/** Never negative, whatever the two counters say. */
export function creditsLeft(credits: AiCredits): number {
  const left = Math.trunc(credits.granted) - Math.trunc(credits.used);
  return left > 0 ? left : 0;
}

/**
 * Where a reply's API key came from.
 *
 * Only `platform` is metered: a workspace spending its own key is
 * spending its own money, and counting that would be both pointless and
 * a lie about what the number means.
 */
export type KeySource = "assistant" | "workspace" | "platform";

export function isMetered(source: KeySource): boolean {
  return source === "platform";
}

/** What the business owner is told when the allowance runs out. */
export const ALLOWANCE_SPENT =
  "The AI replies included with this workspace have run out. Add your own API key on the Integrations screen to keep the assistant answering, or ask us to top it up.";

/**
 * The line shown to a workspace about its allowance.
 *
 * Says nothing at all when they are on their own key: an allowance they
 * are not spending is noise, and naming it invites the question of why
 * it is not going down.
 */
export function describeAllowance(credits: AiCredits, onOwnKey: boolean): string | null {
  if (onOwnKey) return null;
  const left = creditsLeft(credits);
  if (left === 0) return ALLOWANCE_SPENT;
  return `${left.toLocaleString("en-IN")} AI ${left === 1 ? "reply" : "replies"} left on the allowance included with this workspace.`;
}

/** Whether a workspace is close enough to the end to be warned. */
export function runningLow(credits: AiCredits): boolean {
  const left = creditsLeft(credits);
  return left > 0 && left <= 25;
}

/**
 * A grant typed by the operator, as a whole number of replies.
 *
 * Returns the problem rather than throwing: this is read straight back
 * into a form the operator is looking at.
 */
export function readGrant(raw: unknown): { amount: number } | { error: string } {
  const amount = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  if (!Number.isFinite(amount) || amount === 0) {
    return { error: "Give a number of replies. A minus sign takes them away." };
  }
  if (!Number.isInteger(amount)) {
    return { error: "Replies come in whole numbers." };
  }
  if (Math.abs(amount) > 1_000_000) {
    return { error: "That is more than a million replies — check the number." };
  }
  return { amount };
}
