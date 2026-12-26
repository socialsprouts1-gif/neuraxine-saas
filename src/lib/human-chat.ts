// Replying the way a person on WhatsApp does.
//
// Pure by design: no fetch, no env, no server-only, so every rule here can
// be tested without a phone.
//
// A bot gives itself away in three ways long before it says anything
// wrong: one long paragraph where a person would send two short lines, an
// answer that lands the instant the message does, and no small signs that
// somebody read what was written. So an agent set to "reply like a person"
// writes short lines, can send two or three of them in a row, shows the
// typing dots for about as long as typing them would take, and now and
// then reacts to a message with an emoji instead of answering "ok" to an
// "ok".
//
// The model asks for those things with markers in its reply, the same
// pattern booking and notes already use:
//
//   ||                       between two messages
//   [[react: 👍]]            react to the customer's last message
//   [[photos: Item name]]    send that item's photos with its details
//   [[more photos: Item]]    send the rest of that item's photos
//
// Every marker is stripped whether or not it is honoured. A customer who
// sees "[[react: 👍]]" in a chat is looking at a broken bot.

/** More than three messages in a row stops reading as chatty and starts reading as spam. */
export const MAX_BUBBLES = 3;

/** Photos sent the first time an item is shown. WhatsApp folds four or more into an album. */
export const FIRST_PHOTOS = 4;

/** Photos in one "more photos" batch. */
export const MORE_PHOTOS = 10;

/** WhatsApp's cap on a media caption. */
export const CAPTION_LIMIT = 1024;

/**
 * The reactions an agent may use. A short list on purpose: these are the
 * ones people actually use on a business chat, and a model given the whole
 * emoji keyboard will eventually react to a complaint with 😂.
 */
export const REACTION_EMOJIS = ["👍", "🙏", "❤️", "😊", "😂", "🔥", "👌", "🎉", "😮", "😢"] as const;

export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];

// --- what the model is told -----------------------------------------------

/**
 * The paragraph that turns a polite assistant into somebody texting.
 *
 * Replaces the generic "keep replies short" advice rather than adding to
 * it: two sets of length rules that disagree get averaged, and the average
 * of "two or three sentences" and "a few words" is still a paragraph.
 */
export function humanStyleInstructions(): string {
  return [
    "",
    "How to write — you are texting on WhatsApp, like a real person working at this business:",
    "- Short and casual. Most messages are one line, often only a few words. Never a paragraph.",
    "- Ask one thing at a time, then wait for the answer.",
    "- You may send up to three messages in a row. Put a line with only || between them, for example:",
    "  Hi!",
    "  ||",
    "  Aapko kaise help kar sakti hoon? Koi gadi dekhni hai?",
    "- Usually one or two messages. Three only when there is genuinely more to say.",
    "- Plain text. WhatsApp does not render markdown, so no headings, tables or code. No bullet lists in your own messages.",
    "- Never say you are an AI or a bot unless the customer asks you directly. No 'Dear customer', no sign-offs, no 'feel free to ask'.",
    "- Do not greet again once you have greeted. Do not start every message with the customer's name.",
    "- At most one emoji in a message, and leave most messages without one.",
    "- Never invent prices, stock, availability or policies. If you were not told it, say you will check and get back.",
  ].join("\n");
}

/** How and when to react. Given whether or not the agent texts like a person. */
export function reactionInstructions(): string {
  return [
    "",
    "Reacting:",
    `- You can react to the customer's last message with one emoji, the way people do on WhatsApp, by writing [[react: 👍]] anywhere in your reply. Allowed: ${REACTION_EMOJIS.join(" ")}.`,
    "- 👍 when they agree, confirm or pick something (haan, yes, ok, a choice). 🙏 when they thank you or close the chat. ❤️ or 😊 for something warm.",
    "- Do not react to every message — only where a person naturally would, roughly one message in three.",
    "- When a reaction says everything (they wrote 'ok thanks' and nothing is left to answer), reply with only the reaction marker and no text.",
  ].join("\n");
}

/** One thing for sale, as the agent is told about it. */
export interface PhotoItem {
  id: string;
  name: string;
  priceCents: number;
  currency: string;
  details: string;
  photos: string[];
}

/**
 * The stock list, and how to send an item's photos.
 *
 * Only items with at least one photo are listed: an agent told it can show
 * an item will offer to, and an item with no photos would answer that offer
 * with nothing.
 */
