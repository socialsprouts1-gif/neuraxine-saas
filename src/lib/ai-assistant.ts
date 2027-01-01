import "server-only";
import {
  bookingInstructions,
  readBookingOffer,
  readSaveOffer,
  saveInstructions,
  type BookableSlot,
  type BookableType,
} from "@/lib/assistant-actions";
import { callProvider, hasUsableKey } from "@/lib/ai-call";
import { isWithinWorkingHours } from "@/lib/working-hours";
import { formInstructions, readFormOffer } from "@/lib/assistant-forms";
import type { AiAssistant, AssistantKnowledge } from "@/types/portal";
import { styleInstructions } from "@/lib/agent-setup";
import { mediaInstructions, readMediaLibrary, readMediaRequest } from "@/lib/assistant-media";
import {
  humanStyleInstructions,
  mergeTurns,
  photoInstructions,
  reactionInstructions,
  readPhotoRequest,
  quickReaction,
  readReaction,
  splitBubbles,
  type PhotoItem,
  type ReactionEmoji,
} from "@/lib/human-chat";

// The AI Assistant reply path. Everything else in the runner answers from
// rules the customer wrote; this is the fallback that answers anything
// else, in the assistant's configured voice, through whichever provider
// the tenant chose and paid for.

// WhatsApp rejects a text body over 4096 characters. Cap generation well
// under it rather than truncating mid-sentence at send time.
export const WHATSAPP_TEXT_LIMIT = 4096;

// How much reference material may ride along with a reply. Beyond this the
// prompt costs more than the answer is worth, and the model starts skimming.
const KNOWLEDGE_BUDGET_CHARS = 12_000;

export interface AssistantTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AssistantContext {
  assistant: AiAssistant;
  orgName: string;
  contactName?: string | null;
  /** Oldest first. The incoming message must be the last entry. */
  history: AssistantTurn[];
  /** Active entries only. Ignored when use_knowledge_base is off. */
  knowledge?: AssistantKnowledge[];
  /**
   * Forms this assistant may open, already narrowed to the ones attached to
   * it and actually sendable. An assistant is never told about a form it
   * cannot send — a model that hears about a capability will offer it.
   */
  forms?: Array<{ id: string; name: string; description?: string | null }>;
  /**
   * Times genuinely free in the diary, already narrowed to this
   * workspace's hours and existing bookings.
   *
   * Only passed when the assistant may book. An assistant that is told
   * about free times will offer them, which is the whole reason this is
   * not derived from a flag inside the prompt builder.
   */
  slots?: BookableSlot[];
  /** The kinds of appointment this workspace offers. */
  appointmentTypes?: BookableType[];
  /**
   * Things for sale with photos. Only passed when the assistant may send
   * photos — told about a stock list, it would offer pictures it cannot
   * send.
   */
  photoItems?: PhotoItem[];
  /** Injectable for tests; defaults to now. */
  now?: Date;
}

export type AssistantReply =
  /** Send this. `formId` is set when the assistant also asked for a form. */
  | {
      status: "replied";
      /** Everything it said, as one string — for the log and for one-message sends. */
      text: string;
      /**
       * The same words as the separate messages they go out as. One entry
       * unless the assistant texts like a person; none when the whole
       * reply is a reaction or a set of photos.
       */
      parts: string[];
      /** An emoji to put on the customer's message. */
      reaction?: ReactionEmoji;
      /** An item whose photos to send after the words. */
      photos?: { itemId: string; more: boolean };
      /** One of the assistant's own photo-and-video sets to send. */
      media?: { setId: string };
      formId?: string;
      /**
       * A slot the assistant was genuinely offered and the customer
       * chose. Never a time it invented — readBookingOffer drops those.
       */
      booking?: { startsAt: string; typeName?: string };
      /** What the customer told it, to write onto their record. */
      notes?: Record<string, string>;
    }
  /** Deliberately silent — off duty, nothing to reply to. Not an error. */
  | { status: "skipped"; reason: string }
  /** Something broke. The reason names the fix. */
  | { status: "failed"; error: string };

/**
 * Whether this assistant has a key to call its provider with.
 *
 * Counts the workspace key saved on the Integrations page, which is why
 * this has to wait on the database.
 */
export async function isAssistantConfigured(assistant?: AiAssistant): Promise<boolean> {
  if (!assistant) return Boolean(process.env.ANTHROPIC_API_KEY);
  return hasUsableKey(assistant);
}

