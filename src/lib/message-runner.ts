import "server-only";
import {
  bookFromAssistant,
  loadBookingOptions,
  saveAssistantNotes,
} from "@/lib/assistant-effects";
import type { AiAssistant, AssistantKnowledge, ChatbotFlow, FaqEntry } from "@/types/portal";
import { generateAssistantReply, type AssistantTurn } from "@/lib/ai-assistant";
import {
  FORM_SEND_COLUMNS,
  logFormMessage,
  sendFormToContact,
  type SendableForm,
} from "@/lib/form-send";
import { dispatchWebhookEvent } from "@/lib/outgoing-webhooks";
import {
  loadOrgConnection,
  sendAndLogText,
  type RunnerClient,
} from "@/lib/whatsapp-send";
import {
  extractInboundText,
  planReply,
  type AutomationFlow,
  type ReplyPlan,
  type RunnerResources,
} from "@/lib/reply-matcher";
import { graphOf, findNode, keywordBotsFirst } from "@/lib/flow-engine";
import { flowEntryFor, resumeFrom, runFlow, type FlowContext } from "@/lib/flow-runner";
import { MetaApiError, sendReaction, sendTextMessage, showTyping } from "@/lib/meta-whatsapp";
import { describeMetaError } from "@/lib/meta-errors";
import { loadPhotoItems, sendItemPhotos, sendMediaSet } from "@/lib/assistant-photos";
import { readMediaLibrary, type MediaSet } from "@/lib/assistant-media";
import { readingDelayMs, typingDelayMs, type PhotoItem } from "@/lib/human-chat";
import { tryBooking } from "@/lib/appointment-bot";
import { forContact } from "@/lib/reply-audience";

// The execution half of the message runner. `reply-matcher.ts` decides what
// to say; this decides whether to say it at all, sends it, moves the
// conversation's bot state along, and writes the audit row.

const HISTORY_LIMIT = 20;
const POSTGRES_UNIQUE_VIOLATION = "23505";

export interface InboundEvent {
  supabase: RunnerClient;
  orgId: string;
  /**
   * The number the message arrived on.
   *
   * A fact about the message, not about the thread, which is why it is
   * preferred over the conversation's stored column: a thread created
   * before numbers were tracked, or one written by the fallback path,
   * has none — and reading it from there meant a bot pinned to a number
   * matched nothing at all.
   */
  connectionId?: string | null;
  conversationId: string;
  contactId: string;
  contactWaId: string;
  contactName: string | null;
  waMessageId: string | null;
  messageType: string;
  content: Record<string, unknown>;
}

/**
 * Runs the bot pipeline for one inbound message.
 *
 * Never throws. Every exit path writes a bot_runs row, so the Automations
 * log can answer "why did nothing happen?" as well as "why did it say
 * that?".
 */
