import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { resolveConnection } from "@/lib/connections";
import {
  MetaApiError,
  InvalidAccessTokenError,
  describeMetaError,
  sendTemplateMessage,
  sendTextMessage,
  type MetaTemplateComponent,
} from "@/lib/meta-whatsapp";
import { buildTemplateComponents } from "@/lib/template-components";
import { resolveTemplateShape } from "@/lib/template-unpack";
import { selectWithCards, type SelectOutcome } from "@/lib/template-fetch";
import { handleEvent } from "@/lib/event-runner";
import { SERVICE_WINDOW_MS } from "@/lib/scheduled-message";
import { templateHandoverFields, templateManagerUrl } from "@/lib/meta-links";
import { LEAD_STAGES, type LeadStage } from "@/types/portal";
import type { FlowEdge, FlowNode } from "@/types/flow";
import {
  BadArgument,
  boundedInt,
  oneOf,
  optionalString,
  optionalStrings,
  requiredString,
  waId,
} from "./tools.ts";

// Running one tool against one workspace.
//
// Every query here is scoped by org_id by hand. The caller is an API key,
// not a signed-in person, so there is no session for row-level security to
// scope to — the service-role client sees everything, and the only thing
// standing between workspaces is the .eq("org_id", …) on each query. They
// are written out one by one for that reason rather than hidden behind a
// helper that could be called without one.
//
// Tools answer in prose, not JSON. The reader is a language model that has
// to relay the answer to a person, and a sentence survives that trip
// better than a record it has to describe.

export interface ToolContext {
  orgId: string;
  /** The panel's own origin, for the links a tool hands back. */
  appUrl: string;
}

export interface ToolOutcome {
  text: string;
  /** Business-logic failure: feedback the model can act on, not a crash. */
  isError?: boolean;
}

type Admin = ReturnType<typeof createAdminClient>;

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolOutcome> {
  const admin = createAdminClient();

  try {
    switch (name) {
      case "workspace_summary":
        return await workspaceSummary(admin, ctx);
      case "list_contacts":
        return await listContacts(admin, ctx, args);
      case "get_contact":
        return await getContact(admin, ctx, args);
      case "list_conversations":
        return await listConversations(admin, ctx, args);
      case "read_conversation":
        return await readConversation(admin, ctx, args);
      case "send_whatsapp_message":
        return await sendMessage(admin, ctx, args);
      case "send_template_message":
        return await sendTemplate(admin, ctx, args);
      case "create_contact":
        return await createContact(admin, ctx, args);
      case "update_contact":
        return await updateContact(admin, ctx, args);
      case "list_templates":
        return await listTemplates(admin, ctx, args);
      case "draft_template":
        return await draftTemplate(admin, ctx, args);
      case "list_chatbots":
        return await listChatbots(admin, ctx);
      case "create_chatbot":
        return await createChatbot(admin, ctx, args);
      case "list_campaigns":
        return await listCampaigns(admin, ctx, args);
      case "trigger_event":
        return await triggerEvent(ctx, args);
      default:
        return { text: `There is no tool called ${name}.`, isError: true };
    }
  } catch (error) {
    if (error instanceof BadArgument) return { text: error.message, isError: true };
    if (error instanceof MetaApiError) {
      console.error("MCP: Meta refused a send", error.body);
      return { text: describeMetaError(error.status, error.body), isError: true };
    }
    if (error instanceof InvalidAccessTokenError) {
      return { text: error.message, isError: true };
    }
    console.error(`MCP: ${name} failed`, error);
    return {
      text: "That could not be done just now. Try again in a moment.",
      isError: true,
    };
  }
}

// --------------------------------------------------------------- reading

