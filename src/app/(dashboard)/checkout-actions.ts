"use server";

import { headers } from "next/headers";
import { plainWriteError } from "@/lib/data-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireOrg } from "@/lib/org";
import { loadIntegration } from "@/lib/integration-store";
import { createPaymentLink, createRazorpayOrder } from "@/lib/payment-links";
import { checkAmount } from "@/lib/razorpay-checkout";
import { gatewayForOrg, planBelongs } from "@/lib/agency";
import {
  chargeFor,
  checkCoupon,
  checkoutReference,
  type BillingInterval,
} from "@/lib/checkout";
import type { ActionResult } from "./actions";

// Buying a plan without a human in the loop.
//
// Neura Chat could bill a customer for their own invoices months before it
// could bill anybody for itself: /billing ended with "contact support to
// change your plan", and every signup was a row somebody typed into the
// admin panel.
//
// The pieces were all here — plans, coupons, orders, subscriptions, a
// payment-link builder and a signature-checked webhook. What was missing
// was the loop between them, which is this file plus one branch in the
// payment webhook.
//
// Nothing here grants a plan. The order is written pending, the customer
// is sent to the gateway, and the subscription is activated by the webhook
// after a signature has been verified — so the only thing that can put a
// workspace on a plan is money actually arriving.

async function origin(): Promise<string> {
  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host") ?? "localhost:3000";
  const proto = list.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * Which workspace's gateway takes this payment.
 *
 * A tenant paying us must not be charged through their own Razorpay
 * account — the money would go to them. So it is the platform's gateway,
 * or, for a business that signed up through an agency, the agency's own:
 * the agency sets its clients' prices and is paid by them directly.
 */
async function gatewayFor(orgId: string) {
  return gatewayForOrg(createAdminClient(), orgId);
}

function missingCredentials(provider: string, brandId: string | null): string {
  return brandId
    ? "Online payment is not set up yet. Contact your provider to pay, and they will switch your plan on."
    : `The platform's ${provider} credentials are missing. Platform staff need to connect it under Integrations on the payments workspace.`;
}

/** The name on the payment page: the agency's, for an agency's client. */
async function sellerName(brandId: string | null): Promise<string> {
  if (!brandId) return "Neura Chat";
  const { data } = await createAdminClient().from("brands").select("name, name_accent").eq("id", brandId).maybeSingle();
  return data ? `${data.name}${data.name_accent ?? ""}` : "Neura Chat";
}

export interface QuotedPlan {
  planId: string;
  name: string;
  interval: BillingInterval;
  listCents: number;
  discountCents: number;
  totalCents: number;
  currency: string;
}

/**
 * What a plan would cost this workspace, with a coupon applied.
 *
 * Quoting and charging go through the same two functions, so the price on
 * the button is the price on the gateway. Two code paths for that is how
 * a customer ends up disputing a charge.
 */
export async function quotePlan(
  formData: FormData
): Promise<(ActionResult & { quote?: QuotedPlan })> {
  const ctx = await requireOrg();

  const planId = String(formData.get("plan_id") ?? "").trim();
  if (!planId) return { ok: false, error: "No plan selected." };

  const code = String(formData.get("coupon") ?? "").trim();

  const supabase = await createClient();
  const { data: plan } = await supabase
    .from("plans")
    .select("*")
    .eq("id", planId)
    .maybeSingle();

  // An agency's client buys from the agency's plans, everybody else from
  // the platform's. Without this a client could post another catalogue's
  // cheaper plan id and be charged that price.
  if (!plan || !plan.is_active || !planBelongs(plan, ctx.brandId)) {
    return { ok: false, error: "That plan is not available." };
  }

  let coupon = null;
  let note = "";
  if (code) {
    // Read with the service role: tenants deliberately cannot read the
    // coupons table at all, or any signed-in user could enumerate every
    // discount code in the system.
    const admin = createAdminClient();
    const { data: found } = await admin
      .from("coupons")
      .select("*")
      .eq("code", code.toUpperCase())
      .maybeSingle();

    // A code works only where it was made: an agency's code for its own
    // clients, the platform's for the platform's customers.
    const belongs = found && ((found as { brand_id?: string | null }).brand_id ?? null) === ctx.brandId;
    const verdict = checkCoupon(belongs ? found : null);
    if (!verdict.ok) return { ok: false, error: verdict.reason };
    coupon = verdict.coupon;
    note = ` Code ${coupon.code} applied.`;
  }

  const charge = chargeFor(plan.price_cents, coupon);

  return {
    ok: true,
    message: `Ready to pay.${note}`,
    quote: {
      planId: plan.id,
      name: plan.name,
      interval: plan.billing_interval as BillingInterval,
      currency: plan.currency,
      ...charge,
    },
  };
}

/**
 * Starts a purchase and returns the link to pay at.
 *
 * A free total skips the gateway and activates immediately: a 100% coupon
 * that still demands a payment link is a broken promise, and gateways
 * refuse a zero-amount link anyway.
 */
export async function startCheckout(
  formData: FormData
): Promise<ActionResult & { payUrl?: string }> {
  const ctx = await requireOrg();
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return { ok: false, error: "Only an owner or an admin can change the plan." };
  }

  const quoted = await quotePlan(formData);
  if (!quoted.ok || !quoted.quote) return quoted;
  const quote = quoted.quote;

  const code = String(formData.get("coupon") ?? "").trim();
  const admin = createAdminClient();

  let couponId: string | null = null;
  if (code) {
    const { data: found } = await admin
      .from("coupons")
      .select("id")
      .eq("code", code.toUpperCase())
      .maybeSingle();
    couponId = found?.id ?? null;
  }

  const { data: order, error: orderError } = await admin
    .from("orders")
    .insert({
      org_id: ctx.orgId,
      plan_id: quote.planId,
      coupon_id: couponId,
      kind: "subscription",
      description: `${quote.name} (${quote.interval})`,
      amount_cents: quote.totalCents,
      discount_cents: quote.discountCents,
      billing_interval: quote.interval,
      currency: quote.currency,
      status: "pending",
    })
    .select("id")
    .single();

  if (orderError || !order) {
    return { ok: false, error: orderError?.message ?? "Could not start the purchase." };
  }

  // Nothing to charge. Activated here rather than sent to a gateway that
  // would refuse a zero-amount link.
  if (quote.totalCents <= 0) {
    const { activateSubscription } = await import("@/lib/subscription-activate");
    const done = await activateSubscription(admin, order.id, {
      provider: "none",
      reference: checkoutReference(order.id),
    });
    if (!done.ok) return { ok: false, error: done.error };

    revalidatePath("/billing");
    revalidatePath("/", "layout");
    return { ok: true, message: `You are on ${quote.name}. Nothing to pay.` };
  }

  const gateway = await gatewayFor(ctx.orgId);
  if (!gateway.ok) return { ok: false, error: gateway.error };

  const stored = await loadIntegration(admin, gateway.orgId, gateway.provider);
  if (!stored) {
    return { ok: false, error: missingCredentials(gateway.provider, gateway.brandId) };
  }

  const link = await createPaymentLink(
    {
      provider: gateway.provider as never,
      credentials: stored.values,
      config: stored.config ?? {},
    },
    {
      amountCents: quote.totalCents,
      currency: quote.currency,
      description: `${await sellerName(ctx.brandId)} — ${quote.name} (${quote.interval})`,
      customerEmail: ctx.user.email ?? null,
      // The reference is what the webhook matches on, and it is prefixed
      // so a plan payment is distinguishable from an invoice or a store
      // order — all three arrive at the same endpoint.
      reference: checkoutReference(order.id),
      returnUrl: `${await origin()}/billing?paid=1`,
    }
  );

  if (!link.ok) {
    await admin.from("orders").update({ status: "failed" }).eq("id", order.id);
    return { ok: false, error: link.error };
  }

  await admin
    .from("orders")
    .update({
      provider: gateway.provider,
      provider_reference: link.id,
      payment_link_url: link.url,
    })
    .eq("id", order.id);

  revalidatePath("/billing");
  return { ok: true, message: "Opening the payment page…", payUrl: link.url };
}