export async function runInboundMessage(event: InboundEvent): Promise<void> {
  const startedAt = Date.now();
  const { supabase, orgId } = event;
  const { text, buttonId } = extractInboundText(event.messageType, event.content);

  // Claim this message before doing any work. Meta redelivers a webhook
  // whenever it does not get a prompt 200, and the unique index on
  // inbound_wa_message_id turns the second attempt into a conflict here
  // rather than a duplicate reply to the customer.
  const { data: run, error: claimError } = await supabase
    .from("bot_runs")
    .insert({
      org_id: orgId,
      conversation_id: event.conversationId,
      contact_id: event.contactId,
      inbound_wa_message_id: event.waMessageId,
      inbound_text: text || null,
      outcome: "skipped",
      matched_kind: "none",
    })
    .select("id")
    .single();

  if (claimError) {
    if (claimError.code === POSTGRES_UNIQUE_VIOLATION) return; // already handled
    console.error("Failed to open a bot run", claimError);
    return;
  }

  const finish = async (update: {
    matched_kind?: ReplyPlan["kind"] | "booking";
    matched_id?: string | null;
    matched_label?: string | null;
    node_id?: string | null;
    node_kind?: string | null;
    reply_text?: string | null;
    outcome: "replied" | "skipped" | "handoff" | "failed";
    error?: string | null;
  }) => {
    const { error } = await supabase
      .from("bot_runs")
      .update({ ...update, duration_ms: Date.now() - startedAt })
      .eq("id", run.id);
    if (error) console.error("Failed to close the bot run", error);
  };

  try {
    // Both at once. The connection does not depend on the conversation row
    // — it is resolved from the conversation's id — and these were two
    // round trips in a row on the path between a customer's message and
    // their answer.
    const [conversation, connectionForFlow] = await Promise.all([
      loadConversation(supabase, event.conversationId),
      loadOrgConnection(supabase, orgId, { conversationId: event.conversationId }),
    ]);

    if (!conversation) {
      await finish({ outcome: "failed", error: "Conversation disappeared mid-run" });
      return;
    }

    if (!conversation.bot_enabled) {
      await finish({
        outcome: "skipped",
        matched_label: "Automated replies are off on this conversation",
      });
      return;
    }

    const resources = await loadResources(supabase, event, conversation);

    // Graph flows come first. A conversation parked mid-flow must continue
    // from where it stopped rather than being re-matched from scratch, and a
    // flow with a trigger node owns its own matching — planReply knows
    // nothing about either.
    //
    // Booking comes first, ahead of the flows. A customer halfway through
    // choosing a time who taps one must get that time — a flow matching on
    // the same message would answer something unrelated and leave the
    // booking hanging with no way to finish it.
    if (connectionForFlow) {
      const booking = await tryBooking({
        supabase,
        connection: connectionForFlow,
        orgId,
        conversationId: event.conversationId,
        contactId: event.contactId,
        contactWaId: event.contactWaId,
        contactName: event.contactName,
        text,
        buttonId,
      });

      if (booking) {
        await finish({
          matched_kind: "booking",
          matched_label: booking.label,
          reply_text: booking.reply,
          outcome: booking.outcome,
          error: booking.error,
        });
        return;
      }
    }

    if (connectionForFlow) {
      const flowResult = await tryGraphFlow({
        supabase,
        event,
        conversation,
        resources,
        connection: connectionForFlow,
        text,
        buttonId,
      });

      if (flowResult) {
        await finish({
          matched_kind: "chatbot",
          matched_id: flowResult.flowId,
          matched_label: flowResult.label,
          node_id: flowResult.nodeId,
          node_kind: flowResult.nodeKind,
          reply_text: flowResult.reply,
          outcome: flowResult.outcome,
          error: flowResult.error,
        });
        return;
      }
    }

    const plan = planReply({ text, buttonId }, resources);

    if (plan.kind === "none") {
      await finish({
        outcome: "skipped",
        matched_label: resources.skippedBots.length
          ? `Not replied: this contact is set not to get replies from ${resources.skippedBots.join(", ")}`
          : "Nothing matched",
      });
      // Nothing matched, so nothing is parked — clear any stale flow state
      // rather than leaving the conversation pinned to an old node.
      await clearFlowState(supabase, event.conversationId, conversation);
      return;
    }

    // Already resolved above, so the reply path does not pay for it twice.
    const connection = connectionForFlow;
    if (!connection) {
      await finish({
        matched_kind: plan.kind,
        matched_id: "id" in plan ? plan.id : null,
        matched_label: "label" in plan ? plan.label : null,
        outcome: "failed",
        error: "No active WhatsApp connection, or its access token could not be decrypted.",
      });
      return;
    }

    // The assistant is the one plan whose text does not exist yet.
    let body: string;
    let offeredFormId: string | null = null;
    // What the assistant asked to happen, carried out after the reply has
    // been delivered. The customer hears back either way.
    let wantedBooking: { startsAt: string; typeName?: string } | null = null;
    let wantedNotes: Record<string, string> | null = null;
    let bookingOptions: Awaited<ReturnType<typeof loadBookingOptions>> = null;
    let assistantId: string | null = null;
    // The assistant's reply as the separate messages it goes out as, and
    // the things around the words: a reaction, an item's photos.
    let assistantParts: string[] | null = null;
    let reaction: string | null = null;
    let photoRequest: { item: PhotoItem; more: boolean } | null = null;
    let mediaRequest: MediaSet | null = null;
    // Texting like a person: typing dots, pauses, several short messages.
    let humanStyle = false;
    let typingSince = 0;

    if (plan.kind === "assistant") {
      const assistant = resources.assistants.find((candidate) => candidate.id === plan.id)!;
      assistantId = assistant.id;

      // Blue ticks and the typing dots straight away, while the reply is
      // being written — the wait for the model then reads as somebody
      // typing rather than as nobody there.
      humanStyle = Boolean(assistant.human_style);
      const typingShown =
        humanStyle && event.waMessageId
          ? showTypingQuietly(connection, event.waMessageId)
          : Promise.resolve();
      typingSince = Date.now();

      // The diary, read only for an assistant allowed to use it. An
      // assistant that may not book is never told the times exist,
      // because a model told about a capability offers it. The same goes
      // for the stock list and photos.
      const [booking, photoItems] = await Promise.all([
        assistant.can_book ? loadBookingOptions(supabase, event.orgId) : Promise.resolve(null),
        assistant.can_send_photos ? loadPhotoItems(supabase, event.orgId) : Promise.resolve([]),
      ]);
      bookingOptions = booking;

      const [generated] = await Promise.all([
        generateAssistantReply({
        assistant,
        orgName: resources.orgName,
        contactName: event.contactName,
        history: await loadHistory(supabase, event.conversationId),
        // Org-wide entries plus this assistant's own. generateAssistantReply
        // drops the lot when use_knowledge_base is off.
        knowledge: resources.knowledge.filter(
          (entry) => entry.assistant_id === null || entry.assistant_id === assistant.id
        ),
        // Only the forms this assistant was given. The prompt says nothing
        // about forms at all when the list is empty.
        forms: resources.forms.filter((form) => (assistant.form_ids ?? []).includes(form.id)),
        slots: bookingOptions?.slots ?? [],
        appointmentTypes: bookingOptions?.types ?? [],
        photoItems,
        }),
        // A person reads the message before answering it. Runs alongside
        // the model, so a slow model costs no extra wait.
        humanStyle ? sleep(readingDelayMs(text)) : Promise.resolve(),
        typingShown,
      ]);

      if (generated.status !== "replied") {
        // "skipped" is a rule doing its job — off duty, nothing to answer.
        // Logging it as failed would put a red row in front of the tenant
        // for behaviour they configured on purpose.
        await finish({
          matched_kind: "assistant",
          matched_id: assistant.id,
          matched_label: assistant.name,
          outcome: generated.status === "skipped" ? "skipped" : "failed",
          error: generated.status === "skipped" ? generated.reason : generated.error,
        });
        return;
      }
      // Somebody who sends "hi", then "price?", then "photos?" in a row is
      // answered once, by the run for the last of them, which reads all
      // three. Three separate answers racing each other is the clearest
      // sign there is that nobody is typing.
      if (
        humanStyle &&
        event.waMessageId &&
        (await newerInboundArrived(supabase, event.conversationId, event.waMessageId))
      ) {
        await finish({
          matched_kind: "assistant",
          matched_id: assistant.id,
          matched_label: assistant.name,
          outcome: "skipped",
          error: "The customer sent another message straight after this one; the reply to that one answers both.",
        });
        return;
      }

      body = generated.text;
      assistantParts = generated.parts;
      reaction = generated.reaction ?? null;
      if (generated.photos) {
        const item = photoItems.find((candidate) => candidate.id === generated.photos!.itemId);
        if (item) photoRequest = { item, more: generated.photos.more };
      }
      if (generated.media) {
        mediaRequest =
          readMediaLibrary(assistant.media_library).find(
            (set) => set.id === generated.media!.setId
          ) ?? null;
      }
      // Sent after the sentence, below, so the customer reads why the form
      // is arriving before it arrives.
      offeredFormId = generated.formId ?? null;
      wantedBooking = generated.booking ?? null;
      wantedNotes = generated.notes ?? null;
    } else {
      body = plan.body;
    }

    // A reaction first: a person reacts to the message, then types.
    // Best-effort — a reaction that does not land is not a failed reply.
    let reactionError: string | null = null;
    if (reaction && event.waMessageId) {
      reactionError = await reactAndLog(supabase, connection, event, reaction);
    }

    // The reaction was the whole answer and it did not land: the customer
    // heard nothing back.
    const outgoingCount = plan.kind === "assistant" ? (assistantParts ?? []).length : 1;
    if (reaction && reactionError && outgoingCount === 0 && !photoRequest && !mediaRequest) {
      await finish({
        matched_kind: plan.kind,
        matched_id: plan.id,
        matched_label: plan.label,
        reply_text: `Reacted ${reaction}`,
        outcome: "failed",
        error: reactionError,
      });
      return;
    }

    // The words: one message, or the assistant's few short ones with the
    // typing dots and a pause before each.
    const outgoing = plan.kind === "assistant" ? (assistantParts ?? []) : [body];
    for (const [index, part] of outgoing.entries()) {
      if (humanStyle) {
        if (index === 0) {
          // The dots have been up since the message was read; wait out
          // whatever is left of the time typing this would take. A
          // reaction clears them on the customer's phone, so after one
          // they go back up and there is a short beat before the words.
          const remaining = typingDelayMs(part) - (Date.now() - typingSince);
          if (reaction && !reactionError && event.waMessageId) {
            await showTypingQuietly(connection, event.waMessageId);
            await sleep(Math.max(700, remaining));
          } else {
            await sleep(Math.max(0, remaining));
          }
        } else if (event.waMessageId) {
          await showTypingQuietly(connection, event.waMessageId);
          await sleep(typingDelayMs(part));
        }
      }

      const sent = await sendAndLogText({
        supabase,
        connection,
        conversationId: event.conversationId,
        toWaId: event.contactWaId,
        body: part,
        buttons:
          "buttons" in plan
            ? plan.buttons.map((label, buttonIndex) => ({
                id: `${plan.flowId}:${buttonIndex}`,
                title: label,
              }))
            : undefined,
        // We are answering a message that just arrived, so the 24-hour
        // service window is open by definition.
        skipWindowCheck: true,
        // The trial's "made with" line on the last message only.
        skipBranding: index < outgoing.length - 1,
      });

      if (!sent.ok) {
        await finish({
          matched_kind: plan.kind,
          matched_id: plan.id,
          matched_label: plan.label,
          reply_text: body,
          outcome: "failed",
          error: index === 0 ? sent.error : `Only part of the reply was sent: ${sent.error}`,
        });
        return;
      }
    }

    // The item's photos, after the words that introduce them.
    let photoError: string | null = null;
    if (photoRequest) {
      if (humanStyle && outgoing.length > 0) await sleep(800);
      const shown = await sendItemPhotos({
        supabase,
        connection,
        conversationId: event.conversationId,
        toWaId: event.contactWaId,
        item: photoRequest.item,
        more: photoRequest.more,
      });
      photoError = shown.error;

      // Photos were the whole answer and none of them went: the customer
      // heard nothing back, which is a failed reply, not a note on one.
      if (shown.sent === 0 && outgoing.length === 0 && (!reaction || reactionError)) {
        await finish({
          matched_kind: plan.kind,
          matched_id: plan.id,
          matched_label: plan.label,
          reply_text: `[photos: ${photoRequest.item.name}]`,
          outcome: "failed",
          error: shown.error ?? "The photos did not send.",
        });
        return;
      }
    }

    // One of the assistant's own photo-and-video sets, after everything
    // else it said.
    let mediaError: string | null = null;
    if (mediaRequest) {
      if (humanStyle && (outgoing.length > 0 || photoRequest)) await sleep(800);
      const shown = await sendMediaSet({
        supabase,
        connection,
        conversationId: event.conversationId,
        toWaId: event.contactWaId,
        set: mediaRequest,
      });
      mediaError = shown.error;

      // The files were the whole answer and none went.
      if (shown.sent === 0 && outgoing.length === 0 && !photoRequest && (!reaction || reactionError)) {
        await finish({
          matched_kind: plan.kind,
          matched_id: plan.id,
          matched_label: plan.label,
          reply_text: `[sent: ${mediaRequest.title}]`,
          outcome: "failed",
          error: shown.error ?? "The photos and videos did not send.",
        });
        return;
      }
    }

    // The assistant asked for a form. Sent after its sentence so the
    // customer reads what is coming before the card lands, and best-effort:
    // the reply has already been delivered, so a form that fails to send is
    // a note on the run rather than a failed run.
    let formError: string | null = null;
    if (offeredFormId) {
      const form = resources.forms.find((candidate) => candidate.id === offeredFormId);
      if (form) {
        const handed = await sendFormToContact({
          supabase,
          connection,
          form,
          toWaId: event.contactWaId,
          contactId: event.contactId,
          conversationId: event.conversationId,
          orgId: event.orgId,
          source: "assistant",
          lastInboundAt: null,
          // Answering a message that just arrived, so the window is open.
          skipWindowCheck: true,
        });
        if (handed.ok) {
          await logFormMessage(
            supabase,
            event.conversationId,
            { id: form.id, name: form.name },
            handed.body ?? "",
            handed.waMessageId ?? null
          );
        } else {
          formError = handed.error ?? "The form could not be sent.";
          console.error(`Assistant could not send "${form.name}": ${formError}`);
        }
      }
    }

    // The booking and the notes, after the reply has gone out.
    //
    // In this order and never before the send: the customer has been
    // told they are booked, so a calendar that will not answer is a note
    // on the run rather than a silence they never hear back from.
    if (wantedBooking && bookingOptions && assistantId) {
      const booked = await bookFromAssistant({
        supabase,
        orgId: event.orgId,
        contactId: event.contactId,
        contactName: event.contactName,
        contactWaId: event.contactWaId,
        startsAt: wantedBooking.startsAt,
        typeName: wantedBooking.typeName,
        options: bookingOptions,
      });
      if (!booked.ok) {
        console.error(`Assistant booking failed: ${booked.error}`);
      }
    }

    if (wantedNotes && assistantId) {
      await saveAssistantNotes({
        supabase,
        orgId: event.orgId,
        assistantId,
        contactId: event.contactId,
        contactWaId: event.contactWaId,
        contactName: event.contactName,
        fields: wantedNotes,
      }).catch((error) => console.error("Could not keep the assistant's notes", error));
    }

    await applySideEffects(supabase, event, plan, conversation);

    // The reply went out, so none of these is a failure — but a form the
    // customer was promised and never got, or photos that stopped halfway,
    // need to be visible somewhere.
    const notes = [
      formError ? `the form did not: ${formError}` : null,
      photoError ? `the photos did not all go: ${photoError}` : null,
      mediaError ? `the photos and videos did not all go: ${mediaError}` : null,
      reactionError ? `the reaction did not: ${reactionError}` : null,
    ].filter(Boolean);

    await finish({
      matched_kind: plan.kind,
      matched_id: plan.id,
      matched_label: plan.label,
      reply_text:
        [
          reaction && !reactionError ? `Reacted ${reaction}` : "",
          body,
          photoRequest ? `[photos: ${photoRequest.item.name}]` : "",
          mediaRequest ? `[sent: ${mediaRequest.title}]` : "",
        ]
          .filter(Boolean)
          .join("\n") || body,
      outcome: plan.kind === "handoff" ? "handoff" : "replied",
      ...(notes.length > 0 ? { error: `Reply sent, but ${notes.join("; ")}` } : {}),
    });
  } catch (error) {
    console.error("Message runner crashed", error);
    await finish({
      outcome: "failed",
      error: error instanceof Error ? error.message : "Unknown runner failure",
    });
  }
}


