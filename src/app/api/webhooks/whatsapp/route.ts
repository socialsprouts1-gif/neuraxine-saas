import { createHmac, timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { notifyInboundMessage, runInboundMessage } from "@/lib/message-runner";
import { dispatchWebhookEvent } from "@/lib/outgoing-webhooks";
import { syncContact } from "@/lib/crm-sync";
import {
  loadPaymentSettings,
  recordInboundCart,
  updateOrderStatus,
} from "@/lib/commerce";
import { fillTemplate } from "@/lib/booking-dialogue";
import { formatAmount } from "@/lib/orders";
import { optOutConfirmation, readOptIntent } from "@/lib/opt-out";
import { extractInboundText } from "@/lib/reply-matcher";
import {
  readTemplateDecision,
  type TemplateStatusEvent,
} from "@/lib/template-status";
import { loadOrgConnection, sendAndLogText } from "@/lib/whatsapp-send";
import { readFlowReply } from "@/lib/flow-reply";
import { inboundWhatsAppFlows, paymentFlows } from "@/lib/workflows/hooks";
import { resumeParkedFlows } from "@/lib/flow-resume";
import { handleFunnelInbound, handleFunnelOptIntent, isFunnelConnection } from "@/lib/funnel/engine";
import { applyInboundToDrips } from "@/lib/drip-engine";
import { digitsOf, readAccountNotice } from "@/lib/number-problems";
import { alertOwner } from "@/lib/number-watch";
import { receiptError } from "@/lib/campaign-retry";
import { retryLater } from "@/lib/campaign-dispatch";
import { failureKindFor } from "@/lib/delivery-outcome";
import { refundUndelivered } from "@/lib/wallet-charge";
import { isTeamAssistantEcho, routeTeamMessage } from "@/lib/team-assistant-server";

// --- Meta webhook payload shapes (loose — only the fields we read) -------

interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id: string;
    changes?: Array<{
      field: string;
      /** `messages` fields carry this shape; other fields carry their own. */
      value: MetaWebhookValue;
    }>;
  }>;
}

interface MetaWebhookValue {
  messaging_product?: "whatsapp";
  metadata?: { display_phone_number?: string; phone_number_id?: string };
  contacts?: Array<{ wa_id: string; profile?: { name?: string } }>;
  messages?: MetaInboundMessage[];
  statuses?: MetaStatusUpdate[];
}

interface MetaInboundMessage {
  id: string;
  from: string;
  timestamp: string;
  type: string;
  [key: string]: unknown;
}

interface MetaStatusUpdate {
  id: string;
  status: string;
  timestamp: string;
  recipient_id: string;
  /** Why, on a failed status. */
  errors?: {
    code?: number;
    title?: string;
    message?: string;
    error_data?: { details?: string };
  }[];
}

const VALID_MESSAGE_STATUSES = new Set(["sent", "delivered", "read", "failed"]);

// --- GET: Meta's webhook verification handshake ---------------------------
// https://developers.facebook.com/docs/graph-api/webhooks/getting-started#verification-requests

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");

  if (mode !== "subscribe" || !token || !challenge) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  // No database to check the verify token against — fail closed, but
  // distinguish "not set up" from "wrong token" for whoever is debugging.
  if (!isSupabaseConfigured()) {
    return new NextResponse("Webhook not configured", { status: 503 });
  }

  const supabase = createAdminClient();
  const { data: connection } = await supabase
    .from("waba_connections")
    .select("id")
    .eq("webhook_verify_token", token)
    .maybeSingle();

  if (!connection) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  return new NextResponse(challenge, { status: 200 });
}

// --- POST: inbound messages + status updates ------------------------------

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signatureHeader = request.headers.get("x-hub-signature-256");

  if (!isValidSignature(rawBody, signatureHeader)) {
    // Logged before rejecting: a burst of rejected deliveries is exactly the
    // signal worth seeing in the admin log viewer.
    after(() => logDelivery({ signatureValid: false, error: "Invalid X-Hub-Signature-256" }));
    return new NextResponse("Invalid signature", { status: 401 });
  }

  let payload: MetaWebhookPayload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new NextResponse("Invalid JSON", { status: 400 });
  }

  // One app can subscribe several object types to the same callback URL —
  // the Meta dashboard's Webhooks page makes it easy to switch the object
  // picker to User and turn on a dozen profile fields by mistake. Those
  // deliveries are signature-valid but have nothing to do with WhatsApp,
  // so they are answered here without opening a service-role client.
  if (payload.object && payload.object !== "whatsapp_business_account") {
    return new NextResponse("EVENT_RECEIVED", { status: 200 });
  }

  // Meta expects a fast 200 and will retry (with backoff, then eventually
  // give up) if the callback is slow or errors — so ack immediately and do
  // the DB writes after the response is flushed.
  after(() => processWebhookPayload(payload).catch((error) => {
    console.error("Error processing WhatsApp webhook payload", error);
  }));

  return new NextResponse("EVENT_RECEIVED", { status: 200 });
}

