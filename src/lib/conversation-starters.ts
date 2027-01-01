// The questions a customer can tap when they open a chat with a number.
//
// Pure. WhatsApp calls them ice breakers: up to four short lines shown in
// an empty chat, each sent as an ordinary message when tapped, so whatever
// answers messages on the number (chatbot, AI, a person) answers them too.
// Meta keeps them on the phone number, next to the /commands list and the
// welcome-message switch, and all three are written in one request.
//
// The same questions are shown inside the website's WhatsApp button.
// WhatsApp only shows them in a chat that has never had a message, and a
// link that opens with text already typed can hide them on a phone, so
// the button is the one place every visitor is sure to see them.

export const STARTER_LIMITS = { max: 4, length: 80 } as const;

/** The cache the website's WhatsApp button reads the questions through. */
export const STARTERS_CACHE_TAG = "conversation-starters";

/** Ready-made questions to pick from, most businesses' first four. */
export const SUGGESTED_STARTERS: readonly string[] = [
  "Hi! I'm interested, can you help me?",
  "What are your prices?",
  "How do I place an order?",
  "Can I book an appointment?",
  "Where are you located?",
  "What are your timings?",
  "Do you deliver to my area?",
  "Can I talk to someone?",
];

export interface CleanedStarters {
  starters: string[];
  /** Plain sentences, one per problem. Empty when it is ready to save. */
  problems: string[];
}

/** Tidies what was typed and says what is wrong with it, if anything. */
export function cleanStarters(input: readonly unknown[]): CleanedStarters {
  const starters: string[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();

  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (text.length > STARTER_LIMITS.length) {
      problems.push(
        `"${text.slice(0, 30)}…" is ${text.length} characters. WhatsApp allows ${STARTER_LIMITS.length}.`,
      );
    }
    starters.push(text);
  }

  if (starters.length > STARTER_LIMITS.max) {
    problems.push(
      `WhatsApp shows at most ${STARTER_LIMITS.max} questions. Remove ${starters.length - STARTER_LIMITS.max}.`,
    );
  }

  return { starters, problems };
}

export interface StarterCommand {
  command_name: string;
  command_description: string;
}

/** What Meta has on a number: the questions and the two settings beside them. */
export interface NumberAutomation {
  starters: string[];
  commands: StarterCommand[];
  welcome: boolean;
}

/**
 * Reads Meta's answer to `?fields=conversational_automation`.
 * Anything it does not recognise is treated as "nothing set".
 */
export function readAutomation(body: unknown): NumberAutomation {
  const block =
    body && typeof body === "object" && "conversational_automation" in body
      ? (body as { conversational_automation: unknown }).conversational_automation
      : null;
  if (!block || typeof block !== "object") return { starters: [], commands: [], welcome: false };

  const raw = block as { prompts?: unknown; commands?: unknown; enable_welcome_message?: unknown };
  const starters = Array.isArray(raw.prompts)
    ? raw.prompts.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
  const commands = Array.isArray(raw.commands)
    ? raw.commands.filter(
        (item): item is StarterCommand =>
          Boolean(item) &&
          typeof (item as StarterCommand).command_name === "string" &&
          typeof (item as StarterCommand).command_description === "string",
      )
    : [];
  return { starters, commands, welcome: raw.enable_welcome_message === true };
}

/**
 * The request that changes the questions and keeps the rest as it was.
 * Meta writes the three settings together, so the commands and the
 * welcome switch somebody set in WhatsApp Manager are sent back unchanged.
 */
export function automationBody(
  current: NumberAutomation,
  starters: readonly string[],
): { prompts: string[]; commands: StarterCommand[]; enable_welcome_message: boolean } {
  return {
    prompts: [...starters],
    commands: current.commands,
    enable_welcome_message: current.welcome,
  };
}

/**
 * The questions for the website's WhatsApp button: the number's own when
 * it has some, otherwise a general set worded for the brand.
 */
export function widgetQuestions(starters: readonly string[], brand: string): string[] {
  const own = cleanStarters(starters).starters.slice(0, STARTER_LIMITS.max);
  if (own.length > 0) return own;
  return [
    `What does ${brand} do?`,
    "What are your prices?",
    "Can I see a demo?",
    "How do I get started?",
  ];
}
