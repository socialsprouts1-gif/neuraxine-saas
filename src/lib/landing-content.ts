// The words on every part of the home page below the hero.
//
// These used to be literals inside eleven React components, so the only
// way to change a sentence was a code change and a deploy, and an agency
// selling the product under its own name had no way to change one at all.
// Each part now reads its words from here: the platform edits them under
// Admin → Landing, and each agency edits its own copy under Agency →
// Website, which is laid over the platform's.
//
// Pure: no React, no fetch, no server-only. The editor, the loader and the
// tests all import it.
//
// The DEFAULTS are the live site exactly as it was. They are not
// placeholders: an empty database has to render the real page.

// --- shapes -----------------------------------------------------------------

/** The heading every section opens with. */
export interface SectionHead {
  /** False hides the whole section. */
  show: boolean;
  /** The small pill above the heading. */
  badge: string;
  title: string;
  /** The part of the heading drawn in the brand colour. */
  titleAccent: string;
  subtitle: string;
}

/** A strip across the very top of the page, for an offer or a notice. */
export interface BannerContent {
  show: boolean;
  text: string;
  linkLabel: string;
  linkHref: string;
}

export interface NavContent {
  links: Array<{ label: string; href: string }>;
  signInLabel: string;
  /** "{days}" becomes the trial length. */
  trialLabel: string;
}

export interface TrustContent {
  show: boolean;
  text: string;
}

export interface FeaturesContent extends SectionHead {
  /** tags: comma-separated. */
  items: Array<{ title: string; text: string; tags: string }>;
}

export interface StepsContent extends SectionHead {
  items: Array<{ title: string; text: string; tags: string }>;
  buttonLabel: string;
}

export interface UseCasesContent extends SectionHead {
  /**
   * numbers: one per line, the first word shown big ("45% Cart recovery").
   * steps: one per line.
   */
  items: Array<{ tab: string; title: string; text: string; numbers: string; steps: string }>;
  listTitle: string;
  /** "{days}" becomes the trial length. */
  buttonLabel: string;
}

export interface ReviewsContent extends SectionHead {
  items: Array<{ name: string; role: string; text: string; result: string }>;
}

export interface IntegrationsContent extends SectionHead {
  footnote: string;
  buttonLabel: string;
}

export interface PricingTextContent extends SectionHead {
  enterpriseTitle: string;
  enterpriseText: string;
  enterpriseButton: string;
}

export type CompareContent = SectionHead;

export interface FaqContent extends SectionHead {
  items: Array<{ q: string; a: string }>;
  helpTitle: string;
  helpText: string;
  helpButton: string;
}

export interface FooterContent {
  ctaTitle: string;
  ctaTitleAccent: string;
  ctaText: string;
  /** "{days}" becomes the trial length. */
  ctaButton: string;
  /** Opens the support WhatsApp. Hidden when there is no number. */
  ctaSecondButton: string;
  tagline: string;
  /** links: one per line, "Name | link". */
  columns: Array<{ title: string; links: string }>;
  /** One per line, "Instagram | https://…". */
  socials: string;
  statusText: string;
}

/** The phone and the little cards around it, next to the hero. */
export interface PreviewContent {
  show: boolean;
  /** Blank uses the brand's name. */
  name: string;
  greeting: string;
  question: string;
  answer: string;
  /** One per line, "Name | note | price". */
  plans: string;
  closing: string;
  chartLabel: string;
  chartValue: string;
  chartChange: string;
  cards: Array<{ label: string; value: string }>;
}

export interface LandingContent {
  banner: BannerContent;
  nav: NavContent;
  preview: PreviewContent;
  trust: TrustContent;
  features: FeaturesContent;
  how: StepsContent;
  useCases: UseCasesContent;
  reviews: ReviewsContent;
  integrations: IntegrationsContent;
  pricing: PricingTextContent;
  compare: CompareContent;
  faq: FaqContent;
  footer: FooterContent;
}

export type LandingKey = keyof LandingContent;

