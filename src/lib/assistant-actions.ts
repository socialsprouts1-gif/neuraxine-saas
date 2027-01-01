// Letting the assistant do things, not only say them.
//
// Three capabilities, each one a toggle on the assistant: book an
// appointment, remember what the customer told you, and hand the
// conversation over. The first two are here.
//
// They work the way forms already do in this app — the model writes a
// marker on its own line and the runtime acts on it — rather than through
// a provider's own tool-calling API. Three reasons that is the right
// choice here and not a shortcut:
//
//   1. Every provider this app supports can do it. Tool calling is shaped
//      differently by OpenAI, Anthropic and Gemini, and a workspace that
//      switched model would silently lose the ability to book.
//   2. A marker that names a slot the assistant was given cannot invent a
//      Tuesday that does not exist. The validation below is the point.
//   3. It is already how forms work, so there is one pattern to learn.
//
// Everything here is pure: the prompt text, the parsing, and the
// validation. Nothing writes a booking or calls a sheet — the runtime
// does that with what these return.

export interface BookableSlot {
  /** ISO instant. The only value the marker may name. */
  startsAt: string;
  /** "Thu 11 Sep" in the business's timezone. */
  dateLabel: string;
  /** "10:30 am" in the business's timezone. */
  timeLabel: string;
}

export interface BookableType {
  name: string;
  durationMinutes: number;
}

/** How many slots to put in front of the model. */
export const SLOTS_IN_PROMPT = 12;

// ---------------------------------------------------------------------
// Booking.

/**
 * What to tell the assistant about booking, and when it may.
 *
 * The free times are listed in full rather than described, because a
 * model told "offer some times this week" invents them — and a customer
 * offered 3pm Thursday when the business is shut on Thursday is worse
 * than a customer offered nothing.
 */
export function bookingInstructions(
  slots: readonly BookableSlot[],
  types: readonly BookableType[] = []
): string {
  if (slots.length === 0) {
    return [
      "",
      "Booking:",
      "- There is nothing free in the diary at the moment, so do not offer to book.",
      "- If they ask for an appointment, say you will have someone confirm a time.",
    ].join("\n");
  }

  const shown = slots.slice(0, SLOTS_IN_PROMPT);

  const lines = [
    "",
    "Appointments you can book, free right now:",
    ...shown.map((slot) => `- ${slot.dateLabel} at ${slot.timeLabel}  →  ${slot.startsAt}`),
  ];

  if (types.length > 0) {
    lines.push(
      "",
      "Kinds of appointment:",
      ...types.map((type) => `- "${type.name}" (${type.durationMinutes} minutes)`)
    );
  }

  lines.push(
    "",
    "To book one, write your sentence and then put the marker on its own line:",
    types.length > 0
      ? "[[book: 2026-09-11T05:00:00.000Z | Consultation]]"
      : "[[book: 2026-09-11T05:00:00.000Z]]",
    "",
    "Rules for booking:",
    "- The time must be copied exactly from the list above. Never write a time that is not on it.",
    "- Only book when the customer has chosen a time. Offer two or three first and wait.",
    "- Say what you are booking in your own words; the marker itself is not shown to them.",
    "- One booking per message.",
    "- If none of the times suit them, say someone will be in touch rather than inventing one."
  );

  if (types.length > 0) {
    lines.push('- The kind after the "|" must be copied exactly from the list, or left out.');
  }

  return lines.join("\n");
}

export interface BookingOffer {
  /** The reply with the marker removed. */
  text: string;
  /** Set only when the marker named a slot that was genuinely offered. */
  startsAt?: string;
  /** Set only when the marker named a type that genuinely exists. */
  typeName?: string;
}

const BOOK_MARKER = /\[\[\s*book\s*:\s*([^\]]+?)\s*\]\]/i;

/**
 * Pulls a booking out of a reply, and refuses one that was invented.
 *
 * The marker comes out of the text whether or not it is valid — a
 * customer seeing "[[book: ...]]" in their chat is a broken-looking bot,
 * and that is true of a hallucinated time as much as a real one.
 *
 * An instant that was not on the list is dropped silently, on purpose.
 * The alternative is booking a time the business is not open, which the
 * customer then turns up for.
 */
