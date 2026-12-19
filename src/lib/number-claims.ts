import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

// One active chatbot per number.
//
// Two bots pinned to the same number is not obviously wrong — each has
// its own trigger, and a unique index already stops two sharing one. But
// in practice it reads as a bug: a message arrives, one of them answers,
// and which one depends on the triggers rather than on anything visible
// on the screen. Somebody who has just moved a number from one bot to
// another cannot tell whether the move took.
//
// So the number is treated as a claim. One active bot holds it, and
// another cannot take it until the first lets go.
//
// This is deliberately narrower than what the runner supports. The
// runner will still answer from any matching active bot on a number, so
// this is a rule about what the product lets you set up, not about what
// it can physically do.

type Client = SupabaseClient<Database>;

export interface NumberClaim {
  id: string;
  name: string;
}

/**
 * The active chatbot already pinned to this number, if there is one.
 *
 * `exceptId` leaves the bot being changed out of its own check, so
 * re-saving a bot that already holds the number is not a conflict with
 * itself.
 */
export async function chatbotHoldingNumber(
  supabase: Client,
  orgId: string,
  connectionId: string,
  exceptId?: string
): Promise<NumberClaim | null> {
  let query = supabase
    .from("chatbot_flows")
    .select("id, name")
    .eq("org_id", orgId)
    .eq("is_active", true)
    .eq("connection_id", connectionId)
    .limit(1);

  if (exceptId) query = query.neq("id", exceptId);

  const { data } = await query;
  const holder = data?.[0];
  return holder ? { id: holder.id, name: holder.name } : null;
}

/**
 * Every number currently claimed, as number id → the bot holding it.
 *
 * For the pickers: an option that cannot be chosen should say who has it
 * rather than simply refusing when pressed.
 */
export async function claimedNumbers(
  supabase: Client,
  orgId: string
): Promise<Record<string, string>> {
  const { data } = await supabase
    .from("chatbot_flows")
    .select("name, connection_id")
    .eq("org_id", orgId)
    .eq("is_active", true)
    .not("connection_id", "is", null);

  const claims: Record<string, string> = {};
  for (const row of data ?? []) {
    if (row.connection_id) claims[row.connection_id] = row.name;
  }
  return claims;
}

/** What to tell somebody who tried to take a number that is spoken for. */
export function claimedMessage(holderName: string): string {
  return `${holderName} is already running on that number. Switch it off, or move it to another number, and this one can have it.`;
}