export const LANDING_KEYS: LandingKey[] = [
  "banner",
  "nav",
  "preview",
  "trust",
  "features",
  "how",
  "useCases",
  "reviews",
  "integrations",
  "pricing",
  "compare",
  "faq",
  "footer",
];

// --- defaults: the site as it stands ----------------------------------------

export const DEFAULT_LANDING: LandingContent = {
  banner: {
    show: false,
    text: "",
    linkLabel: "",
    linkHref: "",
  },
  nav: {
    links: [
      { label: "Features", href: "#features" },
      { label: "Pricing", href: "/pricing" },
      { label: "Use Cases", href: "#use-cases" },
      { label: "Integrations", href: "#integrations" },
      { label: "Claude", href: "/claude" },
      { label: "Docs", href: "#" },
    ],
    signInLabel: "Sign In",
    trialLabel: "Start {days}-day free trial",
  },
  preview: {
    show: true,
    name: "",
    greeting: "Hi 👋 I'm your AI assistant from Neura Chat. How can I help you today?",
    question: "I'd like to know more about your pricing plans.",
    answer: "Sure! Here are our plans:",
    plans:
      "Starter | Perfect for small businesses | $29/mo\nGrowth | For growing teams | $79/mo\nPro | For advanced automation | $149/mo",
    closing: "Which plan interests you?",
    chartLabel: "Total Conversations",
    chartValue: "12,482",
    chartChange: "+42%",
    cards: [
      { label: "Leads Captured", value: "+1,248 today" },
      { label: "Orders Placed", value: "+892 today" },
      { label: "Revenue Generated", value: "+₹24,300 today" },
    ],
  },
  trust: {
    show: true,
    text: "Works with the tools you already sell with",
  },
  features: {
    show: true,
    badge: "Platform Features",
    title: "Everything you need to",
    titleAccent: "automate growth",
    subtitle:
      "From AI chatbots to full CRM pipelines — Neura Chat is the complete WhatsApp automation stack for modern businesses.",
    items: [
      {
        title: "AI Chatbot Builder",
        text: "Train AI chatbots on your business data — FAQs, products, policies. Deploy multilingual bots with human handoff in minutes.",
        tags: "GPT, Claude, Gemini",
      },
      {
        title: "Visual Workflow Builder",
        text: "Drag-and-drop automation builder. Create follow-up sequences, abandoned cart recovery, and onboarding flows without code.",
        tags: "No-Code, Zapier-like, n8n",
      },
      {
        title: "Bulk Campaigns",
        text: "Broadcast personalized messages to thousands. Schedule campaigns, segment audiences, track opens and conversions.",
        tags: "Broadcast, Scheduling, Templates",
      },
      {
        title: "Built-in CRM",
        text: "Full lead pipeline with tags, notes, scores, and stages. AI predicts conversion probability for every lead.",
        tags: "Pipeline, Lead Scoring, AI Insights",
      },
      {
        title: "AI Sales Assistant",
        text: "AI qualifies leads, recommends replies, summarizes conversations, and detects purchase intent in real time.",
        tags: "Intent Detection, Reply AI, Summaries",
      },
      {
        title: "Analytics Dashboard",
        text: "Real-time insights on response rates, conversion, revenue, campaign performance, and chatbot effectiveness.",
        tags: "Real-time, Revenue, Funnels",
      },
      {
        title: "WhatsApp Commerce",
        text: "Product catalogs, order tracking, payment links, automated invoices, and COD support directly in WhatsApp.",
        tags: "Shopify, WooCommerce, Payments",
      },
      {
        title: "AI Content Generator",
        text: "Generate marketing messages, sales copy, follow-up scripts, and campaign hooks with AI — tailored to your brand.",
        tags: "Copywriting, Templates, Brand Voice",
      },
      {
        title: "Powerful Integrations",
        text: "Connect to Shopify, HubSpot, Stripe, Calendly, Google Sheets, Zapier, Slack, and WhatsApp Cloud API natively.",
        tags: "Zapier, Stripe, HubSpot",
      },
      {
        title: "White Label",
        text: "Agencies can white-label the entire platform — custom domains, branding, client workspaces, and reseller billing.",
        tags: "Agencies, Custom Domain, Resell",
      },
      {
        title: "AI Voice Agent",
        text: "Understand voice notes, respond with text-to-speech, and handle multilingual voice conversations automatically.",
        tags: "STT, TTS, Multilingual",
      },
      {
        title: "Appointment Booking",
        text: "Let AI schedule, confirm, and remind clients of appointments. Integrated with Calendly and Google Calendar.",
        tags: "Calendly, Reminders, AI Scheduling",
      },
    ],
  },
  how: {
    show: true,
    badge: "How It Works",
    title: "Live in",
    titleAccent: "3 simple steps",
    subtitle: "From zero to fully automated WhatsApp business in minutes — no developers needed.",
    items: [
      {
        title: "Connect WhatsApp",
        text: "Link your WhatsApp Business number via the official Meta Cloud API in under 5 minutes. No technical setup needed.",
        tags: "Meta Cloud API, Official WhatsApp, Instant setup",
      },
      {
        title: "Build Your Automation",
        text: "Use our visual drag-and-drop builder to create workflows — chatbots, campaigns, follow-ups, CRM rules, and more.",
        tags: "No-code builder, AI chatbots, Smart triggers",
      },
      {
        title: "Grow with AI",
        text: "Watch AI engage, qualify, and convert your leads 24/7. Track everything in real-time with our analytics dashboard.",
        tags: "24/7 automation, AI qualification, Revenue tracking",
      },
    ],
    buttonLabel: "Get Started Free",
  },
  useCases: {
    show: true,
    badge: "Use Cases",
    title: "Built for every",
    titleAccent: "industry",
    subtitle:
      "Neura Chat adapts to your business type with pre-built flows and industry-specific templates.",
    listTitle: "Pre-built Automation Flows",
    buttonLabel: "Start {days}-day free trial",
    items: [
      {
        tab: "Ecommerce",
        title: "Automate Your Entire Store on WhatsApp",
        text: "Send order confirmations, abandoned cart recovery messages, delivery updates, and product recommendations automatically.",
        numbers: "45% Cart Recovery Rate\n3x Repeat Purchases\n90% Support Automated",
        steps:
          "Order Confirmation\nAbandoned Cart\nDelivery Tracking\nReview Requests\nUpsell Campaigns",
      },
      {
        tab: "Coaches",
        title: "Scale Your Coaching Business 10x",
        text: "Automate lead qualification, free session bookings, follow-up sequences, and course delivery through WhatsApp.",
        numbers: "10x Lead Capacity\n80% Show-up Rate\n60% Booking Automation",
        steps:
          "Lead Qualification\nFree Session Booking\nCourse Drip\nPayment Follow-up\nCommunity Onboarding",
      },
      {
        tab: "Healthcare",
        title: "Streamline Patient Communication",
        text: "Appointment reminders, post-visit follow-ups, prescription reminders, and patient support — fully automated.",
        numbers: "70% No-Show Reduction\n95% Reminder Delivery\n50% Admin Time Saved",
        steps:
          "Appointment Reminders\nPrescription Alerts\nFollow-up Care\nLab Results\nHealth Tips",
      },
      {
        tab: "Real Estate",
        title: "Convert More Property Leads",
        text: "AI qualifies buyer/seller leads, schedules viewings, sends property matches, and nurtures prospects to close.",
        numbers: "35% More Viewings\n4x Lead Response Speed\n55% Lead Qualification",
        steps:
          "Lead Qualification\nProperty Matches\nViewing Scheduling\nPrice Updates\nContract Follow-up",
      },
      {
        tab: "Agencies",
        title: "Manage All Clients on One Platform",
        text: "White-label Neura Chat for your clients. Create separate workspaces, manage billing, and scale your agency revenue.",
        numbers: "Unlimited Client Workspaces\n100% White-labeled\n5x Agency Revenue",
        steps: "Client Workspaces\nWhite Label\nReseller Billing\nAPI Access\nTeam Management",
      },
      {
        tab: "Education",
        title: "Keep Students Engaged & Informed",
        text: "Admission follow-ups, class reminders, assignment notifications, and parent communication — automated via WhatsApp.",
        numbers: "85% Enrollment Rate\n90% Parent Engagement\n40% Admin Time Saved",
        steps:
          "Admission Follow-up\nClass Reminders\nFee Reminders\nResults Notification\nParent Updates",
      },
    ],
  },
  reviews: {
    // Empty, and so hidden, until there are real ones. Invented customer
    // quotes on a sales page are the one kind of copy that must never ship.
    show: true,
    badge: "Testimonials",
    title: "What businesses",
    titleAccent: "tell us",
    subtitle: "",
    items: [],
  },
  integrations: {
    show: true,
    badge: "Integrations",
    title: "Connects with your",
    titleAccent: "entire stack",
    subtitle: "Native integrations with the tools you already use. Plus 6,000+ more via Zapier.",
    footnote: "Plus 6,000+ more tools via Zapier, and a REST API for everything else.",
    buttonLabel: "Start connecting",
  },
  pricing: {
    show: true,
    badge: "Pricing",
    title: "Simple,",
    titleAccent: "transparent pricing",
    subtitle:
      "Pick a plan and pay in a minute — or sign up and try everything free for {days} days first. Cancel anytime.",
    enterpriseTitle: "Need Enterprise-grade?",
    enterpriseText:
      "Custom pricing for large teams, dedicated infrastructure, SLA guarantees, and tailored onboarding.",
    enterpriseButton: "Talk to Sales",
  },
  compare: {
    show: true,
    badge: "Compare",
    title: "How Neura Chat",
    titleAccent: "compares",
    subtitle: "The same features, side by side, at the prices each provider publishes.",
  },
  faq: {
    show: true,
    badge: "FAQ",
    title: "Common",
    titleAccent: "questions",
    subtitle: "Everything you need to know before getting started.",
    items: [
      {
        q: "Is WhatsApp Cloud API officially supported?",
        a: "Yes. Neura Chat connects directly to the official Meta WhatsApp Cloud API — not through a reseller — so the WhatsApp Business Account and the phone number stay yours, registered in your own name with Meta. Following WhatsApp's messaging policy is still what keeps a number in good standing; no platform can promise otherwise.",
      },
      {
        q: "Can I use AI chatbots with my own data?",
        a: "Absolutely. You can upload PDFs, documents, FAQs, and even connect your website URL to train the AI on your specific business data. The chatbot will answer questions using your knowledge base.",
      },
      {
        q: "Is coding knowledge required?",
        a: "No. Neura Chat is entirely no-code. Our visual drag-and-drop workflow builder lets you create complex automations without writing a single line of code.",
      },
      {
        q: "Can I send bulk campaigns to my contacts?",
        a: "Yes. You can broadcast messages to your entire contact list or specific segments. WhatsApp-approved message templates ensure high deliverability and compliance.",
      },
      {
        q: "Can agencies run this for their clients?",
        a: "Each client gets their own workspace, with its own WhatsApp number, contacts, team and billing, and nothing crosses between them. Full white-labelling — your branding on the platform and your own domain — is something we agree case by case rather than sell as a plan; write to us and we will tell you plainly what is and is not possible today.",
      },
      {
        q: "Which AI models are supported?",
        a: "OpenAI, Anthropic and Google. You pick the model that powers your chatbots and AI replies, and you bring your own API key — so you pay the model provider directly, with no markup from us.",
      },
      {
        q: "What integrations are available?",
        a: "We natively integrate with Shopify, WooCommerce, HubSpot, Stripe, Razorpay, Calendly, Google Sheets, Zapier, n8n, Slack, and many more. Our Zapier integration unlocks 6,000+ additional tools.",
      },
      {
        q: "Do I need a card to start?",
        a: "No. Create an account, connect your WhatsApp number and use the product — there is no card on file and nothing is charged automatically. When you are ready to move onto a paid plan we will set it up with you, and you will never be billed without agreeing to it first.",
      },
      {
        q: "Can multiple agents handle the same WhatsApp account?",
        a: "Yes. You can add multiple team members, assign roles, set permissions, assign conversations to specific agents, add internal notes, and track performance — all within one dashboard.",
      },
      {
        q: "Is my data secure?",
        a: "Your WhatsApp access tokens and API keys are encrypted with AES-256-GCM before they are stored, and every request travels over TLS. Each workspace's data is isolated at the database level by row-level security, so one account cannot read another's. Hosting is on Supabase and Vercel, whose own infrastructure carries SOC 2 and ISO 27001 certification; Neura Chat has not yet completed an audit of its own, and we will say so here when it has.",
      },
    ],
    helpTitle: "Still have questions?",
    helpText: "Our team is available 24/7 to answer any questions about Neura Chat.",
    helpButton: "Chat with Support",
  },
  footer: {
    ctaTitle: "Ready to automate your",
    ctaTitleAccent: "WhatsApp growth?",
    ctaText:
      "Connect your own WhatsApp number, keep your own data, and let the AI handle the repetitive half of every conversation.",
    ctaButton: "Start {days}-day free trial",
    ctaSecondButton: "Book a Demo",
    tagline: "The most powerful AI-powered WhatsApp automation platform for modern businesses.",
    columns: [
      {
        title: "Product",
        links: "Features | #features\nPricing | /pricing\nIntegrations | #integrations",
      },
      {
        title: "Solutions",
        links: "Ecommerce | #use-cases\nCoaching | #use-cases\nHealthcare | #use-cases\nReal Estate | #use-cases\nEducation | #use-cases",
      },
      {
        title: "Company",
        links: "Contact | #faq\nPrivacy Policy | /privacy\nTerms of Service | /terms",
      },
    ],
    socials: "",
    statusText: "All systems operational",
  },
};