// --- graph flows -----------------------------------------------------------

interface GraphFlowResult {
  flowId: string;
  label: string;
  nodeId: string | null;
  nodeKind: string | null;
  reply: string | null;
  outcome: "replied" | "skipped" | "handoff" | "failed";
  error: string | null;
}

/**
 * Runs a visual flow if one applies. Returns null when none does, leaving
 * the message to the ordinary matcher.
 */
async function tryGraphFlow(args: {
  supabase: RunnerClient;
  event: InboundEvent;
  conversation: ConversationState;
  resources: RunnerResources & { orgName: string };
  connection: Awaited<ReturnType<typeof loadOrgConnection>>;
  text: string;
  buttonId: string | null;
}): Promise<GraphFlowResult | null> {
  const { supabase, event, conversation, resources, connection, text, buttonId } = args;
  if (!connection) return null;

  const context: FlowContext = {
    supabase,
    connection,
    orgId: event.orgId,
    conversationId: event.conversationId,
    contactId: event.contactId,
    contactWaId: event.contactWaId,
    contactName: event.contactName,
    orgName: resources.orgName,
    inboundText: text,
    buttonId,
  };

  const variables = conversation.bot_variables ?? {};

  // 1. Already inside a flow? Continue it.
  if (conversation.bot_flow_id && conversation.bot_node_id) {
    const flow = resources.flows.find((f) => f.id === conversation.bot_flow_id);
    const graph = flow ? graphOf(flow) : null;
    const parked = graph ? findNode(graph, conversation.bot_node_id) : null;

    if (flow && graph && parked) {
      const resumed = await resumeFrom(graph, parked, context, variables);

      if (resumed.hold) {
        // A file with no words while a question waits: stay on the
        // question, send nothing, and do not let anything else answer.
        return {
          flowId: flow.id,
          label: `${flow.name} · waiting for a typed answer`,
          nodeId: parked.id,
          nodeKind: parked.kind,
          reply: null,
          outcome: "skipped",
          error: null,
        };
      }

      if (resumed.reask) {
        // The answer did not fit the question — ask again and stay parked.
        await sendTextMessage(
          connection.phoneNumberId,
          event.contactWaId,
          resumed.reask,
          connection.accessToken
        );
        return {
          flowId: flow.id,
          label: `${flow.name} · re-asked`,
          nodeId: parked.id,
          nodeKind: parked.kind,
          reply: resumed.reask,
          outcome: "replied",
          error: null,
        };
      }

      if (resumed.next) {
        const outcome = await runFlow(graph, resumed.next, context, resumed.variables);
        await applyFlowState(supabase, event.conversationId, flow.id, outcome);
        return summarise(flow.id, flow.name, outcome);
      }

      // Nothing matched at the parked node: leave the flow rather than
      // trapping the customer, and fall through to ordinary matching.
      await supabase
        .from("conversations")
        .update({ bot_flow_id: null, bot_node_id: null })
        .eq("id", event.conversationId);
    }
  }

  // 2. Not in a flow — does any active graph flow's trigger match? A bot
  // whose keywords were typed goes ahead of one that takes every message.
  for (const flow of keywordBotsFirst(resources.flows)) {
    const graph = graphOf(flow);
    if (graph.nodes.length === 0) continue;
    // A flow with no trigger node is an old-style single reply; leave those
    // to planReply so their trigger_type semantics keep working.
    if (!graph.nodes.some((n) => n.kind === "on_message")) continue;

    const start = flowEntryFor(flow, text, event.connectionId ?? conversation.connectionId);
    if (!start) continue;

    const outcome = await runFlow(graph, start, context, {});
    await applyFlowState(supabase, event.conversationId, flow.id, outcome);
    return summarise(flow.id, flow.name, outcome);
  }

  return null;
}

