import "server-only";

import { listWebhookSubscribers, subscribeToWebhooks } from "@/lib/meta-whatsapp";
import { inboundState, type InboundState } from "@/lib/number-health";

// Makes sure a WhatsApp account passes its customers' messages to us.
//
// Meta delivers a message only to the apps on the account's subscription
// list. When ours is missing, every send still works and every screen stays
// green — and no reply ever arrives, so no chatbot or flow ever answers.
// A manual connection never joined that list, and an account can drop off
// it later. Joining is harmless to repeat, so a check repairs it rather
// than describing it.

export interface InboundResult {
  state: InboundState;
  /** True when it was off and this call switched it back on. */
  fixed: boolean;
}

export async function ensureIncomingMessages(
  wabaId: string,
  accessToken: string,
  appId: string | null | undefined
): Promise<InboundResult> {
  const ownHost = process.env.NEXT_PUBLIC_APP_URL ?? null;

  const read = async (): Promise<InboundState> => {
    try {
      return inboundState(await listWebhookSubscribers(wabaId, accessToken), appId, ownHost);
    } catch {
      return "unknown";
    }
  };

  const before = await read();
  // "unknown" is tried too: a token that may not read the list can still
  // be allowed to join it, and joining is the one step that matters.
  if (before === "on" || before === "elsewhere") return { state: before, fixed: false };

  try {
    await subscribeToWebhooks(wabaId, accessToken);
  } catch {
    return { state: before, fixed: false };
  }

  const after = await read();
  if (after === "on") return { state: "on", fixed: before === "off" };
  // Meta accepted the join but would not show the list: the join is what
  // counts, so report it as on.
  if (after === "unknown") return { state: "on", fixed: before === "off" };
  return { state: after, fixed: false };
}