function isValidSignature(rawBody: string, signatureHeader: string | null): boolean {
  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret || !signatureHeader) return false;

  const [scheme, signatureHex] = signatureHeader.split("=");
  if (scheme !== "sha256" || !signatureHex) return false;

  const expectedHex = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");

  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(signatureHex, "hex");
  if (expected.length !== actual.length) return false;

  return timingSafeEqual(expected, actual);
}

// Records one delivery for the admin webhook log. Never throws: a logging
// failure must not take down webhook processing.
async function logDelivery(entry: {
  orgId?: string | null;
  phoneNumberId?: string | null;
  eventType?: string | null;
  signatureValid: boolean;
  payload?: unknown;
  error?: string | null;
}) {
  if (!isSupabaseConfigured()) return;
  try {
    await createAdminClient()
      .from("webhook_logs")
      .insert({
        org_id: entry.orgId ?? null,
        phone_number_id: entry.phoneNumberId ?? null,
        event_type: entry.eventType ?? null,
        signature_valid: entry.signatureValid,
        payload: entry.payload ?? null,
        error: entry.error ?? null,
      });
  } catch (error) {
    console.error("Failed to write webhook log", error);
  }
}

async function processWebhookPayload(payload: MetaWebhookPayload) {
  const supabase = createAdminClient();

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      // Template decisions are not about a phone number and carry no
      // metadata block — they are keyed by the WhatsApp Business Account
      // in entry.id. Routed before processChangeValue for that reason: it
      // opens with a phone_number_id lookup, so every template event used
      // to be logged as a stray test payload and dropped, which is why
      // approval was invisible until somebody pressed Sync.
      if (change.field === "message_template_status_update") {
        await handleTemplateStatus(supabase, entry.id, change.value as TemplateStatusEvent);
        continue;
      }
      if (change.field !== "messages") {
        await handleAccountNotice(supabase, entry.id, change.field, change.value);
        continue;
      }
      await processChangeValue(supabase, change.value);
    }
  }
}

/**
 * Records Meta's decision about a template.
 *
 * Matched on Meta's own id first. The name-and-language fallback exists
 * for templates created before this app stored an id, and for ones made in
 * WhatsApp Manager and pulled in by Sync — both are rows this event is
 * the only news about.
 */
