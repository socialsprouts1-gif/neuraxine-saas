// What Claude can do with a workspace, declared.
//
// Pure data and pure validation: the definitions a client reads from
// `tools/list`, and the readers that turn whatever arrived in `arguments`
// into something the executor can trust. No database, no network.
//
// Three rules the descriptions follow, because a model reads them and
// acts on them:
//
//   - Say what the tool does to the real world, not what it does to a
//     table. "Sends a WhatsApp message to a customer" beats "inserts a
//     message row".
//   - Name the cost. A send reaches a person and is charged by Meta.
//   - Name the constraint where it bites. WhatsApp will not take a
//     free-form message more than 24 hours after the customer's last
//     one, and a model that does not know that will keep trying.

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}

/** Tool names: letters, digits, underscore, hyphen and dot, up to 128. */
export const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

const NO_ARGUMENTS = { type: "object", additionalProperties: false } as const;

const READ_ONLY: McpToolAnnotations = {
  readOnlyHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/** Writes something here, but adds rather than destroys. */
const WRITES: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** Reaches a person outside this workspace, and cannot be taken back. */
const SENDS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

const PHONE = {
  type: "string",
  description:
    "The customer's WhatsApp number in international form, digits only or with a leading +, e.g. 919876543210.",
} as const;

export const TOOLS: McpTool[] = [
  {
    name: "workspace_summary",
    title: "Workspace summary",
    description:
      "How this WhatsApp business is doing right now: how many contacts, how many messages in and out over the last seven days, how many conversations are open or waiting on a human, and how many appointments are coming up. Start here when asked anything general about the account.",
    inputSchema: NO_ARGUMENTS,
    annotations: READ_ONLY,
  },
  {
    name: "list_contacts",
    title: "List contacts",
    description:
      "The customers in this workspace, newest first. Can be narrowed by a search over name and number, by tag, or by where they are in the sales pipeline. Returns their number, name, tags, stage and when they last wrote in.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        search: { type: "string", description: "Matches part of a name or number." },
        tag: { type: "string", description: "Only contacts carrying this tag." },
        stage: {
          type: "string",
          enum: ["new", "contacted", "qualified", "demo", "proposal", "won", "lost"],
          description: "Only contacts at this pipeline stage.",
        },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 25." },
      },
    },
    annotations: READ_ONLY,
  },
  {
    name: "get_contact",
    title: "Get one contact",
    description:
      "Everything known about one customer — name, number, tags, pipeline stage, notes saved by the assistant, and whether they have opted out of messages. Also says whether a free-form WhatsApp message can be sent to them right now.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { phone: PHONE },
      required: ["phone"],
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_conversations",
    title: "List conversations",
    description:
      "Recent WhatsApp conversations, most recently active first, with who they are with and when they last spoke. Use status 'needs_human' to find the ones the bot could not handle and somebody should answer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        status: {
          type: "string",
          enum: ["open", "closed", "needs_human"],
          description: "Default: all of them.",
        },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20." },
      },
    },
    annotations: READ_ONLY,
  },
  {
    name: "read_conversation",
    title: "Read a conversation",
    description:
      "The messages exchanged with one customer, oldest first, so you can see what was actually said before replying or summarising.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone: PHONE,
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 30." },
      },
      required: ["phone"],
    },
    annotations: READ_ONLY,
  },
  {
    name: "send_whatsapp_message",
    title: "Send a WhatsApp message",
    description:
      "Sends a message from the business's own WhatsApp number to one customer, right now. This reaches a real person and Meta charges for it, so check the number and the wording with the user first. WhatsApp only allows a free-form message within 24 hours of the customer's own last message; outside that window this fails and says so, and an approved template has to be used instead.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone: PHONE,
        text: { type: "string", description: "What to say. Plain text, up to 4096 characters." },
      },
      required: ["phone", "text"],
    },
    annotations: SENDS,
  },
  {
    name: "send_template_message",
    title: "Send an approved template",
    description:
      "Sends one of this workspace's Meta-approved templates to a customer. This is the only way to message somebody who has not written in within the last 24 hours. It reaches a real person and is charged by Meta. Call list_templates first to see which templates exist and how many variables each one needs.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone: PHONE,
        template_name: { type: "string", description: "Exactly as list_templates reports it." },
        language: { type: "string", description: "The template's language code, e.g. en or en_US." },
        variables: {
          type: "array",
          items: { type: "string" },
          description: "Values for the template's variables, in the order the template declares them.",
        },
      },
      required: ["phone", "template_name"],
    },
    annotations: SENDS,
  },
  {
    name: "create_contact",
    title: "Add a contact",
    description:
      "Adds a customer to this workspace so they can be messaged, tagged and followed up. Does not message them. If the number is already there, the existing contact is returned untouched.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone: PHONE,
        name: { type: "string" },
        tags: { type: "array", items: { type: "string" }, description: "Up to 10." },
      },
      required: ["phone"],
    },
    annotations: WRITES,
  },
  {
    name: "update_contact",
    title: "Update a contact",
    description:
      "Changes what is known about a customer: their name, the tags on them, or where they sit in the sales pipeline. Tags given here are added to the ones already there, not swapped for them.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        phone: PHONE,
        name: { type: "string" },
        add_tags: { type: "array", items: { type: "string" } },
        stage: {
          type: "string",
          enum: ["new", "contacted", "qualified", "demo", "proposal", "won", "lost"],
        },
      },
      required: ["phone"],
    },
    annotations: WRITES,
  },
  {
    name: "list_templates",
    title: "List message templates",
    description:
      "The message templates this workspace has, with their status at Meta, their language, their text and how many variables each one takes. Only an approved template can be sent.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 50." },
      },
    },
    annotations: READ_ONLY,
  },
  {
    name: "draft_template",
    title: "Draft a template for approval",
    description:
      "Writes a WhatsApp message template and returns it field by field, ready to paste into WhatsApp Manager, with a link to the right page. Templates have to be approved by Meta before they can be sent, and Meta only accepts them through its own form, so this prepares the submission rather than making it. Use {{1}}, {{2}} for the parts that change per customer.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: {
          type: "string",
          description: "Lowercase letters, digits and underscores only, e.g. order_shipped.",
        },
        body: { type: "string", description: "The message itself, up to 1024 characters." },
        category: {
          type: "string",
          enum: ["MARKETING", "UTILITY", "AUTHENTICATION"],
          description: "UTILITY for order updates and reminders, MARKETING for offers.",
        },
        language: { type: "string", description: "Default en." },
        header: { type: "string", description: "Optional one-line heading." },
        footer: { type: "string", description: "Optional small print." },
        buttons: {
          type: "array",
          items: { type: "string" },
          description: "Up to 3 button labels.",
        },
      },
      required: ["name", "body"],
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_chatbots",
    title: "List chatbots",
    description:
      "The chatbots in this workspace: what sets each one off, whether it is switched on, and how many steps it has.",
    inputSchema: NO_ARGUMENTS,
    annotations: READ_ONLY,
  },
  {
    name: "create_chatbot",
    title: "Create a chatbot",
    description:
      "Builds a keyword chatbot that replies automatically when a customer writes a particular word. It is created switched OFF so the user can read it and turn it on themselves — say so, and give them the link this returns.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string", description: "What to call it in the panel." },
        keyword: {
          type: "string",
          description: "The word that sets it off, e.g. price. Matched against the customer's message.",
        },
        reply: { type: "string", description: "What the bot answers with." },
        buttons: {
          type: "array",
          items: { type: "string" },
          description: "Up to 3 tappable reply buttons.",
        },
      },
      required: ["name", "keyword", "reply"],
    },
    annotations: WRITES,
  },
  {
    name: "list_campaigns",
    title: "List campaigns",
    description:
      "Recent broadcast campaigns with their status and when they ran. Read-only: this tool cannot start a broadcast, which has to be done in the panel.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20." },
      },
    },
    annotations: READ_ONLY,
  },
  {
    name: "trigger_event",
    title: "Trigger an automation",
    description:
      "Reports that something happened in the business — an order placed, a payment received, a booking made — and runs whatever automations this workspace has listening for it. Those automations may send the customer a WhatsApp message. Returns which ones ran.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        event: { type: "string", description: "The event name, e.g. order.placed." },
        phone: PHONE,
        name: { type: "string", description: "The customer's name, if this creates them." },
        data: {
          type: "object",
          additionalProperties: true,
          description: "Details the automation can use in its message, e.g. order_id or total.",
        },
      },
      required: ["event"],
    },
    annotations: SENDS,
  },
];

