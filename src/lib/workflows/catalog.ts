// What a flow can start from and what it can do, in one place.
//
// The builder draws its palette and its settings panels from this file,
// the engine checks a flow against it, and the runner executes the same
// kinds. A step cannot exist on the canvas without the runner knowing it.
//
// Pure: no imports from the app, so the tests read it directly.

export type Channel = "whatsapp" | "instagram";

// --- triggers ---------------------------------------------------------------

export type TriggerType =
  | "wa_ad_click"
  | "wa_new_contact"
  | "wa_form_submitted"
  | "wa_order_received"
  | "payment_received"
  | "payment_failed"
  | "ig_comment"
  | "ig_story_reply"
  | "ig_story_mention"
  | "inbound_webhook"
  | "api_event"
  | "order_status_changed"
  | "appointment";

export type TriggerGroup = "WhatsApp" | "Instagram" | "Payments & orders" | "Bookings" | "Apps";

/** One setting on a trigger or a step, as the builder renders it. */
export interface StepField {
  name: string;
  label: string;
  kind:
    | "text"
    | "textarea"
    | "number"
    | "select"
    | "toggle"
    /** An approved WhatsApp template, picked from a list. */
    | "template"
    /** A WhatsApp form from this workspace. */
    | "form"
    /** A drip sequence from this workspace. */
    | "sequence"
    /** One of the workspace's WhatsApp numbers. */
    | "phone_number"
    /** A recent Instagram post. */
    | "post"
    /** The splitter's paths and their shares. */
    | "branches"
    /** Days of the week, for working hours. */
    | "days"
    /** Up to three reply buttons on a question. */
    | "buttons"
    /** One of the workspace's AI assistants. */
    | "assistant";
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  required?: boolean;
  /** Characters, where Meta or Instagram set a limit. */
  maxLength?: number;
}

/** A value a trigger hands to the steps, for the {{ }} picker. */
export interface ProvidedValue {
  name: string;
  label: string;
}

export interface TriggerDef {
  type: TriggerType;
  label: string;
  group: TriggerGroup;
  /** Who the flow talks to when it starts from this. */
  channel: Channel;
  description: string;
  fields: StepField[];
  provides: ProvidedValue[];
}

const CONTACT_VALUES: ProvidedValue[] = [
  { name: "contact.name", label: "Contact name" },
  { name: "contact.phone", label: "Contact phone" },
  { name: "contact.email", label: "Contact email" },
];

const IG_VALUES: ProvidedValue[] = [
  { name: "contact.name", label: "Contact name" },
  { name: "contact.username", label: "Instagram username" },
];

