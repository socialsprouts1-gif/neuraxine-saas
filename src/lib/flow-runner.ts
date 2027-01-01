import "server-only";
import type { FlowGraph, FlowNode } from "@/types/flow";
import type { ChatbotFlow } from "@/types/portal";
import {
  answerAccepted,
  buttonsOf,
  checkCondition,
  delayMs,
  entryNode,
  findNode,
  graphOf,
  handleIdsOf,
  interpolate,
  isWaitingNode,
  nextNode,
  sectionsOf,
  triggerListensOn,
  triggerMatches,
  waitForTypedAnswer,
  INLINE_DELAY_LIMIT_MS,
  type FlowVariables,
} from "@/lib/flow-engine";
import {
  describeMetaError,
  MetaApiError,
  sendContactCard,
  sendCtaUrl,
  sendInteractiveButtons,
  sendInteractiveList,
  sendLocationMessage,
  sendMediaMessage,
  sendTemplateMessage,
  sendTextMessage,
  type MetaMediaType,
} from "@/lib/meta-whatsapp";
import { generateAssistantReply } from "@/lib/ai-assistant";
import { coordsFromMapsUrl, locationProblem, mediaProblem } from "@/lib/media-kinds";
import { FORM_SEND_COLUMNS, sendFormToContact } from "@/lib/form-send";
import { normaliseWaNumber } from "@/lib/whatsapp-link";
import { recordOutboundTemplate } from "@/lib/outbound-log";
import { nodeDef } from "@/types/flow";
import type { OrgConnection, RunnerClient } from "@/lib/whatsapp-send";

// The I/O half of the flow runtime. flow-engine.ts decides where to go; this
// performs the sends, writes the side effects, and knows when to stop.
//
// A run walks the graph until it reaches a node that waits for the customer,
// a terminal node, or the step budget. The budget exists because a graph can
// contain a cycle — the builder does not stop you drawing one — and an
// unbounded walk would hold the webhook open until the platform killed it.

const MAX_STEPS = 25;

export interface FlowContext {
  supabase: RunnerClient;
  connection: OrgConnection;
  orgId: string;
  conversationId: string;
  contactId: string;
  contactWaId: string;
  contactName: string | null;
  orgName: string;
  /** Text of the message that started this run, already extracted. */
  inboundText: string;
  /** Button or list-row id the customer tapped, if any. */
  buttonId: string | null;
}

export interface FlowOutcome {
  /** Nodes we executed, oldest first — the audit trail for one run. */
  executed: { id: string; kind: string }[];
  /** Last thing sent, for the bot_runs summary. */
  lastReply: string | null;
  /** Node the conversation now waits at, or null when the flow ended. */
  parkedAt: string | null;
  error: string | null;
  handedOff: boolean;
  /** Set when a Delay parked the run for longer than we run inline. */
  resumeAt: string | null;
  /**
   * Where the scheduler should pick the flow back up. Distinct from
   * parkedAt, which means "waiting for the customer" — this one means
   * "waiting for the clock", and the two resume differently.
   */
  resumeNodeId: string | null;
}

/**
 * Decides whether an inbound message starts this flow, and from which node.
 * Returns null when the flow does not apply.
 */
export function flowEntryFor(
  flow: ChatbotFlow,
  text: string,
  connectionId: string | null = null
): FlowNode | null {
  const graph = graphOf(flow);
  const start = entryNode(graph, (flow as ChatbotFlow & { entry_node_id?: string | null }).entry_node_id);
  if (!start) return null;

  // A graph whose entry is a trigger node only fires when the trigger
  // matches; one without a trigger (a flow built in the old simple form)
  // relies on the flow's own trigger_type, checked by the caller.
  if (start.kind === "on_message") {
    // The number comes first: a trigger set to listen on one number must
    // stay silent on the others however well the keywords match.
    if (!triggerListensOn(start, connectionId)) return null;
    return triggerMatches(start, text) ? start : null;
  }
  return start;
}

/**
 * Resumes a conversation parked at a waiting node, given the customer's
 * reply. Returns the node to continue from, or null when the reply did not
 * satisfy the node — in which case the caller re-asks.
 */
