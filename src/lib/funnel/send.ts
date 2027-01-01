import "server-only";

// Sends one funnel message to one lead through the ordinary inbox helpers,
// so every message shows in the platform workspace's conversation with
// them and a person can pick the thread up at any point.

import type { createAdminClient } from "@/lib/supabase/admin";
import { describeMetaError, MetaApiError, sendTemplateMessage } from "@/lib/meta-whatsapp";
import { loadOrgConnection, sendAndLogText, type OrgConnection } from "@/lib/whatsapp-send";
import { recordOutboundTemplate } from "@/lib/outbound-log";
import { TEMPLATE_LANGUAGE } from "./config";
import { funnelEnv } from "./env";
import type { OutboundMessage } from "./messages";
import { decideSend } from "./send-gate";
import type { FunnelLeadRow } from "./types";

type Admin = ReturnType<typeof createAdminClient>;

export type SendResult =
  | { status: "sent"; waMessageId: string | null; usedTemplate: boolean }
  | { status: "skipped"; reason: "no_consent" | "stopped" | "no_window" }
  | { status: "failed"; error: string };

/** What the gate needs that lives outside funnel_leads. */
export interface LeadChannel {
  connection: OrgConnection;
  conversationId: string | null;
  lastInboundAt: string | null;
  optedOut: boolean;
}

export async function loadLeadChannel(
  supabase: Admin,
  lead: Pick<FunnelLeadRow, "org_id" | "contact_id">
): Promise<LeadChannel | null> {
  const connectionId = funnelEnv.connectionId();
  if (!connectionId) return null;

  const connection = await loadOrgConnection(supabase, lead.org_id, { connectionId });
  if (!connection) {
    console.error(`[funnel/send] connection ${connectionId} is missing or inactive`);
    return null;
  }

  const [{ data: contact }, { data: conversations }] = await Promise.all([
    supabase.from("contacts").select("opted_out").eq("id", lead.contact_id).maybeSingle(),
    supabase
      .from("conversations")
      .select("id, last_inbound_at, connection_id")
      .eq("org_id", lead.org_id)
      .eq("contact_id", lead.contact_id)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(5),
  ]);

  // The thread on the sales number, else any thread with this contact.
  const rows = conversations ?? [];
  const thread = rows.find((row) => row.connection_id === connection.id) ?? rows[0] ?? null;

  return {
    connection,
    conversationId: thread?.id ?? null,
    lastInboundAt: thread?.last_inbound_at ?? null,
    // Unknown is treated as opted out: sending to someone who said STOP is
    // the one mistake this funnel must not make.
    optedOut: contact ? contact.opted_out : true,
  };
}

export interface SendOptions {
  /** Approved template to use when the 24 h window is closed. */
  templateFallback?: OutboundMessage | null;
  channel?: LeadChannel | null;
  now?: Date;
}

export async function sendToLead(
  supabase: Admin,
  lead: FunnelLeadRow,
  message: OutboundMessage,
  options: SendOptions = {}
): Promise<SendResult> {
  const channel = options.channel ?? (await loadLeadChannel(supabase, lead));
  if (!channel) return { status: "failed", error: "The funnel's WhatsApp number is not set up" };

  const decision = decideSend(
    {
      optInAt: lead.opt_in_at,
      optedOut: channel.optedOut,
      lastInboundAt: channel.lastInboundAt,
      freeWindowUntil: lead.free_window_until,
    },
    message,
    options.templateFallback ?? null,
    options.now ?? new Date()
  );

  if (!decision.send) {
    console.warn(`[funnel/send] not sent to lead ${lead.id}: ${decision.reason}`);
    return { status: "skipped", reason: decision.reason };
  }

  const toSend = decision.message;

  if (toSend.kind === "template") {
    try {
      const result = await sendTemplateMessage(
        channel.connection.phoneNumberId,
        lead.wa_phone,
        toSend.name,
        TEMPLATE_LANGUAGE,
        toSend.components,
        channel.connection.accessToken,
        { category: "MARKETING" }
      );
      const waMessageId = result.messages[0]?.id ?? null;
      await recordOutboundTemplate(supabase, {
        orgId: lead.org_id,
        connectionId: channel.connection.id,
        waId: lead.wa_phone,
        contactName: lead.business_name,
        templateName: toSend.name,
        language: TEMPLATE_LANGUAGE,
        body: toSend.summary,
        source: "Sales funnel",
        waMessageId,
        category: "MARKETING",
      });
      return { status: "sent", waMessageId, usedTemplate: true };
    } catch (error) {
      const reason =
        error instanceof MetaApiError
          ? describeMetaError(error.status, error.body)
          : error instanceof Error
            ? error.message
            : "Unknown failure";
      console.error(`[funnel/send] template ${toSend.name} failed for lead ${lead.id}: ${reason}`);
      return { status: "failed", error: reason };
    }
  }

  if (!channel.conversationId) {
    // Free-form needs an open window, and an open window means they wrote
    // to us, which means there is a thread. Not having one is a bug.
    return { status: "failed", error: "No conversation to send in" };
  }

  const outcome = await sendAndLogText({
    supabase,
    connection: channel.connection,
    conversationId: channel.conversationId,
    toWaId: lead.wa_phone,
    body: toSend.kind === "text" ? toSend.body : toSend.message.body,
    buttons: toSend.kind === "buttons" ? toSend.message.buttons : undefined,
    buttonExtras:
      toSend.kind === "buttons"
        ? { header: toSend.message.header, footer: toSend.message.footer }
        : undefined,
    // decideSend has just checked the window against the same timestamp.
    skipWindowCheck: true,
  });

  return outcome.ok
    ? { status: "sent", waMessageId: outcome.waMessageId, usedTemplate: false }
    : { status: "failed", error: outcome.error };
}
