// What the Website editor shows, part by part.
//
// One list, read by the agency's editor and the platform's, so the two can
// never offer different boxes for the same page. Every label is written for
// somebody who has never seen a website builder: say what the box changes
// on the page, not what it is called in the code.
//
// Pure: imported by a client component and by the tests.

import type { HeroContent } from "./site-content.ts";
import {
  cleanSection,
  LANDING_KEYS,
  type LandingContent,
  type LandingKey,
} from "./landing-content.ts";

export type FieldKind = "text" | "textarea" | "toggle" | "lines" | "list";

export interface EditorField {
  /** Where the value lives in the part, dotted: "primaryCta.label". */
  path: string;
  label: string;
  kind: FieldKind;
  hint?: string;
  placeholder?: string;
  /** For a list: the boxes in each item. */
  fields?: EditorField[];
  /** For a list: what one item is called, for "Add a …". */
  itemName?: string;
}

export interface EditorSection {
  /** The stored key. */
  key: string;
  title: string;
  /** One line under the title: where this is on the page. */
  about: string;
  /** The on/off switch, when the part can be hidden. */
  showPath?: string;
  fields: EditorField[];
  /** Shown above the boxes. */
  note?: string;
}

const HEAD: EditorField[] = [
  { path: "badge", label: "Small label above the heading", kind: "text" },
  { path: "title", label: "Heading", kind: "text" },
  {
    path: "titleAccent",
    label: "End of the heading, in your colour",
    kind: "text",
  },
  { path: "subtitle", label: "Line under the heading", kind: "textarea" },
];

const DAYS_HINT = "Write {days} where the number of free days should go.";