async function workspaceSummary(admin: Admin, ctx: ToolContext): Promise<ToolOutcome> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [contacts, optedOut, recent, open, waiting, templates] = await Promise.all([
    admin.from("contacts").select("id", { count: "exact", head: true }).eq("org_id", ctx.orgId),
    admin
      .from("contacts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ctx.orgId)
      .eq("opted_out", true),
    admin
      .from("messages")
      .select("direction")
      .eq("org_id", ctx.orgId)
      .gte("created_at", weekAgo)
      .limit(5000),
    admin
      .from("conversations")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ctx.orgId)
      .eq("status", "open"),
    admin
      .from("conversations")
      .select("id", { count: "exact", head: true })
      .eq("org_id", ctx.orgId)
      .eq("needs_human", true),
    admin
      .from("message_templates")
      .select("status")
      .eq("org_id", ctx.orgId)
      .limit(500),
  ]);

  const inbound = (recent.data ?? []).filter((row) => row.direction === "inbound").length;
  const outbound = (recent.data ?? []).length - inbound;
  const approved = (templates.data ?? []).filter((row) => row.status === "approved").length;

  return {
    text: [
      `Contacts: ${contacts.count ?? 0}${optedOut.count ? ` (${optedOut.count} opted out)` : ""}`,
      `Messages in the last 7 days: ${inbound} received, ${outbound} sent`,
      `Open conversations: ${open.count ?? 0}`,
      `Waiting for a human: ${waiting.count ?? 0}`,
      `Approved templates: ${approved} of ${(templates.data ?? []).length}`,
    ].join("\n"),
  };
}

/**
 * A search term PostgREST can be trusted with.
 *
 * `or()` takes a filter expression as a string, so a comma or a bracket
 * in a search term is syntax rather than text. The term comes from a
 * model, which will happily pass along whatever a customer wrote.
 */
function searchable(term: string): string {
  return term.replace(/[^\p{L}\p{N} @.+_-]/gu, "").trim();
}

async function listContacts(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const limit = boundedInt(args, "limit", 25, 1, 100);
  const search = optionalString(args, "search", 80);
  const tag = optionalString(args, "tag", 60);
  const stage = oneOf(args, "stage", LEAD_STAGES);

  let query = admin
    .from("contacts")
    .select("wa_id, name, tags, lead_stage, opted_out, created_at")
    .eq("org_id", ctx.orgId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (search) {
    const safe = searchable(search);
    if (safe) query = query.or(`name.ilike.%${safe}%,wa_id.ilike.%${safe}%`);
  }
  if (tag) query = query.contains("tags", [tag]);
  if (stage) query = query.eq("lead_stage", stage);

  const { data, error } = await query;
  if (error) throw error;
  if (!data || data.length === 0) return { text: "No contacts match that." };

  const lines = data.map((row) => {
    const bits = [`+${row.wa_id}`, row.name || "(no name)", row.lead_stage];
    if (row.tags?.length) bits.push(`tags: ${row.tags.join(", ")}`);
    if (row.opted_out) bits.push("OPTED OUT");
    return `- ${bits.join(" · ")}`;
  });
  return { text: `${data.length} contact${data.length === 1 ? "" : "s"}:\n${lines.join("\n")}` };
}

/** The contact row every tool that takes a phone number starts from. */
async function findContact(admin: Admin, orgId: string, phone: string) {
  const id = waId(phone);
  const { data } = await admin
    .from("contacts")
    .select("id, wa_id, name, tags, lead_stage, opted_out, created_at")
    .eq("org_id", orgId)
    .eq("wa_id", id)
    .maybeSingle();
  return { id, row: data };
}

/** The thread with this person, and when they last wrote. */
async function findConversation(admin: Admin, orgId: string, contactId: string) {
  const { data } = await admin
    .from("conversations")
    .select("id, status, last_inbound_at, last_message_at, needs_human, connection_id")
    .eq("org_id", orgId)
    .eq("contact_id", contactId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  return data;
}

/** Whether WhatsApp will carry a free-form message right now, and for how long. */
function windowState(lastInboundAt: string | null | undefined): string {
  if (!lastInboundAt) {
    return "They have never written in, so only an approved template can reach them.";
  }
  const left = Date.parse(lastInboundAt) + SERVICE_WINDOW_MS - Date.now();
  if (Number.isNaN(left) || left <= 0) {
    return "Their last message was over 24 hours ago, so only an approved template can reach them.";
  }
  const hours = Math.floor(left / (60 * 60 * 1000));
  const minutes = Math.floor((left % (60 * 60 * 1000)) / (60 * 1000));
  return `A normal message can be sent for another ${hours}h ${minutes}m.`;
}

async function getContact(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const phone = requiredString(args, "phone", 30);
  const { id, row } = await findContact(admin, ctx.orgId, phone);
  if (!row) return { text: `No contact with the number +${id}.`, isError: true };

  const conversation = await findConversation(admin, ctx.orgId, row.id);
  const lines = [
    `+${row.wa_id}${row.name ? ` — ${row.name}` : ""}`,
    `Stage: ${row.lead_stage}`,
    `Tags: ${row.tags?.length ? row.tags.join(", ") : "none"}`,
    row.opted_out ? "Opted out of messages — do not message them." : windowState(conversation?.last_inbound_at),
    `Added: ${row.created_at.slice(0, 10)}`,
  ];
  return { text: lines.join("\n") };
}

async function listConversations(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const limit = boundedInt(args, "limit", 20, 1, 50);
  const status = oneOf(args, "status", ["open", "closed", "needs_human"] as const);

  let query = admin
    .from("conversations")
    .select("id, contact_id, status, last_message_at, last_inbound_at, needs_human")
    .eq("org_id", ctx.orgId)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(limit);

  if (status === "needs_human") query = query.eq("needs_human", true);
  else if (status) query = query.eq("status", status);

  const { data, error } = await query;
  if (error) throw error;
  if (!data || data.length === 0) return { text: "No conversations match that." };

  // Named separately rather than as a nested select: the generated types
  // carry no relationships, so a join here would not be typed at all.
  const { data: people } = await admin
    .from("contacts")
    .select("id, wa_id, name")
    .eq("org_id", ctx.orgId)
    .in("id", data.map((row) => row.contact_id));

  const byId = new Map((people ?? []).map((row) => [row.id, row]));
  const lines = data.map((row) => {
    const person = byId.get(row.contact_id);
    const who = person ? `${person.name || "(no name)"} +${person.wa_id}` : "unknown contact";
    const when = row.last_message_at ? row.last_message_at.slice(0, 16).replace("T", " ") : "never";
    return `- ${who} · ${row.status}${row.needs_human ? " · NEEDS A HUMAN" : ""} · last activity ${when}`;
  });
  return { text: lines.join("\n") };
}

async function readConversation(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const phone = requiredString(args, "phone", 30);
  const limit = boundedInt(args, "limit", 30, 1, 100);
  const { id, row } = await findContact(admin, ctx.orgId, phone);
  if (!row) return { text: `No contact with the number +${id}.`, isError: true };

  const conversation = await findConversation(admin, ctx.orgId, row.id);
  if (!conversation) return { text: "There is no conversation with them yet." };

  const { data } = await admin
    .from("messages")
    .select("direction, type, content, created_at")
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false })
    .limit(limit);

  const messages = (data ?? []).slice().reverse();
  if (messages.length === 0) return { text: "That conversation has no messages." };

  const lines = messages.map((message) => {
    const who = message.direction === "inbound" ? row.name || `+${row.wa_id}` : "Business";
    const body = messageText(message.type, message.content);
    return `[${message.created_at.slice(0, 16).replace("T", " ")}] ${who}: ${body}`;
  });
  return { text: `${windowState(conversation.last_inbound_at)}\n\n${lines.join("\n")}` };
}

