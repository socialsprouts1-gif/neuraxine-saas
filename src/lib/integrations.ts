// The integration catalogue lives in code, not the database: it is the same
// for every tenant, and shipping it as data would mean a migration every
// time a provider is added. Only per-org connection state is stored.
//
// `capability` is deliberately explicit about what each entry actually does
// today, so the UI never implies a provider syncs data when all it does is
// hold credentials.
//
// `outcomes` and `unlocks` are required, not optional. A card that says
// "Connect Shopify" and nothing else asks a business owner to guess what
// they would get for the trouble, and the answer to "what does this do for
// me" is the only reason anyone opens one of these. Making them required
// means a new connector cannot be added without answering that question —
// the compiler asks for it.

export type IntegrationCapability =
  | "live" // works end to end right now, no third-party app registration needed
  | "sync" // credentials are used: contacts are pushed to the provider for real
  | "import" // credentials are used: data is pulled in from the provider
  | "payments" // credentials are used: payment links are created for real
  | "lookup" // credentials are used: a live read, on demand
  | "credentials" // stores and validates credentials; per-provider sync not built
  | "via_webhook"; // works today by consuming our outgoing webhook / API

export type IntegrationCategory =
  | "AI"
  | "Automation"
  | "E-commerce"
  | "CRM"
  | "Payments"
  | "Productivity"
  | "Support"
  | "Developer";

export interface IntegrationField {
  name: string;
  label: string;
  type?: "text" | "password" | "url";
  placeholder?: string;
  hint?: string;
  required?: boolean;
}

export interface IntegrationDef {
  slug: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  capability: IntegrationCapability;
  /** What the user must do on the provider's side before this can work. */
  prerequisite?: string;
  /**
   * A short caveat shown on the card itself, for the things people get
   * wrong before they ever open the connect form.
   */
  note?: string;
  fields: IntegrationField[];
  /** Brand colour used for the logo tile background wash. */
  brand: string;
  /** Surfaced under the Featured tab: what most businesses connect first. */
  featured?: boolean;
  /**
   * Reachable from a chatbot or automation flow. True only where a flow can
   * actually call the provider today — the webhook-driven entries.
   */
  flows?: boolean;
  /**
   * What starts happening the moment this is connected — things the business
   * can watch happen, not capabilities in the abstract.
   */
  outcomes: string[];
  /** What the business can then do that it could not do before. */
  unlocks: string[];
  /** One concrete moment, so the two lists above land. */
  example: string;
}