export const EDITOR_SECTIONS: EditorSection[] = [
  {
    key: "banner",
    title: "Top banner",
    about: "A coloured strip across the very top, for an offer or a notice.",
    showPath: "show",
    fields: [
      {
        path: "text",
        label: "Banner text",
        kind: "text",
        placeholder: "Diwali offer: 20% off every yearly plan",
      },
      { path: "linkLabel", label: "Link text (optional)", kind: "text", placeholder: "See plans" },
      {
        path: "linkHref",
        label: "Link goes to",
        kind: "text",
        placeholder: "/pricing",
        hint: "A page like /pricing, or a full web address.",
      },
    ],
  },
  {
    key: "hero",
    title: "Main headline",
    about: "The first thing visitors read, at the top of the page.",
    fields: [
      { path: "badge", label: "Small label above the headline", kind: "text" },
      { path: "headline", label: "Headline, first line", kind: "text" },
      { path: "headlineAccent", label: "Headline, second line in your colour", kind: "text" },
      { path: "subheadline", label: "Text under the headline", kind: "textarea" },
      {
        path: "pills",
        label: "Small tags under the text",
        kind: "lines",
        hint: "One per line.",
      },
      {
        path: "primaryCta.label",
        label: "Main button",
        kind: "text",
        hint: "Wording like \"Start 7-day free trial\" keeps its number in step with your trial length.",
      },
      { path: "secondaryCta.label", label: "Second button", kind: "text" },
      {
        path: "stats",
        label: "Number boxes under the headline",
        kind: "list",
        itemName: "number box",
        fields: [
          { path: "value", label: "Big text", kind: "text", placeholder: "24/7" },
          { path: "label", label: "Small text", kind: "text", placeholder: "Automated replies" },
        ],
      },
    ],
  },
  {
    key: "preview",
    title: "Phone preview",
    about: "The phone beside the headline, showing a sample WhatsApp chat.",
    showPath: "show",
    fields: [
      {
        path: "name",
        label: "Business name in the chat",
        kind: "text",
        hint: "Leave blank to use your brand name.",
      },
      { path: "greeting", label: "First message (from the business)", kind: "textarea" },
      { path: "question", label: "Customer's reply", kind: "textarea" },
      { path: "answer", label: "Business answer", kind: "text" },
      {
        path: "plans",
        label: "Plans shown in the chat",
        kind: "textarea",
        hint: "One per line: Name | short note | price",
      },
      { path: "closing", label: "Last line", kind: "text" },
      { path: "chartLabel", label: "Chart card: title", kind: "text", hint: "Blank hides the chart card." },
      { path: "chartValue", label: "Chart card: big number", kind: "text" },
      { path: "chartChange", label: "Chart card: growth", kind: "text" },
      {
        path: "cards",
        label: "Small cards around the phone",
        kind: "list",
        itemName: "card",
        fields: [
          { path: "label", label: "Title", kind: "text" },
          { path: "value", label: "Number", kind: "text" },
        ],
      },
    ],
  },
  {
    key: "nav",
    title: "Menu",
    about: "The links and buttons along the top of every page.",
    fields: [
      {
        path: "links",
        label: "Menu links",
        kind: "list",
        itemName: "link",
        fields: [
          { path: "label", label: "Text", kind: "text" },
          {
            path: "href",
            label: "Goes to",
            kind: "text",
            hint: "#features, #pricing, #faq jump down the page. /pricing opens the pricing page.",
          },
        ],
      },
      { path: "signInLabel", label: "Sign-in link", kind: "text" },
      { path: "trialLabel", label: "Sign-up button", kind: "text", hint: DAYS_HINT },
    ],
  },
  {
    key: "trust",
    title: "Tools strip",
    about: "The row of tool logos just under the headline.",
    showPath: "show",
    fields: [{ path: "text", label: "Text beside the logos", kind: "text" }],
  },
  {
    key: "features",
    title: "Features",
    about: "The grid of cards that says what the product does.",
    showPath: "show",
    fields: [
      ...HEAD,
      {
        path: "items",
        label: "Feature cards",
        kind: "list",
        itemName: "feature",
        fields: [
          { path: "title", label: "Name", kind: "text" },
          { path: "text", label: "Description", kind: "textarea" },
          { path: "tags", label: "Small tags", kind: "text", hint: "Separate with commas." },
        ],
      },
    ],
  },
  {
    key: "how",
    title: "How it works",
    about: "The numbered steps from sign-up to results.",
    showPath: "show",
    fields: [
      ...HEAD,
      {
        path: "items",
        label: "Steps",
        kind: "list",
        itemName: "step",
        fields: [
          { path: "title", label: "Step name", kind: "text" },
          { path: "text", label: "Description", kind: "textarea" },
          { path: "tags", label: "Small tags", kind: "text", hint: "Separate with commas." },
        ],
      },
      { path: "buttonLabel", label: "Button under the steps", kind: "text" },
    ],
  },
  {
    key: "useCases",
    title: "Who it's for",
    about: "The tabs for each kind of business: shops, clinics, coaches…",
    showPath: "show",
    fields: [
      ...HEAD,
      {
        path: "items",
        label: "Business types",
        kind: "list",
        itemName: "business type",
        fields: [
          { path: "tab", label: "Tab name", kind: "text", placeholder: "Clothing shops" },
          { path: "title", label: "Heading", kind: "text" },
          { path: "text", label: "Description", kind: "textarea" },
          {
            path: "numbers",
            label: "Three result boxes",
            kind: "textarea",
            hint: "One per line. The first word is shown big: 45% Cart recovery",
          },
          { path: "steps", label: "Ready-made automations", kind: "textarea", hint: "One per line." },
        ],
      },
      { path: "listTitle", label: "Title over the automations", kind: "text" },
      { path: "buttonLabel", label: "Button", kind: "text", hint: DAYS_HINT },
    ],
  },
  {
    key: "reviews",
    title: "Customer reviews",
    about: "Quotes from your customers. Hidden until you add one.",
    showPath: "show",
    note: "Only add a review a real customer gave you and agreed to have shown with their name. Made-up reviews break consumer law.",
    fields: [
      ...HEAD,
      {
        path: "items",
        label: "Reviews",
        kind: "list",
        itemName: "review",
        fields: [
          { path: "name", label: "Customer name", kind: "text" },
          { path: "role", label: "Their business or role", kind: "text" },
          { path: "text", label: "What they said", kind: "textarea" },
          { path: "result", label: "Their result (optional)", kind: "text", placeholder: "2x more orders" },
        ],
      },
    ],
  },
  {
    key: "integrations",
    title: "Integrations",
    about: "The grid of apps it connects to.",
    showPath: "show",
    fields: [
      ...HEAD,
      { path: "footnote", label: "Line under the grid", kind: "text" },
      { path: "buttonLabel", label: "Button", kind: "text" },
    ],
  },
  {
    key: "pricing",
    title: "Pricing words",
    about: "The heading over your plans and the box under them.",
    showPath: "show",
    note: "Plan names, prices and what each plan includes are set under Plans.",
    fields: [
      ...HEAD.slice(0, 3),
      { path: "subtitle", label: "Line under the heading", kind: "textarea", hint: DAYS_HINT },
      { path: "enterpriseTitle", label: "Box under the plans: heading", kind: "text", hint: "Blank hides the box." },
      { path: "enterpriseText", label: "Box under the plans: text", kind: "textarea" },
      {
        path: "enterpriseButton",
        label: "Box under the plans: button",
        kind: "text",
        hint: "Opens a WhatsApp chat with your support number.",
      },
    ],
  },
  {
    key: "compare",
    title: "Comparison table",
    about: "Your plans side by side with other WhatsApp providers.",
    showPath: "show",
    fields: HEAD,
  },
  {
    key: "faq",
    title: "Questions and answers",
    about: "The list of common questions near the bottom.",
    showPath: "show",
    fields: [
      ...HEAD,
      {
        path: "items",
        label: "Questions",
        kind: "list",
        itemName: "question",
        fields: [
          { path: "q", label: "Question", kind: "text" },
          { path: "a", label: "Answer", kind: "textarea" },
        ],
      },
      { path: "helpTitle", label: "Help box: heading", kind: "text", hint: "Blank hides the box." },
      { path: "helpText", label: "Help box: text", kind: "textarea" },
      {
        path: "helpButton",
        label: "Help box: button",
        kind: "text",
        hint: "Opens a WhatsApp chat with your support number.",
      },
    ],
  },
  {
    key: "footer",
    title: "Bottom of the page",
    about: "The last call to sign up, your links and the small print.",
    fields: [
      { path: "ctaTitle", label: "Big heading", kind: "text" },
      { path: "ctaTitleAccent", label: "End of the heading, in your colour", kind: "text" },
      { path: "ctaText", label: "Text under it", kind: "textarea" },
      { path: "ctaButton", label: "Sign-up button", kind: "text", hint: DAYS_HINT },
      {
        path: "ctaSecondButton",
        label: "Second button",
        kind: "text",
        hint: "Opens a WhatsApp chat with your support number. Blank hides it.",
      },
      { path: "tagline", label: "Line under your logo", kind: "textarea" },
      {
        path: "columns",
        label: "Link columns",
        kind: "list",
        itemName: "column",
        fields: [
          { path: "title", label: "Column heading", kind: "text" },
          {
            path: "links",
            label: "Links",
            kind: "textarea",
            hint: "One per line: Text | where it goes. For example: Pricing | /pricing",
          },
        ],
      },
      {
        path: "socials",
        label: "Social media",
        kind: "textarea",
        hint: "One per line: Instagram | https://instagram.com/yourpage",
      },
      { path: "statusText", label: "Small text at the very bottom", kind: "text" },
    ],
  },
];

