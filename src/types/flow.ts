// The chatbot flow graph: one shared vocabulary for the visual builder and
// the runtime that executes it. Both read this file, so a node type cannot
// exist in the canvas without the engine knowing how to run it.
//
// `runtime` on each definition is the honest status of that node type. The
// builder shows it, because a canvas that lets you wire up a node which
// silently does nothing is worse than one that says so up front.

export type NodeRuntime =
  | "ready" // executes end to end today
  | "needs_scheduler" // parks the conversation; the scheduler that resumes it is not built
  | "needs_catalog"; // requires a Meta product catalogue we do not sync yet

export type FlowNodeKind =
  // triggers
  | "on_message"
  // sending
  | "send_text"
  | "send_buttons"
  | "send_list"
  | "send_media"
  | "send_template"
  | "send_cta"
  | "send_form"
  | "send_product"
  | "send_location"
  | "send_contact"
  // asking
  | "ask_question"
  | "ask_location"
  // logic
  | "condition"
  | "delay"
  // data
  | "update_tag"
  | "update_field"
  | "fetch_contact"
  | "find_contact"
  | "notify_number"
  | "http"
  // control
  | "ai_agent"
  | "handoff"
  | "stop_bot";

export type FlowNodeGroup = "Trigger" | "Send" | "Ask" | "Logic" | "Data" | "Control";

