// The reasons Meta turns templates down that a form check cannot see.
//
// validateTemplate (template-spec.ts) refuses what Meta's API would refuse
// outright: lengths, missing examples, gaps in the numbering. This file is
// the other half — the template is well-formed, but a reviewer will reject
// it, or quietly move it to Marketing, which costs the business more on
// every send. Each rule here is a rejection reason Meta actually gives.
//
// Pure, so it runs live in the builder and in the AI writer alike.

import { variablesIn, type TemplateSpec } from "./template-spec.ts";

/**
 * refused — Meta turns this down.
 * risky   — often rejected, or moved to Marketing.
 * tip     — accepted, but worth changing.
 */
export type RuleLevel = "refused" | "risky" | "tip";

export interface RuleIssue {
  level: RuleLevel;
  message: string;
}

export interface RuleContext {
  /** Bodies of the templates already on the account, in the same language. */
  existingBodies?: readonly string[];
}

/**
 * Words that make a reviewer read a message as promotion. Whole words or
 * phrases only, matched case-insensitively.
 */
export const PROMO_WORDS = [
  "offer",
  "offers",
  "discount",
  "discounts",
  "sale",
  "coupon",
  "promo",
  "promo code",
  "cashback",
  "deal",
  "deals",
  "limited time",
  "limited period",
  "hurry",
  "buy now",
  "shop now",
  "order now",
  "book now",
  "new arrival",
  "new arrivals",
  "exclusive",
  "special price",
  "free",
  "% off",
  "flat",
  "upgrade now",
  "don't miss",
  "last chance",
] as const;

const SHORTENERS = [
  "bit.ly",
  "tinyurl.com",
  "goo.gl",
  "t.co",
  "cutt.ly",
  "rb.gy",
  "shorturl.at",
  "is.gd",
  "ow.ly",
  "tiny.cc",
  "rebrand.ly",
];

const PLACEHOLDER_DOMAINS = ["example.com", "yourwebsite.com", "yourdomain.com", "website.com"];

const PLACEHOLDER_SAMPLES = new Set([
  "test",
  "testing",
  "abc",
  "xyz",
  "xxx",
  "asdf",
  "sample",
  "example",
  "value",
  "name",
  "na",
  "n/a",
  "1",
  "123",
]);

const VARIABLE = /\{\{\s*\d+\s*\}\}/g;

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The promotional words found in the text, in the order of PROMO_WORDS. */
export function promoWordsIn(text: string): string[] {
  const lower = text.toLowerCase();
  return PROMO_WORDS.filter((word) => {
    if (word.startsWith("%")) return /\d\s*%\s*off\b/.test(lower);
    if (word === "flat") return /\bflat\s*(₹|rs\.?|inr|\d)/.test(lower);
    return new RegExp(`(^|[^a-z])${escape(word)}([^a-z]|$)`).test(lower);
  });
}

/** Every link in the body and on the buttons. */
function linksIn(spec: TemplateSpec): string[] {
  const links = [...spec.body.matchAll(/https?:\/\/[^\s)]+/gi)].map((match) => match[0]);
  for (const button of spec.buttons) {
    if (button.type === "URL" && button.url.trim()) links.push(button.url.trim());
  }
  return links;
}

