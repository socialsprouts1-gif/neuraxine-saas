import "server-only";

import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { Plan } from "@/types/admin";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPaymentProvider } from "@/lib/provider-meta";
import { toBrandRow, type BrandRow } from "@/lib/brand-access";
import { readAgencyRates, type AgencyRates } from "@/lib/agency-bill";

// The agency panel's half of white label.
//
// An agency runs its own clients the way the platform owner runs everyone:
// its own plans and prices, its own coupons, its own gateway taking its
// clients' money, suspending and switching features per client. What it
// never sees is a client's inbox, contacts or messages — those belong to
// the business, not to whoever resold the product to it.
//
// Every agency action goes through requireAgency() and then checks that
// the row it touches is this agency's — a client whose brand_id is this
// brand, a plan or coupon carrying this brand. The service role is used
// for the reads and writes, so those checks are the only thing standing
// between one agency and another's clients. They are not optional.

type Admin = SupabaseClient<Database>;

export interface Agency {
  brand: BrandRow & {
    paymentOrgId: string | null;
    paymentProvider: string;
  };
  rates: AgencyRates;
  userId: string;
  email: string;
}

/** The signed-in agency, or a redirect for anybody who owns no brand. */
export async function requireAgency(): Promise<Agency> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const admin = createAdminClient();
  const { data: owned } = await admin
    .from("brand_owners")
    .select("brand_id, created_at")
    .eq("user_id", user.id)
    .order("created_at");
  const brandId = owned?.[0]?.brand_id;
  if (!brandId) redirect("/overview");

  const { data: row } = await admin.from("brands").select("*").eq("id", brandId).maybeSingle();
  if (!row) redirect("/overview");

  const raw = row as Record<string, unknown>;
  return {
    brand: {
      ...toBrandRow(raw),
      paymentOrgId: (raw.payment_org_id as string | null | undefined) ?? null,
      paymentProvider: String(raw.payment_provider ?? ""),
    },
    rates: readAgencyRates(raw),
    userId: user.id,
    email: user.email ?? "",
  };
}

/** Whether this workspace signed up through this agency's brand. */
export async function isAgencyClient(admin: Admin, brandId: string, orgId: string): Promise<boolean> {
  if (!orgId) return false;
  const { data } = await admin.from("organizations").select("brand_id").eq("id", orgId).maybeSingle();
  return data?.brand_id === brandId;
}

/**
 * The plans a workspace may see and buy: its agency's, or the platform's
 * for everybody else. An agency's client never sees the platform's prices.
 *
 * Filtered here rather than in the query: before update 50 there is no
 * brand_id column, and a filter on it would fail the whole page. Every
 * plan then reads as the platform's, which is what it was.
 */
export async function plansFor(
  client: Admin,
  brandId: string | null,
  options: { activeOnly?: boolean } = {}
): Promise<Plan[]> {
  let query = client.from("plans").select("*").order("sort_order").order("price_cents");
  if (options.activeOnly ?? true) query = query.eq("is_active", true);
  const { data } = await query;
  return ((data ?? []) as Plan[]).filter((plan) => planBelongs(plan, brandId));
}

/** Whether a plan may be bought or assigned by a workspace of this brand. */
export function planBelongs(plan: { brand_id?: string | null } | null, brandId: string | null): boolean {
  if (!plan) return false;
  return (plan.brand_id ?? null) === brandId;
}

export type Gateway =
  | { ok: true; orgId: string; provider: string; brandId: string | null }
  | { ok: false; error: string };

const PLATFORM_ORG_SETTING = "platform_payment_org";

/** The platform's own gateway, named under Admin → Payments. */
async function platformGateway(admin: Admin): Promise<Gateway> {
  const { data: setting } = await admin
    .from("platform_settings")
    .select("value")
    .eq("key", PLATFORM_ORG_SETTING)
    .maybeSingle();
  const value = setting?.value as { org_id?: string; provider?: string } | null;
  const orgId = value?.org_id?.trim();
  const provider = value?.provider?.trim();
  if (!orgId || !provider || !isPaymentProvider(provider)) {
    return {
      ok: false,
      error:
        "Online payment is not set up yet. Platform staff need to name the workspace and gateway that take payments, under Admin → Payments.",
    };
  }
  return { ok: true, orgId, provider, brandId: null };
}

/** An agency's gateway: its own workspace's Razorpay, Cashfree or Stripe. */
export async function gatewayForBrand(admin: Admin, brandId: string): Promise<Gateway> {
  const { data: brand } = await admin.from("brands").select("*").eq("id", brandId).maybeSingle();
  const raw = (brand ?? {}) as Record<string, unknown>;
  const orgId = typeof raw.payment_org_id === "string" ? raw.payment_org_id : "";
  const provider = typeof raw.payment_provider === "string" ? raw.payment_provider : "";
  if (!orgId || !provider || !isPaymentProvider(provider)) {
    // Never the platform's gateway instead: that would take the agency's
    // clients' money into the platform's account.
    return {
      ok: false,
      error: "Online payment is not set up yet. Contact your provider to pay, and they will switch your plan on.",
    };
  }
  return { ok: true, orgId, provider, brandId };
}

/**
 * Whose gateway takes this workspace's payment for a plan: its agency's,
 * if it signed up through one, otherwise the platform's.
 */
export async function gatewayForOrg(admin: Admin, orgId: string): Promise<Gateway> {
  const { data: org } = await admin.from("organizations").select("brand_id").eq("id", orgId).maybeSingle();
  return org?.brand_id ? gatewayForBrand(admin, org.brand_id) : platformGateway(admin);
}

export interface AgencyClient {
  id: string;
  name: string;
  createdAt: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  status: string | null;
  planId: string | null;
  planName: string | null;
  periodEnd: string | null;
}

/** Every business that signed up through this agency, newest first. */
export async function agencyClients(admin: Admin, brandId: string): Promise<AgencyClient[]> {
  const { data } = await admin
    .from("organizations")
    .select(
      "id, name, created_at, suspended_at, suspended_reason, subscriptions(status, plan_id, current_period_end, plans(name))"
    )
    .eq("brand_id", brandId)
    .order("created_at", { ascending: false })
    .limit(1000);

  return (data ?? []).map((row) => {
    const sub = (Array.isArray(row.subscriptions) ? row.subscriptions[0] : row.subscriptions) as
      | { status?: string; plan_id?: string | null; current_period_end?: string | null; plans?: { name?: string } | null }
      | null
      | undefined;
    return {
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      suspendedAt: row.suspended_at,
      suspendedReason: row.suspended_reason,
      status: sub?.status ?? null,
      planId: sub?.plan_id ?? null,
      planName: sub?.plans?.name ?? null,
      periodEnd: sub?.current_period_end ?? null,
    };
  });
}

/** The words and colour for a client's state, the same on every screen. */
export function clientState(client: Pick<AgencyClient, "suspendedAt" | "status">): {
  label: string;
  tone: "red" | "amber" | "green" | "grey";
} {
  if (client.suspendedAt) return { label: "paused", tone: "red" };
  if (client.status === "trialing") return { label: "trial", tone: "amber" };
  if (client.status === "active") return { label: "active", tone: "green" };
  if (client.status === "past_due") return { label: "payment due", tone: "amber" };
  return { label: client.status ?? "no plan", tone: "grey" };
}
