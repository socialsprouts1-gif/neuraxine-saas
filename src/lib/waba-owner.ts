import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { resolveConnection, type ConnectionSummary } from "@/lib/connections";
import { getMarketingMessagesStatus, getWabaOwnerInfo } from "@/lib/meta-whatsapp";
import { readMarketingStatus, type MarketingStatus } from "@/lib/marketing-route";
import { readWabaOwner, type WabaOwner } from "@/lib/meta-links";

// Which business portfolio owns each WhatsApp account in a workspace,
// asked of Meta when a screen needs it. Not stored: a portfolio can be
// renamed, or an account moved, and an old answer would send someone to
// look in the wrong place — the exact problem this exists to solve.

const TIMEOUT_MS = 6_000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
  ]);
}

/** One lookup per account, in parallel; null where Meta would not say. */
export async function wabaOwners(
  supabase: SupabaseClient<Database>,
  orgId: string,
  connections: ConnectionSummary[]
): Promise<Map<string, WabaOwner | null>> {
  const firstForAccount = new Map<string, string>();
  for (const connection of connections) {
    const known = firstForAccount.get(connection.wabaId);
    // An active number's token is the likeliest to still open the account.
    if (!known || connection.status === "active") firstForAccount.set(connection.wabaId, connection.id);
  }

  const answers = await Promise.all(
    [...firstForAccount].map(async ([wabaId, connectionId]): Promise<[string, WabaOwner | null]> => {
      try {
        const resolved = await resolveConnection(supabase, orgId, { connectionId });
        if ("error" in resolved) return [wabaId, null];
        const owner = readWabaOwner(await withTimeout(getWabaOwnerInfo(wabaId, resolved.accessToken)));
        return [wabaId, owner.owner || owner.wabaName ? owner : null];
      } catch {
        return [wabaId, null];
      }
    })
  );
  return new Map(answers);
}

/**
 * Whether each account in a workspace is signed up for Meta's Marketing
 * Messages API. One question per account, in parallel; null where Meta
 * would not say, so the screen shows nothing rather than a wrong "off".
 */
export async function marketingStatuses(
  supabase: SupabaseClient<Database>,
  orgId: string,
  connections: ConnectionSummary[]
): Promise<Map<string, MarketingStatus | null>> {
  const firstForAccount = new Map<string, string>();
  for (const connection of connections) {
    const known = firstForAccount.get(connection.wabaId);
    if (!known || connection.status === "active") firstForAccount.set(connection.wabaId, connection.id);
  }

  const answers = await Promise.all(
    [...firstForAccount].map(async ([wabaId, connectionId]): Promise<[string, MarketingStatus | null]> => {
      try {
        const resolved = await resolveConnection(supabase, orgId, { connectionId });
        if ("error" in resolved) return [wabaId, null];
        return [
          wabaId,
          readMarketingStatus(await withTimeout(getMarketingMessagesStatus(wabaId, resolved.accessToken))),
        ];
      } catch {
        return [wabaId, null];
      }
    })
  );
  return new Map(answers);
}