export const TRIGGERS: TriggerDef[] = [
  {
    type: "wa_ad_click",
    label: "Click-to-WhatsApp ad",
    group: "WhatsApp",
    channel: "whatsapp",
    description: "Someone messages you from a Facebook or Instagram ad that opens WhatsApp.",
    fields: [
      {
        name: "ad_id",
        label: "Only this ad",
        kind: "text",
        placeholder: "Any ad",
        hint: "The ad's ID from Ads Manager. Leave empty for every ad.",
      },
    ],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.message", label: "Their first message" },
      { name: "trigger.ad_id", label: "Ad ID" },
      { name: "trigger.headline", label: "Ad headline" },
    ],
  },
  {
    type: "wa_new_contact",
    label: "New WhatsApp contact",
    group: "WhatsApp",
    channel: "whatsapp",
    description: "Someone messages your WhatsApp number for the very first time.",
    fields: [],
    provides: [...CONTACT_VALUES, { name: "trigger.message", label: "Their first message" }],
  },
  {
    type: "wa_form_submitted",
    label: "Form submitted",
    group: "WhatsApp",
    channel: "whatsapp",
    description: "A customer fills in one of your WhatsApp forms.",
    fields: [{ name: "form_id", label: "Form", kind: "form", hint: "Leave empty for any form." }],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.form_name", label: "Form name" },
      { name: "answers.<field>", label: "Any answer, by its answer key" },
    ],
  },
  {
    type: "wa_order_received",
    label: "Order received",
    group: "Payments & orders",
    channel: "whatsapp",
    description: "A customer sends a cart from your WhatsApp catalogue.",
    fields: [
      {
        name: "min_total",
        label: "Only orders of at least (₹)",
        kind: "number",
        placeholder: "Any amount",
      },
    ],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.total", label: "Order total" },
      { name: "trigger.items", label: "Number of items" },
      { name: "trigger.reference", label: "Order reference" },
    ],
  },
  {
    type: "payment_received",
    label: "Payment received",
    group: "Payments & orders",
    channel: "whatsapp",
    description: "An order or invoice is paid through your payment gateway or WhatsApp Pay.",
    fields: [
      {
        name: "min_total",
        label: "Only payments of at least (₹)",
        kind: "number",
        placeholder: "Any amount",
      },
    ],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.total", label: "Amount paid" },
      { name: "trigger.reference", label: "Order or invoice number" },
      { name: "trigger.provider", label: "Paid through" },
    ],
  },
  {
    type: "payment_failed",
    label: "Payment failed",
    group: "Payments & orders",
    channel: "whatsapp",
    description: "A customer's payment attempt on an order fails.",
    fields: [],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.total", label: "Amount" },
      { name: "trigger.reference", label: "Order reference" },
    ],
  },
  {
    type: "order_status_changed",
    label: "Order status changes",
    group: "Payments & orders",
    channel: "whatsapp",
    description: "An order is confirmed, shipped, delivered, cancelled or refunded.",
    fields: [
      {
        name: "status",
        label: "Only when it becomes",
        kind: "select",
        options: [
          { value: "", label: "Any status" },
          { value: "confirmed", label: "Confirmed" },
          { value: "shipped", label: "Shipped" },
          { value: "delivered", label: "Delivered" },
          { value: "cancelled", label: "Cancelled" },
          { value: "refunded", label: "Refunded" },
        ],
      },
    ],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.status", label: "New status" },
      { name: "trigger.reference", label: "Order reference" },
      { name: "trigger.total", label: "Order total" },
    ],
  },
  {
    type: "appointment",
    label: "Appointment",
    group: "Bookings",
    channel: "whatsapp",
    description: "An appointment is booked, finished, missed or cancelled.",
    fields: [
      {
        name: "event",
        label: "When it is",
        kind: "select",
        required: true,
        options: [
          { value: "booked", label: "Booked" },
          { value: "completed", label: "Finished" },
          { value: "no_show", label: "Missed (no-show)" },
          { value: "cancelled", label: "Cancelled" },
        ],
      },
    ],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.title", label: "Appointment name" },
      { name: "trigger.when", label: "Date and time" },
      { name: "trigger.event", label: "What happened" },
    ],
  },
  {
    type: "ig_comment",
    label: "Comment on a post",
    group: "Instagram",
    channel: "instagram",
    description: "Someone comments on one of your Instagram posts or reels.",
    fields: [
      { name: "media_id", label: "Only on this post", kind: "post", hint: "Leave empty for every post." },
      {
        name: "keywords",
        label: "Only comments containing",
        kind: "text",
        placeholder: "price, link, info",
        hint: "Separate words with commas. Leave empty for every comment.",
      },
    ],
    provides: [
      ...IG_VALUES,
      { name: "trigger.comment", label: "Their comment" },
      { name: "trigger.media_id", label: "Post ID" },
    ],
  },
  {
    type: "ig_story_reply",
    label: "Reply to a story",
    group: "Instagram",
    channel: "instagram",
    description: "Someone replies to one of your Instagram stories.",
    fields: [
      {
        name: "keywords",
        label: "Only replies containing",
        kind: "text",
        placeholder: "Any reply",
        hint: "Separate words with commas.",
      },
    ],
    provides: [...IG_VALUES, { name: "trigger.message", label: "Their reply" }],
  },
  {
    type: "ig_story_mention",
    label: "Mentioned in a story",
    group: "Instagram",
    channel: "instagram",
    description: "Someone mentions your account in their own story.",
    fields: [],
    provides: [...IG_VALUES, { name: "trigger.story_url", label: "Link to their story" }],
  },
  {
    type: "inbound_webhook",
    label: "Inbound webhook",
    group: "Apps",
    channel: "whatsapp",
    description:
      "Another app (a website form, Shopify, Zapier, n8n, a CRM) sends data to this flow's own web address.",
    fields: [],
    provides: [
      ...CONTACT_VALUES,
      { name: "trigger.<field>", label: "Any field they send" },
    ],
  },
  {
    type: "api_event",
    label: "Event from the API",
    group: "Apps",
    channel: "whatsapp",
    description: "Your own software sends a named event through Neura Chat's events API.",
    fields: [
      {
        name: "event_name",
        label: "Event name",
        kind: "text",
        placeholder: "booking.confirmed",
        required: true,
      },
    ],
    provides: [...CONTACT_VALUES, { name: "trigger.<field>", label: "Any field in the event" }],
  },
];

