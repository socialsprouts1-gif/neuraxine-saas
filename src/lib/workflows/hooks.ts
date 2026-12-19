import "server-only";
import type { RunnerClient } from "@/lib/whatsapp-send";
import { readFlowReply } from "@/lib/flow-reply";
import { flatten } from "./engine";
import { fireWorkflows } from "./fire";
import { answerWaitingQuestion } from "./resume";

// Where the rest of the app tells flows that something happened.
//
// Each function here is one place in an existing webhook, kept to a single
// call there so the webhook reads the same as before. They never throw,
// and each returns how many flows started — the WhatsApp webhook uses it
// to stay quiet when a flow has already answered, so a customer who taps
// an ad gets the flow's welcome and not the chatbot's as well.

type Admin = RunnerClient;

/**
 * An inbound WhatsApp message: an ad click, a first message, a form, a
 * cart. Ad clicks win over "new contact" — somebody arriving from an ad
 * is also new, and two welcomes is one too many.
 */
export async function inboundWhatsAppFlows(
  admin: Admin,
  input: {
    orgId: string;
    connectionId: string | null;
    conversationId: string;
    contactId: string;
    waId: string;
    contactName: string | null;
    isNewContact: boolean;
    message: { id?: string; type?: string; referral?: unknown; order?: unknown };
    content: Record<string, unknown>;
    text: string;
    /** The button they tapped, when the message is a tap. */
    buttonId?: string | null;
  }
): Promise<number> {
  // An answer to a question a flow asked comes first: it belongs to that
  // flow, and nothing else should answer it.
  if (!input.isNewContact) {
    const answered = await answerWaitingQuestion(admin, {
      orgId: input.orgId,
      contactId: input.contactId,
      text: input.text,
      buttonId: input.buttonId ?? null,
    });
    if (answered) return 1;
  }

  const base = {
    orgId: input.orgId,
    contact: { id: input.contactId, phone: input.waId, name: input.contactName },
    connectionId: input.connectionId,
    conversationId: input.conversationId,
  };
  let started = 0;

  try {
    const referral =
      input.message.referral && typeof input.message.referral === "object"
        ? (input.message.referral as Record<string, unknown>)
        : null;

    if (referral && String(referral.source_type ?? "").toLowerCase() === "ad") {
      const result = await fireWorkflows(
        {
          ...base,
          event: { type: "wa_ad_click", adId: String(referral.source_id ?? "") },
          dedupeKey: input.message.id ? `wa:${input.message.id}` : null,
          payload: {
            message: input.text,
            ad_id: referral.source_id ?? "",
            headline: referral.headline ?? "",
            body: referral.body ?? "",
            source_url: referral.source_url ?? "",
            ctwa_clid: referral.ctwa_clid ?? "",
          },
        },
        admin
      );
      started += result.started;
    }

    if (input.isNewContact && started === 0) {
      const result = await fireWorkflows(
        {
          ...base,
          event: { type: "wa_new_contact" },
          dedupeKey: `contact:${input.contactId}`,
          payload: { message: input.text },
        },
        admin
      );
      started += result.started;
    }

    const reply = input.message.type === "interactive" ? readFlowReply(input.content) : null;
    if (reply) {
      const { data: send } = reply.token
        ? await admin
            .from("flow_sends")
            .select("flow_id")
            .eq("org_id", input.orgId)
            .eq("flow_token", reply.token)
            .maybeSingle()
        : { data: null };
      const { data: form } = send?.flow_id
        ? await admin.from("whatsapp_flows").select("name").eq("id", send.flow_id).maybeSingle()
        : { data: null };

      const result = await fireWorkflows(
        {
          ...base,
          event: { type: "wa_form_submitted", formId: send?.flow_id ?? null },
          dedupeKey: input.message.id ? `form:${input.message.id}` : null,
          payload: { form_id: send?.flow_id ?? "", form_name: form?.name ?? "" },
          extra: flatten("answers", reply.answers),
        },
        admin
      );
      started += result.started;
    }

    if (input.message.type === "order" && input.message.order && typeof input.message.order === "object") {
      const order = input.message.order as {
        catalog_id?: string;
        text?: string;
        product_items?: Array<{ product_retailer_id?: string; quantity?: number; item_price?: number; currency?: string }>;
      };
      const items = Array.isArray(order.product_items) ? order.product_items : [];
      const total = items.reduce(
        (sum, item) => sum + Number(item.item_price ?? 0) * Number(item.quantity ?? 1),
        0
      );
      const result = await fireWorkflows(
        {
          ...base,
          event: { type: "wa_order_received", total },
          dedupeKey: input.message.id ? `order:${input.message.id}` : null,
          payload: {
            total,
            currency: items[0]?.currency ?? "INR",
            items: items.reduce((sum, item) => sum + Number(item.quantity ?? 1), 0),
            note: order.text ?? "",
            reference: input.message.id ?? "",
            products: items.map((item) => item.product_retailer_id ?? "").filter(Boolean),
          },
        },
        admin
      );
      started += result.started;
    }
  } catch (error) {
    console.error("Flows could not be started for an inbound message", error);
  }

  return started;
}