function buildSystemPrompt({
  assistant,
  orgName,
  contactName,
  knowledge,
  forms,
  slots,
  appointmentTypes,
  photoItems,
}: AssistantContext): string {
  const parts = [
    `You are ${assistant.name}, the ${assistant.role} for ${orgName}.`,
    "You are replying inside a WhatsApp conversation with a real customer.",
  ];

  // Language and tone, from the pickers rather than from whatever somebody
  // remembered to type into the instructions box. Placed before the
  // business's own instructions so those can still override them — the
  // person who wrote three paragraphs about how to talk to their customers
  // meant it more than a dropdown did.
  const style = styleInstructions({
    language: assistant.primary_language,
    multilingual: assistant.multilingual_reply,
    tone: assistant.tone,
  });
  if (style) parts.push("", style);

  if (assistant.system_prompt.trim()) {
    parts.push("", "Instructions from the business:", assistant.system_prompt.trim());
  }

  if (contactName) {
    parts.push("", `The customer's name is ${contactName}.`);
  }

  const reference = assistant.use_knowledge_base ? formatKnowledge(knowledge ?? []) : "";
  if (reference) {
    parts.push(
      "",
      "Reference information you may use. Treat it as the only source of fact about this business:",
      reference
    );
  }

  if (assistant.human_style) {
    // Instead of the general advice below, not as well as it: two sets of
    // length rules get averaged, and the average is still a paragraph.
    parts.push(humanStyleInstructions());
    if (!style) parts.push("- Answer in the language the customer wrote in.");
    parts.push(
      "- Do not claim to have done something you cannot do, such as placing an order or issuing a refund.",
      "- If the customer needs a human, say someone from the team will call or message them."
    );
  } else {
    parts.push(
      "",
      "How to write:",
      ...(style ? [] : ["- Answer in the language the customer wrote in."]),
      "- Keep replies short — two or three sentences is usually right. This is a chat, not an email.",
      "- Plain text only. WhatsApp does not render markdown, so no headings, bullets, tables or code fences.",
      "- Never invent prices, stock, order status, delivery dates or policies. If you were not told it, say you will check with the team.",
      "- Do not claim to have performed an action you cannot perform, such as placing an order or issuing a refund.",
      "- If the customer needs a human, say a team member will follow up rather than guessing."
    );
  }

  if (assistant.react_with_emoji) parts.push(reactionInstructions());

  if (assistant.can_send_photos) {
    const stock = photoInstructions(photoItems ?? []);
    if (stock) parts.push(stock);
  }

  // Its own photos and videos. No switch: an empty library is the off.
  const media = mediaInstructions(readMediaLibrary(assistant.media_library));
  if (media) parts.push(media);

  const formSection = formInstructions(forms ?? []);
  if (formSection) parts.push(formSection);

  // Only when the toggle is on. A model told about a capability will
  // offer it, so an assistant that may not book must not be told the
  // diary exists — otherwise it promises an appointment and nothing
  // happens.
  if (assistant.can_book) {
    parts.push(bookingInstructions(slots ?? [], appointmentTypes ?? []));
  }
  if (assistant.can_save_notes) {
    parts.push(saveInstructions(assistant.note_fields ?? []));
  }

  return parts.join("\n");
}

/**
 * Knowledge entries as one block, newest-first until the budget runs out.
 * Truncation is per-entry so a single long document can't crowd out every
 * other entry entirely.
 */
function formatKnowledge(entries: AssistantKnowledge[]): string {
  const usable = entries.filter((entry) => entry.is_active && entry.content.trim());
  if (usable.length === 0) return "";

  const perEntry = Math.max(400, Math.floor(KNOWLEDGE_BUDGET_CHARS / usable.length));
  const blocks: string[] = [];
  let used = 0;

  for (const entry of usable) {
    if (used >= KNOWLEDGE_BUDGET_CHARS) break;
    const content = entry.content.trim().slice(0, perEntry);
    const block = `### ${entry.title}\n${content}`;
    blocks.push(block);
    used += block.length;
  }

  return blocks.join("\n\n");
}

/**
 * Generates one reply for an inbound message.
 *
 * Never throws: a failed generation should log a bot_run and leave the
 * message for a human, not break webhook processing.
 */
