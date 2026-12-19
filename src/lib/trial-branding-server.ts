import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { billingState } from "@/lib/billing-state";
import { brandingApplies } from "@/lib/trial-branding";

// Whether one workspace's automated replies are marked, answered quickly
// enough to sit on the path of every single outbound bot message.
//
// Cached for a minute per workspace. A send is inside webhook processing,
// where every extra round trip is latency a customer waits through, and a
// business that upgrades mid-conversation can wait sixty seconds for the
// mark to disappear.

const CACHE_MS = 60_000;

const cache = new Map<string, { brand: boolean; at: number }>();

/** Exported for tests and for the moment a workspace's plan changes. */
export function forgetBrandingState(orgId?: string): void {
  if (orgId) cache.delete(orgId);
  else cache.clear();
}

export async function orgShowsBranding(
  supabase: SupabaseClient<Database>,
  orgId: string
): Promise<boolean> {
  const hit = cache.get(orgId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.brand;

  try {
    const { data } = await supabase
      .from("subscriptions")
      .select("status, current_period_end, plans(name)")
      .eq("org_id", orgId)
      .maybeSingle();

    const plans = data?.plans as { name: string } | null | undefined;
    const brand = brandingApplies(
      billingState(
        data
          ? {
              status: data.status,
              current_period_end: data.current_period_end,
              plans: plans ?? null,
            }
          : null
      ).stage
    );

    cache.set(orgId, { brand, at: Date.now() });
    return brand;
  } catch (error) {
    // Fails open, and deliberately so. A workspace that has paid seeing
    // this mark on its customers' messages is a far worse failure than a
    // workspace that has not paid going unmarked for a minute.
    console.error("Could not read the billing state for branding", error);
    return false;
  }
}