export const TRIGGER_GROUPS: TriggerGroup[] = ["WhatsApp", "Instagram", "Payments & orders", "Bookings", "Apps"];

const TRIGGER_BY_TYPE = new Map(TRIGGERS.map((trigger) => [trigger.type, trigger]));

export function triggerDef(type: string): TriggerDef | undefined {
  return TRIGGER_BY_TYPE.get(type as TriggerType);
}

export function isTriggerType(value: unknown): value is TriggerType {
  return typeof value === "string" && TRIGGER_BY_TYPE.has(value as TriggerType);
}

// --- steps ------------------------------------------------------------------

export type StepKind =
  | "wa_template"
  | "wa_text"
  | "wa_form"
  | "ig_dm"
  | "ig_comment_reply"
  | "ig_private_reply"
  | "add_tag"
  | "remove_tag"
  | "update_contact"
  | "set_variable"
  | "start_sequence"
  | "handoff"
  | "condition"
  | "splitter"
  | "counter"
  | "delay"
  | "working_hours"
  | "stop"
  | "webhook"
  | "http_request"
  | "chat_alert"
  | "wa_ask"
  | "wa_media"
  | "ai_reply"
  | "format_value"
  | "email_alert";

export type StepGroup = "WhatsApp" | "Instagram" | "AI" | "Contact" | "Logic" | "Apps";

export interface Outlet {
  id: string;
  label: string;
}

export interface StepDef {
  kind: StepKind;
  label: string;
  group: StepGroup;
  description: string;
  /** Steps that only make sense with one channel's contact. */
  channel?: Channel;
  /** Steps that only make sense after one trigger (a reply under the comment). */
  onlyAfter?: TriggerType[];
  fields: StepField[];
  /**
   * Named ways out. One unnamed outlet when absent. The splitter's come
   * from its own settings, see outletsOf.
   */
  outlets?: Outlet[];
  defaults: Record<string, unknown>;
}

/** The second way out of a step that talks to somebody else's server. */
const MAY_FAIL: Outlet[] = [
  { id: "next", label: "Next" },
  { id: "failed", label: "If it fails" },
];