export const INTEGRATIONS: IntegrationDef[] = [
  // ---------------- Works today, no third party needed ----------------
  {
    slug: "webhooks",
    name: "Outgoing Webhooks",
    category: "Developer",
    description:
      "Push every inbound message, status change and new contact to any HTTPS endpoint, signed with your secret.",
    capability: "live",
    fields: [],
    brand: "#4F9E80",
    flows: true,
    note:
      "Every delivery is signed with your secret in the X-Neura-Signature header. Verify it before trusting the payload.",
    outcomes: [
      "New messages, delivery updates, new contacts, form answers and order changes are sent to your own address the second they happen.",
      "Every attempt is recorded with the answer it got, so you can see what arrived and what did not.",
      "You choose which of those events to send, and to how many addresses.",
    ],
    unlocks: [
      "Feed your own website, app or dashboard without anyone exporting a spreadsheet.",
      "Act on a customer within seconds instead of finding out at the end of the day.",
      "Keep your own copy of everything, in your own system.",
    ],
    example:
      "An enquiry arrives on WhatsApp and your sales board shows it before the customer has put the phone down.",
  },
  {
    slug: "api",
    name: "REST API",
    category: "Developer",
    description:
      "Send messages and read contacts from your own code using a scoped API key.",
    capability: "live",
    fields: [],
    brand: "#6E93C4",
    flows: true,
    outcomes: [
      "A key your own software can use to send WhatsApp messages and read your contact book.",
      "The key only ever sees your workspace — never another business's data.",
      "Keys can be created and revoked one at a time, so one tool losing its key does not affect the rest.",
    ],
    unlocks: [
      "Send a WhatsApp message from your website, your billing software or a script.",
      "Pull your contacts into a report or a tool your team already uses.",
      "Let a developer build on top of this without being given your login.",
    ],
    example:
      "Your invoicing software finishes a bill and sends the customer the payment reminder itself.",
  },

  // ---------------- Claude as a front end for this workspace ----------------
  //
  // The other AI entries are a key this app calls out with. This one is
  // the other direction: Claude calls in, and the business runs the
  // workspace by asking for things in a chat.
  {
    slug: "claude",
    name: "Claude",
    category: "AI",
    description:
      "Run this workspace from a Claude conversation: look up customers, read a chat, send a message, build a chatbot, draft a template.",
    capability: "live",
    prerequisite:
      "A Claude account on any plan — Free, Pro, Max, Team or Enterprise. On Team and Enterprise an owner adds the connector for everyone.",
    fields: [],
    brand: "#D97757",
    featured: true,
    note:
      "The key you give Claude can message your customers. Make one just for Claude so you can revoke it on its own.",
    outcomes: [
      "Claude can see this workspace: your contacts, your conversations, your templates, your chatbots and how the week is going.",
      "It can send a WhatsApp message or an approved template, add and tag contacts, and build a keyword chatbot — asking you first every time.",
      "A chatbot it builds arrives switched off, so you read it before a customer does.",
    ],
    unlocks: [
      "Ask for the work instead of clicking through screens: “who asked about pricing this week and hasn't been answered?”",
      "Draft a template in Claude and get it back ready to paste into Meta's form.",
      "Let someone who has never seen this panel still answer a customer properly.",
    ],
    example:
      "You ask Claude “what did Ravi want?”, it reads the conversation, drafts the reply, and sends it when you say yes.",
  },

  // ---------------- The model providers ----------------
  //
  // A key saved here is the workspace's key: every AI assistant, the
  // inbox suggestions and the flow generator fall back to it. Before
  // this, a key could only be pasted into one assistant at a time, so a
  // business with three assistants pasted the same key three times and
  // the inbox had none at all.
  {
    slug: "openai",
    name: "OpenAI",
    category: "AI",
    description:
      "GPT models for the AI assistant, inbox reply suggestions and the chatbot builder.",
    capability: "live",
    prerequisite: "Create a key at platform.openai.com → API keys. A project key starting sk- is fine.",
    fields: [
      { name: "api_key", label: "OpenAI API key", type: "password", required: true, placeholder: "sk-proj-…" },
    ],
    brand: "#10A37F",
    featured: true,
    note: "Billing is yours and goes directly to OpenAI. Set a spend limit in their dashboard before you connect.",
    outcomes: [
      "Every AI assistant in the workspace starts answering — paste the key once instead of once per assistant.",
      "The inbox offers a suggested reply you can send, change or ignore.",
      "The chatbot builder can turn a description in plain words into a working flow.",
    ],
    unlocks: [
      "Answer the questions you get fifty times a day without typing them again.",
      "Keep replying after closing time, in your own words rather than an away message.",
      "Read what a conversation was about without scrolling through it.",
    ],
    example:
      "A customer asks about delivery charges at 2am and gets your real answer instead of silence.",
  },
  {
    slug: "anthropic",
    name: "Anthropic",
    category: "AI",
    description:
      "Claude models for the AI assistant. Best at following long, detailed brand instructions.",
    capability: "live",
    prerequisite: "Create a key at console.anthropic.com → Settings → API keys.",
    fields: [
      { name: "api_key", label: "Anthropic API key", type: "password", required: true, placeholder: "sk-ant-api03-…" },
    ],
    brand: "#C8785A",
    featured: true,
    note: "Billing is yours and goes directly to Anthropic. Set a spend limit before you connect.",
    outcomes: [
      "Claude answers for every assistant in the workspace, and in the inbox when you ask for a suggestion.",
      "Long, detailed instructions are followed closely — this is what these models are strongest at.",
    ],
    unlocks: [
      "Hand over the long explanations: policies, warranty terms, what is and is not included.",
      "Keep one tone of voice across every assistant you run.",
      "Write the rules once, in paragraphs, instead of trimming them to fit.",
    ],
    example:
      "Your refund policy runs to two pages and the assistant quotes the right part of it, not a version it made up.",
  },
  {
    slug: "google-gemini",
    name: "Google Gemini",
    category: "AI",
    description:
      "Gemini models from Google AI Studio, with a free tier that is usually enough to start on.",
    capability: "live",
    prerequisite: "Create a key at aistudio.google.com → Get API key.",
    fields: [
      { name: "api_key", label: "Google AI API key", type: "password", required: true, placeholder: "AIza…" },
    ],
    brand: "#4285F4",
    featured: true,
    note: "The free tier is rate-limited. A busy inbox will need a paid key.",
    outcomes: [
      "Gemini answers for the assistants and writes the inbox suggestions.",
      "On the free tier there is nothing to pay while you are trying it out.",
    ],
    unlocks: [
      "Try a full AI assistant on your real customers before spending anything.",
      "Keep a cheap model on the simple assistants and a stronger one where it matters.",
    ],
    example:
      "You put the FAQ bot on the free tier and keep the paid model for sales conversations only.",
  },

  // ---------------- Work today by consuming our webhook / API ----------------
  {
    slug: "zapier",
    name: "Zapier",
    category: "Automation",
    description:
      "Trigger Zaps from WhatsApp events and send messages from any of 6,000+ Zapier apps.",
    capability: "via_webhook",
    prerequisite: "Create a Zap with a 'Webhooks by Zapier' catch hook, then paste its URL below.",
    fields: [
      { name: "target_url", label: "Zapier catch hook URL", type: "url", required: true, placeholder: "https://hooks.zapier.com/hooks/catch/…" },
    ],
    brand: "#FF4F00",
    featured: true,
    flows: true,
    outcomes: [
      "New messages, delivery updates and new contacts are sent straight into your Zap.",
      "From there you can reach the 6,000+ apps Zapier supports, with no code at all.",
    ],
    unlocks: [
      "Put every WhatsApp enquiry into the tool your team already lives in.",
      "Start a chain of actions the moment a customer writes in — a row, an email, a task, an alert.",
      "Connect a tool nobody has built an integration for.",
    ],
    example:
      "Someone asks for a quote on WhatsApp and a task appears for whoever is on duty today.",
  },
  {
    slug: "make",
    name: "Make",
    category: "Automation",
    description: "Route WhatsApp events into Make scenarios for multi-step automation.",
    capability: "via_webhook",
    prerequisite: "Add a 'Custom webhook' module in Make and paste its URL below.",
    fields: [
      { name: "target_url", label: "Make webhook URL", type: "url", required: true, placeholder: "https://hook.eu2.make.com/…" },
    ],
    brand: "#6D00CC",
    flows: true,
    outcomes: [
      "Your WhatsApp events arrive in a Make scenario as they happen.",
      "Make's filters and branches decide what happens to each one.",
    ],
    unlocks: [
      "Send one enquiry to three places at once and treat each differently.",
      "Tidy up or reshape the details before they reach your CRM.",
      "Build a long automation visually instead of paying a developer for it.",
    ],
    example:
      "An enquiry from Mumbai goes to one salesperson and one from Delhi to another, automatically.",
  },
  {
    slug: "n8n",
    name: "n8n",
    category: "Automation",
    description: "Self-hosted workflow automation driven by your WhatsApp events.",
    capability: "via_webhook",
    prerequisite: "Add a Webhook node in n8n and paste its production URL below.",
    fields: [
      { name: "target_url", label: "n8n webhook URL", type: "url", required: true, placeholder: "https://n8n.yourdomain.com/webhook/…" },
    ],
    brand: "#EA4B71",
    flows: true,
    outcomes: [
      "Events are delivered to your own n8n, running on your own server.",
      "Nothing passes through an automation company you do not control.",
    ],
    unlocks: [
      "Keep customer data inside your own infrastructure while still automating it.",
      "Run as many workflows as you like without paying per task.",
      "Connect internal systems that are not on the public internet.",
    ],
    example:
      "Every enquiry is written to your own database, and nowhere else.",
  },
  {
    slug: "google-sheets",
    name: "Google Sheets",
    category: "Productivity",
    description: "Append every new contact and message to a spreadsheet row.",
    capability: "via_webhook",
    prerequisite:
      "Publish a Google Apps Script web app that writes to your sheet, then paste its /exec URL below.",
    fields: [
      { name: "target_url", label: "Apps Script web app URL", type: "url", required: true, placeholder: "https://script.google.com/macros/s/…/exec" },
    ],
    brand: "#0F9D58",
    featured: true,
    flows: true,
    note:
      "Deploy the Apps Script as “Execute as me” and “Anyone”. Any other setting drops the rows silently — Google returns success either way.",
    outcomes: [
      "Every new contact and message is added as a row in your sheet.",
      "The sheet fills itself while you work — nobody copies anything by hand.",
    ],
    unlocks: [
      "Share today's enquiries with a team that lives in spreadsheets.",
      "Sort, filter and total your leads with the tools you already know.",
      "Hand a manager or an accountant a record without giving them a login.",
    ],
    example:
      "The morning meeting opens a sheet that already lists every enquiry from last night.",
  },
  {
    slug: "slack",
    name: "Slack",
    category: "Support",
    description: "Mirror new WhatsApp conversations into a Slack channel, written in plain words.",
    capability: "via_webhook",
    prerequisite: "Create a Slack incoming webhook for the channel and paste its URL below.",
    fields: [
      { name: "target_url", label: "Slack incoming webhook URL", type: "url", required: true, placeholder: "https://hooks.slack.com/services/…" },
    ],
    brand: "#4A154B",
    flows: true,
    note:
      "Anyone who can see that Slack channel can read the customer messages posted into it. Pick the channel accordingly.",
    outcomes: [
      "New messages, delivery updates and new contacts appear in the Slack channel you choose.",
      "Each one is a readable line — who wrote in and what they said — not a block of code.",
    ],
    unlocks: [
      "Let the whole team watch the inbox without giving everyone a login here.",
      "Decide in Slack who is taking a conversation before anyone opens the panel.",
      "Keep a history the team can scroll back through and search.",
    ],
    example:
      "A complaint arrives and the three people who can fix it see it in #support within seconds.",
  },
  {
    slug: "discord",
    name: "Discord",
    category: "Support",
    description: "Post new WhatsApp conversations into a Discord channel, written in plain words.",
    capability: "via_webhook",
    prerequisite:
      "Discord → the channel → Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL.",
    fields: [
      { name: "target_url", label: "Discord webhook URL", type: "url", required: true, placeholder: "https://discord.com/api/webhooks/…" },
    ],
    brand: "#5865F2",
    flows: true,
    note:
      "Anyone who can see that channel can read the customer messages posted into it. Use a private channel for a real inbox.",
    outcomes: [
      "New messages, delivery updates and new contacts are posted into the channel you pick.",
      "Each one arrives as a sentence a person can read at a glance.",
    ],
    unlocks: [
      "Run support from the server your team is already in all day.",
      "Give volunteers or a community team visibility without a panel login each.",
    ],
    example:
      "A customer asks for a quote and whoever is online in #enquiries picks it up straight away.",
  },
  {
    slug: "google-chat",
    name: "Google Chat",
    category: "Support",
    description: "Post new WhatsApp conversations into a Google Chat space.",
    capability: "via_webhook",
    prerequisite:
      "Google Chat → the space → Apps & integrations → Webhooks → Add webhooks → copy the URL.",
    fields: [
      { name: "target_url", label: "Google Chat webhook URL", type: "url", required: true, placeholder: "https://chat.googleapis.com/v1/spaces/…" },
    ],
    brand: "#1A73E8",
    flows: true,
    note:
      "Webhooks must be allowed for your Google Workspace. If the option is missing from the space, an administrator has turned it off.",
    outcomes: [
      "New messages, delivery updates and new contacts appear in the space you choose, in plain words.",
      "Nothing extra for the team to install — it is the Chat that comes with Gmail.",
    ],
    unlocks: [
      "Watch the WhatsApp inbox beside the rest of the working day.",
      "Agree in the space who takes a customer before anyone opens the panel.",
    ],
    example:
      "The sales space sees “New message from Ravi: do you deliver to Nagpur?” and the nearest free person answers.",
  },
  {
    slug: "pabbly",
    name: "Pabbly Connect",
    category: "Automation",
    description: "Send WhatsApp events into Pabbly Connect workflows.",
    capability: "via_webhook",
    prerequisite:
      "Pabbly Connect → create a workflow → choose Webhook as the trigger → copy the webhook URL.",
    fields: [
      { name: "target_url", label: "Pabbly webhook URL", type: "url", required: true, placeholder: "https://connect.pabbly.com/workflow/sendwebhookdata/…" },
    ],
    brand: "#1D6FD1",
    flows: true,
    outcomes: [
      "New messages, delivery updates and new contacts start your Pabbly workflow as they happen.",
      "Pabbly then reaches the apps it supports without you writing anything.",
    ],
    unlocks: [
      "Automate the tools you already pay for without a bill per task.",
      "File one enquiry into a sheet, a CRM and an email in a single workflow.",
    ],
    example:
      "An enquiry arrives, Pabbly files it in your CRM and emails whoever is on duty.",
  },
  {
    slug: "integrately",
    name: "Integrately",
    category: "Automation",
    description: "Trigger Integrately automations from your WhatsApp events.",
    capability: "via_webhook",
    prerequisite:
      "Integrately → create an automation → pick Webhook as the trigger → copy the webhook URL.",
    fields: [
      { name: "target_url", label: "Integrately webhook URL", type: "url", required: true, placeholder: "https://webhooks.integrately.com/a/webhooks/…" },
    ],
    brand: "#4A4FE8",
    flows: true,
    outcomes: [
      "Every new message, delivery update and new contact starts your automation.",
      "Integrately's ready-made automations do the rest of the work.",
    ],
    unlocks: [
      "Set up a follow-up chain by picking one, instead of building it step by step.",
      "Push WhatsApp leads into the apps Integrately already supports.",
    ],
    example:
      "A new WhatsApp contact is added to your mailing list and your CRM at the same moment.",
  },
  {
    slug: "zoho-flow",
    name: "Zoho Flow",
    category: "Automation",
    description: "Send WhatsApp events into Zoho Flow to reach the rest of Zoho.",
    capability: "via_webhook",
    prerequisite: "Zoho Flow → create a flow → Webhook trigger → copy the webhook URL.",
    fields: [
      { name: "target_url", label: "Zoho Flow webhook URL", type: "url", required: true, placeholder: "https://flow.zoho.in/…/flow/webhook/incoming" },
    ],
    brand: "#E42527",
    flows: true,
    note:
      "Use the webhook URL from the same Zoho region as your account — flow.zoho.in for an Indian account, flow.zoho.com otherwise.",
    outcomes: [
      "New messages, delivery updates and new contacts arrive in your flow immediately.",
      "Zoho Flow passes them on to Books, Desk, Campaigns or anything else you run.",
    ],
    unlocks: [
      "Reach the whole Zoho suite, not only Zoho CRM.",
      "Raise a Desk ticket or an invoice straight from a WhatsApp message.",
    ],
    example:
      "A complaint on WhatsApp opens a Zoho Desk ticket with the customer's number already on it.",
  },
  {
    slug: "power-automate",
    name: "Power Automate",
    category: "Automation",
    description:
      "Send WhatsApp events into Microsoft Power Automate — the way through to Teams, Outlook and the rest of Microsoft 365.",
    capability: "via_webhook",
    prerequisite:
      "Power Automate → create an instant cloud flow → trigger “When an HTTP request is received” → save, then copy the HTTP POST URL.",
    fields: [
      { name: "target_url", label: "Flow HTTP POST URL", type: "url", required: true, placeholder: "https://prod-00.westus.logic.azure.com:443/workflows/…" },
    ],
    brand: "#0066FF",
    flows: true,
    note:
      "The URL only appears after the flow is saved, and it changes if you delete and recreate the trigger.",
    outcomes: [
      "New messages, delivery updates and new contacts are posted into your flow as they happen.",
      "The flow can then post to Teams, send Outlook mail, or write to SharePoint and Excel.",
    ],
    unlocks: [
      "Put WhatsApp enquiries in front of a team that works in Microsoft Teams.",
      "File every enquiry into SharePoint or an Excel sheet without anyone typing it.",
    ],
    example:
      "A new enquiry appears in your Teams channel and a row is added to a sheet on OneDrive.",
  },
  {
    slug: "airtable",
    name: "Airtable",
    category: "Productivity",
    description: "Add every new contact and message to an Airtable base.",
    capability: "via_webhook",
    prerequisite:
      "Airtable → Automations → new automation → trigger “When webhook received” → copy the webhook URL.",
    fields: [
      { name: "target_url", label: "Airtable webhook URL", type: "url", required: true, placeholder: "https://hooks.airtable.com/workflows/v1/genericWebhook/…" },
    ],
    brand: "#FCB400",
    flows: true,
    note:
      "Turn the automation on once you have built it. A new Airtable automation accepts the webhook and does nothing while it is switched off.",
    outcomes: [
      "New messages, delivery updates and new contacts are sent to your base's automation.",
      "Your own fields and views decide how each one is stored and shown.",
    ],
    unlocks: [
      "Run your leads in a real database with views, filters and sharing, not a flat sheet.",
      "Give a client or a manager a read-only view of today's enquiries.",
    ],
    example:
      "Tonight's enquiries are a board by morning, grouped by who owns the follow-up.",
  },

  // ---------------- Credential storage; per-provider sync not built ----------------
  {
    slug: "shopify",
    name: "Shopify",
    category: "E-commerce",
    description:
      "Pull your products into the WhatsApp catalogue — name, price, stock and photo — so you can send them in a conversation.",
    capability: "import",
    prerequisite:
      "Shopify admin → Settings → Apps and sales channels → Develop apps → create an app with read_products, then install it on the store.",
    fields: [
      { name: "shop_domain", label: "Shop domain", required: true, placeholder: "your-store.myshopify.com", hint: "The myshopify.com domain, not your custom one." },
      { name: "access_token", label: "Admin API access token", type: "password", required: true, placeholder: "shpat_…" },
      { name: "currency", label: "Currency", placeholder: "INR", hint: "The currency your prices are in. Defaults to INR." },
    ],
    brand: "#95BF47",
    featured: true,
    note:
      "Creating the custom app is not enough — it has to be installed on the store as well, or Shopify turns every request away.",
    outcomes: [
      "Your products come across with their name, price, stock and photo, ready to send in a chat.",
      "Press the button again whenever you want the latest prices and stock.",
    ],
    unlocks: [
      "Send a customer the exact product they asked about, priced, with the picture.",
      "Build a catalogue or carousel message from real stock instead of typing it out.",
      "Stop quoting a price that changed last week.",
    ],
    example:
      "A customer asks “do you have this in blue?” and gets the blue one, with the price, in one message.",
  },
  {
    slug: "woocommerce",
    name: "WooCommerce",
    category: "E-commerce",
    description:
      "Pull your published products into the WhatsApp catalogue so you can share them in a conversation.",
    capability: "import",
    prerequisite: "WooCommerce → Settings → Advanced → REST API → create a key with Read access.",
    fields: [
      { name: "store_url", label: "Store URL", type: "url", required: true, placeholder: "https://yourstore.com" },
      { name: "consumer_key", label: "Consumer key", required: true, placeholder: "ck_…" },
      { name: "consumer_secret", label: "Consumer secret", type: "password", required: true, placeholder: "cs_…" },
      { name: "currency", label: "Currency", placeholder: "INR", hint: "The currency your prices are in. Defaults to INR." },
    ],
    brand: "#7F54B3",
    note:
      "The store URL has to start with https. WooCommerce turns these keys away on a plain http address, and it looks exactly like a wrong secret.",
    outcomes: [
      "Your published products are pulled into the WhatsApp catalogue.",
      "Prices, stock and photos come across exactly as they are on the store.",
    ],
    unlocks: [
      "Answer “how much is this?” with the product itself rather than a link.",
      "Send a shortlist of three products in one conversation.",
    ],
    example:
      "An enquiry turns into a sale because the customer never had to leave WhatsApp.",
  },
  {
    slug: "hubspot",
    name: "HubSpot",
    category: "CRM",
    description:
      "Every WhatsApp contact becomes a HubSpot contact, matched on phone number so the same customer is never created twice.",
    capability: "sync",
    prerequisite:
      "HubSpot → Settings → Integrations → Private Apps → create an app with the crm.objects.contacts read and write scopes.",
    fields: [
      { name: "access_token", label: "Private app token", type: "password", required: true, placeholder: "pat-na1-…" },
    ],
    brand: "#FF7A59",
    featured: true,
    note:
      "The token needs crm.objects.contacts.write as well as read. Read alone connects and then fails on the first contact, because searching works and creating does not.",
    outcomes: [
      "Every WhatsApp contact becomes a HubSpot contact, matched on the phone number so nobody is created twice.",
      "They arrive as they come in, not in a weekly import.",
      "Their lead stage here is written onto the HubSpot record.",
    ],
    unlocks: [
      "Keep one record per customer, whether they wrote on WhatsApp or filled a form on the website.",
      "Run your HubSpot reports and sequences over WhatsApp leads too.",
      "Give the sales team its pipeline without asking them to learn another panel.",
    ],
    example:
      "A WhatsApp enquiry appears in your pipeline under the same person who emailed you last month.",
  },
  {
    slug: "zoho-crm",
    name: "Zoho CRM",
    category: "CRM",
    description:
      "Every WhatsApp contact becomes a Zoho lead, deduplicated on phone number by Zoho itself.",
    capability: "sync",
    prerequisite:
      "Zoho API Console → Self Client → generate a code for the ZohoCRM.modules.ALL and ZohoCRM.settings.ALL scopes, then trade it for a refresh token.",
    fields: [
      { name: "client_id", label: "Client ID", required: true, placeholder: "1000.XXXXXXXX" },
      { name: "client_secret", label: "Client secret", type: "password", required: true },
      { name: "refresh_token", label: "Refresh token", type: "password", required: true },
      {
        name: "data_center",
        label: "Data centre",
        required: true,
        placeholder: "in",
        hint: "The suffix of your Zoho URL: in, com, eu, com.au or jp. An Indian account is 'in'.",
      },
    ],
    brand: "#E42527",
    note:
      "Refresh tokens are tied to the data centre that issued them. A token from zoho.in used against zoho.com fails as 'invalid code', which reads like a typo but is not one.",
    outcomes: [
      "Every WhatsApp contact becomes a Zoho lead, deduplicated by Zoho on the phone number.",
      "Leads arrive the moment somebody writes in.",
    ],
    unlocks: [
      "Work WhatsApp leads in the same pipeline as everything else.",
      "Assign, score and chase them in Zoho while the conversation stays here.",
    ],
    example:
      "A lead from WhatsApp gets its owner and its follow-up task in Zoho without anyone typing a number.",
  },
  {
    slug: "salesforce",
    name: "Salesforce",
    category: "CRM",
    description:
      "Every WhatsApp contact becomes a Salesforce lead, matched on phone number before anything is created.",
    capability: "sync",
    prerequisite:
      "Create a Connected App with OAuth enabled, tick 'Enable Client Credentials Flow', and set a run-as user under Manage → Client Credentials Flow.",
    fields: [
      { name: "instance_url", label: "Instance URL", type: "url", required: true, placeholder: "https://yourorg.my.salesforce.com" },
      { name: "client_id", label: "Consumer key", required: true },
      { name: "client_secret", label: "Consumer secret", type: "password", required: true },
    ],
    brand: "#00A1E0",
    note:
      "Without a run-as user on the Connected App, Salesforce issues nothing to connect with, however right the rest of the details are.",
    outcomes: [
      "Every WhatsApp contact becomes a Salesforce lead, checked on the phone number before anything is created.",
      "No second lead for a customer who writes in again.",
    ],
    unlocks: [
      "Report on WhatsApp enquiries next to the rest of the pipeline.",
      "Hand WhatsApp leads to a team that only works in Salesforce.",
    ],
    example:
      "The weekly pipeline review counts WhatsApp leads without anybody exporting a list.",
  },
  {
    slug: "razorpay",
    name: "Razorpay",
    category: "Payments",
    description:
      "Ask for money in a conversation: a UPI payment link the customer taps, and the order marked paid when it clears.",
    capability: "payments",
    prerequisite: "Razorpay Dashboard → Account & Settings → API Keys → generate a key pair.",
    fields: [
      { name: "key_id", label: "Key ID", required: true, placeholder: "rzp_live_…" },
      { name: "key_secret", label: "Key secret", type: "password", required: true },
      {
        name: "webhook_secret",
        label: "Webhook secret",
        type: "password",
        hint: "From Razorpay → Settings → Webhooks. Without it a payment notification cannot be trusted and orders are never marked paid.",
      },
    ],
    brand: "#0C2451",
    featured: true,
    note:
      "A live Key ID with a test secret fails identically to a wrong secret. Check both came from the same mode.",
    outcomes: [
      "A UPI payment link is created and sent inside the conversation.",
      "The order is marked paid by itself the moment the money clears.",
      "Who paid and who did not is kept for you under Commerce.",
    ],
    unlocks: [
      "Take the money in the chat instead of sending the customer to a website.",
      "Stop checking a bank statement to work out who has paid.",
      "Chase only the people who have not paid.",
    ],
    example:
      "A customer confirms an order and pays by UPI in the same chat, inside a minute.",
  },
  {
    slug: "stripe",
    name: "Stripe",
    category: "Payments",
    description: "Payment links sent in a WhatsApp conversation, for customers paying by card.",
    capability: "payments",
    prerequisite: "Stripe Dashboard → Developers → API keys → copy your secret key.",
    fields: [
      { name: "secret_key", label: "Secret key", type: "password", required: true, placeholder: "sk_live_…" },
      {
        name: "webhook_secret",
        label: "Webhook signing secret",
        type: "password",
        placeholder: "whsec_…",
        hint: "From Stripe → Developers → Webhooks, after adding the endpoint. Without it orders are never marked paid.",
      },
    ],
    brand: "#635BFF",
    note: "No UPI. For an Indian customer, Razorpay or Cashfree is the one to connect.",
    outcomes: [
      "A card payment link is created and sent in the conversation.",
      "The order is marked paid as soon as Stripe confirms it.",
    ],
    unlocks: [
      "Take card payments from customers in other countries.",
      "Keep one record of what was ordered and what was paid.",
    ],
    example: "An overseas customer pays by card without a single email in between.",
  },
  {
    slug: "shiprocket",
    name: "Shiprocket",
    category: "E-commerce",
    description:
      "Live parcel tracking. Every order carrying an AWB gets a “Where is it?” button under Commerce, and a second one that sends the customer the update on WhatsApp in plain words.",
    capability: "lookup",
    prerequisite: "Shiprocket → Settings → API → Configure → create an API user.",
    fields: [
      { name: "email", label: "API user email", required: true },
      { name: "password", label: "API user password", type: "password", required: true },
    ],
    brand: "#E94B3C",
    note:
      "It has to be an API user, not your dashboard login. Shiprocket refuses the dashboard account on this endpoint.",
    outcomes: [
      "Every order with a tracking number gets a live “Where is it?” lookup under Commerce.",
      "A second button sends the customer the same update on WhatsApp, in plain words.",
    ],
    unlocks: [
      "Answer “where is my parcel?” without opening the courier's website.",
      "Let anyone on the team answer it, not only whoever has the Shiprocket login.",
    ],
    example:
      "A customer asks where the parcel is and gets “out for delivery, arriving today” in ten seconds.",
  },
  {
    slug: "calendly",
    name: "Calendly",
    category: "Productivity",
    description:
      "Pull your Calendly booking links so you can share the right one in a conversation.",
    capability: "lookup",
    prerequisite: "Calendly → Integrations → API & Webhooks → create a personal access token.",
    fields: [
      { name: "access_token", label: "Personal access token", type: "password", required: true },
    ],
    brand: "#006BFF",
    note:
      "For booking on WhatsApp itself — a menu of days and times the customer taps — use the built-in Appointments screen instead. This only shares links.",
    outcomes: [
      "Your booking links are pulled in, ready to share in a chat.",
      "The right link for the right meeting, without hunting for it.",
    ],
    unlocks: [
      "Send a booking link while the customer is still interested.",
      "Keep the demo link and the support link apart.",
    ],
    example:
      "A customer says “can we talk tomorrow?” and has your booking page open before they reply.",
  },
  {
    slug: "facebook-lead-ads",
    name: "Facebook Lead Ads",
    category: "CRM",
    description:
      "New leads from your Facebook and Instagram lead forms arrive as contacts, ready for an instant WhatsApp follow-up.",
    capability: "import",
    prerequisite:
      "Meta Business Settings → System Users → generate a token with leads_retrieval and pages_show_list, then note the Page ID.",
    fields: [
      { name: "page_id", label: "Page ID", required: true, placeholder: "123456789012345" },
      { name: "access_token", label: "Page access token", type: "password", required: true, placeholder: "EAAG…" },
      { name: "country_code", label: "Default country code", placeholder: "91", hint: "Added to any number that arrives without one." },
    ],
    brand: "#1877F2",
    featured: true,
    note:
      "The token must come from a System User, not your own login. A personal token dies when your password changes and takes the lead sync with it.",
    outcomes: [
      "Leads from your Facebook and Instagram forms arrive here as contacts.",
      "Their name, number and what they asked for come across with them.",
      "A number without a country code gets the one you set.",
    ],
    unlocks: [
      "Message a lead on WhatsApp within minutes of them filling your form.",
      "Stop downloading lead CSVs out of Meta's ads manager.",
      "Put ad leads into the same follow-up journey as everybody else.",
    ],
    example: "Somebody fills your ad form at 9pm and has a WhatsApp reply at 9:01.",
  },
  {
    slug: "cashfree",
    name: "Cashfree",
    category: "Payments",
    description:
      "UPI payment links sent in a conversation, and the order marked paid when the money lands.",
    capability: "payments",
    prerequisite: "Cashfree Merchant Dashboard → Developers → API Keys.",
    fields: [
      { name: "app_id", label: "App ID", required: true },
      { name: "secret_key", label: "Secret key", type: "password", required: true },
      { name: "mode", label: "Mode", placeholder: "production", hint: "production or sandbox. Must match where the keys came from." },
      {
        name: "webhook_secret",
        label: "Webhook secret",
        type: "password",
        hint: "Cashfree uses your secret key to sign webhooks — paste it here too. Without it orders are never marked paid.",
      },
    ],
    brand: "#6933FF",
    note:
      "Sandbox and production are separate and do not accept each other's keys — a sandbox key used on production is refused in a way that reads like a wrong secret.",
    outcomes: [
      "A UPI payment link is created and sent in the conversation.",
      "The order is marked paid when the money lands.",
    ],
    unlocks: [
      "Take UPI payments in the chat, with a second gateway in hand if the first has a bad day.",
      "Match payments to orders without reading a bank statement.",
    ],
    example:
      "An order is confirmed, paid and marked paid while the customer is still in the chat.",
  },
  {
    slug: "indiamart",
    name: "IndiaMART",
    category: "CRM",
    description:
      "Pull the last week of buyer enquiries in as contacts, so no lead sits waiting for a callback.",
    capability: "import",
    prerequisite: "IndiaMART Seller Panel → Lead Manager → CRM Integration → copy your CRM key.",
    fields: [
      { name: "crm_key", label: "CRM key", type: "password", required: true },
      { name: "mobile", label: "Registered mobile", required: true, placeholder: "9198XXXXXXXX" },
      { name: "country_code", label: "Default country code", placeholder: "91", hint: "IndiaMART returns bare ten-digit mobiles; this is prefixed to them." },
    ],
    brand: "#2D3E88",
    featured: true,
    note:
      "IndiaMART allows one pull every five minutes and only returns the last seven days, so run it regularly rather than once.",
    outcomes: [
      "The last seven days of buyer enquiries are pulled in as contacts.",
      "Ten-digit mobiles get the country code they need before anyone can message them.",
    ],
    unlocks: [
      "Reply to an IndiaMART buyer on WhatsApp instead of calling a number that never picks up.",
      "Put every enquiry into the same follow-up journey as the rest.",
    ],
    example: "A buyer enquiry from this morning has a WhatsApp introduction by lunch.",
  },
  {
    slug: "google-calendar",
    name: "Google Calendar",
    category: "Productivity",
    description:
      "Every appointment booked on WhatsApp becomes an event in your calendar, and moves or disappears when the booking does.",
    capability: "sync",
    prerequisite:
      "Google Cloud Console → enable the Calendar API, create an OAuth client, then authorise once with the calendar scope to get a refresh token.",
    fields: [
      { name: "client_id", label: "Client ID", required: true, placeholder: "….apps.googleusercontent.com" },
      { name: "client_secret", label: "Client secret", type: "password", required: true },
      { name: "refresh_token", label: "Refresh token", type: "password", required: true },
      {
        name: "calendar_id",
        label: "Calendar",
        placeholder: "primary",
        hint: "Leave blank for your main calendar, or paste an id from Google Calendar → Settings → Integrate calendar.",
      },
    ],
    brand: "#4285F4",
    featured: true,
    note:
      "Keep the OAuth consent screen out of Testing mode. A refresh token from a Testing app expires after seven days, and the calendar quietly stops updating.",
    outcomes: [
      "Every appointment booked on WhatsApp appears in your calendar, with the customer's name and number on it.",
      "It moves when the booking is moved and disappears when it is cancelled.",
    ],
    unlocks: [
      "See your WhatsApp bookings beside everything else in the day.",
      "Let the team see the diary without logging in here.",
      "Get the reminder your phone already gives you for every other meeting.",
    ],
    example:
      "A customer books a 4pm slot on WhatsApp and it is on your phone before you have read the chat.",
  },
];