/**
 * Stops the subscription renewing, without cutting anything off today.
 *
 * The period already paid for runs to its end. Revoking access the moment
 * somebody cancels is how a cancellation becomes a chargeback.
 */
export async function cancelSubscription(): Promise<ActionResult> {
  const ctx = await requireOrg();
  if (ctx.role !== "owner") {
    return { ok: false, error: "Only an owner can cancel the plan." };
  }

  const admin = createAdminClient();
  const { data: subscription } = await admin
    .from("subscriptions")
    .select("current_period_end")
    .eq("org_id", ctx.orgId)
    .maybeSingle();

  const { error } = await admin
    .from("subscriptions")
    .update({
      cancel_at_period_end: true,
      status: "cancelled",
      updated_at: new Date().toISOString(),
    })
    .eq("org_id", ctx.orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/billing");
  return {
    ok: true,
    message: subscription?.current_period_end
      ? `Cancelled. Everything keeps working until ${new Date(subscription.current_period_end).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`
      : "Cancelled.",
  };
}

export interface ModalCheckout {
  /** Razorpay's order id, handed to the checkout modal. */
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  /** Public half of the key pair. The secret never leaves the server. */
  keyId: string;
  /** Our own order row, so the verify call knows what was bought. */
  orderId: string;
  planName: string;
  customerEmail: string | null;
}

/**
 * Starts a purchase the customer pays for without leaving the page.
 *
 * The same order row, the same reference and the same webhook as the
 * payment link above — the only difference is where the card details are
 * typed. Standard Checkout keeps them here, which on a checkout somebody
 * reached from a pricing page is worth a great deal.
 *
 * Nothing is granted here. The row is written pending and stays pending
 * until a signature has been checked, so the only thing that can put a
 * workspace on a plan is money actually arriving.
 */
export async function startModalCheckout(
  formData: FormData
  // payUrl too, because this hands off to the hosted link when the total
  // is zero or the gateway is not Razorpay, and the caller has to follow it.
): Promise<ActionResult & { checkout?: ModalCheckout; payUrl?: string }> {
  const ctx = await requireOrg();
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return { ok: false, error: "Only an owner or an admin can change the plan." };
  }

  const quoted = await quotePlan(formData);
  if (!quoted.ok || !quoted.quote) return quoted;
  const quote = quoted.quote;

  // A free total has nothing for a gateway to do, and Razorpay refuses a
  // zero-amount order outright. The link path already handles this, and
  // sending somebody to a modal that cannot open is worse than a redirect.
  if (quote.totalCents <= 0) {
    return startCheckout(formData);
  }

  const amount = checkAmount(quote.totalCents);
  if (!amount.ok) return { ok: false, error: amount.error };

  const gateway = await gatewayFor(ctx.orgId);
  if (!gateway.ok) return { ok: false, error: gateway.error };

  // Standard Checkout is Razorpay's. The other gateways have their own
  // modals with different contracts, and pretending otherwise would mean
  // opening a Razorpay modal against Cashfree credentials.
  if (gateway.provider !== "razorpay") {
    return startCheckout(formData);
  }

  const admin = createAdminClient();

  const code = String(formData.get("coupon") ?? "").trim();
  let couponId: string | null = null;
  if (code) {
    const { data: found } = await admin
      .from("coupons")
      .select("id")
      .eq("code", code.toUpperCase())
      .maybeSingle();
    couponId = found?.id ?? null;
  }

  const { data: order, error: orderError } = await admin
    .from("orders")
    .insert({
      org_id: ctx.orgId,
      plan_id: quote.planId,
      coupon_id: couponId,
      kind: "subscription",
      description: `${quote.name} (${quote.interval})`,
      amount_cents: quote.totalCents,
      discount_cents: quote.discountCents,
      billing_interval: quote.interval,
      currency: quote.currency,
      status: "pending",
    })
    .select("id")
    .single();

  if (orderError || !order) {
    return { ok: false, error: orderError?.message ?? "Could not start the purchase." };
  }

  const stored = await loadIntegration(admin, gateway.orgId, gateway.provider);
  if (!stored) {
    return { ok: false, error: missingCredentials(gateway.provider, gateway.brandId) };
  }

  const created = await createRazorpayOrder(
    {
      provider: "razorpay",
      credentials: stored.values,
      config: stored.config ?? {},
    },
    {
      amountPaise: amount.paise,
      currency: quote.currency,
      receipt: checkoutReference(order.id),
      // Echoed back on the webhook, so a notification can be tied to a row
      // even if the receipt is ever truncated.
      notes: { order_id: order.id, org_id: ctx.orgId },
    }
  );

  if (!created.ok) {
    await admin.from("orders").update({ status: "failed" }).eq("id", order.id);
    return { ok: false, error: created.error };
  }

  await admin
    .from("orders")
    .update({ provider: "razorpay", provider_reference: created.id })
    .eq("id", order.id);

  return {
    ok: true,
    message: "Opening the payment window.",
    checkout: {
      razorpayOrderId: created.id,
      amountPaise: created.amountPaise,
      currency: created.currency,
      keyId: created.keyId,
      orderId: order.id,
      planName: quote.name,
      customerEmail: ctx.user.email ?? null,
    },
  };
}
