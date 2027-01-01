// Which road a marketing template takes to Meta.
//
// Meta has two ways in for a marketing template: the ordinary messages
// endpoint, and the Marketing Messages API, which Meta says delivers
// better and reports more (clicks, for one). The second only works for a
// business that has accepted Meta's terms for it, and nothing in an
// ordinary send says whether that has happened.
//
// So the send asks by trying. A marketing template goes to the Marketing
// Messages API first. If Meta refuses it there and the ordinary endpoint
// then takes the same message, the number is not signed up yet, and it
// skips the first road for a while rather than paying for a refused call
// on every message of a ten-thousand-person campaign. If the ordinary
// endpoint refuses it too, the message itself was the problem, and the
// number is not marked: next time it tries the better road again.
//
// Only a refusal from Meta falls back. A request that never got an answer
// may have been delivered, and sending it again the other way would be a
// customer getting the same offer twice.
//
// Pure, apart from the clock passed in, so it can be tested.

/** How long a number that is not signed up skips the Marketing Messages API. */
export const SKIP_FOR_MS = 6 * 60 * 60 * 1000;

const skipUntil = new Map<string, number>();

/** Is this a template Meta's Marketing Messages API takes? */
export function isMarketingCategory(category: string | null | undefined): boolean {
  return String(category ?? "").trim().toUpperCase() === "MARKETING";
}

/** Should this number's next marketing template try the Marketing Messages API? */
export function shouldTryMarketingApi(phoneNumberId: string, now: number = Date.now()): boolean {
  const until = skipUntil.get(phoneNumberId);
  if (until === undefined) return true;
  if (now >= until) {
    skipUntil.delete(phoneNumberId);
    return true;
  }
  return false;
}

/** The ordinary endpoint took what the Marketing Messages API refused. */
export function markNotSignedUp(phoneNumberId: string, now: number = Date.now()): void {
  skipUntil.set(phoneNumberId, now + SKIP_FOR_MS);
}

/** The Marketing Messages API took a message: it works for this number. */
export function markSignedUp(phoneNumberId: string): void {
  skipUntil.delete(phoneNumberId);
}

/** For tests. */
export function resetMarketingRoutes(): void {
  skipUntil.clear();
}

/** What the Numbers page says about an account and Marketing Messages. */
export type MarketingStatus = { on: true } | { on: false; meta: string };

/**
 * Meta's answer, read. ONBOARDED is the one value that means it is on;
 * any other value means it is not yet, and is kept for the screen. A
 * missing field means Meta did not say, which is not the same as "off".
 */
export function readMarketingStatus(raw: unknown): MarketingStatus | null {
  const field = (raw as { marketing_messages_onboarding_status?: unknown } | null)
    ?.marketing_messages_onboarding_status;
  const value =
    typeof field === "string"
      ? field
      : typeof (field as { status?: unknown } | null)?.status === "string"
        ? String((field as { status: string }).status)
        : "";
  const status = value.trim().toUpperCase();
  if (!status) return null;
  return status === "ONBOARDED" ? { on: true } : { on: false, meta: status };
}