export function integrationBySlug(slug: string): IntegrationDef | undefined {
  return INTEGRATIONS.find((i) => i.slug === slug);
}

export const CAPABILITY_LABEL: Record<IntegrationCapability, string> = {
  live: "Works now",
  sync: "Syncs contacts",
  import: "Imports data",
  payments: "Takes payments",
  lookup: "Live lookup",
  via_webhook: "Works via webhook",
  credentials: "Stores credentials",
};

export const CAPABILITY_HELP: Record<IntegrationCapability, string> = {
  live: "Fully functional — nothing to register with a third party.",
  sync:
    "Functional today: contacts are pushed to this CRM as they arrive, matched on phone number so the same person is never created twice.",
  import:
    "Functional today: press the button and data is pulled in from this provider for real.",
  payments:
    "Functional today: payment links are created through this gateway and sent in the conversation.",
  lookup:
    "Functional today: the credentials are used for a live read whenever you ask for one.",
  via_webhook:
    "Functional today: we deliver signed events to the URL you provide, which is exactly how this provider consumes data.",
  credentials:
    "Credentials are stored encrypted and the connection is tracked, but the per-provider data sync is not implemented yet.",
};

/**
 * What leaves the workspace once this is connected.
 *
 * Written per capability rather than per provider because it is the
 * capability that decides it, and a per-provider sentence would drift out of
 * date the first time one of them changed. Someone connecting a CRM is
 * entitled to know whether their customers' conversations are being handed
 * to it. They are not.
 */