/** One line for whatever shape a stored message has. */
function messageText(type: string, content: Record<string, unknown>): string {
  const body = content.body ?? content.text ?? content.caption;
  if (typeof body === "string" && body.trim()) return body.trim();
  if (type === "template") {
    const name = content.template_name;
    return `(template: ${typeof name === "string" ? name : "unknown"})`;
  }
  return `(${type})`;
}

// --------------------------------------------------------------- sending

async function sendMessage(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const phone = requiredString(args, "phone", 30);
  const text = requiredString(args, "text", 4096);
  const { id, row } = await findContact(admin, ctx.orgId, phone);

  if (!row) {
    return {
      text: `No contact with the number +${id}. Add them with create_contact first — and note that somebody who has never written in can only be reached with an approved template.`,
      isError: true,
    };
  }
  if (row.opted_out) {
    return { text: `${row.name || `+${row.wa_id}`} has opted out of messages.`, isError: true };
  }

  const conversation = await findConversation(admin, ctx.orgId, row.id);
  const openUntil = conversation?.last_inbound_at
    ? Date.parse(conversation.last_inbound_at) + SERVICE_WINDOW_MS
    : 0;

  if (!openUntil || openUntil <= Date.now()) {
    return {
      text:
        "WhatsApp will not carry a normal message to them: " +
        windowState(conversation?.last_inbound_at) +
        " Use send_template_message with one of this workspace's approved templates instead.",
      isError: true,
    };
  }

  const connection = await resolveConnection(admin, ctx.orgId, {
    conversationId: conversation?.id ?? null,
  });
  if ("error" in connection) return { text: connection.error, isError: true };

  const result = await sendTextMessage(
    connection.phoneNumberId,
    row.wa_id,
    text,
    connection.accessToken
  );

  await admin.from("messages").insert({
    conversation_id: conversation!.id,
    org_id: ctx.orgId,
    direction: "outbound",
    type: "text",
    content: { body: text },
    wa_message_id: result.messages[0]?.id ?? null,
    status: "sent",
  });
  await admin
    .from("conversations")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", conversation!.id);

  return { text: `Sent to ${row.name || `+${row.wa_id}`}.` };
}