export async function resumeFrom(
  graph: FlowGraph,
  parkedNode: FlowNode,
  context: FlowContext,
  variables: FlowVariables
): Promise<{
  next: FlowNode | null;
  variables: FlowVariables;
  reask: string | null;
  /** Stay parked and say nothing — see waitForTypedAnswer. */
  hold?: boolean;
}> {
  if (waitForTypedAnswer(parkedNode, context.inboundText, context.buttonId)) {
    return { next: null, variables, reask: null, hold: true };
  }
  if (parkedNode.kind === "ask_question" || parkedNode.kind === "ask_location") {
    const answer =
      parkedNode.kind === "ask_location" ? context.inboundText || "shared" : context.inboundText;

    if (!answerAccepted(parkedNode, answer)) {
      const retry = String(parkedNode.data.retry ?? "").trim();
      return { next: null, variables, reask: retry || String(parkedNode.data.body ?? "") };
    }

    const name = String(parkedNode.data.variable ?? "answer");
    const updated = { ...variables, [name]: answer };
    return { next: nextNode(graph, parkedNode.id, null), variables: updated, reask: null };
  }

  // Buttons and lists: the tapped outlet decides the path. A typed reply
  // that matches no outlet leaves the flow — better than trapping someone
  // who asked something else entirely.
  const handles = handleIdsOf(parkedNode);
  const tapped =
    handles.find((h) => h.id === context.buttonId) ??
    handles.find((h) => h.label.toLowerCase() === context.inboundText.trim().toLowerCase());

  if (!tapped) return { next: null, variables, reask: null };
  return { next: nextNode(graph, parkedNode.id, tapped.id), variables, reask: null };
}

/**
 * Walks the graph from `start`, executing each node.
 *
 * Never throws: a flow that errors mid-walk records what it managed and
 * stops, so the customer is not left mid-conversation with no explanation
 * in the log.
 */
export async function runFlow(
  graph: FlowGraph,
  start: FlowNode,
  context: FlowContext,
  initialVariables: FlowVariables
): Promise<FlowOutcome> {
  const outcome: FlowOutcome = {
    executed: [],
    lastReply: null,
    parkedAt: null,
    resumeNodeId: null,
    error: null,
    handedOff: false,
    resumeAt: null,
  };

  // Who is writing, and what they wrote, available to every node without
  // a Fetch Contact in front of it.
  //
  // It matters most where the flow is about somebody else: a message to a
  // parent that says which teacher reported it is a message the parent can
  // reply to sensibly, and the teacher's name is only knowable here.
  let variables: FlowVariables = {
    message: context.inboundText ?? "",
    "sender.name": context.contactName ?? "",
    "sender.wa_id": context.contactWaId ?? "",
    ...initialVariables,
  };
  let current: FlowNode | null = start;
  let steps = 0;

  while (current && steps < MAX_STEPS) {
    // Narrowed once per iteration: `current` is reassigned inside the try,
    // so TypeScript widens it back to nullable for the catch handler.
    const node: FlowNode = current;
    steps += 1;
    outcome.executed.push({ id: node.id, kind: node.kind });

    try {
      const step = await executeNode(node, context, variables);
      variables = step.variables;
      if (step.reply) outcome.lastReply = step.reply;
      if (step.handedOff) outcome.handedOff = true;
      if (step.resumeAt) {
        outcome.resumeAt = step.resumeAt;
        // The node after the delay is where time resumes the flow. Recorded
        // now because once the loop breaks the graph position is lost.
        outcome.resumeNodeId = nextNode(graph, node.id, null)?.id ?? null;
      }

      if (step.stop) {
        current = null;
        break;
      }

      if (isWaitingNode(node)) {
        outcome.parkedAt = node.id;
        break;
      }

      current = nextNode(graph, node.id, step.nextHandle ?? null);
    } catch (error) {
      // describeMetaError exists precisely so this never reads as a JSON
      // envelope. A tenant seeing "(#131030) Recipient phone number not in
      // allowed list" inside braces cannot act on it; the sentence it maps
      // to names the screen in Meta where the fix lives.
      outcome.error =
        error instanceof MetaApiError
          ? `${describeMetaError(error.status, error.body)} (at the ${nodeLabel(node.kind)} step)`
          : error instanceof Error
            ? `${node.kind}: ${error.message}`
            : `${node.kind}: unknown failure`;
      break;
    }
  }

  if (steps >= MAX_STEPS && !outcome.error) {
    outcome.error = `Stopped after ${MAX_STEPS} steps — the flow probably contains a loop.`;
  }

  await persistVariables(context, variables);
  return outcome;
}