export function readBookingOffer(
  reply: string,
  slots: readonly BookableSlot[],
  types: readonly BookableType[] = []
): BookingOffer {
  const match = BOOK_MARKER.exec(reply);
  const text = reply.replace(BOOK_MARKER, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!match) return { text };

  const [rawInstant, rawType] = match[1].split("|").map((part) => part.trim());

  // Compared as instants, not as strings. A model that writes
  // "2026-09-11T05:00:00Z" for a slot stored as "2026-09-11T05:00:00.000Z"
  // means the same moment, and refusing that would look like the booking
  // silently not working.
  const wanted = Date.parse(rawInstant);
  const slot = Number.isFinite(wanted)
    ? slots.find((entry) => Date.parse(entry.startsAt) === wanted)
    : undefined;

  if (!slot) return { text };

  const type = rawType
    ? types.find((entry) => entry.name.toLowerCase() === rawType.toLowerCase())
    : undefined;

  return {
    text,
    startsAt: slot.startsAt,
    ...(type ? { typeName: type.name } : {}),
  };
}

// ---------------------------------------------------------------------
// Remembering what the customer said.

/** How many fields one message may record, and how long each may be. */
export const SAVE_LIMITS = {
  fields: 8,
  nameLength: 40,
  valueLength: 200,
} as const;

/**
 * What to tell the assistant about keeping notes.
 *
 * `fields` is the list the business actually wants. Given one, the
 * assistant is told to use only those names — otherwise a hundred
 * conversations produce "budget", "Budget", "budget_range" and
 * "how much they want to spend" as four different columns.
 */
export function saveInstructions(fields: readonly string[] = []): string {
  const lines = [
    "",
    "Keeping notes:",
    "- When the customer tells you something worth keeping, record it with a marker on its own line.",
    "- [[save: name = Priya; city = Pune]]",
  ];

  if (fields.length > 0) {
    lines.push(
      "",
      "Only these names, copied exactly:",
      ...fields.map((field) => `- ${field}`)
    );
  } else {
    lines.push(
      "- Use short lowercase names: name, email, city, budget, interested_in.",
      "- Reuse the same name every time for the same thing."
    );
  }

  lines.push(
    "",
    "Rules for notes:",
    "- Only what the customer actually said. Never guess, and never record your own suggestions.",
    "- The marker is not shown to them, so answer them normally as well.",
    "- Leave out anything they did not say rather than writing it empty."
  );

  return lines.join("\n");
}

export interface SaveOffer {
  /** The reply with the marker removed. */
  text: string;
  /** What to record. Empty when there was nothing, or nothing valid. */
  fields: Record<string, string>;
}

const SAVE_MARKER = /\[\[\s*save\s*:\s*([^\]]+?)\s*\]\]/gi;

/** A field name reduced to the one spelling this app stores it under. */
export function normaliseFieldName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, SAVE_LIMITS.nameLength);
}

/**
 * Pulls the notes out of a reply.
 *
 * Several markers in one message are merged, last value winning, because
 * a model that writes two is not making a mistake worth discarding the
 * customer's answers over.
 *
 * `allowed`, when given, is a whitelist: anything else is dropped. That
 * is what stops one assistant from inventing a new column per
 * conversation and turning the sheet into a thousand sparse ones.
 */
export function readSaveOffer(reply: string, allowed: readonly string[] = []): SaveOffer {
  const permitted = new Set(allowed.map(normaliseFieldName));
  const fields: Record<string, string> = {};

  for (const match of reply.matchAll(SAVE_MARKER)) {
    for (const pair of match[1].split(";")) {
      const at = pair.indexOf("=");
      if (at === -1) continue;

      const name = normaliseFieldName(pair.slice(0, at));
      const value = pair.slice(at + 1).trim().slice(0, SAVE_LIMITS.valueLength);

      if (!name || !value) continue;
      if (permitted.size > 0 && !permitted.has(name)) continue;
      if (!(name in fields) && Object.keys(fields).length >= SAVE_LIMITS.fields) continue;

      fields[name] = value;
    }
  }

  const text = reply.replace(SAVE_MARKER, "").replace(/\n{3,}/g, "\n\n").trim();
  return { text, fields };
}