/** An empty item, for the lists whose default holds none to copy. */
const ITEM_TEMPLATES: Partial<Record<string, Record<string, string>>> = {
  "reviews.items": { name: "", role: "", text: "", result: "" },
};

// --- reading what people typed ----------------------------------------------

const MAX_TEXT = 4000;
const MAX_ITEMS = 40;

function blankOf(template: unknown): unknown {
  if (typeof template === "string") return "";
  if (typeof template === "boolean") return false;
  if (typeof template === "number") return 0;
  if (Array.isArray(template)) return [];
  if (template && typeof template === "object") {
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(([key, value]) => [
        key,
        blankOf(value),
      ])
    );
  }
  return template;
}

/**
 * One value, held to the shape of its default.
 *
 * Whatever is stored was posted by a browser, so it is treated as
 * untrusted: a field that should be words and arrives as anything else
 * falls back, lists are capped, text is capped. The page then never has to
 * wonder what it was given.
 */
function cleanValue(def: unknown, saved: unknown, path: string): unknown {
  if (typeof def === "string") {
    return typeof saved === "string" ? saved.slice(0, MAX_TEXT) : def;
  }
  if (typeof def === "boolean") {
    return typeof saved === "boolean" ? saved : def;
  }
  if (typeof def === "number") {
    return typeof saved === "number" && Number.isFinite(saved) ? saved : def;
  }
  if (Array.isArray(def)) {
    if (!Array.isArray(saved)) return def;
    const template = ITEM_TEMPLATES[path] ?? def[0];
    if (template === undefined) return [];
    const blank = blankOf(template);
    return saved
      .slice(0, MAX_ITEMS)
      .map((item) => cleanValue(blank, item, `${path}[]`))
      .filter((item) => (typeof item === "string" ? item.trim() !== "" : true));
  }
  if (def && typeof def === "object") {
    const source =
      saved && typeof saved === "object" && !Array.isArray(saved)
        ? (saved as Record<string, unknown>)
        : {};
    return Object.fromEntries(
      Object.entries(def as Record<string, unknown>).map(([key, value]) => [
        key,
        key in source ? cleanValue(value, source[key], path ? `${path}.${key}` : key) : value,
      ])
    );
  }
  return def;
}

