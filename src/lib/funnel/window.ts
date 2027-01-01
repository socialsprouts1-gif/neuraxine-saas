// Messaging-window rules. Pure functions so they're unit-tested.
//
// - Free-form (non-template) messages: only within 24 h of the lead's last
//   inbound message (Meta customer service window).
// - CTWA free entry point window: 72 h from our first reply, if we reply
//   within 24 h of the ad click. It makes messages free of charge; it does
//   NOT by itself allow free-form messages after the 24 h window, so we
//   still use templates then (conservative reading of Meta's rules).
// - Nothing at all is sent without a recorded opt-in, or after STOP.

import { TIMINGS } from "./config.ts";

export interface WindowLead {
  opt_in_at: string | null;
  stopped: boolean;
  last_inbound_at: string | null;
  free_window_until: string | null;
}

function ms(iso: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** May we send this lead anything at all? */
export function hasConsent(lead: WindowLead): boolean {
  return ms(lead.opt_in_at) !== null && !lead.stopped;
}

/** Is the 24 h customer service window open? */
export function isServiceWindowOpen(lead: WindowLead, now: Date): boolean {
  const last = ms(lead.last_inbound_at);
  if (last === null) return false;
  const age = now.getTime() - last;
  return age >= 0 && age < TIMINGS.serviceWindowMs;
}

/** Is the CTWA free entry point window open (messages are free of charge)? */
export function isFreeEntryWindowOpen(lead: WindowLead, now: Date): boolean {
  const until = ms(lead.free_window_until);
  return until !== null && now.getTime() < until;
}

/** End of the CTWA free window, counted from our first reply. */
export function ctwaFreeWindowUntil(firstReplyAt: Date): Date {
  return new Date(firstReplyAt.getTime() + TIMINGS.ctwaFreeWindowMs);
}

export type Channel = "freeform" | "template" | "blocked";

/** How (if at all) we can reach this lead right now. */
export function chooseChannel(lead: WindowLead, now: Date): Channel {
  if (!hasConsent(lead)) return "blocked";
  return isServiceWindowOpen(lead, now) ? "freeform" : "template";
}