interface SendTemplateRow {
  body_text: string | null;
  header_format: string | null;
  header_text: string | null;
  header_media_url: string | null;
  components_json: unknown;
  cards?: unknown;
}

async function sendTemplate(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const phone = requiredString(args, "phone", 30);
  const name = requiredString(args, "template_name", 512);
  const language = optionalString(args, "language", 20);
  const variables = optionalStrings(args, "variables", 20) ?? [];

  const { id, row } = await findContact(admin, ctx.orgId, phone);
  if (!row) return { text: `No contact with the number +${id}.`, isError: true };
  if (row.opted_out) {
    return { text: `${row.name || `+${row.wa_id}`} has opted out of messages.`, isError: true };
  }

  // Named by language when one was given, otherwise whichever language of
  // that template this workspace has — a model rarely knows the code, and
  // refusing over a missing "en" is a refusal nobody can act on.
  let lookup = admin
    .from("message_templates")
    .select("name, language, status, category")
    .eq("org_id", ctx.orgId)
    .eq("name", name);
  if (language) lookup = lookup.eq("language", language);

  const { data: found } = await lookup.limit(2);
  if (!found || found.length === 0) {
    return {
      text: `This workspace has no template called ${name}${language ? ` in ${language}` : ""}. Call list_templates to see what there is.`,
      isError: true,
    };
  }
  const chosen = found.find((entry) => entry.status === "approved") ?? found[0];
  if (chosen.status !== "approved") {
    return {
      text: `The template ${name} is ${chosen.status}, and Meta only sends approved templates.`,
      isError: true,
    };
  }

  const { data: template } = await selectWithCards<SendTemplateRow>(
    "body_text, header_format, header_text, header_media_url, components_json",
    (fields) =>
      admin
        .from("message_templates")
        .select(fields)
        .eq("org_id", ctx.orgId)
        .eq("name", chosen.name)
        .eq("language", chosen.language)
        .maybeSingle() as unknown as PromiseLike<SelectOutcome<SendTemplateRow>>
  );
  if (!template) return { text: `Could not read the template ${name}.`, isError: true };

  const built = buildTemplateComponents(resolveTemplateShape(template), variables);
  if (!built.ok) return { text: built.error, isError: true };

  const conversation = await findConversation(admin, ctx.orgId, row.id);
  const connection = await resolveConnection(admin, ctx.orgId, {
    conversationId: conversation?.id ?? null,
  });
  if ("error" in connection) return { text: connection.error, isError: true };

  const components = built.components as MetaTemplateComponent[];
  const result = await sendTemplateMessage(
    connection.phoneNumberId,
    row.wa_id,
    chosen.name,
    chosen.language,
    components,
    connection.accessToken,
    { category: chosen.category ?? null }
  );

  // A template can open a conversation that does not exist yet, so the
  // thread is created here rather than assumed.
  const threadId = conversation?.id ?? (await openThread(admin, ctx.orgId, row.id, connection.id));
  if (threadId) {
    await admin.from("messages").insert({
      conversation_id: threadId,
      org_id: ctx.orgId,
      direction: "outbound",
      type: "template",
      content: { template_name: chosen.name, language: chosen.language, components },
      wa_message_id: result.messages[0]?.id ?? null,
      status: "sent",
    });
    await admin
      .from("conversations")
      .update({ last_message_at: new Date().toISOString() })
      .eq("id", threadId);
  }

  return { text: `Template ${chosen.name} sent to ${row.name || `+${row.wa_id}`}.` };
}

async function openThread(
  admin: Admin,
  orgId: string,
  contactId: string,
  connectionId: string
): Promise<string | null> {
  const { data } = await admin
    .from("conversations")
    .insert({ org_id: orgId, contact_id: contactId, connection_id: connectionId })
    .select("id")
    .maybeSingle();
  return data?.id ?? null;
}