// --- one node --------------------------------------------------------------

interface StepResult {
  variables: FlowVariables;
  reply?: string | null;
  stop?: boolean;
  handedOff?: boolean;
  resumeAt?: string | null;
  /** Which outlet to follow. undefined means the default. */
  nextHandle?: string | null;
}

async function executeNode(
  node: FlowNode,
  context: FlowContext,
  variables: FlowVariables
): Promise<StepResult> {
  const { connection, contactWaId } = context;
  const text = (key: string) => interpolate(String(node.data[key] ?? ""), variables);

  switch (node.kind) {
    case "on_message":
      return { variables };

    case "send_text": {
      const body = text("body");
      if (!body) return { variables };
      const result = await sendTextMessage(connection.phoneNumberId, contactWaId, body, connection.accessToken);
      await logOutbound(context, "text", { body }, result.messages[0]?.id ?? null);
      return { variables, reply: body };
    }

    case "send_buttons": {
      const body = text("body");
      const buttons = buttonsOf(node);
      if (!body || buttons.length === 0) return { variables };
      const result = await sendInteractiveButtons(
        connection.phoneNumberId,
        contactWaId,
        body,
        buttons,
        connection.accessToken
      );
      await logOutbound(context, "interactive", { body, buttons }, result.messages[0]?.id ?? null);
      return { variables, reply: body };
    }

    case "send_list": {
      const body = text("body");
      const sections = sectionsOf(node);
      if (!body || sections.length === 0) return { variables };
      const result = await sendInteractiveList(
        connection.phoneNumberId,
        contactWaId,
        body,
        String(node.data.buttonText ?? "View options"),
        sections,
        connection.accessToken,
        { footer: text("footer") || undefined }
      );
      await logOutbound(context, "interactive", { body, sections }, result.messages[0]?.id ?? null);
      return { variables, reply: body };
    }

    case "send_media": {
      const url = text("url");
      if (!url) return { variables };
      const mediaType = String(node.data.mediaType ?? "image") as MetaMediaType;

      // Checked here rather than discovered as Meta's 400, which names a
      // numeric code and not a file — and arrives after the bot has already
      // moved on to its next node.
      const wrong = mediaProblem(mediaType, url);
      if (wrong) {
        console.warn(`Flow ${node.id} did not send its media: ${wrong}`);
        return { variables };
      }

      const caption = text("caption");
      const result = await sendMediaMessage(
        connection.phoneNumberId,
        contactWaId,
        mediaType,
        url,
        connection.accessToken,
        { caption: caption || undefined, filename: String(node.data.filename ?? "") || undefined }
      );
      await logOutbound(context, mediaType, { link: url, caption }, result.messages[0]?.id ?? null);
      return { variables, reply: caption || `[${mediaType}]` };
    }

    case "send_location": {
      // The link is read first, because that is what somebody actually has
      // — the two number boxes are there for the rare case of knowing the
      // coordinates and for correcting what the link gave.
      const fromUrl = coordsFromMapsUrl(text("mapsUrl"));
      const latitude = fromUrl ? fromUrl.latitude : Number(text("latitude"));
      const longitude = fromUrl ? fromUrl.longitude : Number(text("longitude"));

      // Refused rather than defaulted: 0,0 is a real place, in the
      // Atlantic, and sending somebody there is worse than sending nothing.
      if (locationProblem({ latitude, longitude })) return { variables };

      const name = text("name");
      const address = text("address");

      const result = await sendLocationMessage(
        connection.phoneNumberId,
        contactWaId,
        { latitude, longitude, name, address },
        connection.accessToken
      );
      await logOutbound(
        context,
        "location",
        { latitude, longitude, name, address },
        result.messages[0]?.id ?? null
      );
      return { variables, reply: name || address || `${latitude}, ${longitude}` };
    }

    case "send_contact": {
      const name = text("name");
      const phone = text("phone");
      if (!name || !phone) return { variables };

      const result = await sendContactCard(
        connection.phoneNumberId,
        contactWaId,
        {
          name,
          phone,
          organisation: text("organisation") || undefined,
          email: text("email") || undefined,
        },
        connection.accessToken
      );
      await logOutbound(context, "contacts", { name, phone }, result.messages[0]?.id ?? null);
      return { variables, reply: name };
    }

    case "send_cta": {
      const body = text("body");
      const url = text("url");
      const buttonText = String(node.data.buttonText ?? "");
      if (!body || !url || !buttonText) return { variables };
      const result = await sendCtaUrl(
        connection.phoneNumberId,
        contactWaId,
        body,
        buttonText,
        url,
        connection.accessToken,
        { footer: text("footer") || undefined }
      );
      await logOutbound(context, "interactive", { body, url, buttonText }, result.messages[0]?.id ?? null);
      return { variables, reply: body };
    }

    case "send_form": {
      const formId = String(node.data.formId ?? "").trim();
      if (!formId) return { variables };

      // The picker saves an id. A bot built before the picker existed saved
      // the form's name, so both still resolve — but only one of them
      // survives someone renaming the form.
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(formId);
      const query = context.supabase
        .from("whatsapp_flows")
        .select(FORM_SEND_COLUMNS)
        .eq("org_id", context.orgId);

      const { data: form } = await (isUuid ? query.eq("id", formId) : query.eq("name", formId))
        .maybeSingle();

      if (!form) {
        throw new Error(`No form called "${formId}" in this workspace.`);
      }

      // A blank body falls back to the form's own invitation, so the same
      // form introduces itself the same way wherever it is sent from.
      const sent = await sendFormToContact({
        supabase: context.supabase,
        connection,
        form,
        toWaId: contactWaId,
        contactId: context.contactId,
        conversationId: context.conversationId,
        orgId: context.orgId,
        source: "chatbot",
        body: text("body") || null,
        buttonText: String(node.data.buttonText ?? "") || null,
        lastInboundAt: null,
        // The flow is running because a message just arrived, so the
        // 24-hour window is open by definition.
        skipWindowCheck: true,
      });

      if (!sent.ok) throw new Error(sent.error ?? "The form could not be sent.");

      await logOutbound(
        context,
        "interactive",
        { body: sent.body ?? "", form_id: form.id, form_name: form.name },
        sent.waMessageId ?? null
      );
      return { variables, reply: sent.body ?? "" };
    }

    case "send_template": {
      const name = String(node.data.templateName ?? "").trim();
      if (!name) return { variables };
      const language = String(node.data.language ?? "en_US");
      const result = await sendTemplateMessage(
        connection.phoneNumberId,
        contactWaId,
        name,
        language,
        [],
        connection.accessToken
      );
      await logOutbound(
        context,
        "template",
        { template_name: name, language, source: "Automation" },
        result.messages[0]?.id ?? null
      );
      return { variables, reply: `Template: ${name}` };
    }

    case "send_product":
      // Deliberately inert: sending would need a catalogue linked to the
      // WABA, which nothing in this product creates yet. Failing loudly here
      // is better than a 400 from Meta that reads like a bug.
      throw new Error("Send Product needs a Meta commerce catalogue, which is not connected yet.");

    case "ask_question":
    case "ask_location": {
      const body = text("body");
      if (!body) return { variables };
      const result = await sendTextMessage(connection.phoneNumberId, contactWaId, body, connection.accessToken);
      await logOutbound(context, "text", { body }, result.messages[0]?.id ?? null);
      return { variables, reply: body };
    }

    case "condition":
      return { variables, nextHandle: checkCondition(node, variables) ? "true" : "false" };

    case "delay": {
      const ms = delayMs(node);
      if (ms <= INLINE_DELAY_LIMIT_MS) {
        await new Promise((resolve) => setTimeout(resolve, ms));
        return { variables };
      }
      // Park rather than hold the webhook open for minutes. resumeParkedFlows
      // comes back for it: on the app's own sweep while somebody has the
      // dashboard open, on the next inbound message for this workspace, and
      // on the daily cron as the backstop.
      return {
        variables,
        stop: true,
        resumeAt: new Date(Date.now() + ms).toISOString(),
      };
    }

    case "update_tag": {
      const tags = (Array.isArray(node.data.tags) ? node.data.tags : [])
        .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        .map((t) => interpolate(t, variables).trim());
      if (tags.length === 0) return { variables };

      const { data: contact } = await context.supabase
        .from("contacts")
        .select("tags")
        .eq("id", context.contactId)
        .maybeSingle();

      const existing = new Set(contact?.tags ?? []);
      if (String(node.data.action ?? "add") === "add") {
        tags.forEach((t) => existing.add(t));
      } else {
        tags.forEach((t) => existing.delete(t));
      }

      await context.supabase
        .from("contacts")
        .update({ tags: [...existing] })
        .eq("id", context.contactId);
      return { variables };
    }

    case "update_field": {
      const value = text("value").trim();
      if (!value) return { variables };
      await context.supabase.from("contacts").update({ name: value }).eq("id", context.contactId);
      return { variables };
    }

    case "fetch_contact": {
      const prefix = String(node.data.prefix ?? "contact");
      const { data: contact } = await context.supabase
        .from("contacts")
        .select("name, wa_id, tags")
        .eq("id", context.contactId)
        .maybeSingle();

      return {
        variables: {
          ...variables,
          [`${prefix}.name`]: contact?.name ?? "",
          [`${prefix}.wa_id`]: contact?.wa_id ?? "",
          [`${prefix}.tags`]: (contact?.tags ?? []).join(", "),
        },
      };
    }

    case "find_contact": {
      // Looking up somebody who is not the person messaging.
      //
      // The whole point of the node: a teacher writes in about a student,
      // and the student — and their parent's number — is a different row
      // from the teacher. Until this existed a flow could only ever read
      // and write the contact it was already talking to.
      const prefix = String(node.data.prefix ?? "found");
      const needle = text("search").trim();
      const searchIn = String(node.data.searchIn ?? "name");
      const fieldName = String(node.data.fieldName ?? "").trim();

      const miss = (problem: string) => ({
        variables: { ...variables, [`${prefix}.problem`]: problem },
        nextHandle: "not_found",
        reply: null,
      });

      if (!needle) return miss("Nothing was given to search for.");
      if (searchIn === "field" && !fieldName) {
        return miss("No saved detail was chosen to search in.");
      }

      let query = context.supabase
        .from("contacts")
        .select("id, name, wa_id, tags, custom_fields, opted_out")
        .eq("org_id", context.orgId);

      if (searchIn === "wa_id") {
        const number = normaliseWaNumber(needle);
        if (!number) return miss("That is not a phone number.");
        query = query.eq("wa_id", number);
      } else if (searchIn === "field") {
        query = query.eq(`custom_fields->>${fieldName}`, needle);
      } else {
        // Name is what a person actually types, so it matches loosely —
        // but only loosely enough to forgive a missing surname, never
        // enough to pick between two people (see below).
        query = query.ilike("name", `%${needle}%`);
      }

      // Three rather than one. The count is the safety rule: messaging the
      // wrong student's parent is far worse than messaging nobody, so two
      // matches is a refusal with a reason rather than a guess at the
      // first row.
      const { data: matches } = await query.limit(3);

      if (!matches || matches.length === 0) return miss(`Nobody found matching “${needle}”.`);
      if (matches.length > 1) {
        return miss(
          `More than one match for “${needle}” — ${matches
            .map((row) => row.name || row.wa_id)
            .join(", ")}. Be more specific.`
        );
      }

      const match = matches[0];
      const found: FlowVariables = {
        ...variables,
        [`${prefix}.id`]: match.id,
        [`${prefix}.name`]: match.name ?? "",
        [`${prefix}.wa_id`]: match.wa_id ?? "",
        [`${prefix}.tags`]: (match.tags ?? []).join(", "),
        [`${prefix}.problem`]: "",
      };

      // Every saved detail, under the same prefix, so a parent's number
      // kept as "parent_wa" reads as {{found.parent_wa}}.
      for (const [key, value] of Object.entries(match.custom_fields ?? {})) {
        found[`${prefix}.${key}`] = String(value ?? "");
      }

      return { variables: found, nextHandle: "found" };
    }

    case "notify_number": {
      // Messaging somebody who never wrote to us.
      //
      // Always a template. The person on the other end has not messaged
      // this number, so free text is refused by WhatsApp outside the
      // 24-hour window — and for a parent being told their child is not in
      // class, that window has never been open.
      const to = normaliseWaNumber(text("to"));
      const name = text("templateName").trim();
      const language = String(node.data.language ?? "en_US").trim() || "en_US";

      const fail = (problem: string) => ({
        variables: { ...variables, "notify.problem": problem },
        nextHandle: "failed",
        reply: null,
      });

      if (!to) return fail("No number to send to.");
      if (!to.match(/^\d{8,15}$/)) return fail(`“${to}” is not a usable phone number.`);
      if (!name) return fail("No template was chosen.");

      // Somebody who asked not to be messaged is not messaged, whoever
      // asked for it and however good the reason.
      const { data: target } = await context.supabase
        .from("contacts")
        .select("name, opted_out")
        .eq("org_id", context.orgId)
        .eq("wa_id", to)
        .maybeSingle();

      if (target?.opted_out) return fail(`${target.name || to} has opted out of messages.`);

      const values = splitValues(text("variables"));
      const components = values.length
        ? [
            {
              type: "body" as const,
              parameters: values.map((value) => ({ type: "text", text: value })),
            },
          ]
        : [];

      try {
        const result = await sendTemplateMessage(
          connection.phoneNumberId,
          to,
          name,
          language,
          components,
          connection.accessToken
        );

        // Into the other person's own thread, not this one. Without it the
        // inbox shows a conversation with the teacher and no trace of the
        // message that actually went to the parent.
        await recordOutboundTemplate(context.supabase, {
          orgId: context.orgId,
          connectionId: connection.id,
          waId: to,
          contactName: target?.name ?? null,
          templateName: name,
          language,
          body: values.join(" · "),
          source: "Automation",
          waMessageId: result.messages[0]?.id ?? null,
        });

        return {
          variables: { ...variables, "notify.problem": "", "notify.to": to },
          nextHandle: "sent",
        };
      } catch (error) {
        return fail(
          error instanceof MetaApiError
            ? describeMetaError(error.status, error.body)
            : error instanceof Error
              ? error.message
              : "The message could not be sent."
        );
      }
    }

    case "http": {
      const url = text("url");
      if (!url) return { variables };
      const method = String(node.data.method ?? "POST");
      const body = text("body");

      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "GET" ? undefined : body || "{}",
        // Bounded: an unresponsive endpoint must not hold up the reply.
        signal: AbortSignal.timeout(8000),
      });

      const raw = (await response.text()).slice(0, 2000);
      const name = String(node.data.variable ?? "response");
      return {
        variables: { ...variables, [name]: raw, [`${name}.status`]: String(response.status) },
      };
    }

    case "ai_agent": {
      // The one the author picked, when they picked one. Before this field
      // existed the node took whichever assistant happened to be oldest in
      // the workspace — so a business with a sales assistant and a support
      // assistant got whichever it had created first, on every number.
      const chosen = text("assistant_id").trim();

      let query = context.supabase
        .from("ai_assistants")
        .select("*")
        .eq("org_id", context.orgId)
        .eq("is_active", true);

      query = chosen
        ? query.eq("id", chosen)
        // No choice saved: fall back to one that runs on the number this
        // conversation is actually on, rather than any one at all.
        : query
            .or(`connection_id.is.null,connection_id.eq.${context.connection.id}`)
            .order("created_at")
            .limit(1);

      const { data: assistant } = await query.maybeSingle();

      if (!assistant) {
        throw new Error(
          chosen
            ? "The AI assistant this node points at is switched off or has been deleted. Open the bot and pick another."
            : "No active AI assistant to hand this node to."
        );
      }

      // Org-wide knowledge plus this assistant's own, matching what the
      // inbound-message path feeds it.
      const { data: knowledge } = await context.supabase
        .from("assistant_knowledge")
        .select("*")
        .eq("org_id", context.orgId)
        .eq("is_active", true)
        .or(`assistant_id.is.null,assistant_id.eq.${assistant.id}`)
        .order("created_at");

      const extra = text("instructions").trim();
      const generated = await generateAssistantReply({
        assistant: extra
          ? { ...assistant, system_prompt: `${assistant.system_prompt}\n\n${extra}`.trim() }
          : assistant,
        orgName: context.orgName,
        contactName: context.contactName,
        history: [{ role: "user", text: context.inboundText || "(no text)" }],
        knowledge: knowledge ?? [],
      });

      if (generated.status !== "replied") {
        // Inside a flow there is no "quietly do nothing" — the node has to
        // either send or stop the run with a reason a human can read.
        throw new Error(
          generated.status === "skipped" ? generated.reason : generated.error
        );
      }

      // Only a reaction or photos, which a flow step does not send. Nothing
      // to say is not an error worth stopping the flow over.
      if (!generated.text) return { variables };

      const result = await sendTextMessage(
        connection.phoneNumberId,
        contactWaId,
        generated.text,
        connection.accessToken
      );
      await logOutbound(context, "text", { body: generated.text }, result.messages[0]?.id ?? null);
      return { variables, reply: generated.text };
    }

    case "handoff": {
      const body = text("body");
      if (body) {
        const result = await sendTextMessage(connection.phoneNumberId, contactWaId, body, connection.accessToken);
        await logOutbound(context, "text", { body }, result.messages[0]?.id ?? null);
      }
      await context.supabase
        .from("conversations")
        .update({ bot_enabled: false, bot_flow_id: null, bot_node_id: null, status: "pending" })
        .eq("id", context.conversationId);
      return { variables, reply: body || null, stop: true, handedOff: true };
    }

    case "stop_bot":
      return { variables, stop: true };

    default:
      return { variables };
  }
}

