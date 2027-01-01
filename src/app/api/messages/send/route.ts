import { NextResponse, type NextRequest } from "next/server";
import { selectWithCards, type SelectOutcome } from "@/lib/template-fetch";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured, SUPABASE_NOT_CONFIGURED_MESSAGE } from "@/lib/supabase/env";
import { resolveConnection } from "@/lib/connections";
import { loadEntitlement, loadUsage } from "@/lib/entitlement";
import { checkLimit } from "@/lib/limits";
import {
  sendTemplateMessage,
  sendTextMessage,
  MetaApiError,
  InvalidAccessTokenError,
  describeMetaError,
  type MetaTemplateComponent,
} from "@/lib/meta-whatsapp";
import { buildTemplateComponents } from "@/lib/template-components";
import { resolveTemplateShape } from "@/lib/template-unpack";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { decryptToken } from "@/lib/crypto";
import { sendMessage as sendInstagramMessage } from "@/lib/instagram-api";
import { withinMessagingWindow } from "@/lib/instagram";

interface SendRequestBody {
  orgId?: string;
  contactId?: string;
  /** Send on a specific number. Omit and the conversation's own is used. */
  connectionId?: string;
  /** Lets the reply go out on the number the customer wrote to. */
  conversationId?: string;
  body?: string;
  templateName?: string;
  language?: string;
  /**
   * Values for the template's own variables, in the order it declares
   * them. The components themselves are built on the server from the
   * stored template — a browser that could name its own components could
   * send a header pointing anywhere.
   */
  variables?: string[];
}

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: SUPABASE_NOT_CONFIGURED_MESSAGE }, { status: 503 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!payload || typeof payload !== "object") {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const body = payload as SendRequestBody;
  if (!body.orgId || !body.contactId) {
    return NextResponse.json({ error: "orgId and contactId are required" }, { status: 400 });
  }
  const isTemplate = typeof body.templateName === "string";
  if (!isTemplate && !body.body) {
    return NextResponse.json(
      { error: "Provide either body, or templateName and language" },
      { status: 400 }
    );
  }
  if (isTemplate && !body.language) {
    return NextResponse.json({ error: "language is required with templateName" }, { status: 400 });
  }

  // An Instagram thread leaves here entirely.
  //
  // Everything below is WhatsApp's shape — a phone number id, approved
  // templates, the 24-hour template escape hatch — and Instagram has
  // none of it. Before this branch existed a human replying to an
  // Instagram conversation sent it to a WhatsApp number built out of an
  // Instagram id, which Meta refused, and the agent was told the number
  // was invalid for a conversation that never had one.
  if (body.conversationId) {
    const instagram = await replyOnInstagram(supabase, {
      orgId: body.orgId,
      conversationId: body.conversationId,
      contactId: body.contactId,
      body: body.body ?? "",
      isTemplate,
      sentBy: user.id,
    });
    if (instagram) return instagram;
  }

  // RLS scopes every query below to orgs the caller is a member of — an
  // orgId the user doesn't belong to simply matches no rows.
  // Reply on the number the customer actually wrote to. Replying from a
  // different one shows the customer a new sender mid-conversation.
  const connection = await resolveConnection(supabase, body.orgId, {
    connectionId: body.connectionId ?? null,
    conversationId: body.conversationId ?? null,
  });

  if ("error" in connection) {
    return NextResponse.json({ error: connection.error }, { status: 404 });
  }

  // The plan's monthly message allowance. Checked before Meta is called,
  // because a message Meta has accepted is a message that has been sent —
  // there is no undoing it once the allowance turns out to be spent.
  const [entitlement, usage] = await Promise.all([
    loadEntitlement(supabase, body.orgId),
    loadUsage(supabase, body.orgId),
  ]);
  const allowance = checkLimit("messages", entitlement.limits.message_limit, usage.messages);
  if (!allowance.ok) {
    // 402: the request is well-formed and authorised, and payment is what
    // is missing. The composer renders `error` verbatim.
    return NextResponse.json({ error: allowance.reason }, { status: 402 });
  }

  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("id, wa_id")
    .eq("org_id", body.orgId)
    .eq("id", body.contactId)
    .maybeSingle();

  if (contactError || !contact) {
    return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  }

  const conversation = await resolveConversation(supabase, {
    orgId: body.orgId,
    contactId: contact.id,
    connectionId: connection.id,
    conversationId: body.conversationId ?? null,
  });

  if ("error" in conversation) {
    return NextResponse.json({ error: conversation.error }, { status: 500 });
  }

  const accessToken = connection.accessToken;

  // The components are built here, from the template this workspace has
  // stored, rather than taken from the request. The composer used to send
  // a hardcoded empty array, so a template with an image header went out
  // with no header at all and Meta refused it with 132012 — "expected
  // IMAGE, received UNKNOWN" — and one with a body variable was refused
  // with 132000. The same bug the campaign sender had, one screen over.
  //
  // Building them server-side is also the only safe way round: a browser
  // that could name its own components could point a header at any URL it
  // liked and have it sent from this workspace's number.
  let components: MetaTemplateComponent[] = [];
  let templateCategory: string | null = null;

  if (isTemplate) {
    const built = await templateComponents(supabase, {
      orgId: body.orgId,
      name: body.templateName!,
      language: body.language!,
      variables: Array.isArray(body.variables) ? body.variables.map(String) : [],
    });

    if ("error" in built) {
      return NextResponse.json({ error: built.error }, { status: 400 });
    }
    components = built.components;
    templateCategory = built.category;
  }

  try {
    const messageType = isTemplate ? "template" : "text";
    // Who sent it, for the Reports page: everything through this route is a
    // person in the inbox, never a bot.
    const content = isTemplate
      ? { template_name: body.templateName, language: body.language, components, sent_by: user.id }
      : { body: body.body, sent_by: user.id };

    const result = isTemplate
      ? await sendTemplateMessage(
          connection.phoneNumberId,
          contact.wa_id,
          body.templateName!,
          body.language!,
          components,
          accessToken,
          { category: templateCategory }
        )
      : await sendTextMessage(connection.phoneNumberId, contact.wa_id, body.body!, accessToken);

    const waMessageId = result.messages[0]?.id ?? null;

    const { data: message, error: messageError } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversation.id,
        direction: "outbound",
        type: messageType,
        content,
        wa_message_id: waMessageId,
        status: "sent",
      })
      .select()
      .single();

    if (messageError) {
      console.error("Message sent to Meta but failed to log it", messageError);
    }

    // A human just replied. Stand the AI assistant down if it is configured
    // to — but only if the assistant was the thing answering. A keyword
    // chatbot is a different feature with its own on switch, and pausing it
    // because an agent typed one message is not what anyone asked for.
    //
    // The flow position is deliberately left alone: pausing should not throw
    // away where a parked conversation had got to.
    const standDown = await assistantShouldStandDown(supabase, body.orgId, conversation.id);

    await supabase
      .from("conversations")
      .update({
        last_message_at: new Date().toISOString(),
        ...(standDown ? { bot_enabled: false, ai_mode: "human" as const } : {}),
      })
      .eq("id", conversation.id);

    if (standDown) {
      // Silent automation is the hardest kind of bug to report, so leave a
      // line in the timeline saying what happened and why.
      await supabase.from("conversation_events").insert({
        org_id: body.orgId,
        conversation_id: conversation.id,
        kind: "mode",
        label: "AI paused — a human replied",
      });
    }

    return NextResponse.json({ message });
  } catch (error) {
    if (error instanceof MetaApiError) {
      // The composer renders `error` verbatim, so it has to be the sentence
      // that names the fix — not the label "Meta API error" over raw JSON.
      console.error("Meta rejected an operator send", error.body);
      return NextResponse.json({ error: describeMetaError(error.status, error.body) }, { status: 502 });
    }
    if (error instanceof InvalidAccessTokenError) {
      // Stored before the paste-time check existed, or edited since. Either
      // way the operator needs the sentence, not "Failed to send message".
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Failed to send WhatsApp message", error);
    return NextResponse.json({ error: "Failed to send message" }, { status: 500 });
  }
}

