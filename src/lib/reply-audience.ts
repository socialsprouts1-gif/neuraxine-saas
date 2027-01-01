// Who a chatbot or an AI assistant answers.
//
// A business number is often also somebody's own number: friends and
// family message it, and every reply the bot sends them is a wasted AI
// call, a Meta charge, and an awkward "Hi! How can I help you today?" to
// your cousin. So each bot carries a short list:
//
//   everyone — the default, and what every bot made before this means
//   only     — answers just these numbers and tags (testing, a VIP line)
//   except   — answers everyone but these (friends, family, staff)
//
// A list is numbers and/or contact tags. Tags matter because the list
// people actually want is "my friends", and tagging a contact "friends"
// in the inbox keeps it current without coming back here.
//
// Pure, so the runners and the screens agree, and it can be tested.

export const AUDIENCE_MODES = ["everyone", "only", "except"] as const;
export type AudienceMode = (typeof AUDIENCE_MODES)[number];

export interface ReplyAudience {
  mode: AudienceMode;
  /** Digits only, country code included when it was given. */
  numbers: string[];
  /** Contact tags, as written on contacts. */
  tags: string[];
}

export const MAX_AUDIENCE_NUMBERS = 500;
export const MAX_AUDIENCE_TAGS = 30;

/** Shorter than this is not a phone number, and would match far too much. */
const MIN_DIGITS = 7;

export const EVERYONE: ReplyAudience = { mode: "everyone", numbers: [], tags: [] };

/** The digits of a phone number as somebody typed it: "+91 98765-43210", "0091…". */
export function phoneDigits(input: string): string {
  let digits = String(input ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return digits;
}

/**
 * Numbers out of whatever was pasted: one per line, commas, a column
 * copied from a sheet. Anything too short to be a phone number is dropped
 * rather than kept as a trap that matches half the contact list.
 */
export function parseNumberList(text: string): string[] {
  const seen = new Set<string>();
  for (const piece of String(text ?? "").split(/[\n,;\t]+/)) {
    const digits = phoneDigits(piece);
    if (digits.length >= MIN_DIGITS && digits.length <= 15) seen.add(digits);
    if (seen.size >= MAX_AUDIENCE_NUMBERS) break;
  }
  return [...seen];
}

function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Map<string, string>();
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const tag = value.trim().slice(0, 60);
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    if (seen.size >= MAX_AUDIENCE_TAGS) break;
  }
  return [...seen.values()];
}

/** The stored value, whatever state it is in. Anything unreadable is "everyone". */
export function readReplyAudience(raw: unknown): ReplyAudience {
  if (!raw || typeof raw !== "object") return EVERYONE;
  const row = raw as Record<string, unknown>;
  const mode = AUDIENCE_MODES.includes(row.mode as AudienceMode) ? (row.mode as AudienceMode) : "everyone";
  if (mode === "everyone") return EVERYONE;
  const numbers = Array.isArray(row.numbers)
    ? parseNumberList(row.numbers.filter((value) => typeof value === "string").join("\n"))
    : [];
  return { mode, numbers, tags: cleanTags(row.tags) };
}

/**
 * Whether two numbers are the same phone. Exact, or one is the other
 * without its country code — "9876543210" typed for a contact WhatsApp
 * knows as "919876543210".
 */
export function samePhone(a: string, b: string): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= MIN_DIGITS && long.length - short.length <= 4 && long.endsWith(short);
}

export interface AudienceContact {
  /** WhatsApp's id for them — their number. Instagram contacts carry "ig:…". */
  waId: string | null | undefined;
  tags: readonly string[] | null | undefined;
}

/** Is this contact on the list at all? */
export function onAudienceList(audience: ReplyAudience, contact: AudienceContact): boolean {
  const waId = contact.waId ?? "";
  const byNumber = !waId.startsWith("ig:") && audience.numbers.some((number) => samePhone(number, waId));
  if (byNumber) return true;
  const theirs = new Set((contact.tags ?? []).map((tag) => tag.trim().toLowerCase()));
  return audience.tags.some((tag) => theirs.has(tag.toLowerCase()));
}

/** Should a bot with this audience answer this contact? */
export function reachesContact(audience: ReplyAudience, contact: AudienceContact): boolean {
  if (audience.mode === "everyone") return true;
  const listed = onAudienceList(audience, contact);
  return audience.mode === "only" ? listed : !listed;
}

/**
 * Keeps the bots that may answer this contact, and names the ones that
 * may not — so the activity log can say why nothing was sent, instead of
 * "nothing matched".
 */
export function forContact<T extends { name: string; reply_audience?: unknown }>(
  rows: readonly T[],
  contact: AudienceContact
): { allowed: T[]; skipped: string[] } {
  const allowed: T[] = [];
  const skipped: string[] = [];
  for (const row of rows) {
    if (reachesContact(readReplyAudience(row.reply_audience), contact)) allowed.push(row);
    else skipped.push(row.name);
  }
  return { allowed, skipped };
}

/** What a person sees on the card and in lists. */
export function describeAudience(audience: ReplyAudience): string {
  if (audience.mode === "everyone") return "Replies to everyone";
  const parts: string[] = [];
  if (audience.numbers.length) {
    parts.push(`${audience.numbers.length} number${audience.numbers.length === 1 ? "" : "s"}`);
  }
  if (audience.tags.length) {
    parts.push(`${audience.tags.length === 1 ? "tag" : "tags"} ${audience.tags.join(", ")}`);
  }
  const list = parts.join(" and ") || "nobody";
  return audience.mode === "only" ? `Replies only to ${list}` : `Replies to everyone except ${list}`;
}

/** A problem worth refusing the save over, or null. */
export function audienceProblem(audience: ReplyAudience): string | null {
  if (audience.mode === "only" && !audience.numbers.length && !audience.tags.length) {
    return "Add at least one number or tag to reply to, or choose Everyone.";
  }
  return null;
}