// --- persistence -----------------------------------------------------------

async function logOutbound(
  context: FlowContext,
  type: string,
  content: Record<string, unknown>,
  waMessageId: string | null
): Promise<void> {
  const sentAt = new Date().toISOString();

  const { error } = await context.supabase.from("messages").insert({
    conversation_id: context.conversationId,
    direction: "outbound",
    type,
    content,
    wa_message_id: waMessageId,
    status: "sent",
  });
  if (error) console.error("Sent to WhatsApp but failed to log the outbound message", error);

  await context.supabase
    .from("conversations")
    .update({ last_message_at: sentAt })
    .eq("id", context.conversationId);
}

async function persistVariables(context: FlowContext, variables: FlowVariables): Promise<void> {
  const { error } = await context.supabase
    .from("conversations")
    .update({ bot_variables: variables })
    .eq("id", context.conversationId);
  if (error) console.error("Failed to persist flow variables", error);
}

export { findNode, graphOf };

/** "Send Text Message" reads better in an error than "send_text". */
function nodeLabel(kind: FlowNode["kind"]): string {
  return nodeDef(kind)?.label ?? kind;
}

/**
 * "Rahul, Mrs Sharma" as the values for {{1}} and {{2}}.
 *
 * Commas, because that is how somebody writing a list in a text box
 * separates things. A value that genuinely contains a comma is not worth
 * a quoting syntax nobody would discover — the blanks in these templates
 * are names, times and class titles.
 */
function splitValues(raw: string): string[] {
  return String(raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}
