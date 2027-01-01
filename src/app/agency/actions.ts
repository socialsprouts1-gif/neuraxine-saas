"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAgency, isAgencyClient, planBelongs } from "@/lib/agency";
import { agencyPlanSlug } from "@/lib/agency-bill";
import { resolveFeatures, togglableKeys } from "@/lib/features";
import { isPaymentProvider } from "@/lib/provider-meta";
import { loadIntegration } from "@/lib/integration-store";
import { isMissingColumn } from "@/lib/data-error";
import type { ActionResult } from "@/app/(dashboard)/actions";
import type { SubscriptionStatus } from "@/types/admin";

// Everything an agency can change about its own clients.
//
// The service role does the writes, so the ownership check at the top of
// each action is the only thing keeping one agency out of another's
// clients, and out of the platform's own plans and coupons. Each action
// checks the exact row it is about to touch, never a list it was given.

const NOT_YET = "This starts working once the latest database update is run.";

function money(raw: FormDataEntryValue | null): number | null {
  const value = Number(String(raw ?? "").replace(/[,\s₹]/g, ""));
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
}

function limit(raw: FormDataEntryValue | null): number | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

function refresh() {
  revalidatePath("/agency", "layout");
}

// --- plans -----------------------------------------------------------------

export async function saveAgencyPlan(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();

  const id = String(formData.get("id") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const price = money(formData.get("price"));
  const interval = String(formData.get("billing_interval") ?? "monthly") === "yearly" ? "yearly" : "monthly";
  const description = String(formData.get("description") ?? "").trim();
  const bullets = String(formData.get("features") ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 12);

  if (!name) return { ok: false, error: "Give the plan a name." };
  if (price === null) return { ok: false, error: "Price must be a number, like 999." };

  const row = {
    name,
    description: description || null,
    price_cents: price,
    currency: "INR",
    billing_interval: interval as "monthly" | "yearly",
    message_limit: limit(formData.get("message_limit")),
    contact_limit: limit(formData.get("contact_limit")),
    seat_limit: limit(formData.get("seat_limit")),
    number_limit: limit(formData.get("number_limit")),
    features: bullets,
    sort_order: limit(formData.get("sort_order")) ?? 0,
  };

  if (id) {
    const { data: existing } = await admin.from("plans").select("*").eq("id", id).maybeSingle();
    if (!planBelongs(existing, brand.id)) return { ok: false, error: "That plan is not yours." };
    const { error } = await admin.from("plans").update(row).eq("id", id);
    if (error) return { ok: false, error: isMissingColumn(error) ? NOT_YET : error.message };
    refresh();
    return { ok: true, message: `${name} saved.` };
  }

  const { error } = await admin.from("plans").insert({
    ...row,
    slug: agencyPlanSlug(brand.slug, name),
    brand_id: brand.id,
    is_active: true,
  } as never);
  if (error) {
    if (isMissingColumn(error)) return { ok: false, error: NOT_YET };
    if (error.code === "23505") return { ok: false, error: "You already have a plan with that name." };
    return { ok: false, error: error.message };
  }
  refresh();
  return { ok: true, message: `${name} created. Your clients see it on their Billing page.` };
}

export async function toggleAgencyPlan(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();
  const id = String(formData.get("id") ?? "");
  const { data: plan } = await admin.from("plans").select("*").eq("id", id).maybeSingle();
  if (!plan || !planBelongs(plan, brand.id)) return { ok: false, error: "That plan is not yours." };
  const { error } = await admin.from("plans").update({ is_active: !plan.is_active }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true, message: plan.is_active ? `${plan.name} hidden from clients.` : `${plan.name} on sale again.` };
}

export async function saveAgencyPlanFeatures(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();
  const id = String(formData.get("plan_id") ?? "");
  const { data: plan } = await admin.from("plans").select("*").eq("id", id).maybeSingle();
  if (!plan || !planBelongs(plan, brand.id)) return { ok: false, error: "That plan is not yours." };

  const all = togglableKeys();
  const ticked = new Set(formData.getAll("features").map(String));
  const keys = all.filter((key) => ticked.has(key));
  const { error } = await admin
    .from("plans")
    .update({ feature_keys: keys.length === all.length ? [] : keys })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  refresh();
  revalidatePath("/", "layout");
  return { ok: true, message: `${plan.name} features saved.` };
}

// --- coupons ---------------------------------------------------------------

export async function saveAgencyCoupon(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();

  const code = String(formData.get("code") ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const type = String(formData.get("discount_type") ?? "percent") === "fixed" ? "fixed" : "percent";
  const value = Number(formData.get("discount_value") ?? 0);
  const max = limit(formData.get("max_redemptions"));
  const expires = String(formData.get("expires_at") ?? "").trim();

  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) {
    return { ok: false, error: "Use 3 to 30 letters or numbers for the code, like WELCOME20." };
  }
  if (!Number.isFinite(value) || value <= 0) return { ok: false, error: "The discount must be more than zero." };
  if (type === "percent" && value > 100) return { ok: false, error: "A percentage cannot be more than 100." };

  // Codes are unique across the whole product, so a code somebody else
  // already uses must be refused, never overwritten.
  const { data: existing } = await admin.from("coupons").select("*").eq("code", code).maybeSingle();
  if (existing && (existing as { brand_id?: string | null }).brand_id !== brand.id) {
    return { ok: false, error: "That code is already taken. Pick another." };
  }

  const row = {
    code,
    discount_type: type as "percent" | "fixed",
    discount_value: type === "fixed" ? Math.round(value * 100) : value,
    max_redemptions: max,
    expires_at: expires ? new Date(expires).toISOString() : null,
    is_active: true,
    brand_id: brand.id,
  };

  const { error } = existing
    ? await admin.from("coupons").update(row as never).eq("id", existing.id)
    : await admin.from("coupons").insert(row as never);
  if (error) return { ok: false, error: isMissingColumn(error) ? NOT_YET : error.message };
  refresh();
  return { ok: true, message: `${code} saved. Your clients can use it on their Billing page.` };
}

export async function toggleAgencyCoupon(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();
  const id = String(formData.get("id") ?? "");
  const { data: coupon } = await admin.from("coupons").select("*").eq("id", id).maybeSingle();
  if (!coupon || (coupon as { brand_id?: string | null }).brand_id !== brand.id) {
    return { ok: false, error: "That code is not yours." };
  }
  const { error } = await admin.from("coupons").update({ is_active: !coupon.is_active }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

// --- clients ---------------------------------------------------------------

const STATUSES: SubscriptionStatus[] = ["active", "trialing", "past_due", "cancelled", "expired"];

export async function assignClientPlan(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();

  const orgId = String(formData.get("org_id") ?? "");
  const planId = String(formData.get("plan_id") ?? "");
  if (!(await isAgencyClient(admin, brand.id, orgId))) return { ok: false, error: "That business is not your client." };

  const { data: plan } = await admin.from("plans").select("*").eq("id", planId).maybeSingle();
  if (!plan || !planBelongs(plan, brand.id)) return { ok: false, error: "Pick one of your own plans." };

  const wanted = String(formData.get("status") ?? "active") as SubscriptionStatus;
  const status = STATUSES.includes(wanted) ? wanted : "active";
  const start = new Date();
  const end = new Date(start);
  if (plan.billing_interval === "yearly") end.setFullYear(end.getFullYear() + 1);
  else end.setMonth(end.getMonth() + 1);
  const ended = status === "cancelled" || status === "expired";

  const { error } = await admin.from("subscriptions").upsert(
    {
      org_id: orgId,
      plan_id: planId,
      status,
      current_period_start: start.toISOString(),
      current_period_end: ended ? null : end.toISOString(),
      cancel_at_period_end: false,
      updated_at: start.toISOString(),
    },
    { onConflict: "org_id" }
  );
  if (error) return { ok: false, error: error.message };
  refresh();
  revalidatePath("/", "layout");
  return {
    ok: true,
    message: ended
      ? `${plan.name} set to ${status}.`
      : `${plan.name} switched on, running to ${end.toLocaleDateString("en-IN")}.`,
  };
}

export async function setClientSuspended(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();
  const orgId = String(formData.get("org_id") ?? "");
  if (!(await isAgencyClient(admin, brand.id, orgId))) return { ok: false, error: "That business is not your client." };

  const suspend = String(formData.get("suspend") ?? "") === "true";
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
  const { error } = await admin
    .from("organizations")
    .update(
      suspend
        ? { suspended_at: new Date().toISOString(), suspended_reason: reason || null }
        : { suspended_at: null, suspended_reason: null }
    )
    .eq("id", orgId);
  if (error) return { ok: false, error: error.message };
  refresh();
  revalidatePath("/", "layout");
  return { ok: true, message: suspend ? "Account paused." : "Account switched back on." };
}

export async function saveClientFeatures(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();
  const orgId = String(formData.get("org_id") ?? "");
  if (!(await isAgencyClient(admin, brand.id, orgId))) return { ok: false, error: "That business is not your client." };

  const { data: org } = await admin
    .from("organizations")
    .select("id, subscriptions(plans(feature_keys))")
    .eq("id", orgId)
    .maybeSingle();
  if (!org) return { ok: false, error: "That business no longer exists." };

  const subscription = Array.isArray(org.subscriptions) ? org.subscriptions[0] : org.subscriptions;
  const planKeys = (subscription as { plans?: { feature_keys?: unknown } | null } | null)?.plans?.feature_keys;
  const fromPlan = resolveFeatures({ plan: planKeys });
  const ticked = new Set(formData.getAll("features").map(String));

  const overrides: Record<string, boolean> = {};
  for (const key of togglableKeys()) {
    const wanted = ticked.has(key);
    if (wanted !== fromPlan[key]) overrides[key] = wanted;
  }

  const { error } = await admin.from("organizations").update({ feature_overrides: overrides }).eq("id", orgId);
  if (error) return { ok: false, error: error.message };
  refresh();
  revalidatePath("/", "layout");
  const count = Object.keys(overrides).length;
  return {
    ok: true,
    message: count === 0 ? "Back to exactly what their plan includes." : `${count} change${count === 1 ? "" : "s"} saved for this client.`,
  };
}

// --- support ---------------------------------------------------------------

export async function updateClientTicket(formData: FormData): Promise<ActionResult> {
  const { brand } = await requireAgency();
  const admin = createAdminClient();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "open");
  if (!["open", "pending", "resolved", "closed"].includes(status)) return { ok: false, error: "Unknown status." };

  const { data: ticket } = await admin.from("support_tickets").select("org_id").eq("id", id).maybeSingle();
  if (!ticket || !(await isAgencyClient(admin, brand.id, ticket.org_id))) {
    return { ok: false, error: "That ticket is not from one of your clients." };
  }
  const { error } = await admin
    .from("support_tickets")
    .update({ status: status as "open" | "pending" | "resolved" | "closed", updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true, message: "Ticket updated." };
}

// --- payments --------------------------------------------------------------

/**
 * Names the agency's own workspace and gateway that take its clients'
 * payments. Only a workspace the agency itself runs (owner or admin) can
 * be named: naming somebody else's would send the money to them.
 */
export async function saveAgencyGateway(formData: FormData): Promise<ActionResult> {
  const { brand, userId } = await requireAgency();
  const admin = createAdminClient();

  // One dropdown posts "workspace|gateway"; separate fields also work.
  const [chosenOrg, chosenProvider] = String(formData.get("choice") ?? "").split("|");
  const orgId = (chosenOrg || String(formData.get("org_id") ?? "")).trim();
  const provider = (chosenProvider || String(formData.get("provider") ?? "")).trim();

  if (!orgId && !provider) {
    const { error } = await admin
      .from("brands")
      .update({ payment_org_id: null, payment_provider: "" } as never)
      .eq("id", brand.id);
    if (error) return { ok: false, error: isMissingColumn(error) ? NOT_YET : error.message };
    refresh();
    return { ok: true, message: "Online payment switched off. You can still switch plans on by hand." };
  }

  if (!isPaymentProvider(provider)) return { ok: false, error: "Pick Razorpay, Cashfree or Stripe." };

  const { data: member } = await admin
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!member || (member.role !== "owner" && member.role !== "admin")) {
    return { ok: false, error: "Pick one of your own workspaces." };
  }

  const stored = await loadIntegration(admin, orgId, provider);
  if (!stored) {
    return {
      ok: false,
      error: `${provider[0].toUpperCase()}${provider.slice(1)} is not connected on that workspace yet. Open that workspace, go to Integrations, connect it, then come back.`,
    };
  }

  const { error } = await admin
    .from("brands")
    .update({ payment_org_id: orgId, payment_provider: provider } as never)
    .eq("id", brand.id);
  if (error) return { ok: false, error: isMissingColumn(error) ? NOT_YET : error.message };
  refresh();
  return { ok: true, message: "Saved. Your clients now pay you directly when they buy a plan." };
}
