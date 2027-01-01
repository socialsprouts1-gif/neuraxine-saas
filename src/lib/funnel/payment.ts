import "server-only";

// The ₹100 trial, built from what plan checkout already uses:
//
//   - a guest_checkouts row (pay first, create the account after), with
//     period_days set so claiming it gives exactly the trial, no bonus;
//   - a Razorpay payment link on the platform gateway
//     (platform_settings.platform_payment_org), because a link is what can
//     be sent in a WhatsApp message;
//   - the existing /auth/register?claim=… page to turn it into a workspace.
//
// Paid is decided by Razorpay, never by a button: the signed webhook, or
// the payment link's status fetched from the API.

import { randomBytes } from "node:crypto";
import type { createAdminClient } from "@/lib/supabase/admin";
import { loadIntegration } from "@/lib/integration-store";
import {
  createPaymentLink,
  fetchRazorpayPaymentLink,
  type PaymentConnection,
} from "@/lib/payment-links";
import { CLAIM_TOKEN_LENGTH } from "@/lib/guest-checkout";
import { claimHref } from "@/lib/plan-checkout";
import { PRICING, TIMINGS } from "./config";
import { funnelEnv } from "./env";
import { funnelReference } from "./reference";
import type { FunnelLeadRow } from "./types";

type Admin = ReturnType<typeof createAdminClient>;

export interface PlatformGateway {
  orgId: string;
  connection: PaymentConnection;
  webhookSecret: string | null;
}

/** The gateway NeuraChat takes its own money on. Razorpay only, for links. */
export async function platformRazorpay(supabase: Admin): Promise<PlatformGateway | null> {
  const { data: setting } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("key", "platform_payment_org")
    .maybeSingle();

  const value = setting?.value as { org_id?: string; provider?: string } | null;
  const orgId = value?.org_id?.trim();
  if (!orgId || value?.provider?.trim() !== "razorpay") return null;

  const stored = await loadIntegration(supabase, orgId, "razorpay");
  if (!stored) return null;

  return {
    orgId,
    connection: { provider: "razorpay", credentials: stored.values, config: stored.config ?? {} },
    webhookSecret: stored.values.webhook_secret ?? process.env.RAZORPAY_WEBHOOK_SECRET ?? null,
  };
}

/** Our link, which records the open and redirects to Razorpay. */
export function payUrl(checkoutId: string): string {
  return `${funnelEnv.siteUrl()}/api/funnel/pay/${checkoutId}`;
}

export function claimUrl(claimToken: string): string {
  return `${funnelEnv.siteUrl()}${claimHref(claimToken)}`;
}

/** The trial link currently on offer, if it can still be paid. */
export function hasLiveCheckout(
  lead: Pick<FunnelLeadRow, "checkout_id" | "checkout_url" | "checkout_expires_at">,
  now: Date = new Date()
): boolean {
  if (!lead.checkout_id || !lead.checkout_url || !lead.checkout_expires_at) return false;
  return Date.parse(lead.checkout_expires_at) > now.getTime() + 5 * 60_000;
}