// --------------------------------------------------------------- writing

async function createContact(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const phone = requiredString(args, "phone", 30);
  const name = optionalString(args, "name", 120);
  const tags = optionalStrings(args, "tags", 10) ?? [];
  const id = waId(phone);

  const existing = await findContact(admin, ctx.orgId, id);
  if (existing.row) {
    return { text: `+${id} is already a contact${existing.row.name ? ` (${existing.row.name})` : ""}.` };
  }

  const { error } = await admin.from("contacts").insert({
    org_id: ctx.orgId,
    wa_id: id,
    name: name ?? null,
    tags,
    source: "claude",
  });
  if (error) throw error;

  return {
    text: `Added +${id}${name ? ` as ${name}` : ""}. They have not written in, so only an approved template can reach them.`,
  };
}

async function updateContact(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const phone = requiredString(args, "phone", 30);
  const name = optionalString(args, "name", 120);
  const addTags = optionalStrings(args, "add_tags", 10);
  const stage = oneOf(args, "stage", LEAD_STAGES);

  const { id, row } = await findContact(admin, ctx.orgId, phone);
  if (!row) return { text: `No contact with the number +${id}.`, isError: true };

  const patch: { name?: string; tags?: string[]; lead_stage?: LeadStage } = {};
  if (name) patch.name = name;
  if (stage) patch.lead_stage = stage;
  if (addTags?.length) {
    // Added to what is there. A model asked to "tag them urgent" should
    // not quietly drop the tags somebody else put on last week.
    patch.tags = Array.from(new Set([...(row.tags ?? []), ...addTags]));
  }
  if (Object.keys(patch).length === 0) {
    return { text: "Nothing to change — give a name, tags or a stage.", isError: true };
  }

  const { error } = await admin
    .from("contacts")
    .update(patch)
    .eq("org_id", ctx.orgId)
    .eq("id", row.id);
  if (error) throw error;

  return { text: `Updated +${row.wa_id}.` };
}

// ------------------------------------------------------------- templates

async function listTemplates(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const limit = boundedInt(args, "limit", 50, 1, 100);
  const { data, error } = await admin
    .from("message_templates")
    .select("name, language, status, category, body_text")
    .eq("org_id", ctx.orgId)
    .order("name")
    .limit(limit);
  if (error) throw error;
  if (!data || data.length === 0) {
    return {
      text: "This workspace has no message templates yet. Use draft_template to prepare one for Meta's approval.",
    };
  }

  const lines = data.map((row) => {
    const variables = countVariables(row.body_text ?? "");
    const body = (row.body_text ?? "").replace(/\s+/g, " ").slice(0, 120);
    return `- ${row.name} (${row.language}) · ${row.status} · ${row.category} · ${variables} variable${variables === 1 ? "" : "s"}\n    ${body}`;
  });
  return { text: lines.join("\n") };
}

/** How many distinct {{n}} placeholders a template body carries. */
export function countVariables(body: string): number {
  const found = new Set(body.match(/\{\{\s*\d+\s*\}\}/g) ?? []);
  return found.size;
}

async function draftTemplate(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const name = requiredString(args, "name", 512).toLowerCase().replace(/[^a-z0-9_]+/g, "_");
  const body = requiredString(args, "body", 1024);
  const category = (oneOf(args, "category", ["marketing", "utility", "authentication"] as const) ??
    "utility").toUpperCase();
  const language = optionalString(args, "language", 20) ?? "en";
  const header = optionalString(args, "header", 60);
  const footer = optionalString(args, "footer", 60);
  const buttons = optionalStrings(args, "buttons", 3) ?? [];

  const { data: connection } = await admin
    .from("waba_connections")
    .select("waba_id")
    .eq("org_id", ctx.orgId)
    .limit(1)
    .maybeSingle();

  const fields = templateHandoverFields({ name, category, language, header, body, footer, buttons });
  const lines = fields.map((field) => `${field.label}: ${field.value}`);

  return {
    text: [
      "Meta only accepts new templates through its own form, so here is the template ready to paste.",
      "",
      ...lines,
      "",
      `Create it here: ${templateManagerUrl(connection?.waba_id)}`,
      `Then open ${ctx.appUrl}/templates and press Sync so this workspace can send it.`,
    ].join("\n"),
  };
}