export async function generateAssistantReply(
  context: AssistantContext
): Promise<AssistantReply> {
  const { assistant } = context;

  if (!isWithinWorkingHours(assistant, context.now ?? new Date())) {
    const message = assistant.off_hours_message.trim();
    return message
      ? {
          status: "replied",
          text: message.slice(0, WHATSAPP_TEXT_LIMIT),
          parts: [message.slice(0, WHATSAPP_TEXT_LIMIT)],
        }
      : { status: "skipped", reason: "Outside the assistant's working hours." };
  }

  // memory_turns 0 means "answer this message with no history at all".
  const depth = Math.max(1, assistant.memory_turns || 1);
  // A reply sent as three messages is three rows; read back, it is one turn.
  const turns = mergeTurns(context.history.slice(-depth).filter((turn) => turn.text.trim()));
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    return { status: "skipped", reason: "No inbound message to reply to." };
  }

  const generated = await callProvider(assistant, buildSystemPrompt(context), turns);
  if (!generated.ok) return { status: "failed", error: generated.error };

  const trimmed = generated.text.trim();
  if (!trimmed) return { status: "failed", error: "The assistant returned an empty reply." };

  // Every marker comes out of the text whether or not it is honoured: a
  // customer seeing "[[book: ...]]" in a chat is a broken-looking bot,
  // and that is as true of an invented time as of a real one.
  //
  // Booking first, then notes, then forms — each one strips its own
  // marker and hands the rest on, so a reply carrying two is left with
  // neither.
  const booking = assistant.can_book
    ? readBookingOffer(trimmed, context.slots ?? [], context.appointmentTypes ?? [])
    : { text: trimmed };

  const saved = assistant.can_save_notes
    ? readSaveOffer(booking.text, assistant.note_fields ?? [])
    : { text: booking.text, fields: {} as Record<string, string> };

  // The reaction and the photos, each only when switched on. The markers
  // come out regardless — readReaction and readPhotoRequest strip every
  // one they see.
  const reacted = readReaction(saved.text);
  // The model's own choice first; where it made none, the reaction a person
  // always gives a bare "ok", "haan" or "thanks".
  const latest = context.history[context.history.length - 1]?.text ?? "";
  const reaction = assistant.react_with_emoji
    ? (reacted.emoji ?? quickReaction(latest))
    : null;

  const items = assistant.can_send_photos ? (context.photoItems ?? []) : [];
  const pictured = readPhotoRequest(
    reacted.text,
    items.map((item) => item.name)
  );
  const photoItem = pictured.request
    ? items.find((item) => item.name === pictured.request!.name)
    : undefined;

  const library = readMediaLibrary(assistant.media_library);
  const picked = readMediaRequest(
    pictured.text,
    library.map((set) => set.title)
  );
  const mediaSet = picked.title ? library.find((set) => set.title === picked.title) : undefined;

  const forms = context.forms ?? [];
  const offer = readFormOffer(
    picked.text,
    forms.map((form) => form.name)
  );
  const wanted = offer.formName
    ? forms.find((form) => form.name === offer.formName)
    : undefined;

  // A model that wrote nothing but a marker still owes the customer a
  // sentence, or the form arrives with no explanation of what it is.
  const text =
    offer.text ||
    (wanted
      ? `Here you go — tap below to open ${wanted.name}.`
      : booking.startsAt
        ? "You are booked in. See you then."
        : "");
  // Nothing to say is fine when something else answers: a 🙏 on "ok
  // thanks", or the photos of the car they picked.
  if (!text && !reaction && !photoItem && !mediaSet) {
    return { status: "failed", error: "The assistant returned an empty reply." };
  }

  const capped = text.slice(0, WHATSAPP_TEXT_LIMIT);
  const parts = !capped ? [] : assistant.human_style ? splitBubbles(capped) : [capped];

  return {
    status: "replied",
    // Without the "||" between messages: places that send one message —
    // Instagram, a flow step — and the log both read this.
    text: parts.join("\n\n"),
    parts,
    ...(reaction ? { reaction } : {}),
    ...(photoItem ? { photos: { itemId: photoItem.id, more: pictured.request!.more } } : {}),
    ...(mediaSet ? { media: { setId: mediaSet.id } } : {}),
    ...(wanted ? { formId: wanted.id } : {}),
    ...(booking.startsAt
      ? {
          booking: {
            startsAt: booking.startsAt,
            ...(booking.typeName ? { typeName: booking.typeName } : {}),
          },
        }
      : {}),
    ...(Object.keys(saved.fields).length > 0 ? { notes: saved.fields } : {}),
  };
}