function hostOf(link: string): string {
  try {
    return new URL(link).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

const sameText = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** Words in the body that are not variables. */
function wordsOutsideVariables(body: string): number {
  return body
    .replace(VARIABLE, " ")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

function allText(spec: TemplateSpec): string {
  return [
    spec.headerFormat === "TEXT" ? spec.headerText : "",
    spec.body,
    spec.footer,
    ...spec.buttons.map((button) => button.text),
  ].join("\n");
}

/** What a reviewer would object to, most serious first. */
export function checkTemplateRules(spec: TemplateSpec, context: RuleContext = {}): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const body = spec.body.trim();
  const variables = variablesIn(body);

  if (spec.category === "AUTHENTICATION") {
    issues.push({
      level: "refused",
      message:
        "Meta writes passcode templates itself. Create it in WhatsApp Manager (Templates → Create → Authentication), then press Sync here.",
    });
  }

  if (body && /^\{\{\s*\d+\s*\}\}/.test(body)) {
    issues.push({
      level: "refused",
      message:
        "The message cannot start with a variable. Put a word or two before it, like \u201cHi {{1}}\u201d.",
    });
  }
  if (body && /\{\{\s*\d+\s*\}\}$/.test(body)) {
    issues.push({
      level: "refused",
      message:
        "The message cannot end with a variable. Add a few words after it, even just \u201cThank you.\u201d",
    });
  }

  const normalised = sameText(body);
  if (
    normalised &&
    (context.existingBodies ?? []).some((other) => sameText(other) === normalised)
  ) {
    issues.push({
      level: "refused",
      message:
        "You already have a template with exactly this text in this language. Meta does not accept a copy — change the wording or use the one you have.",
    });
  }

  if (/\}\}\s*\{\{/.test(body)) {
    issues.push({
      level: "risky",
      message:
        "Two variables sit side by side. Put words between them, like \u201c{{1}} on {{2}}\u201d.",
    });
  }

  if (variables.length > 0 && wordsOutsideVariables(body) < variables.length * 3) {
    issues.push({
      level: "risky",
      message: `${variables.length} variables in a message this short. Meta rejects templates that are mostly blanks — add more words, or use fewer variables.`,
    });
  }

  if (spec.category !== "MARKETING") {
    const promo = promoWordsIn(allText(spec));
    if (promo.length > 0) {
      issues.push({
        level: "risky",
        message: `Words like \u201c${promo.slice(0, 3).join("\u201d, \u201c")}\u201d make Meta treat this as marketing: it will change the category (each send costs more) or reject it. Choose Marketing, or reword it.`,
      });
    }
  }

  const asksForSecrets =
    // "PIN" alone is left out on purpose: in India it is also the postal
    // PIN code, which a delivery message has every reason to ask for.
    /\b(share|send|reply with|tell us|provide|enter|give)\b[^.?!\n]{0,40}\b(password|otp|one[- ]time password|upi pin|atm pin|mpin|cvv|card number|aadhaa?r|pan number|bank account|account number)\b/i;
  if (asksForSecrets.test(allText(spec))) {
    issues.push({
      level: "refused",
      message:
        "It asks the customer to send a password, OTP, PIN, card, bank or ID number. WhatsApp does not allow that — templates get rejected and numbers get blocked.",
    });
  }

  const links = linksIn(spec);
  const shortened = links.filter((link) => SHORTENERS.includes(hostOf(link)));
  if (shortened.length > 0) {
    issues.push({
      level: "risky",
      message:
        "Short links (bit.ly and similar) hide where they go, and Meta often rejects them. Use your full website address.",
    });
  }
  const placeholders = links.filter((link) => PLACEHOLDER_DOMAINS.includes(hostOf(link)));
  if (placeholders.length > 0) {
    issues.push({
      level: "risky",
      message:
        "A link still points to an example address. Replace it with your own website before submitting.",
    });
  }

  spec.samples.slice(0, variables.length).forEach((sample, index) => {
    const value = sample.trim();
    if (!value) return;
    if (/[\n\t]| {4,}/.test(sample)) {
      issues.push({
        level: "risky",
        message: `Example {{${index + 1}}} has a line break or a long gap. A variable cannot hold one when the message is sent.`,
      });
    } else if (PLACEHOLDER_SAMPLES.has(value.toLowerCase()) || /^\{\{\s*\d+\s*\}\}$/.test(value)) {
      issues.push({
        level: "risky",
        message: `Example {{${index + 1}}} is \u201c${value}\u201d. Meta reviews the message with examples filled in — use a real-looking one, like a name, a date or an amount.`,
      });
    }
  });

  const devanagari = (body.match(/[\u0900-\u097F]/g) ?? []).length;
  const letters = (body.match(/\p{L}/gu) ?? []).length;
  if (letters >= 10 && devanagari / letters > 0.3 && spec.language.startsWith("en")) {
    issues.push({
      level: "risky",
      message:
        "The message is in Hindi or Marathi script but the language is set to English. Pick the language it is written in, or Meta rejects it.",
    });
  }

  if (spec.category === "MARKETING") {
    const optOut =
      spec.buttons.some(
        (button) => button.type === "QUICK_REPLY" && /stop|unsubscribe|no more/i.test(button.text),
      ) || /\bstop\b|unsubscribe|opt[- ]?out/i.test(`${spec.body}\n${spec.footer}`);
    if (!optOut) {
      issues.push({
        level: "tip",
        message:
          "Add a \u201cStop offers\u201d quick reply or a footer like \u201cReply STOP to opt out\u201d. People who can say no are less likely to block you, which protects your quality rating.",
      });
    }
  }

  const upper = (body.match(/[A-Z]/g) ?? []).length;
  const latin = (body.match(/[A-Za-z]/g) ?? []).length;
  if ((latin >= 20 && upper / latin > 0.5) || /[!?]{3,}/.test(body)) {
    issues.push({
      level: "tip",
      message:
        "Lots of capitals or \u201c!!!\u201d reads as spam to customers and to Meta's reviewers. Write it the way you would say it.",
    });
  }

  const emoji = (body.match(/\p{Extended_Pictographic}/gu) ?? []).length;
  if (emoji > 8) {
    issues.push({
      level: "tip",
      message: `${emoji} emojis is a lot. Two or three make a message friendly; more makes it look like spam.`,
    });
  }

  const order: Record<RuleLevel, number> = { refused: 0, risky: 1, tip: 2 };
  return issues.sort((a, b) => order[a.level] - order[b.level]);
}

/** One sentence for the top of the list. */
export function rulesSummary(issues: readonly RuleIssue[]): string {
  const refused = issues.filter((issue) => issue.level === "refused").length;
  const risky = issues.filter((issue) => issue.level === "risky").length;
  if (refused > 0) {
    return refused === 1
      ? "Meta will turn this down as it is. Fix the point below first."
      : `Meta will turn this down as it is. Fix the ${refused} points below first.`;
  }
  if (risky > 0) {
    return risky === 1
      ? "One thing often gets templates rejected. Worth fixing before you submit."
      : `${risky} things often get templates rejected. Worth fixing before you submit.`;
  }
  if (issues.length > 0) return "Looks good for Meta's review. A suggestion or two below.";
  return "Looks good for Meta's review.";
}