export interface FlowNode {
  id: string;
  kind: FlowNodeKind;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  /** Which outlet of the source node — a button id, "true"/"false", or null. */
  sourceHandle?: string | null;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface ReplyButton {
  id: string;
  title: string;
}

export interface ListRow {
  id: string;
  title: string;
  description?: string;
}

export interface ListSection {
  title: string;
  rows: ListRow[];
}

// --- field descriptors the builder renders ---------------------------------

export type FieldKind =
  | "text"
  | "textarea"
  | "number"
  | "select"
  | "toggle"
  | "keywords"
  | "buttons"
  | "sections"
  | "variable"
  | "numbers"
  /** A form from this workspace, picked from a list rather than typed. */
  | "form"
  /** An AI assistant from this workspace, filtered to the bot's numbers. */
  | "assistant";

export interface NodeField {
  name: string;
  label: string;
  kind: FieldKind;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  max?: number;
  maxLength?: number;
}

export interface NodeDef {
  kind: FlowNodeKind;
  label: string;
  group: FlowNodeGroup;
  description: string;
  runtime: NodeRuntime;
  /** Why this node is not `ready`, shown in the builder. */
  runtimeNote?: string;
  /** Named outlets. Empty means a single default outlet. */
  handles?: { id: string; label: string }[];
  /** Outlets come from the node's own data (one per button / list row). */
  dynamicHandles?: "buttons" | "rows";
  fields: NodeField[];
  accent: string;
  defaults: Record<string, unknown>;
}

const WA_TEXT_LIMIT = 4096;

export const NODE_DEFS: NodeDef[] = [
  {
    kind: "on_message",
    label: "On Message",
    group: "Trigger",
    description: "Starts the flow when an inbound message matches.",
    runtime: "ready",
    fields: [
      {
        name: "keywords",
        label: "Keywords",
        kind: "keywords",
        hint: "Leave empty to match any message. Comma separated.",
      },
      {
        name: "phoneNumbers",
        label: "Listens on",
        kind: "numbers",
        hint: "Which of your WhatsApp numbers this bot listens on. None ticked means all of them.",
      },
      {
        name: "fuzzy",
        // "Fuzzy" is a word from the matching algorithm, not from the
        // shop that is reading this screen.
        label: "Typo-friendly matching",
        kind: "toggle",
        hint: "Also answer near-misses, so “pirce” still matches “price”.",
      },
      {
        name: "sensitivity",
        label: "How close it has to be",
        kind: "number",
        hint: "0–100. Higher is stricter. Only used with typo-friendly matching.",
      },
    ],
    accent: "#4F9E80",
    defaults: { keywords: [], fuzzy: false, sensitivity: 80 },
  },

  // ---------------- Send ----------------
  {
    kind: "send_text",
    label: "Send Text Message",
    group: "Send",
    description: "Sends a plain text message.",
    runtime: "ready",
    fields: [
      { name: "body", label: "Message", kind: "textarea", maxLength: WA_TEXT_LIMIT, placeholder: "Type your message…" },
    ],
    accent: "#4F9E80",
    defaults: { body: "" },
  },
  {
    kind: "send_buttons",
    label: "Send Button Message",
    group: "Send",
    description: "A message with up to three quick-reply buttons. Each button is its own path.",
    runtime: "ready",
    dynamicHandles: "buttons",
    fields: [
      { name: "body", label: "Body text", kind: "textarea", maxLength: 1024, placeholder: "What would you like to do?" },
      { name: "footer", label: "Footer (optional)", kind: "text", maxLength: 60 },
      { name: "buttons", label: "Buttons", kind: "buttons", max: 3, hint: "Max 3, 20 characters each — WhatsApp's limit." },
    ],
    accent: "#6E93C4",
    defaults: { body: "", footer: "", buttons: [] },
  },
  {
    kind: "send_list",
    label: "Send List Message",
    group: "Send",
    description: "A tappable menu of up to ten rows. Each row is its own path.",
    runtime: "ready",
    dynamicHandles: "rows",
    fields: [
      { name: "body", label: "Body text", kind: "textarea", maxLength: 1024 },
      { name: "buttonText", label: "Menu button label", kind: "text", maxLength: 20, placeholder: "View options" },
      { name: "footer", label: "Footer (optional)", kind: "text", maxLength: 60 },
      { name: "sections", label: "Sections and rows", kind: "sections", max: 10 },
    ],
    accent: "#9B8FC4",
    defaults: { body: "", buttonText: "View options", footer: "", sections: [] },
  },
  {
    kind: "send_media",
    label: "Send Media Message",
    group: "Send",
    description:
      "Sends an image, video, document or audio file by URL. An OGG or OPUS file arrives as a voice note; anything else arrives as a file.",
    runtime: "ready",
    fields: [
      {
        name: "mediaType",
        label: "Type",
        kind: "select",
        options: [
          { value: "image", label: "Image" },
          { value: "video", label: "Video" },
          { value: "document", label: "Document" },
          { value: "audio", label: "Audio" },
        ],
      },
      {
        name: "url",
        label: "Media URL",
        kind: "text",
        placeholder: "https://…",
        hint: "A direct link that ends in the file's extension. A Drive or Dropbox sharing page is a web page, not a file, and WhatsApp refuses it.",
      },
      {
        name: "caption",
        label: "Caption (optional)",
        kind: "textarea",
        maxLength: 1024,
        hint: "Not for audio — WhatsApp refuses an audio message that carries one.",
      },
      { name: "filename", label: "Filename (documents only)", kind: "text", placeholder: "invoice.pdf" },
    ],
    accent: "#C08794",
    defaults: { mediaType: "image", url: "", caption: "", filename: "" },
  },
  {
    kind: "send_template",
    label: "Send Template Message",
    group: "Send",
    description: "Sends an approved template — the only thing allowed outside the 24-hour window.",
    runtime: "ready",
    fields: [
      { name: "templateName", label: "Template name", kind: "text", placeholder: "order_update" },
      { name: "language", label: "Language code", kind: "text", placeholder: "en_US" },
    ],
    accent: "#7FA383",
    defaults: { templateName: "", language: "en_US" },
  },
  {
    kind: "send_cta",
    label: "Send CTA Message",
    group: "Send",
    description: "A message with a button that opens a link.",
    runtime: "ready",
    fields: [
      { name: "body", label: "Body text", kind: "textarea", maxLength: 1024 },
      { name: "buttonText", label: "Button label", kind: "text", maxLength: 20, placeholder: "Visit order details" },
      { name: "url", label: "URL", kind: "text", placeholder: "https://…" },
      { name: "footer", label: "Footer (optional)", kind: "text", maxLength: 60 },
    ],
    accent: "#C08A68",
    defaults: { body: "", buttonText: "", url: "", footer: "" },
  },
  {
    kind: "send_form",
    label: "Send Form",
    group: "Send",
    description: "Opens a WhatsApp Form inside the chat and records the answers.",
    runtime: "ready",
    fields: [
      { name: "formId", label: "Which form", kind: "form" },
      { name: "body", label: "Body text", kind: "textarea", maxLength: 1024 },
      { name: "buttonText", label: "Button label", kind: "text", maxLength: 20, placeholder: "Open form" },
      { name: "footer", label: "Footer (optional)", kind: "text", maxLength: 60 },
    ],
    accent: "#549B96",
    defaults: { formId: "", body: "", buttonText: "Open form", footer: "" },
  },
  {
    kind: "send_product",
    label: "Send Product Message",
    group: "Send",
    description: "Shares a product from your Meta catalogue.",
    runtime: "needs_catalog",
    runtimeNote:
      "Requires a Meta commerce catalogue linked to your WABA. Products created on the Commerce screen are not yet synced to Meta, so this node will not send.",
    fields: [
      { name: "catalogId", label: "Catalog ID", kind: "text" },
      { name: "retailerId", label: "Product retailer ID", kind: "text" },
      { name: "body", label: "Body text", kind: "textarea", maxLength: 1024 },
    ],
    accent: "#8286C0",
    defaults: { catalogId: "", retailerId: "", body: "" },
  },

  // ---------------- Ask ----------------
  {
    kind: "send_location",
    label: "Send Location",
    group: "Send",
    description: "Sends a pin on a map — your shop, a pickup point, the venue.",
    runtime: "ready",
    fields: [
      {
        name: "mapsUrl",
        label: "Paste a Google Maps link",
        kind: "text",
        placeholder: "https://maps.google.com/…  or  18.5204, 73.8567",
        hint: "The coordinates are read out of it. Nobody has latitude and longitude to hand; everybody has the link.",
      },
      { name: "latitude", label: "Latitude", kind: "text", placeholder: "18.5204" },
      { name: "longitude", label: "Longitude", kind: "text", placeholder: "73.8567" },
      {
        name: "name",
        label: "Place name",
        kind: "text",
        placeholder: "Our store",
        hint: "Drawn on the card. A pin with no name is a dot somebody has to guess at.",
      },
      { name: "address", label: "Address", kind: "text", placeholder: "FC Road, Pune 411005" },
    ],
    accent: "#C47A74",
    defaults: { mapsUrl: "", latitude: "", longitude: "", name: "", address: "" },
  },
  {
    kind: "send_contact",
    label: "Send Contact Card",
    group: "Send",
    description: "A tappable card the customer can save or call — a salesperson, a branch, a courier.",
    runtime: "ready",
    fields: [
      { name: "name", label: "Name", kind: "text", placeholder: "Vivek Borkar" },
      {
        name: "phone",
        label: "Phone number",
        kind: "text",
        placeholder: "+91 82379 82569",
        hint: "In international format, so tapping it actually dials.",
      },
      { name: "organisation", label: "Company (optional)", kind: "text", placeholder: "Neura Chat" },
      { name: "email", label: "Email (optional)", kind: "text", placeholder: "hello@example.com" },
    ],
    accent: "#8A9099",
    defaults: { name: "", phone: "", organisation: "", email: "" },
  },
  {
    kind: "ask_question",
    label: "Ask Question",
    group: "Ask",
    description: "Sends a question and waits for the reply, saving it to a variable.",
    runtime: "ready",
    fields: [
      { name: "body", label: "Question", kind: "textarea", maxLength: 1024, placeholder: "What's your email address?" },
      { name: "variable", label: "Save answer as", kind: "variable", placeholder: "email" },
      {
        name: "expect",
        label: "Expected answer",
        kind: "select",
        options: [
          { value: "any", label: "Anything" },
          { value: "number", label: "A number" },
          { value: "email", label: "An email address" },
          { value: "phone", label: "A phone number" },
        ],
      },
      { name: "retry", label: "If it doesn't match, say", kind: "text", placeholder: "That doesn't look right — try again?" },
    ],
    accent: "#C0A063",
    defaults: { body: "", variable: "answer", expect: "any", retry: "" },
  },
  {
    kind: "ask_location",
    label: "Ask Location",
    group: "Ask",
    description: "Asks the customer to share their location and waits for it.",
    runtime: "ready",
    fields: [
      { name: "body", label: "Message", kind: "textarea", maxLength: 1024, placeholder: "Please share your delivery location." },
      { name: "variable", label: "Save location as", kind: "variable", placeholder: "location" },
    ],
    accent: "#C08794",
    defaults: { body: "", variable: "location" },
  },

  // ---------------- Logic ----------------
  {
    kind: "condition",
    label: "Condition",
    group: "Logic",
    description: "Splits the flow on a variable, tag or contact field.",
    runtime: "ready",
    handles: [
      { id: "true", label: "Yes" },
      { id: "false", label: "No" },
    ],
    fields: [
      { name: "left", label: "Check", kind: "variable", placeholder: "email", hint: "A variable name, or contact.name / contact.tags" },
      {
        name: "operator",
        label: "Is",
        kind: "select",
        options: [
          { value: "equals", label: "equal to" },
          { value: "not_equals", label: "not equal to" },
          { value: "contains", label: "containing" },
          { value: "exists", label: "set at all" },
          { value: "gt", label: "greater than" },
          { value: "lt", label: "less than" },
        ],
      },
      { name: "right", label: "Value", kind: "text" },
    ],
    accent: "#9B8FC4",
    defaults: { left: "", operator: "equals", right: "" },
  },
  {
    kind: "delay",
    label: "Delay",
    group: "Logic",
    description: "Waits before continuing.",
    runtime: "ready",
    runtimeNote:
      "Up to 10 seconds is waited out there and then. Anything longer parks the conversation and picks it up again on the next sweep — while somebody has the dashboard open, or the next time any message arrives on this workspace's numbers. Accurate to about a minute, not to the second. Longest wait is 30 days.",
    fields: [
      { name: "value", label: "Wait for", kind: "number" },
      {
        name: "unit",
        label: "Unit",
        kind: "select",
        options: [
          { value: "seconds", label: "Seconds" },
          { value: "minutes", label: "Minutes" },
          { value: "hours", label: "Hours" },
          { value: "days", label: "Days" },
        ],
      },
    ],
    accent: "#8A9099",
    defaults: { value: 5, unit: "seconds" },
  },

  // ---------------- Data ----------------
  {
    kind: "update_tag",
    label: "Update Tag",
    group: "Data",
    description: "Adds or removes tags on the contact.",
    runtime: "ready",
    fields: [
      {
        name: "action",
        label: "Action",
        kind: "select",
        options: [
          { value: "add", label: "Add tags" },
          { value: "remove", label: "Remove tags" },
        ],
      },
      { name: "tags", label: "Tags", kind: "keywords", hint: "Comma separated." },
    ],
    accent: "#4F9E80",
    defaults: { action: "add", tags: [] },
  },
  {
    kind: "update_field",
    label: "Update Contact",
    group: "Data",
    description: "Writes a value onto the contact record.",
    runtime: "ready",
    fields: [
      {
        name: "field",
        label: "Field",
        kind: "select",
        options: [{ value: "name", label: "Name" }],
      },
      { name: "value", label: "Value", kind: "text", hint: "Use {{variable}} to insert an answer." },
    ],
    accent: "#C08794",
    defaults: { field: "name", value: "" },
  },
  {
    kind: "fetch_contact",
    label: "Fetch Contact",
    group: "Data",
    description: "Loads the contact's saved details into variables for later nodes.",
    runtime: "ready",
    fields: [
      { name: "prefix", label: "Variable prefix", kind: "variable", placeholder: "contact" },
    ],
    accent: "#549B96",
    defaults: { prefix: "contact" },
  },
  {
    kind: "find_contact",
    label: "Find Someone Else",
    group: "Data",
    description:
      "Looks up a different contact — a student, a customer — and loads their details into variables.",
    runtime: "ready",
    handles: [
      { id: "found", label: "Found" },
      { id: "not_found", label: "Not found" },
    ],
    fields: [
      {
        name: "search",
        label: "What to look for",
        kind: "text",
        placeholder: "{{answer}}",
        hint: "Usually the answer to the question just asked.",
      },
      {
        name: "searchIn",
        label: "Look in",
        kind: "select",
        options: [
          { value: "name", label: "Name" },
          { value: "wa_id", label: "Phone number" },
          { value: "field", label: "A saved detail" },
        ],
      },
      {
        name: "fieldName",
        label: "Which saved detail",
        kind: "text",
        placeholder: "roll_no",
        hint: "Only used when looking in a saved detail.",
      },
      {
        name: "prefix",
        label: "Variable prefix",
        kind: "variable",
        placeholder: "found",
        hint: "Their details become {{found.name}}, {{found.wa_id}}, and every saved detail.",
      },
    ],
    accent: "#6E93C4",
    defaults: { search: "{{answer}}", searchIn: "name", fieldName: "", prefix: "found" },
  },
  {
    kind: "notify_number",
    label: "Message Someone Else",
    group: "Send",
    description:
      "Sends an approved template to a different number — a parent, a manager, anybody who did not write in.",
    runtime: "ready",
    runtimeNote:
      "Always a template, because the person being messaged has not written to you and free text is refused outside the 24-hour window.",
    handles: [
      { id: "sent", label: "Sent" },
      { id: "failed", label: "Could not send" },
    ],
    fields: [
      {
        name: "to",
        label: "Send to",
        kind: "text",
        placeholder: "{{found.parent_wa}}",
        hint: "A number, or a variable holding one.",
      },
      { name: "templateName", label: "Template name", kind: "text", placeholder: "student_absent" },
      { name: "language", label: "Language code", kind: "text", placeholder: "en_US" },
      {
        name: "variables",
        label: "Fill the template's blanks",
        kind: "text",
        placeholder: "{{found.name}}, {{sender.name}}",
        hint: "One value per blank, in order, separated by commas.",
      },
    ],
    accent: "#C0A063",
    defaults: { to: "", templateName: "", language: "en_US", variables: "" },
  },
  {
    kind: "http",
    label: "HTTP Request",
    group: "Data",
    description: "Calls an external URL and saves the response — this is how you reach any other system.",
    runtime: "ready",
    fields: [
      {
        name: "method",
        label: "Method",
        kind: "select",
        options: [
          { value: "GET", label: "GET" },
          { value: "POST", label: "POST" },
          { value: "PUT", label: "PUT" },
        ],
      },
      { name: "url", label: "URL", kind: "text", placeholder: "https://…" },
      { name: "body", label: "JSON body", kind: "textarea", hint: "Use {{variable}} to insert answers." },
      { name: "variable", label: "Save response as", kind: "variable", placeholder: "response" },
    ],
    accent: "#8A9099",
    defaults: { method: "POST", url: "", body: "", variable: "response" },
  },

  // ---------------- Control ----------------
  {
    kind: "ai_agent",
    label: "AI Agent",
    group: "Control",
    description: "Hands the reply to your AI assistant for this turn.",
    runtime: "ready",
    fields: [
      {
        name: "assistant_id",
        label: "Assistant",
        kind: "assistant",
        hint: "Which assistant answers. Only the ones that run on the numbers this bot listens on are offered.",
      },
      { name: "instructions", label: "Extra instructions (optional)", kind: "textarea", hint: "Added on top of the assistant's own system prompt." },
    ],
    accent: "#9B8FC4",
    defaults: { assistant_id: "", instructions: "" },
  },
  {
    kind: "handoff",
    label: "Handoff to Human",
    group: "Control",
    description: "Pauses the bot and flags the conversation for an agent.",
    runtime: "ready",
    fields: [
      { name: "body", label: "Message to send (optional)", kind: "textarea", placeholder: "Connecting you to a team member…" },
    ],
    accent: "#C0A063",
    defaults: { body: "" },
  },
  {
    kind: "stop_bot",
    label: "Stop Chatbot",
    group: "Control",
    description: "Ends the flow. The next message is matched from scratch.",
    runtime: "ready",
    fields: [],
    accent: "#C47A74",
    defaults: {},
  },
];

export function nodeDef(kind: FlowNodeKind): NodeDef | undefined {
  return NODE_DEFS.find((d) => d.kind === kind);
}

export const NODE_GROUPS: FlowNodeGroup[] = ["Trigger", "Send", "Ask", "Logic", "Data", "Control"];

export const RUNTIME_LABEL: Record<NodeRuntime, string> = {
  ready: "Works now",
  needs_scheduler: "Needs the scheduler",
  needs_catalog: "Needs a Meta catalogue",
};