/**
 * A saved section laid over the section it replaces.
 *
 * Fields the saved copy lacks keep the base's value, so a section saved
 * before a field existed still renders. Lists are replaced whole: delete
 * an item and it is gone.
 */
export function cleanSection<T>(key: string, base: T, saved: unknown): T {
  return cleanValue(base, saved, key) as T;
}

/** The whole landing tree from the stored rows, over the defaults. */
export function buildLanding(
  rows: Array<{ key: string; value: unknown }>,
  base: LandingContent = DEFAULT_LANDING
): LandingContent {
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  const out = { ...base } as Record<LandingKey, unknown>;
  for (const key of LANDING_KEYS) {
    if (byKey.has(key)) out[key] = cleanSection(key, base[key], byKey.get(key));
  }
  return out as unknown as LandingContent;
}

// --- an agency's copy of the platform's words --------------------------------

const PLATFORM_NAME = /\bNeura\s?Chat\b/gi;

function swapIn(value: unknown, name: string): unknown {
  if (typeof value === "string") return value.replace(PLATFORM_NAME, name);
  if (Array.isArray(value)) return value.map((item) => swapIn(item, name));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        swapIn(item, name),
      ])
    );
  }
  return value;
}

/** Every mention of the platform's name, replaced with another. */
export function swapPlatformName<T>(value: T, name: string): T {
  return swapIn(value, name.trim() || "us") as T;
}