function summarise(flowId: string, name: string, outcome: FlowOutcomeLike): GraphFlowResult {
  const last = outcome.executed[outcome.executed.length - 1];
  return {
    flowId,
    label: `${name} · ${outcome.executed.length} node${outcome.executed.length === 1 ? "" : "s"}`,
    nodeId: last?.id ?? null,
    nodeKind: last?.kind ?? null,
    reply: outcome.lastReply,
    outcome: outcome.error
      ? "failed"
      : outcome.handedOff
        ? "handoff"
        : outcome.lastReply
          ? "replied"
          : "skipped",
    error: outcome.error,
  };
}

type FlowOutcomeLike = Awaited<ReturnType<typeof runFlow>>;

async function applyFlowState(
  supabase: RunnerClient,
  conversationId: string,
  flowId: string,
  outcome: FlowOutcomeLike
): Promise<void> {
  if (outcome.handedOff) return; // the handoff node already wrote its state

  const { error } = await supabase
    .from("conversations")
    .update({
      // Either kind of pause keeps the flow id: one waits for the customer,
      // the other waits for the clock, and both need to find their way back.
      bot_flow_id: outcome.parkedAt || outcome.resumeNodeId ? flowId : null,
      bot_node_id: outcome.parkedAt,
      bot_resume_at: outcome.resumeAt,
      bot_resume_node_id: outcome.resumeNodeId,
    })
    .eq("id", conversationId);

  if (error) console.error("Failed to store flow position", error);
}

