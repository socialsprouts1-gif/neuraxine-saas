import "server-only";

// Runs the funnel. The WhatsApp webhook has already stored the contact, the
// conversation and the message, and has already handled STOP/START, before
// anything here runs. This file turns what arrived into a state-machine
// event, applies the transition, and carries out its actions.

import type { createAdminClient } from "@/lib/supabase/admin";
import { BUTTONS } from "./config";
import { funnelEnv } from "./env";
import { ensureReport, generateReport } from "./assets";
import {
  buildAskBusiness,
  buildMessage,
  buildPaymentLinkMessage,
  buildPaymentRetryTemplate,
  buildReportReadyTemplate,
  buttonIdFromReply,
  type OutboundMessage,
} from "./messages";
import { hasBusinessHint, parsePrefill } from "./prefill";
import { resolveBusiness, type BusinessData } from "./places";
import {
  checkoutState,
  claimUrl,
  createTrialCheckout,
  hasLiveCheckout,
  payUrl,
} from "./payment";
import { loadLeadChannel, sendToLead } from "./send";
import {
  transition,
  type FunnelAction,
  type FunnelEvent,
  type MessageKey,
  type PaymentLinkReason,
} from "./stages";
import type { FunnelLeadRow } from "./types";
import { ctwaFreeWindowUntil } from "./window";

type Admin = ReturnType<typeof createAdminClient>;

/** Whether a webhook delivery on this number belongs to the funnel. */
export function isFunnelConnection(connectionId: string | null | undefined): boolean {
  const funnel = funnelEnv.connectionId();
  return Boolean(funnel && connectionId && funnel === connectionId);
}

/** The workspace that owns the sales number, or null when the funnel is off. */
export async function funnelOrgId(supabase: Admin): Promise<string | null> {
  const connectionId = funnelEnv.connectionId();
  if (!connectionId) return null;
  const { data } = await supabase
    .from("waba_connections")
    .select("org_id")
    .eq("id", connectionId)
    .maybeSingle();
  return data?.org_id ?? null;
}

const INBOUND_CONSENT =
  "Lead sent the first message to the NeuraChat sales number on WhatsApp.";

// ─── inbound ─────────────────────────────────────────────────────────────

export interface FunnelInbound {
  orgId: string;
  contactId: string;
  conversationId: string;
  waId: string;
  messageType: string;
  /** The words: a text body, or a tapped button's label. */
  text: string;
  /** A tapped button's id or template payload. */
  buttonId: string | null;
  /** Present on the first message from a Click-to-WhatsApp ad. */
  referral: Record<string, unknown> | null;
  receivedAt: string;
}

export async function handleFunnelInbound(supabase: Admin, input: FunnelInbound): Promise<void> {
  const lead = await findOrCreateLead(supabase, input);
  if (!lead) return;

  const optedOut = await isOptedOut(supabase, lead.contact_id);
  if (optedOut || lead.stage === "stopped") return;

  const buttonId =
    input.messageType === "interactive" || input.messageType === "button"
      ? buttonIdFromReply(input.buttonId, input.text || null)
      : null;

  if (needsBusinessLookup(lead) && !buttonId) {
    await runBusinessLookup(supabase, lead, input.text || null);
    return;
  }

  const event: FunnelEvent = buttonId ? { type: "button", id: buttonId } : { type: "text" };
  await applyEvent(supabase, lead, event);
}

/** STOP / START, after the inbox has recorded it on the contact and confirmed. */
export async function handleFunnelOptIntent(
  supabase: Admin,
  input: { orgId: string; contactId: string; intent: "stop" | "start" }
): Promise<void> {
  const { data: lead } = await supabase
    .from("funnel_leads")
    .select("*")
    .eq("org_id", input.orgId)
    .eq("contact_id", input.contactId)
    .maybeSingle();
  if (!lead) return;
  await applyEvent(supabase, lead, { type: input.intent });
}