/**
 * The thread this message belongs in.
 *
 * This used to be a one-line upsert naming `org_id,contact_id` as the
 * conflict target. The multi-number migration replaced that constraint with
 * one over `(org_id, contact_id, connection_id)`, and Postgres rejects an
 * ON CONFLICT clause whose target no longer exists — so every send from the
 * inbox failed with "Failed to resolve conversation" and no clue why.
 *
 * Written out longhand instead, because the right answer differs per caller:
 * the composer already knows its thread, and a workspace with two numbers
 * has two threads with the same person that must not be merged.
 */
async function resolveConversation(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: {
    orgId: string;
    contactId: string;
    connectionId: string;
    conversationId: string | null;
  }
): Promise<{ id: string } | { error: string }> {
  // The caller named a thread. Checked against the org and the contact
  // before it is believed — it arrives from the browser.
  if (input.conversationId) {
    const { data } = await supabase
      .from("conversations")
      .select("id")
      .eq("id", input.conversationId)
      .eq("org_id", input.orgId)
      .eq("contact_id", input.contactId)
      .maybeSingle();
    if (data) return { id: data.id };
  }

  // The thread this person has on the number being replied from. An error
  // here means the column is not there yet, which is a database behind the
  // migrations rather than a reason to refuse the send.
  const onNumber = await supabase
    .from("conversations")
    .select("id")
    .eq("org_id", input.orgId)
    .eq("contact_id", input.contactId)
    .eq("connection_id", input.connectionId)
    .maybeSingle();

  if (onNumber.data) return { id: onNumber.data.id };
  const columnMissing = onNumber.error !== null;

  if (columnMissing) {
    const anyThread = await supabase
      .from("conversations")
      .select("id")
      .eq("org_id", input.orgId)
      .eq("contact_id", input.contactId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (anyThread.data) return { id: anyThread.data.id };
  }

  const row = {
    org_id: input.orgId,
    contact_id: input.contactId,
    ...(columnMissing ? {} : { connection_id: input.connectionId }),
  };

  const created = await supabase.from("conversations").insert(row).select("id").maybeSingle();
  if (created.data) return { id: created.data.id };

  // 23505: something inserted the same thread between the select and the
  // insert — an inbound message arriving while an agent typed. Read it back
  // rather than reporting a collision as a failure.
  if (created.error?.code === "23505") {
    const existing = await supabase
      .from("conversations")
      .select("id")
      .eq("org_id", input.orgId)
      .eq("contact_id", input.contactId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (existing.data) return { id: existing.data.id };
  }

  console.error("Could not resolve a conversation to send into", created.error);
  return {
    error: created.error
      ? `Could not open a conversation: ${created.error.message}${
          created.error.code ? ` (${created.error.code})` : ""
        }`
      : "Could not open a conversation for this contact.",
  };
}

/**
 * Whether the AI assistant should stop answering because a person just did.
 *
 * True only when a live assistant is set to stand down AND the assistant was
 * what last answered this conversation. Anything else — a keyword chatbot, an
 * FAQ entry, an automation, or nothing at all — is left running.
 */
async function assistantShouldStandDown(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  conversationId: string
): Promise<boolean> {
  const [{ data: assistants }, { data: lastRun }] = await Promise.all([
    supabase
      .from("ai_assistants")
      .select("id")
      .eq("org_id", orgId)
      .eq("is_active", true)
      .eq("stop_on_human", true)
      .limit(1),
    supabase
      .from("bot_runs")
      .select("matched_kind")
      .eq("conversation_id", conversationId)
      .in("outcome", ["replied", "handoff"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (!assistants || assistants.length === 0) return false;
  return lastRun?.matched_kind === "assistant";
}

/**
 * The components for a template this workspace owns.
 *
 * Looked up by name and language together, because the same name exists
 * once per language and sending the wrong one is a 404 from Meta naming
 * nothing. Scoped to the org, so naming another workspace's template
 * finds nothing rather than sending it.
 */
/** What a send needs off a template row. */
interface SendTemplateRow {
  category?: string | null;
  body_text: string | null;
  header_format: string | null;
  header_text: string | null;
  header_media_url: string | null;
  components_json: unknown;
  /** Absent on a database without the carousel migration. */
  cards?: unknown;
}

async function templateComponents(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: { orgId: string; name: string; language: string; variables: string[] }
): Promise<{ components: MetaTemplateComponent[]; category: string | null } | { error: string }> {
  // With the carousel cards, and again without them where the database
  // has not had that migration — naming a column Postgres does not have
  // fails the whole query, and this one is on the path of every single
  // template send through the API.
  const { data: template } = await selectWithCards<SendTemplateRow>(
    "category, body_text, header_format, header_text, header_media_url, components_json",
    (fields) =>
      supabase
        .from("message_templates")
        .select(fields)
        .eq("org_id", input.orgId)
        .eq("name", input.name)
        .eq("language", input.language)
        .maybeSingle() as unknown as PromiseLike<SelectOutcome<SendTemplateRow>>
  );

  if (!template) {
    return {
      error: `This workspace has no approved template called ${input.name} in ${input.language}. Press Sync on the Templates screen if you created it in WhatsApp Manager.`,
    };
  }

  // Meta's own copy first, then our columns — the same resolution the
  // campaign sender uses, so a template synced from WhatsApp Manager
  // sends correctly whether or not anybody has pressed Sync since.
  const built = buildTemplateComponents(resolveTemplateShape(template), input.variables);
  if (!built.ok) return { error: built.error };

  return { components: built.components, category: template.category ?? null };
}


/**
 * A human reply on an Instagram thread.
 *
 * Returns null when the conversation is not an Instagram one, so the
 * WhatsApp path continues untouched — the common case pays one column
 * read and nothing else.
 *
 * Instagram has no templates and no way out of the 24-hour window, so a
 * thread that has gone quiet for a day cannot be reopened by the
 * business at all. Saying that plainly beats sending into a refusal and
 * reporting Meta's error code.
 */
async function replyOnInstagram(
  supabase: SupabaseClient<Database>,
  input: {
    orgId: string;
    conversationId: string;
    contactId: string;
    body: string;
    isTemplate: boolean;
    /** The person replying, recorded for the Reports page. */
    sentBy: string;
  }
): Promise<NextResponse | null> {
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id, channel, instagram_connection_id, last_inbound_at")
    .eq("id", input.conversationId)
    .eq("org_id", input.orgId)
    .maybeSingle();

  if (!conversation || conversation.channel !== "instagram") return null;

  if (input.isTemplate) {
    return NextResponse.json(
      { error: "Instagram has no approved templates — send a normal message instead." },
      { status: 400 }
    );
  }
  if (!input.body.trim()) {
    return NextResponse.json({ error: "Write something to send." }, { status: 400 });
  }

  if (!withinMessagingWindow(conversation.last_inbound_at)) {
    return NextResponse.json(
      {
        error:
          "Instagram only allows a reply within 24 hours of the person's last message, and there is no template to fall back on. They have to write again first.",
      },
      { status: 400 }
    );
  }

  const [{ data: contact }, { data: connection }] = await Promise.all([
    supabase
      .from("contacts")
      .select("ig_user_id")
      .eq("id", input.contactId)
      .eq("org_id", input.orgId)
      .maybeSingle(),
    supabase
      .from("instagram_connections")
      .select("ig_user_id, access_token_encrypted, status")
      .eq("id", conversation.instagram_connection_id ?? "")
      .maybeSingle(),
  ]);

  if (!contact?.ig_user_id) {
    return NextResponse.json(
      { error: "This contact has no Instagram account on file." },
      { status: 400 }
    );
  }
  if (!connection || connection.status !== "active") {
    return NextResponse.json(
      { error: "That Instagram account is no longer connected." },
      { status: 400 }
    );
  }

  const outcome = await sendInstagramMessage({
    igUserId: connection.ig_user_id,
    recipient: { id: contact.ig_user_id },
    text: input.body,
    token: decryptToken(connection.access_token_encrypted),
  });

  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error }, { status: 502 });
  }

  const now = new Date().toISOString();
  const { data: message } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversation.id,
      org_id: input.orgId,
      channel: "instagram",
      direction: "outbound",
      type: "text",
      content: { body: input.body, sent_by: input.sentBy },
      status: "sent",
    })
    .select()
    .single();

  await supabase
    .from("conversations")
    .update({ last_message_at: now })
    .eq("id", conversation.id);

  return NextResponse.json({ message });
}
