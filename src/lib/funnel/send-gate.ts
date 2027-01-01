// Decides whether, and as what, a funnel message may go out. Pure, so the
// hard rules are unit-tested:
//
//   1. Nothing is sent to a number without a recorded opt-in.
//   2. Nothing is sent after STOP (contacts.opted_out).
//   3. Free-form only inside the 24 h service window; otherwise the
//      approved template fallback, or nothing.

import type { OutboundMessage } from "./messages.ts";
import { chooseChannel } from "./window.ts";

export interface GateInput {
  optInAt: string | null;
  optedOut: boolean;
  lastInboundAt: string | null;
  freeWindowUntil: string | null;
}

export type GateDecision =
  | { send: true; message: OutboundMessage }
  | { send: false; reason: "no_consent" | "stopped" | "no_window" };

export function decideSend(
  input: GateInput,
  message: OutboundMessage,
  templateFallback: OutboundMessage | null,
  now: Date
): GateDecision {
  if (!input.optInAt) return { send: false, reason: "no_consent" };
  if (input.optedOut) return { send: false, reason: "stopped" };

  const channel = chooseChannel(
    {
      opt_in_at: input.optInAt,
      stopped: input.optedOut,
      last_inbound_at: input.lastInboundAt,
      free_window_until: input.freeWindowUntil,
    },
    now
  );

  if (message.kind === "template") return { send: true, message };
  if (channel === "freeform") return { send: true, message };
  if (templateFallback) return { send: true, message: templateFallback };
  return { send: false, reason: "no_window" };
}