function needsBusinessLookup(lead: FunnelLeadRow): boolean {
  return lead.awaiting === "business" || (!lead.place_id && lead.stage === "new");
}

async function isOptedOut(supabase: Admin, contactId: string): Promise<boolean> {
  const { data } = await supabase.from("contacts").select("opted_out").eq("id", contactId).maybeSingle();
  return data ? data.opted_out : true;
}

async function findOrCreateLead(supabase: Admin, input: FunnelInbound): Promise<FunnelLeadRow | null> {
  const now = new Date();
  const isCtwa = Boolean(input.referral);

  const { data: existing } = await supabase
    .from("funnel_leads")
    .select("*")
    .eq("org_id", input.orgId)
    .eq("contact_id", input.contactId)
    .maybeSingle();

  if (existing) {
    const patch: Partial<FunnelLeadRow> = {};
    // Writing to us is consent to this conversation.
    if (!existing.opt_in_at) {
      patch.opt_in_at = input.receivedAt;
      patch.opt_in_source = "inbound";
      patch.opt_in_text = INBOUND_CONSENT;
    }
    if (isCtwa && !existing.ctwa_referral) {
      patch.ctwa_referral = input.referral;
      patch.free_window_until = ctwaFreeWindowUntil(now).toISOString();
    }
    if (Object.keys(patch).length) {
      await supabase.from("funnel_leads").update(patch).eq("id", existing.id);
    }
    return { ...existing, ...patch };
  }

  const parsed = parsePrefill(input.text);
  const { data: created, error } = await supabase
    .from("funnel_leads")
    .upsert(
      {
        org_id: input.orgId,
        contact_id: input.contactId,
        wa_phone: input.waId,
        entry_point: isCtwa ? "ctwa" : (parsed.entryPoint ?? "direct"),
        ref_code: parsed.refCode,
        ctwa_referral: isCtwa ? input.referral : null,
        // We reply in this same request, so the 72 h free window starts now.
        free_window_until: isCtwa ? ctwaFreeWindowUntil(now).toISOString() : null,
        opt_in_at: input.receivedAt,
        opt_in_source: "inbound",
        opt_in_text: INBOUND_CONSENT,
      },
      { onConflict: "org_id,contact_id", ignoreDuplicates: true }
    )
    .select("*")
    .maybeSingle();

  if (error) {
    console.error("[funnel/engine] failed to create lead", error);
    return null;
  }
  if (created) return created;

  // Lost a race with a concurrent delivery: read the winner's row.
  const { data } = await supabase
    .from("funnel_leads")
    .select("*")
    .eq("org_id", input.orgId)
    .eq("contact_id", input.contactId)
    .maybeSingle();
  return data;
}

async function runBusinessLookup(supabase: Admin, lead: FunnelLeadRow, text: string | null) {
  const parsed = parsePrefill(text);
  const hadHint = hasBusinessHint(parsed);
  const attempts = lead.lookup_attempts + 1;

  let business: BusinessData | null = null;
  if (hadHint) {
    try {
      business = await resolveBusiness({ mapsUrl: parsed.mapsUrl, query: parsed.query });
    } catch (err) {
      console.error(`[funnel/engine] Places lookup failed for lead ${lead.id}`, err);
    }
  }

  if (business) {
    await saveBusiness(supabase, lead, business);
    await applyEvent(supabase, lead, { type: "business_resolved" });
    return;
  }

  await supabase
    .from("funnel_leads")
    .update({ awaiting: "business", lookup_attempts: attempts })
    .eq("id", lead.id);
  Object.assign(lead, { awaiting: "business", lookup_attempts: attempts });
  await applyEvent(supabase, lead, { type: "business_unresolved", attempts, hadHint });
}