export const CAPABILITY_DATA: Record<IntegrationCapability, string> = {
  live:
    "Only what you ask for, to the address you choose. Nothing is handed to a third party.",
  sync:
    "A contact's name, phone number, email, company and lead stage. The conversation itself is never sent.",
  import: "Nothing is sent. Data is read from this provider when you ask for it.",
  payments:
    "The amount, the order reference and the customer's number — what the gateway needs to create the payment link.",
  lookup:
    "Only the thing you are asking about, at the moment you ask: a tracking number, a booking link.",
  via_webhook:
    "The events you tick, to the URL you paste, signed with a secret only you and this workspace hold.",
  credentials: "Nothing yet. The credentials are stored encrypted until a sync is built.",
};

/**
 * Why a business would connect something, shown when a card is opened.
 *
 * WhatsApp is not in the catalogue — it has its own connection lifecycle and
 * its own table — but it is the first card anyone opens, so it needs the
 * same answer as the rest.
 */
export interface IntegrationValue {
  outcomes: string[];
  unlocks: string[];
  example: string;
}

export const WHATSAPP_VALUE: IntegrationValue = {
  outcomes: [
    "Your own WhatsApp Business number answers in this panel, with no reseller in the middle.",
    "Every conversation, contact and delivery receipt is kept here for your whole team.",
    "Chatbots, campaigns, templates and the AI assistant all run on that number.",
  ],
  unlocks: [
    "Reply to a customer on the app they already use, from a shared inbox instead of one person's phone.",
    "Send approved campaigns and reminders to thousands of customers at once.",
    "Keep answering outside working hours with a bot or an AI assistant.",
  ],
  example:
    "A customer messages your business number at midnight, gets an answer straight away, and your team sees the whole conversation in the morning.",
};

export function valueFor(slug: string): IntegrationValue | undefined {
  if (slug === "whatsapp") return WHATSAPP_VALUE;
  const def = integrationBySlug(slug);
  if (!def) return undefined;
  return { outcomes: def.outcomes, unlocks: def.unlocks, example: def.example };
}
