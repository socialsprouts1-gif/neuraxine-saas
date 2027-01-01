// One customer, two channels.
//
// A person who messages on WhatsApp and on Instagram arrives as two
// contacts: one keyed by their phone number, one by their Instagram id
// (stored as "ig:<id>" in wa_id, because that column is the per-workspace
// key and must never collide with a real number). Nothing connects them,
// so the business sees two strangers, answers the same question twice,
// and loses half the history.
//
// This file decides which pairs are worth asking about, whether a pair can
// be merged at all, and which side survives. The merge itself is one
// database function (merge_contacts), so it either happens completely or
// not at all. Pure, so every rule here is tested.

export interface MergeContact {
  id: string;
  wa_id: string;
  ig_user_id: string | null;
  ig_username: string | null;
  name: string | null;
  email: string | null;
  created_at?: string | null;
}

/** An Instagram contact has no phone number: its wa_id is the prefixed id. */
export function isInstagramOnly(contact: Pick<MergeContact, "wa_id">): boolean {
  return contact.wa_id.startsWith("ig:");
}

/** The contact has a real WhatsApp number. */
export function hasWhatsApp(contact: Pick<MergeContact, "wa_id">): boolean {
  return !isInstagramOnly(contact) && contact.wa_id.trim().length > 0;
}

/** The contact is reachable on Instagram. */
export function hasInstagram(contact: Pick<MergeContact, "ig_user_id">): boolean {
  return Boolean(contact.ig_user_id && contact.ig_user_id.trim());
}

/**
 * Why these two cannot be one person, or null when they can.
 *
 * A contact holds one WhatsApp number and one Instagram account. Merging
 * two different numbers, or two different Instagram accounts, would throw
 * one of them away — and with it the only way to reach that side.
 */
export function mergeProblem(a: MergeContact, b: MergeContact): string | null {
  if (a.id === b.id) return "That is the same contact.";
  if (hasWhatsApp(a) && hasWhatsApp(b) && a.wa_id !== b.wa_id) {
    return "Both have a different WhatsApp number. A contact keeps one number, so these stay separate.";
  }
  if (hasInstagram(a) && hasInstagram(b) && a.ig_user_id !== b.ig_user_id) {
    return "Both have a different Instagram account. A contact keeps one account, so these stay separate.";
  }
  return null;
}

/**
 * Which one is kept. The one with the WhatsApp number: its id is what
 * campaigns, orders and invoices were most likely made against, and its
 * wa_id is the real key. Between equals, the older one.
 */
export function pickSurvivor(
  a: MergeContact,
  b: MergeContact,
): { keep: MergeContact; drop: MergeContact } {
  if (hasWhatsApp(a) && !hasWhatsApp(b)) return { keep: a, drop: b };
  if (hasWhatsApp(b) && !hasWhatsApp(a)) return { keep: b, drop: a };
  const at = (contact: MergeContact) => Date.parse(contact.created_at ?? "") || 0;
  return at(b) < at(a) ? { keep: b, drop: a } : { keep: a, drop: b };
}

/** Digits only, without a leading 00 or +. */
export function phoneDigits(value: string): string {
  return value.replace(/\D/g, "").replace(/^00/, "");
}

/**
 * Do two numbers name the same phone? Exact digits, or the same last ten
 * digits — a customer writing "98765 43210" in a DM means the number
 * stored as 919876543210.
 */
export function samePhoneNumber(a: string, b: string): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (x.length < 8 || y.length < 8) return false;
  if (x === y) return true;
  return x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10);
}

/**
 * Phone numbers written in a message. Ten to fifteen digits, allowing the
 * spaces, dashes, dots and brackets people type. Order numbers and prices
 * are mostly shorter; a long run of digits that is something else is only
 * ever a suggestion the business can say no to.
 */
export function phonesInText(text: string | null | undefined): string[] {
  const found = new Set<string>();
  const pattern = /(?:\+|00)?\d[\d\s().-]{8,20}\d/g;
  for (const match of String(text ?? "").matchAll(pattern)) {
    const digits = phoneDigits(match[0]);
    if (digits.length >= 10 && digits.length <= 15) found.add(digits);
  }
  return [...found];
}

