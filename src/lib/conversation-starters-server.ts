import "server-only";
import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { decryptToken } from "@/lib/crypto";
import { getConversationalAutomation } from "@/lib/meta-whatsapp";
import { normaliseWaNumber } from "@/lib/whatsapp-link";
import { readAutomation, STARTERS_CACHE_TAG } from "@/lib/conversation-starters";

// The questions set on the number behind a website's WhatsApp button,
// asked of Meta at most once an hour and again straight after somebody
// saves new ones on the Numbers page.

const cachedStarters = unstable_cache(
  async (digits: string): Promise<string[]> => {
    const supabase = createAdminClient();
    const { data } = await supabase
      .from("waba_connections")
      .select("phone_number_id, display_phone_number, access_token_encrypted")
      .eq("status", "active")
      .not("display_phone_number", "is", null)
      .limit(500);

    const row = (data ?? []).find(
      (entry) => normaliseWaNumber(entry.display_phone_number ?? "") === digits,
    );
    // Not connected here: no questions to show, and nothing to retry.
    if (!row) return [];

    // A failure throws, so it is not kept for an hour: the next visitor asks again.
    const body = await getConversationalAutomation(
      row.phone_number_id,
      decryptToken(row.access_token_encrypted),
    );
    return readAutomation(body).starters;
  },
  ["conversation-starters"],
  { tags: [STARTERS_CACHE_TAG], revalidate: 3600 },
);

/**
 * The number's own questions, or an empty list when it has none, is not
 * connected here, or Meta is slow. Never holds the page up for long.
 */
export async function loadWidgetStarters(
  whatsappNumber: string | null | undefined,
): Promise<string[]> {
  const digits = normaliseWaNumber(whatsappNumber ?? "");
  if (!digits || !isSupabaseConfigured()) return [];

  const timeout = new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 2500));
  try {
    return await Promise.race([cachedStarters(digits), timeout]);
  } catch {
    return [];
  }
}