// --- loading --------------------------------------------------------------

type ConversationState = {
  /** Which of the workspace's numbers this thread is on. */
  connectionId: string | null;
  bot_enabled: boolean;
  bot_flow_id: string | null;
  bot_node_id: string | null;
  bot_variables: Record<string, string>;
};

async function loadConversation(
  supabase: RunnerClient,
  conversationId: string
): Promise<ConversationState | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select("bot_enabled, bot_flow_id, bot_node_id, bot_variables, connection_id")
    .eq("id", conversationId)
    .maybeSingle();

  if (error || !data) return null;
  return { ...data, connectionId: data.connection_id };
}

async function loadResources(
  supabase: RunnerClient,
  event: InboundEvent,
  conversation: ConversationState
): Promise<
  RunnerResources & {
    orgName: string;
    knowledge: AssistantKnowledge[];
    forms: SendableForm[];
    /** Bots that would have answered anyone else, but are set not to answer this contact. */
    skippedBots: string[];
  }
> {
  // The number this message actually came in on, falling back to the
  // thread's own. Either way a bot pinned to this number is included.
  const arrivedOn = event.connectionId ?? conversation.connectionId;

  const [
    flowsResult,
    faqsResult,
    automationsResult,
    assistantsResult,
    knowledgeResult,
    formsResult,
    orgResult,
    inboundCount,
    contactResult,
  ] = await Promise.all([
      // A bot pinned to one number must not answer a message that arrived
      // on another. `connection_id is null` is "any number", which is what
      // every bot created before numbers were a concept means.
      supabase
        .from("chatbot_flows")
        .select("*")
        .eq("org_id", event.orgId)
        .eq("is_active", true)
        .or(scopedToNumber(arrivedOn)),
      // Scoped to the number, like every other kind of automation here.
      // Without this an FAQ answered on all of a workspace's numbers, so
      // two businesses under one account answered each other's customers.
      supabase
        .from("faq_entries")
        .select("*")
        .eq("org_id", event.orgId)
        .eq("is_active", true)
        .or(scopedToNumber(arrivedOn)),
      supabase
        .from("automation_flows")
        .select("*")
        .eq("org_id", event.orgId)
        .eq("is_active", true)
        .or(scopedToNumber(arrivedOn)),
      supabase
        .from("ai_assistants")
        .select("*")
        .eq("org_id", event.orgId)
        .eq("is_active", true)
        .or(scopedToNumber(arrivedOn))
        .order("created_at"),
      supabase
        .from("assistant_knowledge")
        .select("*")
        .eq("org_id", event.orgId)
        .eq("is_active", true)
        .order("created_at"),
      // Forms that exist at Meta. An assistant is only told about the ones
      // attached to it, but the filtering happens below rather than here —
      // one query serves every assistant in the workspace.
      supabase
        .from("whatsapp_flows")
        .select(FORM_SEND_COLUMNS)
        .eq("org_id", event.orgId)
        .not("meta_flow_id", "is", null),
      supabase.from("organizations").select("name").eq("id", event.orgId).maybeSingle(),
      supabase
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", event.conversationId)
        .eq("direction", "inbound"),
      // Their tags, for bots told to answer (or skip) contacts by tag.
      supabase.from("contacts").select("tags").eq("id", event.contactId).maybeSingle(),
    ]);

  // Who each bot answers. Filtered here, once, so every path below —
  // graph flows, a parked flow, the planner, handoff keywords — only ever
  // sees the bots allowed to talk to this person. A friend on a bot's
  // "except" list gets nothing from it, not even its welcome.
  const who = { waId: event.contactWaId, tags: contactResult.data?.tags ?? [] };
  const flowAudience = forContact((flowsResult.data ?? []) as ChatbotFlow[], who);
  const assistantAudience = forContact((assistantsResult.data ?? []) as AiAssistant[], who);
  const flows = flowAudience.allowed;

  return {
    flows,
    faqs: (faqsResult.data ?? []) as FaqEntry[],
    automations: (automationsResult.data ?? []) as AutomationFlow[],
    assistants: assistantAudience.allowed,
    skippedBots: [...flowAudience.skipped, ...assistantAudience.skipped],
    knowledge: (knowledgeResult.data ?? []) as AssistantKnowledge[],
    forms: (formsResult.data ?? []) as SendableForm[],
    // The message that triggered this run is already stored, so a first
    // message means exactly one inbound row exists.
    isFirstMessage: (inboundCount.count ?? 0) <= 1,
    activeFlow: conversation.bot_flow_id
      ? (flows.find((flow) => flow.id === conversation.bot_flow_id) ?? null)
      : null,
    activeNodeId: conversation.bot_node_id,
    orgName: orgResult.data?.name ?? "the business",
  };
}