export function photoInstructions(items: readonly PhotoItem[]): string {
  const usable = items.filter((item) => item.photos.length > 0);
  if (usable.length === 0) return "";

  const lines = [
    "",
    "Items you can show (the only ones in stock — never mention any other):",
    ...usable.slice(0, 60).map((item) => {
      const price = item.priceCents > 0 ? ` — ${formatPrice(item.priceCents, item.currency)}` : "";
      const summary = oneLine(item.details).slice(0, 220);
      return `- ${item.name}${price} — ${item.photos.length} photo${item.photos.length === 1 ? "" : "s"}${summary ? ` — ${summary}` : ""}`;
    }),
    "",
    "Sending photos:",
    "- When the customer picks an item or asks to see it, write [[photos: exact item name]]. Its photos and full details are sent for you, so do not type the details out yourself.",
    `- The first time, up to ${FIRST_PHOTOS} photos go. When they ask for more photos of an item already shown, write [[more photos: exact item name]].`,
    "- With photos, add at most one short line of your own, or nothing.",
    "- When the customer has not picked yet, ask which one, naming a few — do not send photos of everything.",
  ];

  return lines.join("\n");
}

// --- reading the reply -----------------------------------------------------

const REACT_MARKER = /\[\[\s*react(?:ion)?\s*:\s*([^\]]*?)\s*\]\]/gi;
const PHOTO_MARKER = /\[\[\s*(more\s+)?photos?\s*:\s*([^\]]*?)\s*\]\]/gi;

/** Without the variation selector, so "❤" and "❤️" are the same answer. */
function bareEmoji(value: string): string {
  return value.replace(/\uFE0F/g, "").trim();
}

/**
 * The reaction the model asked for, if it is one it may use.
 *
 * Every marker comes out of the text; only the first allowed emoji is kept.
 * An emoji off the list is dropped rather than swapped for a 👍, because a
 * reaction nobody chose is worse than none.
 */
export function readReaction(text: string): { text: string; emoji: ReactionEmoji | null } {
  let emoji: ReactionEmoji | null = null;
  const stripped = text.replace(REACT_MARKER, (_whole, wanted: string) => {
    if (!emoji) {
      const found = REACTION_EMOJIS.find((allowed) => bareEmoji(allowed) === bareEmoji(wanted));
      if (found) emoji = found;
    }
    return "";
  });
  return { text: tidy(stripped), emoji };
}

// Short replies a person on WhatsApp nearly always reacts to rather than
// answers in words. Whole messages only: "ok" is an acknowledgement, "ok
// what is the price" is a question.
const THANKS = new Set([
  "thanks", "thank", "thankyou", "thanku", "thnx", "thx", "tysm", "ty",
  "dhanyavad", "dhanyawad", "dhanyavaad", "shukriya", "bye", "goodnight",
]);
const AGREE = new Set([
  "ok", "okay", "okk", "okkk", "okie", "oki", "k", "kk", "haan", "haa", "ha", "han", "hn",
  "yes", "yeah", "yep", "yup", "ji", "hanji", "haanji", "sure", "done", "perfect", "great",
  "nice", "cool", "achha", "accha", "acha", "achcha", "chalega", "chalo", "theek", "thik",
  "hai", "h", "he", "bhai", "sir", "so", "much", "you", "u", "very", "good", "fine",
]);
// Words that only fill out an acknowledgement, never make one by themselves.
const FILLER = new Set(["hai", "h", "he", "bhai", "sir", "ji", "so", "much", "you", "u", "very"]);

/**
 * The reaction a person would give a bare "ok", "haan" or "thanks".
 *
 * Left to the model alone, reactions came out rarely or not at all — it is
 * told to react "where a person naturally would" and mostly decides not to.
 * These are the messages where a person always would, so they never
 * depend on that.
 */
export function quickReaction(message: string): ReactionEmoji | null {
  const words = message
    .toLowerCase()
    .replace(/thank\s+you/g, "thankyou")
    .replace(/good\s+night/g, "goodnight")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > 5) return null;
  if (words.every((word) => FILLER.has(word))) return null;

  if (words.some((word) => THANKS.has(word))) {
    return words.every((word) => THANKS.has(word) || AGREE.has(word)) ? "🙏" : null;
  }
  return words.every((word) => AGREE.has(word)) ? "👍" : null;
}

export interface PhotoRequest {
  name: string;
  more: boolean;
}

/**
 * Which item's photos the model asked for.
 *
 * Matched against the real names: exactly first, ignoring case and spacing,
 * then as the one name that contains what was written ("Tigor" for "2023
 * Tata Tigor EV XM"). Two names containing it is a guess, and a guess sends
 * a customer pictures of the wrong car — so that is no match.
 */