export async function saveBusiness(supabase: Admin, lead: FunnelLeadRow, b: BusinessData) {
  const patch = {
    place_id: b.placeId,
    business_name: b.name,
    category: b.category,
    segment: b.segment,
    city: b.city,
    address: b.address,
    rating: b.rating,
    review_count: b.reviewCount,
    hours: b.hours as FunnelLeadRow["hours"],
    website: b.website,
    awaiting: null,
  };
  await supabase.from("funnel_leads").update(patch).eq("id", lead.id);
  Object.assign(lead, patch);
}

// ─── events → actions ────────────────────────────────────────────────────

export async function applyEvent(
  supabase: Admin,
  lead: FunnelLeadRow,
  event: FunnelEvent,
  retried = false
): Promise<void> {
  const stopped = await isOptedOut(supabase, lead.contact_id);
  const t = transition({ stage: lead.stage, stopped }, event);

  if (t.stage && t.stage !== lead.stage) {
    // Compare-and-set on the stage we read: if a concurrent event (the
    // Razorpay webhook and an "I have paid" tap) moved it first, reload and
    // re-decide instead of running the same actions twice.
    const { data: updated } = await supabase
      .from("funnel_leads")
      .update({ stage: t.stage })
      .eq("id", lead.id)
      .eq("stage", lead.stage)
      .select("id");
    if (!updated?.length) {
      if (retried) return;
      const { data: fresh } = await supabase.from("funnel_leads").select("*").eq("id", lead.id).maybeSingle();
      if (!fresh) return;
      Object.assign(lead, fresh);
      return applyEvent(supabase, lead, event, true);
    }
    lead.stage = t.stage;
  }

  for (const action of t.actions) {
    try {
      await runAction(supabase, lead, action);
    } catch (err) {
      console.error(`[funnel/engine] action ${action.type} failed for lead ${lead.id}`, err);
    }
  }
}

async function runAction(supabase: Admin, lead: FunnelLeadRow, action: FunnelAction) {
  switch (action.type) {
    case "cancel_followups":
      await supabase
        .from("funnel_followups")
        .update({ cancelled: true })
        .eq("lead_id", lead.id)
        .is("sent_at", null)
        .eq("cancelled", false);
      return;

    case "mark_stopped":
      // The opt-out itself lives on the contact; this only parks the lead.
      await supabase.from("funnel_leads").update({ stage: "stopped" }).eq("id", lead.id);
      lead.stage = "stopped";
      return;

    case "send":
      await sendStep(supabase, lead, action.message);
      return;

    case "ask_business":
      await sendToLead(supabase, lead, buildAskBusiness(lead, action.notFound));
      return;

    case "generate_report":
      await generateReport(supabase, lead);
      return;

    case "send_payment_link":
      await sendPaymentLink(supabase, lead, action.reason);
      return;

    case "check_payment":
      await checkPayment(supabase, lead);
      return;

    case "alert_sales":
      await alertSales(supabase, lead, action.reason);
      return;
  }
}

async function sendStep(supabase: Admin, lead: FunnelLeadRow, key: MessageKey) {
  let message: OutboundMessage;
  let templateFallback: OutboundMessage | null = null;

  switch (key) {
    case "M1":
      message = buildMessage("M1", lead);
      templateFallback = buildReportReadyTemplate(lead);
      break;
    case "M2":
      message = buildMessage("M2", lead, { reportImageUrl: await ensureReport(supabase, lead) });
      break;
    case "M4A":
    case "M4B":
      // Demo bot and video arrive in Phase 3; FEATURES keeps their buttons hidden until then.
      console.warn(`[funnel/engine] ${key} requested but not built yet (Phase 3)`);
      message = buildMessage("M5", lead);
      break;
    case "M7": {
      const claim = lead.checkout_id ? await checkoutState(supabase, lead.checkout_id) : null;
      if (claim?.state !== "paid") {
        console.error(`[funnel/engine] M7 for lead ${lead.id} but its checkout is not paid`);
        return;
      }
      message = buildMessage("M7", lead, { claimUrl: claimUrl(claim.claimToken) });
      break;
    }
    default:
      message = buildMessage(key, lead);
  }

  const result = await sendToLead(supabase, lead, message, { templateFallback });
  if (result.status !== "sent") {
    console.warn(`[funnel/engine] ${key} not sent to lead ${lead.id}: ${JSON.stringify(result)}`);
  }
}