async function loadHistory(
  supabase: RunnerClient,
  conversationId: string
): Promise<AssistantTurn[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("direction, type, content")
    .eq("conversation_id", conversationId)
    // A reaction is not something anybody said. Read back, it teaches the
    // model to write "[reaction]" as if it were a message.
    .neq("type", "reaction")
    .order("created_at", { ascending: false })
    .limit(HISTORY_LIMIT);

  if (error || !data) return [];

  return data
    .slice()
    .reverse()
    .map((message) => {
      const content = message.content as Record<string, unknown>;
      const { text } = extractInboundText(message.type, content);
      return {
        role: message.direction === "inbound" ? ("user" as const) : ("assistant" as const),
        // Media with no caption still matters to the thread's shape, so
        // describe it rather than dropping the turn entirely.
        text: text || `[${message.type}]`,
      };
    });
}

// --- texting like a person ------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The typing dots. A nicety: Meta refusing them is logged, never fatal. */
async function showTypingQuietly(
  connection: { phoneNumberId: string; accessToken: string },
  messageId: string
): Promise<void> {
  try {
    await showTyping(connection.phoneNumberId, messageId, connection.accessToken);
  } catch (error) {
    console.warn(
      "Meta did not show the typing indicator",
      error instanceof MetaApiError ? error.body : error
    );
  }
}