/**
 * The platform's words as an agency's starting point.
 *
 * Its own name instead of ours throughout, and without the parts that
 * only make sense on the platform's site: the pitch to agencies, which an
 * agency's own customers should never read, and links to platform pages.
 * Whatever the agency writes in its editor goes on top of this.
 */
export function landingForBrand(content: LandingContent, name: string): LandingContent {
  const swapped = swapPlatformName(content, name);
  return {
    ...swapped,
    nav: {
      ...swapped.nav,
      links: swapped.nav.links.filter(
        (link) => link.href !== "/claude" && link.href.trim() !== "#"
      ),
    },
    features: {
      ...swapped.features,
      items: swapped.features.items.filter((item) => !/white.?label/i.test(item.title)),
    },
    useCases: {
      ...swapped.useCases,
      items: swapped.useCases.items.filter((item) => !/agenc/i.test(item.tab)),
    },
    faq: {
      ...swapped.faq,
      items: swapped.faq.items.filter((item) => !/agenc/i.test(item.q)),
    },
    // A table of the platform's prices against competitors says nothing
    // true about an agency's own prices.
    compare: { ...swapped.compare, show: false },
  };
}

// --- turning the simple fields into what the page draws ----------------------

/** "{days}" in a label, as the trial length. */
export function withDays(text: string, days: number): string {
  return text.replace(/\{days\}/gi, String(days));
}

/** A comma-separated field, as its parts. */
export function splitTags(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** A one-per-line field, as its lines. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

/** "45% Cart recovery" → the big figure and the words under it. */
export function splitNumbers(text: string): Array<{ value: string; label: string }> {
  return splitLines(text).map((line) => {
    const [value, ...rest] = line.split(/\s+/);
    return { value, label: rest.join(" ") };
  });
}

/** "Name | something | something", split on the bars. */
export function splitParts(line: string): string[] {
  return line.split("|").map((part) => part.trim());
}

/** "Pricing | /pricing" lines as links. A line with no link goes nowhere. */
export function splitLinks(text: string): Array<{ label: string; href: string }> {
  return splitLines(text).map((line) => {
    const [label, href] = splitParts(line);
    return { label, href: href || "#" };
  });
}

/** Two letters for a reviewer's avatar. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
}

/** The five accent colours the sections cycle through. */
export const DEFAULT_PALETTE = ["#7C3AED", "#2563EB", "#C026D3", "#B45309", "#DB2777"];

/** The colour for the nth item. */
export function paletteAt(palette: string[], index: number): string {
  const list = palette.length > 0 ? palette : DEFAULT_PALETTE;
  return list[index % list.length];
}