/** A payment on an order or an invoice, received or failed. */
export async function paymentFlows(
  admin: Admin,
  input: {
    orgId: string;
    outcome: "received" | "failed";
    orderId?: string | null;
    invoiceId?: string | null;
    provider: string;
  }
): Promise<number> {
  try {
    let row: {
      id: string;
      contact_id: string | null;
      conversation_id: string | null;
      total_cents: number;
      currency: string;
      reference: string;
    } | null = null;

    if (input.orderId) {
      const { data } = await admin
        .from("store_orders")
        .select("id, contact_id, conversation_id, total_cents, currency, reference")
        .eq("id", input.orderId)
        .maybeSingle();
      row = data;
    } else if (input.invoiceId) {
      const { data } = await admin
        .from("invoices")
        .select("id, contact_id, conversation_id, total_cents, currency, number")
        .eq("id", input.invoiceId)
        .maybeSingle();
      row = data
        ? {
            id: data.id,
            contact_id: data.contact_id,
            conversation_id: data.conversation_id,
            total_cents: data.total_cents,
            currency: data.currency,
            reference: data.number ?? "",
          }
        : null;
    }
    if (!row) return 0;

    const total = Number(row.total_cents ?? 0) / 100;
    const result = await fireWorkflows(
      {
        orgId: input.orgId,
        event: { type: input.outcome === "received" ? "payment_received" : "payment_failed", total },
        dedupeKey: `${input.outcome}:${input.orderId ? "order" : "invoice"}:${row.id}`,
        contact: { id: row.contact_id },
        conversationId: row.conversation_id,
        payload: {
          total,
          currency: row.currency,
          reference: row.reference,
          provider: input.provider,
          kind: input.orderId ? "order" : "invoice",
        },
      },
      admin
    );
    return result.started;
  } catch (error) {
    console.error("Flows could not be started for a payment", error);
    return 0;
  }
}

/** A comment on one of the account's posts. */
export async function instagramCommentFlows(
  admin: Admin,
  input: {
    orgId: string;
    igConnectionId: string;
    commentId: string;
    mediaId: string | null;
    text: string;
    fromId: string | null;
    fromUsername: string | null;
  }
): Promise<number> {
  if (!input.fromId) return 0;
  const result = await fireWorkflows(
    {
      orgId: input.orgId,
      event: { type: "ig_comment", mediaId: input.mediaId, text: input.text },
      dedupeKey: `comment:${input.commentId}`,
      contact: { igUserId: input.fromId, username: input.fromUsername, name: input.fromUsername },
      igConnectionId: input.igConnectionId,
      commentId: input.commentId,
      payload: { comment: input.text, media_id: input.mediaId ?? "", username: input.fromUsername ?? "" },
    },
    admin
  );
  return result.started;
}

/** A reply to a story, or a mention in somebody else's. */
export async function instagramStoryFlows(
  admin: Admin,
  input: {
    orgId: string;
    igConnectionId: string;
    kind: "story_reply" | "story_mention";
    messageId: string;
    fromId: string;
    text: string;
    storyUrl: string | null;
  }
): Promise<number> {
  const result = await fireWorkflows(
    {
      orgId: input.orgId,
      event: { type: input.kind === "story_reply" ? "ig_story_reply" : "ig_story_mention", text: input.text },
      dedupeKey: `ig:${input.messageId}`,
      contact: { igUserId: input.fromId },
      igConnectionId: input.igConnectionId,
      payload: { message: input.text, story_url: input.storyUrl ?? "" },
    },
    admin
  );
  return result.started;
}


/** An order moved to a new status. */
export async function orderStatusFlows(
  admin: Admin,
  input: { orgId: string; orderId: string; status: string }
): Promise<number> {
  try {
    const { data: order } = await admin
      .from("store_orders")
      .select("id, contact_id, conversation_id, total_cents, currency, reference")
      .eq("id", input.orderId)
      .maybeSingle();
    if (!order) return 0;
    const result = await fireWorkflows(
      {
        orgId: input.orgId,
        event: { type: "order_status_changed", status: input.status },
        dedupeKey: `order-status:${order.id}:${input.status}`,
        contact: { id: order.contact_id },
        conversationId: order.conversation_id,
        payload: {
          status: input.status,
          reference: order.reference,
          total: Number(order.total_cents ?? 0) / 100,
          currency: order.currency,
        },
      },
      admin
    );
    return result.started;
  } catch (error) {
    console.error("Flows could not be started for an order status", error);
    return 0;
  }
}

/** An appointment was booked, finished, missed or cancelled. */
export async function appointmentFlows(
  admin: Admin,
  input: { orgId: string; meetingId: string; event: string }
): Promise<number> {
  try {
    const { data: meeting } = await admin
      .from("meetings")
      .select("id, contact_id, title, starts_at")
      .eq("id", input.meetingId)
      .eq("org_id", input.orgId)
      .maybeSingle();
    if (!meeting?.contact_id) return 0;
    const when = meeting.starts_at
      ? new Date(meeting.starts_at).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
        })
      : "";
    const result = await fireWorkflows(
      {
        orgId: input.orgId,
        event: { type: "appointment", status: input.event },
        dedupeKey: `appointment:${meeting.id}:${input.event}`,
        contact: { id: meeting.contact_id },
        payload: { title: meeting.title ?? "", when, event: input.event, starts_at: meeting.starts_at ?? "" },
      },
      admin
    );
    return result.started;
  } catch (error) {
    console.error("Flows could not be started for an appointment", error);
    return 0;
  }
}