export function toolByName(name: string): McpTool | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

// ------------------------------------------------------- argument readers
//
// Everything a tool is handed arrives as unknown JSON from a model. These
// turn it into a value or into a sentence the model can act on, which is
// what the protocol asks for: a tool execution error is feedback it can
// correct from, not a crash.

export class BadArgument extends Error {}

export function requiredString(args: Record<string, unknown>, key: string, max = 4096): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) {
    throw new BadArgument(`${key} is required.`);
  }
  if (value.length > max) {
    throw new BadArgument(`${key} is longer than ${max} characters.`);
  }
  return value.trim();
}

export function optionalString(
  args: Record<string, unknown>,
  key: string,
  max = 4096
): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new BadArgument(`${key} must be text.`);
  if (value.length > max) throw new BadArgument(`${key} is longer than ${max} characters.`);
  return value.trim();
}

export function optionalStrings(
  args: Record<string, unknown>,
  key: string,
  cap: number
): string[] | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new BadArgument(`${key} must be a list.`);
  const items = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (items.length > cap) throw new BadArgument(`${key} takes at most ${cap} entries.`);
  return items;
}

export function boundedInt(
  args: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  const value = args[key];
  if (value === undefined || value === null) return fallback;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) throw new BadArgument(`${key} must be a number.`);
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

export function oneOf<T extends string>(
  args: Record<string, unknown>,
  key: string,
  allowed: readonly T[]
): T | undefined {
  const value = optionalString(args, key, 60);
  if (value === undefined) return undefined;
  const found = allowed.find((entry) => entry === value.toLowerCase());
  if (!found) throw new BadArgument(`${key} must be one of: ${allowed.join(", ")}.`);
  return found;
}

/**
 * A WhatsApp id out of whatever the model typed.
 *
 * Meta wants digits with the country code and nothing else — no plus, no
 * spaces, no dashes. A model will produce all three, and every one of
 * them is the same number.
 */
export function waId(raw: string): string {
  const digits = raw.replace(/[^\d]/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new BadArgument(
      `"${raw}" is not a WhatsApp number. Give it in international form, e.g. 919876543210.`
    );
  }
  return digits;
}