async function handleTemplateStatus(
  supabase: ReturnType<typeof createAdminClient>,
  wabaId: string,
  value: TemplateStatusEvent
): Promise<void> {
  const decision = readTemplateDecision(value);

  // Logged either way. An event this app does not recognise is exactly
  // the thing someone will need to see the shape of later.
  await logDelivery({
    eventType: "message_template_status_update",
    signatureValid: true,
    payload: { wabaId, ...value },
    error: decision ? null : `Unrecognised template event "${value.event ?? ""}"`,
  });

  if (!decision) return;

  let query = supabase
    .from("message_templates")
    .update({
      status: decision.status,
      rejected_reason: decision.reason,
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("waba_id", wabaId);

  if (decision.templateId) {
    query = query.eq("waba_template_id", decision.templateId);
  } else if (decision.name && decision.language) {
    query = query.eq("name", decision.name).eq("language", decision.language);
  } else {
    // Nothing to match on. Updating the whole account's templates on a
    // half-formed event would be far worse than ignoring it.
    return;
  }

  const { error } = await query;
  if (error) console.error("Could not apply a template decision from Meta", error);
}

const QUIET_FIELDS = new Set([
  "smb_message_echoes",
  "message_echoes",
  "history",
  "smb_app_state_sync",
  "calls",
]);

/**
 * Meta's notices about an account rather than a message: access removed,
 * account deleted or disabled, a policy strike, a quality flag.
 *
 * Always logged — they are the only first-hand record of why a number
 * stopped working, and they used to be dropped unread, which left a
 * disconnect to be guessed at weeks later. The ones that cut customers
 * off are written onto the number's card and emailed to the owner the
 * moment Meta sends them, instead of waiting for the morning check.
 */
async function handleAccountNotice(
  supabase: ReturnType<typeof createAdminClient>,
  wabaId: string,
  field: string,
  value: unknown
): Promise<void> {
  // Copies of the business's own chats and history syncs arrive on these
  // fields in volume and say nothing about the account. Not stored.
  if (QUIET_FIELDS.has(field)) return;

  const notice = readAccountNotice(field, value);

  const { data: rows } = await supabase
    .from("waba_connections")
    .select("id, org_id, display_phone_number")
    .eq("waba_id", wabaId);

  // A notice that names a number touches only that number; one about the
  // whole account touches every number on it.
  const named = notice.phoneDigits
    ? (rows ?? []).filter((row) => digitsOf(row.display_phone_number) === notice.phoneDigits)
    : [];
  const targets = named.length > 0 ? named : (rows ?? []);

  await logDelivery({
    orgId: targets[0]?.org_id ?? null,
    eventType: field,
    signatureValid: true,
    payload: { wabaId, field, value },
    error: notice.problem?.message ?? null,
  });

  if (!notice.problem || targets.length === 0) return;

  const now = new Date().toISOString();
  for (const row of targets) {
    await supabase
      .from("waba_connections")
      .update({ last_error: notice.problem.message, last_error_at: now })
      .eq("id", row.id);
    await alertOwner(
      supabase,
      { id: row.id, orgId: row.org_id, display: row.display_phone_number },
      notice.problem
    );
  }
}

async function processChangeValue(
  supabase: ReturnType<typeof createAdminClient>,
  value: MetaWebhookValue
) {
  const phoneNumberId = value.metadata?.phone_number_id;

  // Meta's "Test" button on the Webhooks page sends a sample payload whose
  // metadata may carry no real phone_number_id. Returning silently made
  // that indistinguishable from no delivery at all — which is exactly the
  // question the log exists to answer. Record it, then stop.
  if (!phoneNumberId) {
    await logDelivery({
      eventType: "unknown",
      signatureValid: true,
      payload: value,
      error: "Delivery carried no metadata.phone_number_id — likely a test payload from the Meta dashboard.",
    });
    return;
  }

  const findConnection = () =>
    supabase
      .from("waba_connections")
      .select("org_id, id")
      .eq("phone_number_id", phoneNumberId)
      .maybeSingle();
  let { data: connection, error: connectionError } = await findConnection();
  // "JWT issued at future": this server's clock ran a moment behind the
  // database's, and the database refused a key it thinks is not valid yet.
  // A second later it is, so one retry saves the message instead of
  // dropping it as if the number were not connected.
  if (connectionError?.code === "PGRST303") {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    ({ data: connection, error: connectionError } = await findConnection());
  }

  const eventType = value.messages?.length
    ? "messages"
    : value.statuses?.length
      ? "statuses"
      : "unknown";

  if (connectionError || !connection) {
    await logDelivery({
      phoneNumberId,
      eventType,
      signatureValid: true,
      payload: value,
      error: `No waba_connections row for phone_number_id ${phoneNumberId}`,
    });
    console.error(`No waba_connection found for phone_number_id ${phoneNumberId}`, connectionError);
    return;
  }

  await logDelivery({
    orgId: connection.org_id,
    phoneNumberId,
    eventType,
    signatureValid: true,
    payload: value,
  });

  if (value.messages?.length) {
    await handleInboundMessages(supabase, connection.org_id, connection.id, value);
  }
  if (value.statuses?.length) {
    await handleStatusUpdates(supabase, value.statuses);
    // A payment made inside WhatsApp arrives attached to a status, not as a
    // message. Handled after the ordinary status update, which is about the
    // message's delivery rather than the money.
    await handleWhatsAppPayments(supabase, connection.org_id, value.statuses);
  }
}

/** A payment update as Meta attaches it to a message status. */
interface MetaPaymentUpdate {
  reference_id?: string;
  transaction?: {
    id?: string;
    status?: string;
    type?: string;
  };
  status?: string;
}

/**
 * Marks an order paid when the customer paid inside WhatsApp.
 *
 * Meta's own guidance is not to trust the status in the webhook on its own
 * and to confirm against the payment lookup API — which is behind the same
 * alpha-stage payments programme as the rest of this flow. Until this app
 * has access to it, the compromise is deliberate and narrow: only a
 * `captured`/`success` transaction on an order we are actually awaiting
 * payment for moves anything, and the transaction id is stored so a
 * reconciliation later has something to check against.
 */
async function handleWhatsAppPayments(
  supabase: ReturnType<typeof createAdminClient>,
  orgId: string,
  statuses: MetaStatusUpdate[]
): Promise<void> {
  for (const status of statuses) {
    const payment = (status as unknown as { payment?: MetaPaymentUpdate }).payment;
    const reference = payment?.reference_id;
    if (!payment || !reference) continue;

    const state = (payment.transaction?.status ?? payment.status ?? "").toLowerCase();
    const settled = state === "captured" || state === "success" || state === "completed";

    try {
      const { data: order } = await supabase
        .from("store_orders")
        .select("id, org_id, reference, status, currency, total_cents, conversation_id")
        .eq("org_id", orgId)
        .eq("reference", reference)
        .maybeSingle();

      if (!order) continue;

      await supabase
        .from("store_orders")
        .update({
          payment_status: state || "unknown",
          payment_reference: payment.transaction?.id ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", order.id);

      // Redelivery is normal, and marking an order paid twice would send the
      // customer a second thank-you.
      if (!settled || order.status === "paid" || order.status === "confirmed") continue;

      const settings = await loadPaymentSettings(supabase, orgId);
      const connection = await loadOrgConnection(supabase, orgId, {
        conversationId: order.conversation_id,
      });

      await updateOrderStatus({
        supabase,
        orgId,
        orderId: order.id,
        status: "paid",
        notify: connection
          ? {
              connection,
              body: fillTemplate(settings.payment_received_message, {
                reference: order.reference,
                total: formatAmount(order.total_cents, order.currency),
              }),
            }
          : null,
      });

      await dispatchWebhookEvent(supabase, orgId, "order.paid", {
        reference: order.reference,
        total_cents: order.total_cents,
        currency: order.currency,
        provider: "whatsapp",
      });
      await paymentFlows(supabase, { orgId, outcome: "received", orderId: order.id, provider: "WhatsApp Pay" });
    } catch (error) {
      console.error("Handling a WhatsApp payment update failed", error);
    }
  }
}

/**
 * Records an opt-out or opt-in, and says so.
 *
 * Three things have to happen together, and the order matters. The flag
 * goes first because it is what every future campaign reads. Queued
 * recipients are cancelled next: a broadcast already sitting in the queue
 * would otherwise reach someone who has just asked it not to, which is
 * the exact complaint the flag exists to prevent — resolveAudience only
 * filters at the moment a campaign is built. The confirmation goes last,
 * because a customer with no acknowledgement assumes it did not work and
 * blocks the number to be sure.
 */
async function applyOptIntent(
  supabase: ReturnType<typeof createAdminClient>,
  input: {
    orgId: string;
    connectionId: string;
    intent: "stop" | "start";
    contactId: string;
    waId: string;
    conversationId: string;
    receivedAt: string;
  }
): Promise<void> {
  const stopping = input.intent === "stop";
  const now = new Date().toISOString();

  const { error } = await supabase
    .from("contacts")
    .update({
      opted_out: stopping,
      opted_out_at: stopping ? now : null,
      opt_out_reason: stopping ? "Replied STOP on WhatsApp" : null,
      updated_at: now,
    })
    .eq("org_id", input.orgId)
    .eq("id", input.contactId);

  if (error) {
    // Loud, because the alternative is carrying on messaging someone who
    // asked us not to and never finding out.
    console.error("Could not record an opt-out", error);
    return;
  }

  if (stopping) {
    await supabase
      .from("campaign_recipients")
      .update({ status: "failed", error: "Contact opted out" })
      .eq("org_id", input.orgId)
      .eq("contact_id", input.contactId)
      .eq("status", "pending");
  }

  await dispatchWebhookEvent(supabase, input.orgId, "contact.opted_out", {
    id: input.contactId,
    wa_id: input.waId,
    opted_out: stopping,
  });

  // The business's own name, so the confirmation does not read as coming
  // from nowhere. Falling back rather than failing: an acknowledgement
  // with a generic name still stops someone blocking the number.
  const { data: org } = await supabase
    .from("organizations")
    .select("name")
    .eq("id", input.orgId)
    .maybeSingle();

  const connection = await loadOrgConnection(supabase, input.orgId, {
    connectionId: input.connectionId,
  });
  if (!connection) return;

  await sendAndLogText({
    supabase,
    connection,
    conversationId: input.conversationId,
    toWaId: input.waId,
    body: optOutConfirmation(input.intent, org?.name ?? ""),
    // They messaged us a moment ago, so the window is open by definition.
    lastInboundAt: input.receivedAt,
  });
}

async function handleInboundMessages(
  supabase: ReturnType<typeof createAdminClient>,
  orgId: string,
  connectionId: string,
  value: MetaWebhookValue
) {
  const nameByWaId = new Map(
    (value.contacts ?? []).map((c) => [c.wa_id, c.profile?.name] as const)
  );

  for (const message of value.messages ?? []) {
    const waId = message.from;
    const name = nameByWaId.get(waId);

    // A team member running the business from their own WhatsApp ("report",
    // "task …", "done 12"). Their messages are instructions, not a
    // customer's: no contact, no chatbot, no campaign reply.
    const teamInbound = extractInboundText(message.type, extractMessageContent(message));
    const teamHandled = await routeTeamMessage(supabase, {
      orgId,
      connectionId,
      waId,
      waMessageId: message.id,
      text: teamInbound.text,
      buttonId: teamInbound.buttonId,
    });
    if (teamHandled) continue;

    const contactPayload: { org_id: string; wa_id: string; name?: string } = {
      org_id: orgId,
      wa_id: waId,
    };
    // Only include name when Meta actually sent one, so a repeat message
    // without a contacts[] entry doesn't null out a name we already have.
    if (name) contactPayload.name = name;

    // Whether this contact is new decides both the contact.created event
    // and, downstream, whether a welcome bot should greet them — so check
    // before the upsert rather than trying to infer it afterwards.
    const { data: existingContact } = await supabase
      .from("contacts")
      .select("id")
      .eq("org_id", orgId)
      .eq("wa_id", waId)
      .maybeSingle();

    const { data: contact, error: contactError } = await supabase
      .from("contacts")
      .upsert(contactPayload, { onConflict: "org_id,wa_id" })
      .select("id, name")
      .single();

    if (contactError || !contact) {
      console.error("Failed to upsert contact", contactError);
      continue;
    }

    const timestampMs = Number(message.timestamp) * 1000;
    const receivedAt = new Date(timestampMs).toISOString();

    const conversation = await upsertConversation(supabase, {
      orgId,
      contactId: contact.id,
      connectionId,
      receivedAt,
    });

    if (!conversation) {
      // Nothing else in this loop can run without a thread to hang the
      // message on, and dropping it here at least leaves a log line.
      continue;
    }

    const content = extractMessageContent(message);

    const { error: messageError } = await supabase.from("messages").insert({
      conversation_id: conversation.id,
      direction: "inbound",
      type: message.type,
      content,
      wa_message_id: message.id,
      status: "delivered",
    });

    if (messageError) {
      // Meta delivers the same message more than once when our answer to
      // the first delivery was slow. The copy is already stored and was
      // already answered, so it is skipped without an error line.
      if (messageError.code === "23505") continue;
      // Stop here rather than running the bot: the runner counts stored
      // inbound messages to recognise a first message, and replying to a
      // message that never made it into the thread would leave the inbox
      // showing an answer to nothing.
      console.error("Failed to insert inbound message", messageError);
      continue;
    }

    // Before anything automated answers them. A customer who says stop and
    // gets a chatbot reply has been told the business is not listening,
    // which is the moment they block the number instead — and a block is
    // what the quality rating is actually made of.
    // The words, not the payload: a text message keeps them under `body`
    // and a tapped button reply under `text`, and the same helper the bot
    // runner uses is what keeps those two agreeing.
    const inbound = extractInboundText(message.type, content);
    const inboundText = inbound.text;

    // A team assistant here, writing to its team member whose own WhatsApp
    // is this business number. Kept in the inbox, but nothing automated
    // answers it, joins it to a drip or counts it as a campaign reply: two
    // automations answering each other never stop, and each turn costs a
    // message and an AI call.
    if (await isTeamAssistantEcho(supabase, waId, value.metadata?.display_phone_number)) {
      continue;
    }

    // Drip sequences, started here and collected below. An inbound message
    // is how somebody joins one by keyword and how they leave one — and
    // the leaving has to happen even on the opt-out path, which returns
    // early, so the promise is held rather than fired and forgotten.
    const dripWork = applyInboundToDrips({
      orgId,
      waId,
      contactId: contact.id,
      text: inboundText,
    });

    // Did this answer a campaign? Stamped now rather than worked out
    // later by comparing timestamps across tables: a reply counts for
    // the campaign that was sent before it, and only the webhook knows
    // the moment it arrived.
    const replyWork = recordCampaignReply(supabase, orgId, waId, receivedAt);

    const intent = readOptIntent(inboundText);
    if (intent) {
      await dripWork;
      await replyWork;
      await applyOptIntent(supabase, {
        orgId,
        connectionId,
        intent,
        contactId: contact.id,
        waId,
        conversationId: conversation.id,
        receivedAt,
      });
      // The sales funnel stands down (or hands a returning lead to a
      // person). The confirmation above is the only reply they get.
      if (isFunnelConnection(connectionId)) {
        await handleFunnelOptIntent(supabase, { orgId, contactId: contact.id, intent }).catch((error) => {
          console.error("Funnel could not apply an opt-out", error);
        });
      }
      continue;
    }

    // Started, not awaited. Both of these talk to somebody else's server —
    // an n8n hook, a CRM — and the customer is sitting in WhatsApp waiting
    // for an answer. Awaiting them here put a webhook that takes its time
    // (up to eight seconds before it is abandoned) directly in front of the
    // bot, which is why a reply that should be instant arrived ten seconds
    // later. They are awaited at the end of the loop instead, so the work
    // still finishes inside this invocation but runs alongside the reply
    // rather than ahead of it.
    const sideEffects: Promise<unknown>[] = [];

    if (!existingContact) {
      sideEffects.push(
        dispatchWebhookEvent(supabase, orgId, "contact.created", {
          id: contact.id,
          wa_id: waId,
          name: contact.name,
        }),
        // Into the CRM as soon as they exist here, so a lead that arrives at
        // 2am is in the sales team's pipeline before anyone reads the message.
        // Only on the first message: pushing on every inbound would be three
        // HTTP calls per message for a record that has not changed.
        syncContact(supabase, orgId, contact.id)
      );
    }

    // A cart. The customer picked items out of the catalogue in WhatsApp and
    // sent them; Meta delivers it as its own message type, not an
    // interactive reply. Recorded before the bot runs so an order survives
    // even if an automation later fails on the same message.
    if (message.type === "order") {
      await handleInboundOrder(supabase, orgId, {
        order: (message.order ?? {}) as InboundOrder,
        conversationId: conversation.id,
        contactId: contact.id,
        contactWaId: waId,
        contactName: contact.name,
      });
    }

    // A completed WhatsApp Form arrives as an ordinary interactive message.
    // Recording it before the bot runs means a submission survives even if
    // an automation later fails on the same message.
    if (message.type === "interactive") {
      await recordFlowSubmission(supabase, orgId, {
        content,
        waId,
        contactId: contact.id,
        conversationId: conversation.id,
      });
    }

    sideEffects.push(
      dripWork,
      // Collected like the drip work rather than left floating: a promise
      // nobody holds can be cut off when the function returns, and the
      // reply would be missing from the report with nothing to show why.
      replyWork,
      notifyInboundMessage(supabase, orgId, {
        conversationId: conversation.id,
        contactId: contact.id,
        contactWaId: waId,
        contactName: contact.name,
        waMessageId: message.id,
        messageType: message.type,
        content,
      })
    );

    // The reply. Nothing that is not needed to produce it runs before this
    // line — the customer is watching a chat window, and every round trip
    // ahead of it is a second of silence they read as "it is broken".
    //
    // On NeuraChat's own sales number the funnel answers instead of the
    // workspace's bots, so a lead never gets two replies to one message.
    if (isFunnelConnection(connectionId)) {
      await handleFunnelInbound(supabase, {
        orgId,
        contactId: contact.id,
        conversationId: conversation.id,
        waId,
        messageType: message.type,
        text: inboundText,
        buttonId: inbound.buttonId,
        referral:
          message.referral && typeof message.referral === "object"
            ? (message.referral as Record<string, unknown>)
            : null,
        receivedAt,
      }).catch((error) => {
        console.error("Funnel failed on an inbound message", error);
      });
      await Promise.allSettled(sideEffects);
      continue;
    }

    // Flows that start from this message: an ad click, a first message,
    // a form, a cart. When one starts it answers, and the chatbot stays
    // quiet for this message — the customer gets one reply, not two.
    const flowsStarted = await inboundWhatsAppFlows(supabase, {
      orgId,
      connectionId,
      conversationId: conversation.id,
      contactId: contact.id,
      waId,
      contactName: contact.name,
      isNewContact: !existingContact,
      message: message as { id?: string; type?: string; referral?: unknown; order?: unknown },
      content,
      text: inboundText,
      buttonId: inbound.buttonId,
    });
    if (flowsStarted > 0) {
      await Promise.allSettled(sideEffects);
      continue;
    }

    await runInboundMessage({
      supabase,
      orgId,
      // Which number this arrived on. Known here all along and not passed
      // on, so the runner read it off the conversation row instead — and
      // a thread with no number recorded matched only the bots pinned to
      // no number. Pin a bot to a number and it would answer nobody who
      // already had a thread, which is everybody who had ever written.
      connectionId,
      conversationId: conversation.id,
      contactId: contact.id,
      contactWaId: waId,
      contactName: contact.name,
      waMessageId: message.id,
      messageType: message.type,
      content,
    });

    // Now collect the integrations, which have been running all along.
    // allSettled, not all: neither of them throws today, and a change that
    // made one throw must not cost the next message in the batch.
    await Promise.allSettled(sideEffects);
  }

  // Any conversation in this workspace whose Delay has run out. Free to do
  // here — the reply has already gone — and it means a parked flow moves
  // whenever the business has traffic, rather than waiting for somebody to
  // open the dashboard or for the nightly cron.
  await resumeParkedFlows(orgId).catch((error) => {
    console.error("Sweeping parked flows after an inbound message failed", error);
  });
}

async function handleStatusUpdates(
  supabase: ReturnType<typeof createAdminClient>,
  statuses: MetaStatusUpdate[]
) {
  for (const status of statuses) {
    if (!VALID_MESSAGE_STATUSES.has(status.status)) continue;

    const { data: updated, error } = await supabase
      .from("messages")
      .update({ status: status.status as "sent" | "delivered" | "read" | "failed" })
      .eq("wa_message_id", status.id)
      .select("id, org_id")
      .maybeSingle();

    if (error) {
      console.error(`Failed to update status for message ${status.id}`, error);
      continue;
    }

    // And onto the campaign, if this message was one.
    //
    // The receipt was being written to the messages table and nowhere
    // else, so a campaign knew only that it had sent — which is why
    // "how many have seen it" had no answer. Keyed on the id Meta hands
    // back at send time, which the recipient row already stored.
    await recordCampaignReceipt(supabase, status);

    // WhatsApp does not bill a message it failed to deliver, so neither
    // does the wallet. Safe to repeat: one refund per message id.
    if (status.status === "failed" && updated) {
      await refundUndelivered(supabase, updated.org_id, status.id);
    }

    // Statuses also arrive for messages we never stored (sent from the
    // Meta console, say). Only forward the ones we can attribute to an org.
    if (updated) {
      await dispatchWebhookEvent(supabase, updated.org_id, "message.status", {
        message_id: updated.id,
        wa_message_id: status.id,
        status: status.status,
        recipient_wa_id: status.recipient_id,
      });
    }
  }
}

/**
 * Stores the answers from a completed WhatsApp Form.
 *
 * The flow token is the only thing tying a submission to the person who was
 * sent the form — Meta echoes back what we generated at send time and
 * nothing else identifies the send. A submission with an unknown token is
 * still kept: losing a customer's answers because a row went missing is the
 * worse failure.
 */
async function recordFlowSubmission(
  supabase: ReturnType<typeof createAdminClient>,
  orgId: string,
  context: {
    content: Record<string, unknown>;
    waId: string;
    contactId: string;
    conversationId: string;
  }
) {
  const reply = readFlowReply(context.content);
  if (!reply) return;

  const { data: send } = reply.token
    ? await supabase
        .from("flow_sends")
        .select("flow_id")
        .eq("org_id", orgId)
        .eq("flow_token", reply.token)
        .maybeSingle()
    : { data: null };

  const { error } = await supabase.from("flow_responses").insert({
    org_id: orgId,
    flow_id: send?.flow_id ?? null,
    contact_id: context.contactId,
    conversation_id: context.conversationId,
    wa_id: context.waId,
    flow_token: reply.token,
    answers: reply.answers,
  });

  if (error) {
    console.error("Failed to store flow submission", error);
    return;
  }

  await dispatchWebhookEvent(supabase, orgId, "form.submitted", {
    flow_id: send?.flow_id ?? null,
    wa_id: context.waId,
    contact_id: context.contactId,
    answers: reply.answers,
  });
}

/**
 * Records that somebody answered a campaign.
 *
 * The most recent campaign message sent to this number, and only within
 * a window: a reply three weeks after a broadcast is a customer getting
 * in touch, not a response to it, and counting it would make every old
 * campaign look better the longer it sat there.
 *
 * Only the first reply is stamped. A conversation of ten messages is one
 * person replying, and a report saying "ten replies from one student" is
 * a report nobody trusts.
 */
const REPLY_WINDOW_DAYS = 7;

async function recordCampaignReply(
  supabase: ReturnType<typeof createAdminClient>,
  orgId: string,
  waId: string,
  receivedAt: string
): Promise<void> {
  try {
    const since = new Date(
      new Date(receivedAt).getTime() - REPLY_WINDOW_DAYS * 86_400_000
    ).toISOString();

    const { data: rows } = await supabase
      .from("campaign_recipients")
      .select("id, replied_at")
      .eq("org_id", orgId)
      .eq("wa_id", waId)
      .eq("status", "sent")
      .gte("sent_at", since)
      .lte("sent_at", receivedAt)
      .order("sent_at", { ascending: false })
      .limit(1);

    const row = rows?.[0];
    if (!row || row.replied_at) return;

    await supabase
      .from("campaign_recipients")
      .update({ replied_at: receivedAt })
      .eq("id", row.id);
  } catch (error) {
    console.error("Could not record a campaign reply", error);
  }
}

/**
 * Moves a campaign recipient along as WhatsApp reports on it.
 *
 * Only ever forward. Meta does not guarantee the order of receipts, and
 * a `sent` arriving after a `read` must not erase the read — which is
 * what a plain assignment would do on a busy campaign, under-reporting
 * exactly the number somebody is watching.
 */
async function recordCampaignReceipt(
  supabase: ReturnType<typeof createAdminClient>,
  status: MetaStatusUpdate
): Promise<void> {
  if (!status.id) return;

  const at = status.timestamp
    ? new Date(Number(status.timestamp) * 1000).toISOString()
    : new Date().toISOString();

  const patch: {
    delivered_at?: string;
    read_at?: string;
    status?: "failed";
  } = {};

  if (status.status === "delivered") {
    patch.delivered_at = at;
  } else if (status.status === "read") {
    // A read implies a delivery. Some accounts report only the read, and
    // a report showing more reads than deliveries reads as broken.
    patch.read_at = at;
    patch.delivered_at = at;
  } else if (status.status === "failed") {
    patch.status = "failed";
  } else {
    return;
  }

  try {
    // With the attempt count when SQL part 55 has added it; without it
    // nothing is retried, because nothing could stop a retry looping.
    const lookup = (columns: string) =>
      supabase.from("campaign_recipients").select(columns).eq("wa_message_id", status.id).limit(1);
    const withAttempts = await lookup(
      "id, campaign_id, org_id, delivered_at, read_at, status, attempts"
    );
    const found =
      withAttempts.error && /attempts/.test(withAttempts.error.message)
        ? (await lookup("id, campaign_id, org_id, delivered_at, read_at, status")).data
        : withAttempts.data;

    const row = (found as unknown as
      | {
          id: string;
          campaign_id: string;
          org_id: string;
          delivered_at: string | null;
          read_at: string | null;
          status: string;
          attempts?: number | null;
        }[]
      | null)?.[0];
    if (!row) return;

    // Meta refused it after it left. Until this was recorded the row
    // only said "failed", with no reason, so neither the report nor the
    // retry could tell "no WhatsApp on this number" from "WhatsApp held
    // the offer back for today". Never after a delivery: a message that
    // arrived has not failed, whatever order the receipts came in.
    if (patch.status === "failed") {
      if (row.delivered_at || row.read_at) return;
      await refundUndelivered(supabase, row.org_id, status.id);
      const failure = receiptError(status.errors);
      const tries =
        typeof row.attempts === "number" ? Math.max(row.attempts, 1) : null;
      const retried = await retryLater(supabase, row.id, failure.text, failure.code, tries);
      if (retried) {
        // A finished campaign with somebody waiting to be tried again is
        // running again; it closes itself once they have been.
        await supabase
          .from("campaigns")
          .update({ status: "running", completed_at: null })
          .eq("id", row.campaign_id)
          .eq("status", "completed");
        return;
      }
      await supabase
        .from("campaign_recipients")
        .update({
          status: "failed",
          error: failure.text,
          failure_kind: failureKindFor(failure.code, failure.text),
        })
        .eq("id", row.id);
      return;
    }

    // Never move backwards.
    if (patch.delivered_at && row.delivered_at) delete patch.delivered_at;
    if (patch.read_at && row.read_at) delete patch.read_at;
    if (Object.keys(patch).length === 0) return;

    await supabase.from("campaign_recipients").update(patch).eq("id", row.id);
  } catch (error) {
    // A receipt is not worth failing the webhook over: Meta retries a
    // non-200 and eventually disables the subscription, which would cost
    // the inbox as well as the report.
    console.error("Could not record a campaign receipt", error);
  }
}

/**
 * Finds or creates the thread this message belongs to.
 *
 * Tried with the connection, then without. A customer's message must never
 * be dropped because a migration has not been applied yet: this used to
 * fail outright on a database with no `connection_id`, and since the only
 * handling was `continue`, Meta delivered the message, the webhook logged
 * the delivery as valid, and the message vanished. Inbound has to survive
 * a schema that is behind the code.
 */
async function upsertConversation(
  supabase: ReturnType<typeof createAdminClient>,
  input: { orgId: string; contactId: string; connectionId: string; receivedAt: string }
): Promise<{ id: string } | null> {
  const base = {
    org_id: input.orgId,
    contact_id: input.contactId,
    last_message_at: input.receivedAt,
    // Stamped on every inbound message: it is what the send helper reads
    // to decide whether WhatsApp's 24-hour service window is still open.
    last_inbound_at: input.receivedAt,
    status: "open" as const,
  };

  // Which of the workspace's numbers this arrived on. Replies read it back,
  // so an answer always leaves from the number the customer wrote to.
  const withConnection = await supabase
    .from("conversations")
    .upsert(
      { ...base, connection_id: input.connectionId },
      { onConflict: "org_id,contact_id,connection_id" }
    )
    .select("id")
    .maybeSingle();

  if (!withConnection.error && withConnection.data) return withConnection.data;

  const fallback = await supabase
    .from("conversations")
    .upsert(base, { onConflict: "org_id,contact_id" })
    .select("id")
    .maybeSingle();

  if (fallback.error || !fallback.data) {
    console.error("Failed to upsert conversation", fallback.error ?? withConnection.error);
    return null;
  }

  // Worth knowing about: every reply will pick a number by the default
  // rather than by the thread until the migration lands.
  console.warn(
    "Stored an inbound message without its WhatsApp number — run the multi-number migration."
  );
  return fallback.data;
}

function extractMessageContent(message: MetaInboundMessage): Record<string, unknown> {
  // The type-specific payload (text/image/video/audio/document/location/
  // interactive/button/reaction/...) lives under a key matching `type`.
  // Fall back to the whole message for types with no such sub-object.
  const typed = message[message.type];
  return typed && typeof typed === "object" ? (typed as Record<string, unknown>) : message;
}

/** The cart, as Meta reports it on an inbound order message. */
interface InboundOrder {
  catalog_id?: string;
  text?: string;
  product_items?: unknown[];
}

/**
 * Records a cart a customer sent from the catalogue.
 *
 * Never throws: an order that cannot be saved must not cost the customer
 * their message or the workspace its automation. The failure is logged and
 * the message carries on down the pipeline as an ordinary one.
 */
async function handleInboundOrder(
  supabase: ReturnType<typeof createAdminClient>,
  orgId: string,
  args: {
    order: InboundOrder;
    conversationId: string;
    contactId: string;
    contactWaId: string;
    contactName: string | null;
  }
): Promise<void> {
  try {
    // The number the customer wrote to, not the workspace default: an
    // acknowledgement has to come from the number they contacted.
    const connection = await loadOrgConnection(supabase, orgId, {
      conversationId: args.conversationId,
    });
    if (!connection) {
      console.error("A cart arrived but no connection could be loaded to answer on");
      return;
    }

    const result = await recordInboundCart(
      {
        supabase,
        connection,
        orgId,
        conversationId: args.conversationId,
        contactId: args.contactId,
        contactWaId: args.contactWaId,
        contactName: args.contactName,
      },
      args.order
    );

    if (result?.error) {
      console.error(`Cart ${result.reference || "(unsaved)"} had a problem: ${result.error}`);
      return;
    }

    if (result) {
      await dispatchWebhookEvent(supabase, orgId, "order.created", {
        reference: result.reference,
        total_cents: result.totals.totalCents,
        items: result.lineCount,
        contact_wa_id: args.contactWaId,
      });
    }
  } catch (error) {
    console.error("Handling the inbound cart failed", error);
  }
}