// -------------------------------------------------------------- chatbots

async function listChatbots(admin: Admin, ctx: ToolContext): Promise<ToolOutcome> {
  const { data, error } = await admin
    .from("chatbot_flows")
    .select("name, trigger_type, trigger_value, is_active, nodes")
    .eq("org_id", ctx.orgId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  if (!data || data.length === 0) return { text: "There are no chatbots yet." };

  const lines = data.map((row) => {
    const trigger = row.trigger_value ? `${row.trigger_type}: ${row.trigger_value}` : row.trigger_type;
    const steps = Array.isArray(row.nodes) ? row.nodes.length : 0;
    return `- ${row.name} · ${trigger} · ${row.is_active ? "ON" : "off"} · ${steps} steps`;
  });
  return { text: lines.join("\n") };
}

async function createChatbot(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const name = requiredString(args, "name", 120);
  const keyword = requiredString(args, "keyword", 60);
  const reply = requiredString(args, "reply", 1024);
  const buttons = (optionalStrings(args, "buttons", 3) ?? []).map((title, index) => ({
    id: `btn_${index}`,
    title: title.slice(0, 20),
  }));

  // The same two-node graph the panel's own quick form produces, so this
  // bot opens in the builder like any other rather than in a shape only
  // this tool understands.
  const stamp = Date.now().toString(36);
  const triggerId = `on_message_${stamp}`;
  const replyId = `send_${stamp}`;

  const nodes: FlowNode[] = [
    {
      id: triggerId,
      kind: "on_message",
      position: { x: 120, y: 180 },
      data: { keywords: [keyword], fuzzy: false, sensitivity: 80 },
    },
    {
      id: replyId,
      kind: buttons.length ? "send_buttons" : "send_text",
      position: { x: 470, y: 180 },
      data: buttons.length ? { body: reply, footer: "", buttons } : { body: reply },
    },
  ];
  const edges: FlowEdge[] = [
    { id: `e_${stamp}`, source: triggerId, target: replyId, sourceHandle: null },
  ];

  const { data, error } = await admin
    .from("chatbot_flows")
    .insert({
      org_id: ctx.orgId,
      name,
      trigger_type: "keyword",
      trigger_value: keyword,
      nodes,
      edges,
      entry_node_id: triggerId,
      is_active: false,
    })
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return { text: "Another live chatbot already answers that keyword.", isError: true };
    }
    throw error;
  }

  return {
    text:
      `Created the chatbot "${name}" for the keyword "${keyword}". It is switched OFF so it can be checked first.\n` +
      `Review and turn it on here: ${ctx.appUrl}/chatbot${data?.id ? `?flow=${data.id}` : ""}`,
  };
}

// ------------------------------------------------------- campaigns, events

async function listCampaigns(
  admin: Admin,
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const limit = boundedInt(args, "limit", 20, 1, 50);
  const { data, error } = await admin
    .from("campaigns")
    .select("name, status, scheduled_at, started_at, completed_at, created_at")
    .eq("org_id", ctx.orgId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  if (!data || data.length === 0) return { text: "There are no campaigns yet." };

  const lines = data.map((row) => {
    const when = row.completed_at ?? row.started_at ?? row.scheduled_at ?? row.created_at;
    return `- ${row.name} · ${row.status} · ${when.slice(0, 16).replace("T", " ")}`;
  });
  return { text: lines.join("\n") };
}

async function triggerEvent(
  ctx: ToolContext,
  args: Record<string, unknown>
): Promise<ToolOutcome> {
  const event = requiredString(args, "event", 120);
  const phone = optionalString(args, "phone", 30);
  const name = optionalString(args, "name", 120);
  const data = args.data;

  const result = await handleEvent({
    orgId: ctx.orgId,
    name: event,
    data:
      typeof data === "object" && data !== null && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {},
    phone: phone ? waId(phone) : "",
    contactName: name ?? "",
    source: "api",
  });

  if (!result.eventId) {
    return { text: result.problem ?? "The event could not be recorded.", isError: true };
  }
  if (result.matched === 0) {
    return {
      text: `Recorded "${event}". No automation is listening for it, so nothing was sent.`,
    };
  }
  return {
    text: `Recorded "${event}" and ran ${result.matched} automation${result.matched === 1 ? "" : "s"}.${
      result.problem ? ` One had a problem: ${result.problem}` : ""
    }`,
  };
}
