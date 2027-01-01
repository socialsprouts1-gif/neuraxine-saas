// Which of a workspace's numbers platform messages fall back to.
//
// Used only when the number picked in admin settings no longer works —
// most often because it was disconnected and connected again, which makes
// a new row and leaves the saved pick pointing at nothing. Pure, so the
// choice can be tested.

export interface SenderCandidate {
  id: string;
  waba_id: string | null;
  display_phone_number: string | null;
  created_at: string | null;
}

/**
 * Meta's free test numbers are all +1 555. They only reach the handful of
 * people added as testers, so a sign-up code sent from one never arrives.
 */
export function isMetaTestNumber(display: string | null | undefined): boolean {
  const digits = String(display ?? "").replace(/\D/g, "");
  return digits.startsWith("1555");
}

/**
 * The best number to send from: one whose account has the template
 * approved, then one that is not a test number, then the newest — the
 * newest being the reconnected copy of whatever was picked before.
 */
export function pickPlatformSender(
  candidates: SenderCandidate[],
  approvedWabaIds: Iterable<string>
): SenderCandidate | null {
  const approved = new Set(approvedWabaIds);
  const score = (row: SenderCandidate) =>
    (row.waba_id && approved.has(row.waba_id) ? 2 : 0) +
    (isMetaTestNumber(row.display_phone_number) ? 0 : 1);
  const time = (row: SenderCandidate) => Date.parse(row.created_at ?? "") || 0;
  let best: SenderCandidate | null = null;
  for (const row of candidates) {
    if (!best || score(row) > score(best) || (score(row) === score(best) && time(row) > time(best))) {
      best = row;
    }
  }
  return best;
}