/** The keys the editor may save. Anything else posted is refused. */
export const EDITOR_KEYS = new Set(EDITOR_SECTIONS.map((section) => section.key));

// --- reading and writing one box by its dotted path -------------------------

export function getPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, part) => {
    if (current && typeof current === "object" && !Array.isArray(current)) {
      return (current as Record<string, unknown>)[part];
    }
    return undefined;
  }, value);
}

/** A copy with one box changed. The original is left alone. */
export function setPath<T>(value: T, path: string, next: unknown): T {
  const [head, ...rest] = path.split(".");
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    ...source,
    [head]: rest.length === 0 ? next : setPath(source[head], rest.join("."), next),
  } as T;
}

/** An empty item for a list, every box blank. */
export function blankItem(fields: EditorField[] = []): Record<string, unknown> {
  return fields.reduce<Record<string, unknown>>(
    (item, field) => setPath(item, field.path, field.kind === "toggle" ? true : ""),
    {}
  );
}

/** A colour picker's ready-made choices. Each reads on white. */
export const COLOUR_SWATCHES: Array<{ name: string; hex: string }> = [
  { name: "Green", hex: "#16A34A" },
  { name: "WhatsApp green", hex: "#25D366" },
  { name: "Teal", hex: "#0D9488" },
  { name: "Blue", hex: "#2563EB" },
  { name: "Navy", hex: "#1E3A8A" },
  { name: "Purple", hex: "#7C3AED" },
  { name: "Pink", hex: "#DB2777" },
  { name: "Red", hex: "#DC2626" },
  { name: "Orange", hex: "#EA580C" },
  { name: "Gold", hex: "#CA8A04" },
  { name: "Brown", hex: "#92400E" },
  { name: "Black", hex: "#111827" },
];

// --- what a save is allowed to store ----------------------------------------

/**
 * A posted part, held to the shape of the part it replaces.
 *
 * The browser sends whatever it likes; this keeps only the boxes the part
 * has, as words, capped. Null for a key the editor does not offer.
 */
export function cleanPosted(
  key: string,
  value: unknown,
  base: { hero: HeroContent; landing: LandingContent }
): Record<string, unknown> | null {
  if (!EDITOR_KEYS.has(key)) return null;
  if (key === "hero") return cleanSection("hero", base.hero, value) as unknown as Record<string, unknown>;
  const landingKey = key as LandingKey;
  if (!LANDING_KEYS.includes(landingKey)) return null;
  return cleanSection(landingKey, base.landing[landingKey], value) as unknown as Record<string, unknown>;
}
