// The line a free workspace's bot carries, once its trial is over.
//
// The lever this replaces did not work: nothing was switched off when a
// trial ended, so there was no reason to pay and people simply carried
// on. Switching the bots off instead would be a lever, but a blunt one —
// a business whose automation stops does not upgrade, it leaves, and the
// customers mid-conversation are the ones who pay for it.
//
// So the bots keep answering and every automated reply says who built
// them. The business keeps working, their customers see this product, and
// the one thing a paying plan buys back is the silence.
//
// Pure: the caller decides whether branding applies and what the limit
// is, so all of this is testable without a database or a billing state.

import type { BillingStage } from "./billing-state.ts";

/** What the end customer reads. Chosen by the business owner, not by us. */
export const BRAND_MARK = "This chatbot was created with Neura Chat · neurachat.in";

/** The agency a workspace was sold by, as much as the line needs. */
export interface MarkBrand {
  name: string;
  nameAccent?: string | null;
  domain?: string | null;
}

/** The name a reply line and the trial banner use: the agency's, or ours. */
export function markName(brand: MarkBrand | null | undefined): string {
  if (!brand) return "Neura Chat";
  const name = [brand.name, brand.nameAccent ?? ""]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
  // Never falls back to the platform's name for an agency's client: that
  // line goes to the client's own customers, and naming the platform there
  // is the one thing a white label must not do.
  return name || brand.domain?.trim() || "this service";
}

/**
 * The line itself, for a workspace.
 *
 * An agency's client carries the agency's name and address; everybody
 * else carries ours.
 */
export function brandMarkFor(brand: MarkBrand | null | undefined): string {
  if (!brand) return BRAND_MARK;
  const domain = brand.domain?.trim();
  return `This chatbot was created with ${markName(brand)}${domain ? ` · ${domain}` : ""}`;
}

/** Set off from the message so it never reads as part of the answer. */
export const BRAND_SEPARATOR = "\n\n— ";

/** WhatsApp's ceiling on a free-form text message. */
export const TEXT_LIMIT = 4096;

/** The tighter ceiling on the body of a button or list message. */
export const INTERACTIVE_BODY_LIMIT = 1024;

/**
 * Whether this workspace's automated replies carry the mark.
 *
 * Only a finished trial or a subscription that ended. Deliberately not
 * `past_due`: that is somebody who has paid and whose card bounced, and
 * watermarking their customers over a failed renewal is how you lose a
 * paying customer rather than collect from them.
 */
export function brandingApplies(stage: BillingStage): boolean {
  return stage === "trial_expired";
}

/**
 * The message with the mark on the end, inside the limit.
 *
 * The body gives way, never the mark: a message trimmed by a few words
 * still says what it came to say, and a mark trimmed in half is a typo
 * sent to somebody else's customer. If the limit is so small that even
 * the mark will not fit, the message goes out unmarked — a bare watermark
 * with no answer in front of it would be worse than no watermark.
 */
export function brandBody(body: string, limit: number, mark: string = BRAND_MARK): string {
  // Already marked, by an earlier pass or by a caller that marked it
  // itself. Branding twice is the bug this guards against.
  if (body.includes(mark)) return body;

  const suffix = `${BRAND_SEPARATOR}${mark}`;
  if (suffix.length > limit) return body;
  if (!body.trim()) return mark.slice(0, limit);

  const room = limit - suffix.length;
  if (room <= 0) return body;

  const trimmed =
    body.length <= room ? body : `${body.slice(0, Math.max(1, room - 1)).trimEnd()}…`;

  return `${trimmed}${suffix}`;
}

/** The ceiling that applies to the kind of message being sent. */
export function bodyLimitFor(interactive: boolean): number {
  return interactive ? INTERACTIVE_BODY_LIMIT : TEXT_LIMIT;
}