function cleanEmail(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function cleanName(value: string | null | undefined): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

export type MergeReason = "phone_in_dm" | "same_email" | "same_name";

export interface MergeSuggestion {
  /** The Instagram-only contact. */
  instagram: MergeContact;
  /** The WhatsApp contact. */
  whatsapp: MergeContact;
  reason: MergeReason;
  /** Stable key for the pair, for remembering a "not the same person". */
  key: string;
}

/** The same key whichever way round the pair is given. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

const REASON_RANK: Record<MergeReason, number> = { phone_in_dm: 0, same_email: 1, same_name: 2 };

/**
 * Pairs worth asking about: an Instagram-only contact and a WhatsApp
 * contact that look like one person.
 *
 * - The Instagram contact wrote a phone number that is the WhatsApp
 *   contact's number. The strongest sign there is.
 * - Both have the same email address.
 * - Both have the same full name, at least two words — "Rahul" alone
 *   matches half a city.
 *
 * A WhatsApp contact that already has an Instagram account is skipped,
 * and so is any pair the business already said is not one person. Each
 * Instagram contact is offered once, with its strongest match.
 */
export function mergeSuggestions(
  contacts: MergeContact[],
  phonesById: Map<string, string[]>,
  dismissed: Set<string>,
): MergeSuggestion[] {
  const instagram = contacts.filter((contact) => isInstagramOnly(contact) && hasInstagram(contact));
  const whatsapp = contacts.filter((contact) => hasWhatsApp(contact) && !hasInstagram(contact));

  const byEmail = new Map<string, MergeContact[]>();
  const byName = new Map<string, MergeContact[]>();
  for (const contact of whatsapp) {
    const email = cleanEmail(contact.email);
    if (email) byEmail.set(email, [...(byEmail.get(email) ?? []), contact]);
    const name = cleanName(contact.name);
    if (name.split(" ").length >= 2) byName.set(name, [...(byName.get(name) ?? []), contact]);
  }

  const out: MergeSuggestion[] = [];
  for (const ig of instagram) {
    const candidates: Array<{ contact: MergeContact; reason: MergeReason }> = [];

    for (const phone of phonesById.get(ig.id) ?? []) {
      for (const wa of whatsapp) {
        if (samePhoneNumber(phone, wa.wa_id))
          candidates.push({ contact: wa, reason: "phone_in_dm" });
      }
    }
    const email = cleanEmail(ig.email);
    for (const wa of email ? (byEmail.get(email) ?? []) : []) {
      candidates.push({ contact: wa, reason: "same_email" });
    }
    const name = cleanName(ig.name);
    // A name shared by several WhatsApp contacts says nothing about which.
    const named = name.split(" ").length >= 2 ? (byName.get(name) ?? []) : [];
    if (named.length === 1) candidates.push({ contact: named[0], reason: "same_name" });

    const best = candidates
      .filter((candidate) => !dismissed.has(pairKey(ig.id, candidate.contact.id)))
      .sort((x, y) => REASON_RANK[x.reason] - REASON_RANK[y.reason])[0];
    if (best) {
      out.push({
        instagram: ig,
        whatsapp: best.contact,
        reason: best.reason,
        key: pairKey(ig.id, best.contact.id),
      });
    }
  }
  return out.sort((x, y) => REASON_RANK[x.reason] - REASON_RANK[y.reason]);
}

/** The reason, said plainly. */
export function reasonText(reason: MergeReason): string {
  switch (reason) {
    case "phone_in_dm":
      return "They sent this WhatsApp number in an Instagram message";
    case "same_email":
      return "Same email address on both";
    case "same_name":
      return "Same full name on both";
  }
}

/** How a contact is named on screen, never as "ig:1784…". */
export function contactLabel(
  contact: Pick<MergeContact, "name" | "wa_id" | "ig_username">,
): string {
  if (contact.name?.trim()) return contact.name.trim();
  if (hasWhatsApp(contact)) return `+${phoneDigits(contact.wa_id)}`;
  if (contact.ig_username) return `@${contact.ig_username}`;
  return "Instagram user";
}
