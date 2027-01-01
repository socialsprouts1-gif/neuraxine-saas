// The AI template writer: what it is told, and how its answer is read.
//
// Pure — the provider call lives in the server action. Everything the
// model is asked to follow is the same rule set the builder checks
// (template-spec.ts and template-rules.ts), so a draft that ignores an
// instruction is caught by the same check a person's draft would be,
// and sent back once with the reasons.

import { LIMITS, normaliseName, type ButtonSpec, type TemplateSpec } from "./template-spec.ts";

export type WriterCategory = "auto" | "UTILITY" | "MARKETING";

export interface WriterInput {
  /** What the business wants the message to do, in its own words. */
  idea: string;
  category: WriterCategory;
  /** Meta's language code, as the builder lists them. */
  language: string;
  /** The kind of business, if they picked one. */
  industry?: string;
  businessName?: string;
}

export const IDEA_LIMITS = { min: 8, max: 600 } as const;

const LANGUAGE_NAMES: Record<string, string> = {
  en_US: "English",
  en_GB: "British English",
  hi: "Hindi, in Devanagari script",
  mr: "Marathi, in Devanagari script",
  gu: "Gujarati, in Gujarati script",
  ta: "Tamil, in Tamil script",
  te: "Telugu, in Telugu script",
  bn: "Bengali, in Bengali script",
  ar: "Arabic",
  es: "Spanish",
  pt_BR: "Brazilian Portuguese",
};

export function languageName(code: string): string {
  return LANGUAGE_NAMES[code] ?? code;
}

export function writerSystemPrompt(): string {
  return [
    "You write WhatsApp message templates for small businesses, to be submitted to Meta for approval.",
    "Answer with one JSON object and nothing else — no explanation, no code fence.",
    "",
    "The object has exactly these keys:",
    '  "name": lowercase letters, digits and underscores, describing the message (e.g. "order_shipped")',
    '  "category": "UTILITY" or "MARKETING"',
    '  "header": short title text, or "" for none (at most 60 characters, no variables)',
    '  "body": the message (at most 900 characters)',
    '  "footer": "" or a short line (at most 60 characters, no variables)',
    '  "quick_replies": up to 3 short button labels (each at most 20 characters)',
    '  "samples": one realistic example value for each variable, in order',
    "",
    "Rules Meta enforces — follow every one:",
    "- Variables are written {{1}}, {{2}}, {{3}} … numbered in order with no gaps. Use them only for things that change per customer: name, order number, date, time, amount, link.",
    '- The body must not start with a variable and must not end with one. Start with a greeting like "Hi {{1}}," and end with a full sentence.',
    "- Never put two variables next to each other. Keep at least three real words for every variable.",
    "- UTILITY is for a message about something the customer already did or asked for: an order, booking, payment, appointment, account. It must contain no promotional words at all: no offer, discount, sale, deal, free, coupon, cashback, hurry, limited time, buy now, shop now, order now, book now, exclusive, % off.",
    '- MARKETING is for anything promotional. Every marketing template ends its quick replies with "Stop offers".',
    "- Never ask the customer to send a password, OTP, PIN, card number, bank account number, Aadhaar or PAN number.",
    '- No short links. No ALL CAPS, no "!!!", at most two emojis.',
    '- Samples must look real: a name like "Priya", a date like "12 November", an amount like "1,499". Never "test" or "abc".',
    "- Write it the way a friendly local business would actually talk to a customer.",
  ].join("\n");
}

export function writerUserPrompt(input: WriterInput): string {
  const lines = [`Write a template for this: ${input.idea.trim()}`, ""];
  lines.push(
    `Language: ${languageName(input.language)}. Write the header, body, footer and buttons in this language.`,
  );
  if (input.category === "auto") {
    lines.push("Category: choose UTILITY if the rules allow it, otherwise MARKETING.");
  } else {
    lines.push(`Category: ${input.category}.`);
  }
  if (input.industry?.trim()) lines.push(`Type of business: ${input.industry.trim()}.`);
  if (input.businessName?.trim()) lines.push(`Business name: ${input.businessName.trim()}.`);
  return lines.join("\n");
}

/** The second attempt, when the first draft broke a rule. */
export function writerRepairPrompt(problems: readonly string[]): string {
  return [
    "Meta would turn that draft down for these reasons:",
    ...problems.map((problem) => `- ${problem}`),
    "",
    "Write it again, fixing every point, as the same kind of JSON object.",
  ].join("\n");
}

export interface WriterDraft {
  name: string;
  category: "UTILITY" | "MARKETING";
  header: string;
  body: string;
  footer: string;
  quickReplies: string[];
  samples: string[];
}

export type ParsedDraft = { ok: true; draft: WriterDraft } | { ok: false; error: string };

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const list = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map((item) => (typeof item === "number" ? String(item) : text(item))).filter(Boolean)
    : [];

/**
 * Reads the model's answer, which is supposed to be bare JSON and is
 * sometimes wrapped in a code fence or a sentence anyway.
 */
export function parseWriterDraft(answer: string): ParsedDraft {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start === -1 || end <= start) {
    return {
      ok: false,
      error: "The AI did not send back a template. Try again, or describe it differently.",
    };
  }

  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "The AI's answer could not be read. Try again." };
  }

  const body = text(raw.body);
  if (!body) return { ok: false, error: "The AI sent back a template with no message. Try again." };

  const category = text(raw.category).toUpperCase() === "MARKETING" ? "MARKETING" : "UTILITY";

  return {
    ok: true,
    draft: {
      name: normaliseName(text(raw.name)) || "new_template",
      category,
      header: text(raw.header).slice(0, LIMITS.headerText),
      body: body.slice(0, LIMITS.body),
      footer: text(raw.footer).slice(0, LIMITS.footer),
      quickReplies: list(raw.quick_replies ?? raw.quickReplies)
        .slice(0, LIMITS.quickReplies)
        .map((label) => label.slice(0, LIMITS.buttonText)),
      samples: list(raw.samples),
    },
  };
}

/** A draft as a template the builder can open. */
export function draftToSpec(draft: WriterDraft, language: string): TemplateSpec {
  const buttons: ButtonSpec[] = draft.quickReplies.map((label) => ({
    type: "QUICK_REPLY",
    text: label,
  }));
  return {
    name: draft.name,
    language,
    category: draft.category,
    headerFormat: draft.header ? "TEXT" : "NONE",
    headerText: draft.header,
    headerMediaUrl: "",
    body: draft.body,
    footer: draft.footer,
    buttons,
    samples: draft.samples,
    cards: [],
    cardButtons: [],
  };
}