/** Mints a fresh ₹100 trial checkout and its Razorpay link, and offers it on the lead. */
export async function createTrialCheckout(supabase: Admin, lead: FunnelLeadRow): Promise<string> {
  const gateway = await platformRazorpay(supabase);
  if (!gateway) throw new Error("Platform Razorpay gateway is not set up (Admin → Payments)");

  const slug = funnelEnv.planSlug();
  const { data: plan } = await supabase
    .from("plans")
    .select("id, name, currency, billing_interval")
    .eq("slug", slug)
    .maybeSingle();
  // The plan is chosen by FUNNEL_PLAN_SLUG, so it may be hidden (is_active =
  // false): a launch price sold only on WhatsApp, kept off the pricing page,
  // billing and the paywall, which all list active plans only.
  if (!plan) throw new Error(`Funnel plan "${slug}" is missing`);

  const { data: checkout, error } = await supabase
    .from("guest_checkouts")
    .insert({
      plan_id: plan.id,
      claim_token: randomBytes(CLAIM_TOKEN_LENGTH / 2).toString("hex"),
      amount_cents: PRICING.trialPaise,
      currency: PRICING.currency,
      billing_interval: plan.billing_interval === "yearly" ? "yearly" : "monthly",
      status: "pending",
      provider: "razorpay",
      contact_name: lead.business_name,
      contact_phone: `+${lead.wa_phone}`,
      period_days: PRICING.trialDays,
    })
    .select("id")
    .single();
  if (error || !checkout) throw new Error(error?.message ?? "Could not create the trial checkout");

  const reference = funnelReference(checkout.id);
  const expiresAt = new Date(Date.now() + TIMINGS.paymentLinkExpiryMs);

  const link = await createPaymentLink(gateway.connection, {
    amountCents: PRICING.trialPaise,
    currency: PRICING.currency,
    description: `NeuraChat ${PRICING.trialDays}-day trial${lead.business_name ? ` for ${lead.business_name}` : ""}`,
    customerName: lead.business_name,
    customerPhone: `+${lead.wa_phone}`,
    reference,
    notes: { reference, funnel_lead: lead.id },
    returnUrl: `${funnelEnv.siteUrl()}/api/funnel/paid/${checkout.id}`,
    expiresAt: Math.floor(expiresAt.getTime() / 1000),
  });

  if (!link.ok) {
    await supabase.from("guest_checkouts").update({ status: "expired" }).eq("id", checkout.id);
    throw new Error(link.error);
  }

  await supabase
    .from("guest_checkouts")
    .update({ provider_reference: link.id })
    .eq("id", checkout.id);

  const patch = {
    checkout_id: checkout.id,
    checkout_url: link.url,
    checkout_expires_at: expiresAt.toISOString(),
    link_opened_at: null,
    failure_notified_at: null,
  };
  await supabase.from("funnel_leads").update(patch).eq("id", lead.id);
  Object.assign(lead, patch);

  return checkout.id;
}

export type CheckoutState =
  | { state: "paid"; claimToken: string }
  | { state: "unpaid" }
  | { state: "unknown"; error: string };

/**
 * Records a trial checkout as paid. Idempotent: only a pending row moves,
 * so the webhook, the return page and "I have paid" can all arrive.
 * Returns true only for the call that actually moved it.
 */
export async function markCheckoutPaid(
  supabase: Admin,
  checkoutId: string,
  paymentId: string | null
): Promise<boolean> {
  const { data } = await supabase
    .from("guest_checkouts")
    .update({ status: "paid", paid_at: new Date().toISOString(), provider_payment_id: paymentId })
    .eq("id", checkoutId)
    .eq("status", "pending")
    .select("id");
  return Boolean(data?.length);
}

/** Where a trial checkout stands, asking Razorpay if we have not heard yet. */
export async function checkoutState(supabase: Admin, checkoutId: string): Promise<CheckoutState> {
  const { data: checkout } = await supabase
    .from("guest_checkouts")
    .select("id, status, claim_token, provider_reference")
    .eq("id", checkoutId)
    .maybeSingle();

  if (!checkout) return { state: "unknown", error: "No such checkout" };
  if (checkout.status === "paid" || checkout.status === "claimed") {
    return { state: "paid", claimToken: checkout.claim_token };
  }
  if (!checkout.provider_reference) return { state: "unpaid" };

  const gateway = await platformRazorpay(supabase);
  if (!gateway) return { state: "unknown", error: "Platform Razorpay gateway is not set up" };

  const link = await fetchRazorpayPaymentLink(gateway.connection, checkout.provider_reference);
  if (!link.ok) return { state: "unknown", error: link.error };
  if (link.status !== "paid") return { state: "unpaid" };

  await markCheckoutPaid(supabase, checkout.id, link.paymentId);
  return { state: "paid", claimToken: checkout.claim_token };
}