/**
 * Puts the emoji on the customer's message and records it in the inbox,
 * where it shows as "Reacted 👍". Returns why it did not, or null.
 */
async function reactAndLog(
  supabase: RunnerClient,
  connection: { phoneNumberId: string; accessToken: string },
  event: InboundEvent,
  emoji: string
): Promise<string | null> {
  try {
    const result = await sendReaction(
      connection.phoneNumberId,
      event.contactWaId,
      event.waMessageId!,
      emoji,
      connection.accessToken
    );
    const { error } = await supabase.from("messages").insert({
      conversation_id: event.conversationId,
      direction: "outbound",
      type: "reaction",
      content: { emoji, message_id: event.waMessageId },
      wa_message_id: result.messages?.[0]?.id ?? null,
      status: "sent",
    });
    if (error) console.error("Reacted but failed to log it", error);
    return null;
  } catch (error) {
    return error instanceof MetaApiError
      ? describeMetaError(error.status, error.body)
      : error instanceof Error
        ? error.message
        : "Unknown failure";
  }
}

/** Whether the customer has written again since the message this run is answering. */
async function newerInboundArrived(
  supabase: RunnerClient,
  conversationId: string,
  waMessageId: string
): Promise<boolean> {
  const { data: mine } = await supabase
    .from("messages")
    .select("created_at")
    .eq("conversation_id", conversationId)
    .eq("wa_message_id", waMessageId)
    .limit(1);
  const since = mine?.[0]?.created_at;
  if (!since) return false;

  const { count } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("conversation_id", conversationId)
    .eq("direction", "inbound")
    .gt("created_at", since);
  return (count ?? 0) > 0;
}