export function readPhotoRequest(
  text: string,
  names: readonly string[]
): { text: string; request: PhotoRequest | null } {
  let request: PhotoRequest | null = null;
  const stripped = text.replace(PHOTO_MARKER, (_whole, more: string | undefined, wanted: string) => {
    if (!request) {
      const name = matchName(wanted, names);
      if (name) request = { name, more: Boolean(more) };
    }
    return "";
  });
  return { text: tidy(stripped), request };
}

function squash(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export function matchName(wanted: string, names: readonly string[]): string | null {
  const target = squash(wanted);
  if (!target) return null;
  const exact = names.find((name) => squash(name) === target);
  if (exact) return exact;
  const containing = names.filter((name) => squash(name).includes(target));
  if (containing.length === 1) return containing[0];
  const contained = names.filter((name) => target.includes(squash(name)) && squash(name).length >= 3);
  return contained.length === 1 ? contained[0] : null;
}

/**
 * The reply as the separate messages it should arrive as.
 *
 * "||" is the model saying where one message ends. With none, short
 * paragraphs are split on the blank lines between them — models told to
 * send two messages often just leave a gap — but only when every paragraph
 * is short: a long answer broken in three reads as a stutter, not a person.
 *
 * Never more than MAX_BUBBLES. Anything past the cap joins the last one
 * rather than being dropped, because dropped text is a question the
 * customer asked that nobody answered.
 */
export function splitBubbles(text: string, max: number = MAX_BUBBLES): string[] {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];

  let parts = cleaned
    .split(/\s*\|\|+\s*/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 1) {
    const paragraphs = cleaned
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (paragraphs.length > 1 && paragraphs.length <= max && paragraphs.every((part) => part.length <= 160)) {
      parts = paragraphs;
    }
  }

  if (parts.length <= max) return parts;
  return [...parts.slice(0, max - 1), parts.slice(max - 1).join("\n")];
}

// --- timing ----------------------------------------------------------------

/**
 * How long the typing dots show before a message lands.
 *
 * Roughly a quick thumb typist, clamped: under a second looks instant and
 * over four makes a short answer feel slow. These are the whole budget of
 * a reply's pauses, so they stay well inside a webhook's lifetime.
 */
export function typingDelayMs(text: string): number {
  return clamp(500 + text.length * 30, 900, 4000);
}

/** The pause before the first message, as if reading what was sent. */
export function readingDelayMs(inbound: string): number {
  return clamp(400 + inbound.length * 15, 700, 1800);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, Math.round(value)));
}

// --- photos ----------------------------------------------------------------

/** Every photo of an item, main one first, each once, web links only. */
export function itemPhotos(mainUrl: string | null | undefined, extra: readonly string[] | null | undefined): string[] {
  const all = [mainUrl ?? "", ...(extra ?? [])].map((url) => url.trim()).filter((url) => /^https?:\/\//i.test(url));
  return [...new Set(all)];
}

/** Which photos to send: the first few, or the next batch when more are asked for. */
export function photoBatch(photos: readonly string[], more: boolean): string[] {
  return more ? photos.slice(FIRST_PHOTOS, FIRST_PHOTOS + MORE_PHOTOS) : photos.slice(0, FIRST_PHOTOS);
}

/**
 * The caption under the photos: the name, the business's own description,
 * and the price — unless the description already states it, because the
 * same price twice reads like a form letter.
 */
export function itemCaption(item: PhotoItem): string {
  const details = item.details.trim();
  const mentionsPrice = /₹|rs\.?\s*\d|price|\bINR\b/i.test(details);
  const lines = [`*${item.name.trim()}*`];
  if (details) lines.push("", details);
  if (item.priceCents > 0 && !mentionsPrice) {
    lines.push("", `💰 Price: ${formatPrice(item.priceCents, item.currency)}`);
  }
  const caption = lines.join("\n");
  return caption.length <= CAPTION_LIMIT ? caption : `${caption.slice(0, CAPTION_LIMIT - 1).trimEnd()}…`;
}

export function formatPrice(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${currency || "INR"} ${Math.round(cents / 100)}`;
  }
}

// --- conversation history --------------------------------------------------

/**
 * Consecutive turns from the same side, as one.
 *
 * A reply sent as three messages is three rows in the history, and some
 * providers refuse a conversation where the assistant speaks twice in a
 * row. Joined with a newline, it reads back to the model as what it said.
 */
export function mergeTurns<T extends { role: "user" | "assistant"; text: string }>(turns: readonly T[]): T[] {
  const merged: T[] = [];
  for (const turn of turns) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) {
      merged[merged.length - 1] = { ...last, text: `${last.text}\n${turn.text}` };
    } else {
      merged.push({ ...turn });
    }
  }
  return merged;
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function tidy(value: string): string {
  return value
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
