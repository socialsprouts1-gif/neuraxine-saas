// Turning an event into something a human can read in a chat channel.
//
// Slack, Discord and Google Chat all take an incoming webhook URL, which is
// why they look like they would work with the plain event delivery. They do
// not: each one only accepts its own envelope — Slack and Google Chat want
// `{ "text": … }`, Discord wants `{ "content": … }` — and answers anything
// else with a 400. A business that connected Slack got a channel that never
// said a word and no clue why.
//
// So the destination is recognised from its own URL (no setting to get
// wrong, and already-saved hooks start working without being touched), and
// it is sent a sentence instead of a payload. Anything unrecognised keeps
// the signed JSON delivery, which is what Zapier, Make, n8n and a
// business's own backend are expecting.

import type { WebhookEvent } from "./outgoing-webhooks.ts";

export type ChatStyle = "slack" | "discord" | "google_chat";

/**
 * How much text each destination accepts in one message, with room to
 * spare: Discord hard-rejects over 2,000 characters, and a rejected
 * delivery is indistinguishable from a broken connection.
 */
export const CHAT_LIMIT: Record<ChatStyle, number> = {
  slack: 2800,
  discord: 1900,
  google_chat: 3800,
};

export function chatStyleFor(target: string): ChatStyle | null {
  let host: string;
  try {
    host = new URL(target).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (host === "hooks.slack.com") return "slack";
  if (host === "chat.googleapis.com") return "google_chat";
  // discord.com, discordapp.com and the ptb/canary subdomains all serve
  // webhooks, and an old copied URL may be on any of them.
  if (
    host === "discord.com" ||
    host === "discordapp.com" ||
    host.endsWith(".discord.com") ||
    host.endsWith(".discordapp.com")
  ) {
    return "discord";
  }
  return null;
}

/** The envelope this destination accepts, with the text clipped to fit. */
export function chatPayload(style: ChatStyle, text: string): Record<string, unknown> {
  const body = clip(text.trim(), CHAT_LIMIT[style]);
  // An empty body is rejected by all three, so never send one.
  const content = body || "New activity on WhatsApp.";
  return style === "discord" ? { content } : { text: content };
}

// --------------------------------------------------------------- sentences

const STATUS_WORDS: Record<string, string> = {
  sent: "has been sent",
  delivered: "was delivered",
  read: "was read",
  failed: "could not be delivered",
  deleted: "was deleted",
};

const CURRENCY_SYMBOL: Record<string, string> = {
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  AUD: "A$",
  CAD: "C$",
  SGD: "S$",
};

/** How many answers from a form are worth putting in a channel message. */
export const ANSWERS_SHOWN = 6;
/** Inbound message text, past which a channel post stops being skimmable. */
export const QUOTE_LENGTH = 400;

/**
 * One line (sometimes two) a person reads without being told what the
 * fields mean. Never throws: the payload is whatever the dispatcher was
 * given, and a chat message is not worth failing a delivery over.
 */
export function eventSentence(event: WebhookEvent, data: unknown): string {
  const payload = asObject(data) ?? {};

  switch (event) {
    case "message.received": {
      const contact = asObject(payload.contact) ?? {};
      const message = asObject(payload.message) ?? {};
      const from = describePerson(contact.name, contact.wa_id);
      const body = asText(message.text);
      if (body) return `💬 New message from ${from}:\n> ${clip(body, QUOTE_LENGTH)}`;
      const kind = asText(message.type);
      return `💬 New ${kind && kind !== "text" ? `${kind} ` : ""}message from ${from}`;
    }

    case "message.status": {
      const who = phone(payload.recipient_wa_id) ?? "a customer";
      const state = asText(payload.status)?.toLowerCase() ?? "";
      const words = STATUS_WORDS[state] ?? `is now “${state || "unknown"}”`;
      const icon = state === "failed" ? "⚠️" : state === "read" ? "👀" : "✅";
      return `${icon} Your message to ${who} ${words}.`;
    }

    case "contact.created":
      return `🆕 New contact: ${describePerson(payload.name, payload.wa_id)}`;

    case "contact.opted_out": {
      const who = describePerson(payload.name, payload.wa_id);
      return payload.opted_out === false
        ? `✅ ${who} opted back in to messages.`
        : `🚫 ${who} asked to stop receiving messages.`;
    }

    case "form.submitted": {
      const who = describePerson(payload.name, payload.wa_id);
      const lines = answerLines(payload.answers);
      return lines.length > 0
        ? `📝 Form submitted by ${who}:\n${lines.join("\n")}`
        : `📝 Form submitted by ${who}`;
    }

    case "order.created": {
      const parts = [`🛒 New order ${reference(payload.reference)}`];
      const amount = money(payload.total_cents, payload.currency);
      if (amount) parts.push(amount);
      const items = asCount(payload.items);
      if (items !== null) parts.push(`${items} ${items === 1 ? "item" : "items"}`);
      return parts.join(" · ");
    }

    case "order.paid": {
      const amount = money(payload.total_cents, payload.currency);
      const head = `💰 Payment received for order ${reference(payload.reference)}`;
      return amount ? `${head} — ${amount}` : `${head}.`;
    }

    case "order.status": {
      const state = asText(payload.status) ?? "updated";
      return `📦 Order ${reference(payload.reference)} is now ${state}.`;
    }

    default:
      return "🔔 New activity on WhatsApp.";
  }
}

// ----------------------------------------------------------------- helpers

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function asCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : null;
}

/** A WhatsApp id is a bare international number; show it as one. */
function phone(value: unknown): string | null {
  const raw = asText(value);
  if (!raw) return null;
  return /^\d{6,15}$/.test(raw) ? `+${raw}` : raw;
}

function describePerson(name: unknown, waId: unknown): string {
  const label = asText(name);
  const number = phone(waId);
  if (label && number) return `${label} (${number})`;
  return label ?? number ?? "a customer";
}

function reference(value: unknown): string {
  return asText(value) ?? "—";
}

/**
 * Money, only when the currency is known.
 *
 * A bare number in a channel reads as whatever the person assumes, and for
 * a workspace selling in dollars that assumption is wrong by a factor of
 * eighty. No currency, no amount.
 */
export function money(cents: unknown, currency: unknown): string | null {
  const value = typeof cents === "number" && Number.isFinite(cents) ? cents : null;
  if (value === null) return null;
  const code = asText(currency)?.toUpperCase();
  if (!code) return null;

  const amount = (value / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const symbol = CURRENCY_SYMBOL[code];
  return symbol ? `${symbol}${amount}` : `${amount} ${code}`;
}

function answerLines(answers: unknown): string[] {
  const record = asObject(answers);
  if (!record) return [];

  const lines: string[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (lines.length === ANSWERS_SHOWN) break;
    const shown =
      typeof value === "string"
        ? value.trim()
        : typeof value === "number" || typeof value === "boolean"
          ? String(value)
          : Array.isArray(value)
            ? value.filter((entry) => typeof entry === "string").join(", ")
            : "";
    if (!shown) continue;
    lines.push(`• ${label(key)}: ${clip(shown, 120)}`);
  }
  return lines;
}

/** Field names arrive as machine names; a channel post wants words. */
function label(key: string): string {
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}