// ─── payments ────────────────────────────────────────────────────────────

async function sendPaymentLink(supabase: Admin, lead: FunnelLeadRow, reason: PaymentLinkReason) {
  // One open link per lead: re-send it rather than minting another, so a
  // payment on an older link can never land on a checkout no lead points at.
  // A Razorpay link stays payable after a failed attempt.
  if (!hasLiveCheckout(lead)) {
    try {
      await createTrialCheckout(supabase, lead);
    } catch (err) {
      console.error(`[funnel/engine] trial link failed for lead ${lead.id}`, err);
      await applyEvent(supabase, lead, { type: "button", id: BUTTONS.helpPayment });
      return;
    }
  }

  const checkoutId = lead.checkout_id!;
  await sendToLead(supabase, lead, buildPaymentLinkMessage(lead, payUrl(checkoutId), reason), {
    templateFallback: reason === "failed" ? buildPaymentRetryTemplate(lead, checkoutId) : null,
  });
}

/** "I have paid": ask Razorpay, never trust the button. */
async function checkPayment(supabase: Admin, lead: FunnelLeadRow) {
  if (!lead.checkout_id) {
    await applyEvent(supabase, lead, { type: "payment_not_received" });
    return;
  }
  const state = await checkoutState(supabase, lead.checkout_id);
  if (state.state === "unknown") {
    console.error(`[funnel/engine] could not check payment for lead ${lead.id}: ${state.error}`);
    await applyEvent(supabase, lead, { type: "button", id: BUTTONS.helpPayment });
    return;
  }
  await applyEvent(
    supabase,
    lead,
    state.state === "paid" ? { type: "payment_captured" } : { type: "payment_not_received" }
  );
}

/** A trial checkout was paid (webhook, return page or API check). */
export async function handleCheckoutPaid(supabase: Admin, checkoutId: string): Promise<void> {
  const { data: lead } = await supabase
    .from("funnel_leads")
    .select("*")
    .eq("checkout_id", checkoutId)
    .maybeSingle();
  if (!lead) {
    console.warn(`[funnel/engine] paid checkout ${checkoutId} is not on any lead`);
    return;
  }
  await applyEvent(supabase, lead, { type: "payment_captured" });
}

/** A payment attempt on a trial link failed. One M8 per link, only while it is the open offer. */
export async function handleCheckoutFailed(supabase: Admin, checkoutId: string): Promise<void> {
  const { data: claimed } = await supabase
    .from("funnel_leads")
    .update({ failure_notified_at: new Date().toISOString() })
    .eq("checkout_id", checkoutId)
    .eq("stage", "link_sent")
    .is("failure_notified_at", null)
    .select("*");
  const lead = claimed?.[0];
  if (!lead) return;
  await applyEvent(supabase, lead, { type: "payment_failed" });
}

// ─── handoff ─────────────────────────────────────────────────────────────

/**
 * Puts the chat in front of a person: the thread goes to the top of the
 * platform inbox as high priority. Phase 2 adds a WhatsApp alert to the rep.
 */
async function alertSales(supabase: Admin, lead: FunnelLeadRow, reason: string) {
  const channel = await loadLeadChannel(supabase, lead);
  if (channel?.conversationId) {
    await supabase
      .from("conversations")
      .update({ priority: "high", status: "open" })
      .eq("id", channel.conversationId);
  }
  console.info(
    `[funnel/sales-alert] ${JSON.stringify({
      leadId: lead.id,
      reason,
      stage: lead.stage,
      business: lead.business_name,
      conversationId: channel?.conversationId ?? null,
    })}`
  );
}