export const STEPS: StepDef[] = [
  // WhatsApp
  {
    kind: "wa_template",
    label: "Send template",
    group: "WhatsApp",
    channel: "whatsapp",
    description: "An approved template. Works any time, even 24 hours after their last message.",
    fields: [
      { name: "template_id", label: "Template", kind: "template", required: true },
      {
        name: "variables",
        label: "Values for {{1}}, {{2}}…",
        kind: "text",
        placeholder: "{{contact.name}}, {{trigger.reference}}",
        hint: "In order, separated by commas.",
      },
      { name: "connection_id", label: "Send from", kind: "phone_number" },
    ],
    outlets: MAY_FAIL,
    defaults: { template_id: "", variables: "", connection_id: "" },
  },
  {
    kind: "wa_text",
    label: "Send message",
    group: "WhatsApp",
    channel: "whatsapp",
    description:
      "A free text message. WhatsApp only allows this within 24 hours of their last message.",
    fields: [
      { name: "body", label: "Message", kind: "textarea", required: true, maxLength: 4096 },
      { name: "connection_id", label: "Send from", kind: "phone_number" },
    ],
    outlets: MAY_FAIL,
    defaults: { body: "Hi {{contact.name}}! ", connection_id: "" },
  },
  {
    kind: "wa_form",
    label: "Send form",
    group: "WhatsApp",
    channel: "whatsapp",
    description: "One of your published WhatsApp forms.",
    fields: [
      { name: "form_id", label: "Form", kind: "form", required: true },
      {
        name: "body",
        label: "Message above the form",
        kind: "textarea",
        placeholder: "The form's own invitation",
      },
    ],
    outlets: MAY_FAIL,
    defaults: { form_id: "", body: "" },
  },
  {
    kind: "wa_ask",
    label: "Ask a question",
    group: "WhatsApp",
    channel: "whatsapp",
    description:
      "Ask, with up to three tap buttons, and wait for their answer. Goes down the path they pick, or \"No reply\" when time runs out.",
    fields: [
      { name: "question", label: "Question", kind: "textarea", required: true, maxLength: 1024 },
      {
        name: "buttons",
        label: "Buttons",
        kind: "buttons",
        hint: "Optional. Up to three, 20 characters each. Each button gets its own path.",
      },
      {
        name: "save_as",
        label: "Save their answer as",
        kind: "text",
        placeholder: "answer",
        hint: "Later steps can use what they said by this name — pick it from “Insert a value”.",
      },
      {
        name: "wait_hours",
        label: "Wait for an answer (hours)",
        kind: "number",
        placeholder: "24",
      },
    ],
    defaults: { question: "What are you looking for?", buttons: [], save_as: "answer", wait_hours: 24 },
  },
  {
    kind: "wa_media",
    label: "Send image or file",
    group: "WhatsApp",
    channel: "whatsapp",
    description: "An image, video or document from a link. Within 24 hours of their last message.",
    fields: [
      {
        name: "media_type",
        label: "Type",
        kind: "select",
        options: [
          { value: "image", label: "Image" },
          { value: "video", label: "Video" },
          { value: "document", label: "Document (PDF…)" },
        ],
      },
      { name: "url", label: "Link to the file", kind: "text", required: true, placeholder: "https://…/brochure.pdf" },
      { name: "caption", label: "Caption", kind: "textarea", maxLength: 1024 },
      { name: "connection_id", label: "Send from", kind: "phone_number" },
    ],
    outlets: MAY_FAIL,
    defaults: { media_type: "image", url: "", caption: "", connection_id: "" },
  },
  // Instagram
  {
    kind: "ig_dm",
    label: "Send DM",
    group: "Instagram",
    channel: "instagram",
    description: "A direct message, with an optional link button.",
    fields: [
      { name: "body", label: "Message", kind: "textarea", required: true, maxLength: 1000 },
      { name: "button_label", label: "Button label", kind: "text", maxLength: 20 },
      { name: "button_url", label: "Button link", kind: "text", placeholder: "https://" },
    ],
    outlets: MAY_FAIL,
    defaults: { body: "Hey {{contact.name}}! ", button_label: "", button_url: "" },
  },
  {
    kind: "ig_private_reply",
    label: "DM the commenter",
    group: "Instagram",
    channel: "instagram",
    onlyAfter: ["ig_comment"],
    description: "A private message to the person who commented — the classic comment-to-DM.",
    fields: [
      { name: "body", label: "Message", kind: "textarea", required: true, maxLength: 1000 },
      { name: "button_label", label: "Button label", kind: "text", maxLength: 20 },
      { name: "button_url", label: "Button link", kind: "text", placeholder: "https://" },
    ],
    outlets: MAY_FAIL,
    defaults: { body: "Here's the link you asked for 👇", button_label: "", button_url: "" },
  },
  {
    kind: "ig_comment_reply",
    label: "Reply to comment",
    group: "Instagram",
    channel: "instagram",
    onlyAfter: ["ig_comment"],
    description: "A public reply under their comment.",
    fields: [{ name: "body", label: "Reply", kind: "textarea", required: true, maxLength: 1000 }],
    outlets: MAY_FAIL,
    defaults: { body: "Sent you a DM! 📩" },
  },
  // AI
  {
    kind: "ai_reply",
    label: "AI writes a reply",
    group: "AI",
    description:
      "Your AI assistant writes an answer, using its knowledge. Saved as a value — send it with the next step.",
    fields: [
      { name: "assistant_id", label: "Assistant", kind: "assistant" },
      {
        name: "prompt",
        label: "What to answer",
        kind: "textarea",
        required: true,
        placeholder: "{{trigger.message}}",
      },
      {
        name: "instructions",
        label: "Extra instructions",
        kind: "textarea",
        placeholder: "Keep it under 3 lines and end with a question.",
      },
      { name: "save_as", label: "Save the reply as", kind: "text", required: true, placeholder: "ai.reply" },
    ],
    outlets: MAY_FAIL,
    defaults: { assistant_id: "", prompt: "{{trigger.message}}", instructions: "", save_as: "ai.reply" },
  },
  {
    kind: "format_value",
    label: "Format a value",
    group: "AI",
    description: "Tidy or work out a value: first name, capitals, maths, a date some days ahead, find and replace.",
    fields: [
      { name: "input", label: "Value", kind: "text", placeholder: "{{contact.name}}" },
      {
        name: "operation",
        label: "Do this",
        kind: "select",
        options: [
          { value: "first_word", label: "Keep the first word (first name)" },
          { value: "capitalize", label: "Capitalise Each Word" },
          { value: "upper", label: "UPPER CASE" },
          { value: "lower", label: "lower case" },
          { value: "trim", label: "Remove extra spaces" },
          { value: "digits", label: "Keep only the digits" },
          { value: "add", label: "Add a number" },
          { value: "subtract", label: "Subtract a number" },
          { value: "multiply", label: "Multiply by" },
          { value: "divide", label: "Divide by" },
          { value: "percent_off", label: "Take a % off" },
          { value: "round", label: "Round to a whole number" },
          { value: "date_plus_days", label: "Date: today + days" },
          { value: "replace", label: "Find and replace" },
          { value: "default", label: "Use a fallback when empty" },
        ],
      },
      { name: "argument", label: "With", kind: "text", placeholder: "10, a word, a number of days…" },
      { name: "replace_with", label: "Replace with", kind: "text" },
      { name: "save_as", label: "Save as", kind: "text", required: true, placeholder: "first_name" },
    ],
    defaults: { input: "{{contact.name}}", operation: "first_word", argument: "", replace_with: "", save_as: "first_name" },
  },
  // Contact
  {
    kind: "add_tag",
    label: "Add tag",
    group: "Contact",
    description: "Label the contact, for campaigns and filters.",
    fields: [{ name: "tag", label: "Tag", kind: "text", required: true, placeholder: "ad-lead" }],
    defaults: { tag: "" },
  },
  {
    kind: "remove_tag",
    label: "Remove tag",
    group: "Contact",
    description: "Take a label off the contact.",
    fields: [{ name: "tag", label: "Tag", kind: "text", required: true }],
    defaults: { tag: "" },
  },
  {
    kind: "update_contact",
    label: "Update contact",
    group: "Contact",
    description: "Save a value onto the contact: name, email, lead stage, deal value or a custom field.",
    fields: [
      {
        name: "field",
        label: "Field",
        kind: "select",
        required: true,
        options: [
          { value: "name", label: "Name" },
          { value: "email", label: "Email" },
          { value: "lead_stage", label: "Lead stage" },
          { value: "deal_value", label: "Deal value" },
          { value: "custom", label: "Custom field" },
        ],
      },
      { name: "custom_key", label: "Custom field name", kind: "text", placeholder: "city" },
      { name: "value", label: "Value", kind: "text", required: true, placeholder: "{{answers.city}}" },
    ],
    defaults: { field: "name", custom_key: "", value: "" },
  },
  {
    kind: "set_variable",
    label: "Save value",
    group: "Contact",
    description: "Remember a value for later steps, as {{name}}.",
    fields: [
      { name: "name", label: "Name", kind: "text", required: true, placeholder: "coupon" },
      { name: "value", label: "Value", kind: "text", required: true, placeholder: "WELCOME10" },
    ],
    defaults: { name: "", value: "" },
  },
  {
    kind: "start_sequence",
    label: "Start drip sequence",
    group: "Contact",
    channel: "whatsapp",
    description: "Put them into one of your drip sequences.",
    fields: [{ name: "sequence_id", label: "Sequence", kind: "sequence", required: true }],
    outlets: MAY_FAIL,
    defaults: { sequence_id: "" },
  },
  {
    kind: "handoff",
    label: "Assign to a person",
    group: "Contact",
    description: "Stop the bots for this chat and leave it open in the inbox for your team.",
    fields: [],
    defaults: {},
  },
  // Logic
  {
    kind: "condition",
    label: "Condition",
    group: "Logic",
    description: "Go one way or the other, depending on a value.",
    fields: [
      { name: "left", label: "Value", kind: "text", required: true, placeholder: "{{trigger.total}}" },
      {
        name: "operator",
        label: "Is",
        kind: "select",
        options: [
          { value: "equals", label: "equal to" },
          { value: "not_equals", label: "not equal to" },
          { value: "contains", label: "containing" },
          { value: "not_contains", label: "not containing" },
          { value: "starts_with", label: "starting with" },
          { value: "greater_than", label: "more than" },
          { value: "less_than", label: "less than" },
          { value: "is_set", label: "filled in" },
          { value: "is_empty", label: "empty" },
        ],
      },
      { name: "right", label: "Compared with", kind: "text", placeholder: "1000" },
    ],
    outlets: [
      { id: "yes", label: "Yes" },
      { id: "no", label: "No" },
    ],
    defaults: { left: "", operator: "equals", right: "" },
  },
  {
    kind: "splitter",
    label: "Splitter",
    group: "Logic",
    description: "Send people down different paths at random, by share — for A/B tests.",
    fields: [{ name: "branches", label: "Paths", kind: "branches" }],
    defaults: {
      branches: [
        { id: "a", label: "A", percent: 50 },
        { id: "b", label: "B", percent: 50 },
      ],
    },
  },
  {
    kind: "counter",
    label: "Counter",
    group: "Logic",
    description: "Count how many people reached this step, as {{counter.name}}.",
    fields: [
      { name: "name", label: "Counter name", kind: "text", required: true, placeholder: "buyers" },
      {
        name: "every",
        label: "Every Nth person takes the other path",
        kind: "number",
        placeholder: "Off",
        hint: "For example 10: every 10th person goes down \"Every Nth\".",
      },
    ],
    outlets: [
      { id: "next", label: "Next" },
      { id: "every", label: "Every Nth" },
    ],
    defaults: { name: "", every: "" },
  },
  {
    kind: "delay",
    label: "Wait",
    group: "Logic",
    description: "Pause before the next step — minutes, hours or days.",
    fields: [
      { name: "amount", label: "Wait for", kind: "number", required: true },
      {
        name: "unit",
        label: "Unit",
        kind: "select",
        options: [
          { value: "minutes", label: "minutes" },
          { value: "hours", label: "hours" },
          { value: "days", label: "days" },
        ],
      },
    ],
    defaults: { amount: 1, unit: "hours" },
  },
  {
    kind: "working_hours",
    label: "Working hours",
    group: "Logic",
    description: "Go one way during your opening hours and another when you're closed.",
    fields: [
      { name: "days", label: "Open on", kind: "days" },
      { name: "start", label: "Opens at", kind: "text", placeholder: "09:00" },
      { name: "end", label: "Closes at", kind: "text", placeholder: "18:00" },
      {
        name: "timezone",
        label: "Time zone",
        kind: "select",
        options: [
          { value: "Asia/Kolkata", label: "India (IST)" },
          { value: "Asia/Dubai", label: "Dubai (GST)" },
          { value: "Asia/Singapore", label: "Singapore" },
          { value: "Europe/London", label: "London" },
          { value: "America/New_York", label: "New York" },
          { value: "UTC", label: "UTC" },
        ],
      },
    ],
    outlets: [
      { id: "open", label: "Open" },
      { id: "closed", label: "Closed" },
    ],
    defaults: { days: ["mon", "tue", "wed", "thu", "fri", "sat"], start: "09:00", end: "18:00", timezone: "Asia/Kolkata" },
  },
  {
    kind: "stop",
    label: "End flow",
    group: "Logic",
    description: "Finish here.",
    fields: [],
    outlets: [],
    defaults: {},
  },
  // Apps
  {
    kind: "webhook",
    label: "Webhook",
    group: "Apps",
    description: "Send everything this flow knows to another app — n8n, Make, Zapier, your server.",
    fields: [{ name: "url", label: "Web address", kind: "text", required: true, placeholder: "https://" }],
    outlets: MAY_FAIL,
    defaults: { url: "" },
  },
  {
    kind: "http_request",
    label: "API request",
    group: "Apps",
    description: "Call any API and use its answer in later steps, as {{response.field}}.",
    fields: [
      {
        name: "method",
        label: "Method",
        kind: "select",
        options: ["GET", "POST", "PUT", "PATCH", "DELETE"].map((value) => ({ value, label: value })),
      },
      { name: "url", label: "Web address", kind: "text", required: true, placeholder: "https://api.example.com/…" },
      {
        name: "headers",
        label: "Headers",
        kind: "textarea",
        placeholder: "Authorization: Bearer …",
        hint: "One per line.",
      },
      { name: "body", label: "Body (JSON)", kind: "textarea", placeholder: '{"phone": "{{contact.phone}}"}' },
    ],
    outlets: MAY_FAIL,
    defaults: { method: "POST", url: "", headers: "", body: "" },
  },
  {
    kind: "chat_alert",
    label: "Team alert",
    group: "Apps",
    description: "Post a message to your team's Slack, Discord or Google Chat.",
    fields: [
      {
        name: "url",
        label: "Incoming webhook address",
        kind: "text",
        required: true,
        placeholder: "https://hooks.slack.com/services/…",
      },
      {
        name: "message",
        label: "Message",
        kind: "textarea",
        required: true,
        placeholder: "New lead: {{contact.name}} ({{contact.phone}})",
      },
    ],
    outlets: MAY_FAIL,
    defaults: { url: "", message: "New lead: {{contact.name}} {{contact.phone}}" },
  },
  {
    kind: "email_alert",
    label: "Email your team",
    group: "Apps",
    description: "Send an email to you or your team — up to five addresses.",
    fields: [
      { name: "to", label: "To", kind: "text", required: true, placeholder: "sales@yourshop.com, owner@yourshop.com" },
      { name: "subject", label: "Subject", kind: "text", required: true, placeholder: "New lead: {{contact.name}}" },
      {
        name: "message",
        label: "Message",
        kind: "textarea",
        required: true,
        placeholder: "{{contact.name}} ({{contact.phone}}) just came in from {{flow.name}}.",
      },
    ],
    outlets: MAY_FAIL,
    defaults: {
      to: "",
      subject: "New from {{flow.name}}: {{contact.name}}",
      message: "{{contact.name}} ({{contact.phone}}) just came through {{flow.name}}.",
    },
  },
];

export const STEP_GROUPS: StepGroup[] = ["WhatsApp", "Instagram", "AI", "Contact", "Logic", "Apps"];

const STEP_BY_KIND = new Map(STEPS.map((step) => [step.kind, step]));

export function stepDef(kind: string): StepDef | undefined {
  return STEP_BY_KIND.get(kind as StepKind);
}

/** The steps that can follow a trigger — no Instagram replies after a payment. */
export function stepsFor(trigger: TriggerType): StepDef[] {
  const channel = triggerDef(trigger)?.channel;
  return STEPS.filter(
    (step) =>
      (!step.channel || step.channel === channel) &&
      (!step.onlyAfter || step.onlyAfter.includes(trigger))
  );
}
