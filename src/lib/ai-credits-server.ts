import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AiCredits } from "@/lib/ai-credits";

// The meter, against the database.
//
// Everything here fails open. A platform that has not run the database
// update yet has no spend_ai_credit function and no columns to read, and
// the right answer to that is every assistant carrying on exactly as
// before — not every assistant in every workspace going silent at once
// because of a migration nobody got to.

type Client = SupabaseClient<Database>;

/**
 * Takes one reply off the workspace's allowance.
 *
 * True means it was taken and the call may go ahead. False means the
 * allowance is spent — the only case where a reply is refused.
 */
export async function spendAiCredit(orgId: string, amount = 1): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient().rpc("spend_ai_credit", {
      p_org_id: orgId,
      p_amount: amount,
    });

    if (error) {
      console.error("Could not spend an AI credit", error);
      return true;
    }
    return data === true;
  } catch (error) {
    console.error("Could not spend an AI credit", error);
    return true;
  }
}

/** Gives one back when the provider never answered. Best effort. */
export async function refundAiCredit(orgId: string, amount = 1): Promise<void> {
  try {
    await createAdminClient().rpc("refund_ai_credit", { p_org_id: orgId, p_amount: amount });
  } catch (error) {
    console.error("Could not refund an AI credit", error);
  }
}

/** What is left, for a screen to show. Zeroes rather than throwing. */
export async function loadAiCredits(supabase: Client, orgId: string): Promise<AiCredits> {
  try {
    const { data, error } = await supabase
      .from("organizations")
      .select("ai_credits_granted, ai_credits_used")
      .eq("id", orgId)
      .maybeSingle();

    // 42703 — the columns are not there yet. An unrun update is not
    // something to show a business owner as a broken screen.
    if (error || !data) return { granted: 0, used: 0 };

    return {
      granted: Number(data.ai_credits_granted ?? 0),
      used: Number(data.ai_credits_used ?? 0),
    };
  } catch {
    return { granted: 0, used: 0 };
  }
}