// --- side effects ---------------------------------------------------------

async function applySideEffects(
  supabase: RunnerClient,
  event: InboundEvent,
  plan: ReplyPlan,
  conversation: ConversationState
): Promise<void> {
  if (plan.kind === "handoff") {
    // Silence the bot and flag the thread so it surfaces as needing a
    // human. Only an agent turning replies back on undoes this.
    await supabase
      .from("conversations")
      .update({
        bot_enabled: false,
        bot_flow_id: null,
        bot_node_id: null,
        status: "pending",
      })
      .eq("id", event.conversationId);
    return;
  }

  if (plan.kind === "chatbot" || plan.kind === "flow_step") {
    await supabase
      .from("conversations")
      .update({ bot_flow_id: plan.nextNodeId ? plan.flowId : null, bot_node_id: plan.nextNodeId })
      .eq("id", event.conversationId);
    return;
  }

  if (plan.kind === "faq") {
    // Best-effort counter for the FAQ screen's "most asked" ordering.
    const { data } = await supabase
      .from("faq_entries")
      .select("hit_count")
      .eq("id", plan.id)
      .maybeSingle();
    if (data) {
      await supabase
        .from("faq_entries")
        .update({ hit_count: data.hit_count + 1 })
        .eq("id", plan.id);
    }
  }

  await clearFlowState(supabase, event.conversationId, conversation);
}

async function clearFlowState(
  supabase: RunnerClient,
  conversationId: string,
  conversation: ConversationState
): Promise<void> {
  if (!conversation.bot_flow_id && !conversation.bot_node_id) return;
  await supabase
    .from("conversations")
    .update({ bot_flow_id: null, bot_node_id: null })
    .eq("id", conversationId);
}

// --- events ---------------------------------------------------------------

/**
 * Notifies the org's outgoing webhooks that a message arrived. Separate
 * from the bot pipeline so a customer's Zapier hook still fires on
 * messages no bot answers.
 */
export async function notifyInboundMessage(
  supabase: RunnerClient,
  orgId: string,
  payload: {
    conversationId: string;
    contactId: string;
    contactWaId: string;
    contactName: string | null;
    waMessageId: string | null;
    messageType: string;
    content: Record<string, unknown>;
  }
): Promise<void> {
  const { text } = extractInboundText(payload.messageType, payload.content);
  await dispatchWebhookEvent(supabase, orgId, "message.received", {
    conversation_id: payload.conversationId,
    contact: {
      id: payload.contactId,
      wa_id: payload.contactWaId,
      name: payload.contactName,
    },
    message: {
      wa_message_id: payload.waMessageId,
      type: payload.messageType,
      text: text || null,
      content: payload.content,
    },
  });
}

/**
 * The PostgREST filter for "runs on any number, or on this one".
 *
 * A conversation with no number recorded — one that predates numbers being
 * tracked — matches only the unpinned rows, which is the safe reading:
 * better a general bot answers than a bot for the wrong number.
 */
function scopedToNumber(connectionId: string | null): string {
  return connectionId
    ? `connection_id.is.null,connection_id.eq.${connectionId}`
    : "connection_id.is.null";
}
