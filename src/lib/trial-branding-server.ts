import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { billingState } from "@/lib/billing-state";
import { brandingApplies, brandMarkFor, type MarkBrand } from "@/lib/trial-branding";

// Whether one workspace's automated replies are marked, answered quickly
// enough to sit on the path of every single outbound bot message.
//
// Cached for a minute per workspace. A send is inside webhook processing,
// where every extra round trip is latency a customer waits through, and a
// business that upgrades mid-conversation can wait sixty seconds for the
// mark to disappear.

const CACHE_MS = 60_000;

const cache = new Map<string, { mark: string | null; at: number }>();

/** Exported for tests and for the moment a workspace's plan changes. */
export function forgetBrandingState(orgId?: string): void {
  if (orgId) cache.delete(orgId);
  else cache.clear();
}

/**
 * The agency a workspace belongs to, for its reply line and banner.
 *
 * Null for the platform's own customers. A workspace that has an agency
 * whose row cannot be read still gets an empty brand rather than null, so
 * it is never shown the platform's name by accident.
 */
export async function markBrandFor(
  supabase: SupabaseClient<Database>,
  brandId: string | null | undefined
): Promise<MarkBrand | null> {
  if (!brandId) return null;
  try {
    const { data } = await supabase
      .from("brands")
      .select("name, name_accent, domain")
      .eq("id", brandId)
      .maybeSingle();
    if (!data) return { name: "", domain: "" };
    return { name: data.name ?? "", nameAccent: data.name_accent, domain: data.domain };
  } catch {
    return { name: "", domain: "" };
  }
}

/**
 * The line this workspace's automated replies carry, or null for none.
 *
 * The agency's name for an agency's client, ours for everybody else.
 */
export async function orgBrandingMark(
  supabase: SupabaseClient<Database>,
  orgId: string
): Promise<string | null> {
  const hit = cache.get(orgId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.mark;

  try {
    const { data } = await supabase
      .from("subscriptions")
      .select("status, current_period_end, plans(name)")
      .eq("org_id", orgId)
      .maybeSingle();

    const plans = data?.plans as { name: string } | null | undefined;
    const applies = brandingApplies(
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

    let mark: string | null = null;
    if (applies) {
      // Only looked up when the line is actually going on, which is the
      // rare case; a paying workspace costs no extra query.
      const { data: org } = await supabase
        .from("organizations")
        .select("brand_id")
        .eq("id", orgId)
        .maybeSingle();
      mark = brandMarkFor(await markBrandFor(supabase, org?.brand_id ?? null));
    }

    cache.set(orgId, { mark, at: Date.now() });
    return mark;
  } catch (error) {
    // Fails open, and deliberately so. A workspace that has paid seeing
    // this mark on its customers' messages is a far worse failure than a
    // workspace that has not paid going unmarked for a minute.
    console.error("Could not read the billing state for branding", error);
    return null;
  }
}

/** Whether this workspace's automated replies carry the line at all. */
export async function orgShowsBranding(
  supabase: SupabaseClient<Database>,
  orgId: string
): Promise<boolean> {
  return (await orgBrandingMark(supabase, orgId)) !== null;
}
