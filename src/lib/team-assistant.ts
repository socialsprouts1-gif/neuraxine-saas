// Running the team from WhatsApp.
//
// A team member links their own WhatsApp number once, by sending a short
// code to the business number. From then on, what they send that number
// is read as an instruction rather than a customer message: "report",
// a pasted list of twenty tasks, "task Call Sharma ji tomorrow 5pm @Priya",
// "start" to go through their tasks one by one, "in" and "out" for
// attendance, "done 12".
//
// This file decides what a message means and how every answer is worded.
// Pure, so each rule is tested. The server half (team-assistant-server)
// reads the database, asks the AI when a message needs it, and sends.

import { formatWait } from "./reply-report.ts";

export interface TeamMember {
  userId: string;
  name: string;
  role: string;
}

export const isAdminRole = (role: string): boolean => role === "owner" || role === "admin";

// ---------------------------------------------------------------------------
// What a task is
// ---------------------------------------------------------------------------

export const CATEGORIES = [
  { key: "sales", label: "Sales", emoji: "💰" },
  { key: "marketing", label: "Marketing", emoji: "📣" },
  { key: "content", label: "Content", emoji: "🎬" },
  { key: "meeting", label: "Meetings", emoji: "📅" },
  { key: "support", label: "Support", emoji: "🛟" },
  { key: "accounts", label: "Accounts", emoji: "🧾" },
  { key: "operations", label: "Operations", emoji: "⚙️" },
  { key: "other", label: "Other", emoji: "📌" },
] as const;

export type Category = (typeof CATEGORIES)[number]["key"];
export type Priority = "urgent" | "normal";
export type Repeat = "daily" | "weekly" | "monthly";

const CATEGORY_KEYS = new Set<string>(CATEGORIES.map((category) => category.key));

export const isCategory = (value: unknown): value is Category =>
  typeof value === "string" && CATEGORY_KEYS.has(value);

export const categoryInfo = (key: string | null | undefined) =>
  CATEGORIES.find((category) => category.key === key) ?? CATEGORIES[CATEGORIES.length - 1];

/** A category named in words: "sales", "#content", "meetings". */
export function readCategory(word: string): Category | null {
  const clean = word.toLowerCase().replace(/^#/, "").trim();
  if (!clean) return null;
  const found = CATEGORIES.find(
    (category) => category.key === clean || category.label.toLowerCase() === clean,
  );
  if (found) return found.key;
  if (/^(meet|meets|meetings?)$/.test(clean)) return "meeting";
  if (/^(account|finance|billing)$/.test(clean)) return "accounts";
  if (/^(ops|operation)$/.test(clean)) return "operations";
  return null;
}

// Checked in this order: a "payment follow up" is accounts, not sales, and
// "Instagram ads" is marketing, not content.
const CATEGORY_WORDS: Array<[Category, RegExp]> = [
  [
    "meeting",
    /\b(meeting|meet|zoom|google meet|gmeet|teams call|demo|appointment|visit|interview|mulakat|baithak|conference)\b/i,
  ],
  [
    "accounts",
    /\b(invoice|bill|billing|gst|tax|tds|accounts?|tally|salary|salaries|expense|bank|payment|payments|refund|reconcil\w*|ledger)\b/i,
  ],
  ["support", /\b(support|complaint|issue|ticket|problem|service request|resolve|grievance)\b/i],
  [
    "marketing",
    /\b(marketing|ads?|advert\w*|campaign|meta ads|google ads|facebook ads|seo|promotion|promo|poster|flyer|brochure|banner|broadcast|newsletter|offer|hoarding|leaflet)\b/i,
  ],
  [
    "content",
    /\b(content|post|posts|reel|reels|video|videos|script|caption|blog|shoot|edit|editing|thumbnail|youtube|instagram|insta|story|stories|carousel|design|graphic|photo|podcast)\b/i,
  ],
  [
    "sales",
    /\b(sales?|lead|leads|follow ?up|quotation|quote|deal|client|customer|prospect|closing|proposal|order|call|calling|ivr|pitch|demo call|enquiry|inquiry)\b/i,
  ],
  [
    "operations",
    /\b(delivery|deliver|stock|inventory|dispatch|packing|purchase|vendor|supplier|hiring|hire|office|courier|logistics|shipment|maintenance)\b/i,
  ],
];

/** The box a task goes in when nobody said. A "#sales" tag always wins. */
export function guessCategory(text: string): Category {
  const tag = /(?:^|\s)#([a-z]+)\b/i.exec(text);
  const tagged = tag ? readCategory(tag[1]) : null;
  if (tagged) return tagged;
  for (const [category, pattern] of CATEGORY_WORDS) if (pattern.test(text)) return category;
  return "other";
}

export const guessPriority = (text: string): Priority =>
  /\b(urgent|asap|immediately|jaldi|turant|important|priority)\b|!!|🔴|🚨/i.test(text)
    ? "urgent"
    : "normal";

export function guessRepeat(text: string): Repeat | null {
  if (/\b(every ?day|daily|roz|rozana|har din|everyday)\b/i.test(text)) return "daily";
  if (
    /\b(every ?week|weekly|har hafte|every (mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(text)
  ) {
    return "weekly";
  }
  if (/\b(every ?month|monthly|har mahine)\b/i.test(text)) return "monthly";
  return null;
}

export const repeatLabel = (repeat: Repeat | null | undefined): string =>
  repeat === "daily"
    ? "every day"
    : repeat === "weekly"
      ? "every week"
      : repeat === "monthly"
        ? "every month"
        : "";

export interface TaskSpec {
  title: string;
  assignee: string | null;
  due: string | null;
  category: Category;
  priority: Priority;
  repeat: Repeat | null;
}

export const TITLE_MAX = 300;
/** The most tasks one message may add. */
export const LIST_MAX = 50;

const clean = (text: string): string => text.replace(/\s+/g, " ").trim();

/** "Call Sharma ji @Priya #sales urgent" → one task, without the tags. */
export function specFromText(text: string): TaskSpec {
  const mention = /@([\p{L}\p{N}_.-]+)/u.exec(text);
  const title = clean(
    text
      .replace(/@[\p{L}\p{N}_.-]+/gu, " ")
      .replace(
        /(?:^|\s)#(sales|marketing|content|meetings?|support|accounts?|operations|ops|other)\b/gi,
        " ",
      )
      .replace(/\s*(!!+|🔴|🚨)\s*/g, " "),
  ).slice(0, TITLE_MAX);
  return {
    title,
    assignee: mention ? mention[1] : null,
    due: null,
    category: guessCategory(text),
    priority: guessPriority(text),
    repeat: guessRepeat(text),
  };
}

// "1) Call", "2. Post", "3- Visit", "• Ads". Not "10:30 meeting" or "1.5 kg".
const ITEM = /^(?:\(?\d{1,3}\s*(?:[)\]-]|[.:](?!\d))|\(\d{1,3}\)|[-*•▪●◦➤→☐□✔️✅]+)\s*(.+)$/u;

export interface ListItem {
  text: string;
  /** From a "Sales:" line above it, when the list has one. */
  category: Category | null;
}

/** "Marketing:", "*SALES*", "📣 Content" → the box, when the whole line names one. */
function sectionOf(line: string): Category | null {
  const bare = line
    .replace(/[*_~:]+/g, " ")
    .replace(/[^\p{L}\s]/gu, " ")
    .replace(/\b(tasks?|work|kaam)\b/gi, " ")
    .trim();
  return bare && bare.split(/\s+/).length <= 2 ? readCategory(bare.split(/\s+/)[0]) : null;
}

/**
 * A pasted list, one task per line: "1) Call Sharma ji", "- Post reel".
 * Whatever comes before the first item is the heading, which can name the
 * person and the day for every task under it ("Vivek task, 1st January").
 * A "Sales:" line puts the items under it in that box; any other unnumbered
 * line is the item above it carrying on.
 */
export function splitTaskList(text: string): { heading: string; items: ListItem[] } | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const first = lines.findIndex((line) => ITEM.test(line));
  const marked = lines.filter((line) => ITEM.test(line)).length;

  if (first >= 0 && marked >= 2) {
    const headingLines = lines.slice(0, first);
    let section = headingLines.length ? sectionOf(headingLines[headingLines.length - 1]) : null;
    const items: ListItem[] = [];
    for (const line of lines.slice(first)) {
      const match = ITEM.exec(line);
      if (match) {
        const item = clean(match[1]);
        if (item) items.push({ text: item, category: section });
        continue;
      }
      const header = sectionOf(line);
      if (header) section = header;
      else if (items.length) {
        const last = items[items.length - 1];
        last.text = clean(`${last.text} – ${line}`).slice(0, TITLE_MAX);
      }
    }
    return {
      heading: clean(headingLines.filter((line) => !sectionOf(line)).join(" ")),
      items: items.slice(0, LIST_MAX),
    };
  }

  // No numbers, but a heading that says these are tasks.
  if (/\b(tasks?|todo|to do|kaam|work)\b/i.test(lines[0]) && lines.length >= 3) {
    return {
      heading: lines[0],
      items: lines
        .slice(1)
        .map((line) => ({ text: clean(line), category: null }))
        .slice(0, LIST_MAX),
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export type TeamCommand =
  | { kind: "help" }
  | { kind: "report"; member: string | null; days: number }
  | { kind: "tasks"; who: string }
  | { kind: "complete"; number: number }
  | { kind: "create"; tasks: TaskSpec[] }
  | {
      kind: "update";
      number: number;
      assignee: string | null;
      due: string | null;
      category: Category | null;
      priority: Priority | null;
    }
  | { kind: "delete"; number: number }
  | { kind: "checkin"; who: string | null }
  | { kind: "punch"; direction: "in" | "out" }
  | { kind: "attendance" }
  | { kind: "digest"; on: boolean }
  | { kind: "pause" }
  | { kind: "reply"; text: string };

/** What a tapped button means. Ids are ours, set when the buttons were sent. */
export type ButtonAction =
  | { action: "done" | "later" | "help"; taskId: string }
  | { action: "start" };

export const buttonId = (action: "done" | "later" | "help", taskId: string): string =>
  `tt:${action}:${taskId}`;
export const START_BUTTON = "tt:start";

export function readButton(id: string | null | undefined): ButtonAction | null {
  if (!id) return null;
  if (id === START_BUTTON) return { action: "start" };
  const match = /^tt:(done|later|help):([0-9a-f-]{36})$/i.exec(id);
  return match ? { action: match[1] as "done" | "later" | "help", taskId: match[2] } : null;
}

/** How long a link code works after it is shown on the page. */
export const LINK_CODE_MINUTES = 30;
/** How long "customer mode" lasts before team mode comes back on its own. */
export const PAUSE_MINUTES = 60;
/** Messages a person may send the assistant in a minute before it stops answering. */
export const RATE_LIMIT_PER_MINUTE = 12;
/** Meetings are reminded this long before they start; other tasks when due. */
export const MEETING_LEAD_MINUTES = 15;
const WINDOW_MS = 24 * 60 * 60 * 1000;
/** Shy of 24 hours: a message sent right at the edge can arrive after it. */
const WINDOW_MARGIN_MS = 10 * 60 * 1000;

/** What the "Open WhatsApp" button types for the member. */
export const linkMessage = (code: string): string => `Connect code ${code}`;

/** The code in "Connect code 482913", or null for anything else. */
export function readLinkCode(text: string): string | null {
  const match = /(?:^|\b)(?:connect|link)\b(?:\s+code)?\s*[:#-]?\s*(\d{6})\b/i.exec(text);
  return match ? match[1] : null;
}

/** Back from customer mode. */
export function isResume(text: string): boolean {
  return /^\s*(team|team mode|assistant|back)\s*[.!]*\s*$/i.test(text);
}

/** Whether WhatsApp still lets the business write to this person freely. */
export function withinWindow(lastInboundAt: string | null, now: number): boolean {
  if (!lastInboundAt) return false;
  const last = Date.parse(lastInboundAt);
  return Number.isFinite(last) && now - last < WINDOW_MS - WINDOW_MARGIN_MS;
}

const PERIOD_WORDS: Array<[RegExp, number]> = [
  [/^(today|todays|today's|aaj|daily|day)$/, 1],
  [/^(week|weekly|7 ?days|hafta|hafte|saptah)$/, 7],
  [/^(month|monthly|30 ?days|mahina|mahine)$/, 30],
];

function periodOf(word: string): number | null {
  for (const [pattern, days] of PERIOD_WORDS) if (pattern.test(word)) return days;
  return null;
}

/** Words that mean a task has a time, which the AI is better at reading. */
const TIME_WORDS =
  /\b(today|tonight|tomorrow|tmrw|tmr|kal|parso|aaj|baje|morning|evening|night|subah|shaam|raat|next|mon(day)?|tue(s|sday)?|wed(nesday)?|thu(rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(tember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b|\d\s*(am|pm)\b|\d{1,2}[:.]\d{2}|\d{1,2}\/\d{1,2}|\d(st|nd|rd|th)\b/i;

const TASK_PREFIX = /^(?:task|todo|new task|add task|add)\s*[:-]?\s+([\s\S]+)$/i;

/**
 * The commands that need no AI: short, fixed words a person learns from
 * the help message. Anything else returns null and is read by the AI.
 */
export function quickCommand(input: string): TeamCommand | null {
  // A list is never a one-liner, whatever its first word.
  if (splitTaskList(input)) return null;

  const text = clean(input);
  const lower = text.toLowerCase().replace(/[!.?]+$/, "");
  if (!lower) return { kind: "help" };

  if (/^(help|menu|commands?|hi+|hello|hey|namaste|namaskar|madad|\?)$/.test(lower)) {
    return { kind: "help" };
  }
  if (/^(customer mode|test mode|test bot|bot test|test chatbot)$/.test(lower)) {
    return { kind: "pause" };
  }
  if (
    /^(in|punch in|clock in|log ?in|check ?in|aa gaya|aa gayi|pahunch gaya|pahunch gayi|start day|day start)$/.test(
      lower,
    )
  ) {
    return { kind: "punch", direction: "in" };
  }
  if (
    /^(out|punch out|clock out|log ?out|check ?out|ja raha|ja rahi|ghar ja raha|ghar ja rahi|end day|day end|day over)$/.test(
      lower,
    )
  ) {
    return { kind: "punch", direction: "out" };
  }
  if (/^(attendance|haziri|hajri|who is in|kaun aaya)$/.test(lower)) return { kind: "attendance" };
  const digest = /^(?:digest|daily summary|summary|wrap ?up)\s+(on|off)$/.exec(lower);
  if (digest) return { kind: "digest", on: digest[1] === "on" };

  if (
    /^(start|next|one by one|review|review tasks|check tasks|shuru|shuru karo|ek ek karke)$/.test(
      lower,
    )
  ) {
    return { kind: "checkin", who: null };
  }
  // "ask Rahul": one name only. "ask Rahul to call Sharma ji" is a task, for the AI.
  const ask = /^ask\s+@?([\p{L}][\p{L}._-]{1,30})$/u.exec(text);
  if (ask && !/^(report|tasks?|all|everyone|me)$/i.test(ask[1])) {
    return { kind: "checkin", who: ask[1] };
  }

  const done =
    /^(?:done|complete|completed|finish|finished|closed?|ho ?gaya|ho ?gayi|✅)\s*(?:task\s*)?#?\s*(\d{1,6})$/.exec(
      lower,
    ) ??
    // "12 done", "task 12 is done", "#12 has been completed", "12 ho gaya"
    /^(?:task\s*(?:no\.?\s*)?)?#?(\d{1,6})\s*(?:is\s+|has been\s+|bhi\s+)?(?:done|completed?|finished|ho ?gaya|ho ?gayi|ho gya|ho gyi|✅)$/.exec(
      lower,
    );
  if (done) return { kind: "complete", number: Number(done[1]) };

  const remove =
    /^(?:delete|remove|cancel|hatao|hata do|mitao)\s*(?:task\s*)?#?(\d{1,6})$/.exec(lower) ??
    /^(?:task\s*)?#?(\d{1,6})\s*(?:delete|remove|cancel|hatao|hata do|mitao)$/.exec(lower);
  if (remove) return { kind: "delete", number: Number(remove[1]) };

  const move = /^(?:assign|give|move|shift)\s+(?:task\s*)?#?(\d{1,6})\s+(?:to\s+)?@?(.+)$/.exec(
    lower,
  );
  if (move) {
    const category = readCategory(move[2]);
    return {
      kind: "update",
      number: Number(move[1]),
      assignee: category ? null : move[2].trim(),
      due: null,
      category,
      priority: null,
    };
  }
  const tagged = /^#?(\d{1,6})\s+#(\w+)$/.exec(lower);
  if (tagged && readCategory(tagged[2])) {
    return {
      kind: "update",
      number: Number(tagged[1]),
      assignee: null,
      due: null,
      category: readCategory(tagged[2]),
      priority: null,
    };
  }

  if (
    /^(tasks?|my tasks?|task list|todo|todos|to do|pending|mere tasks?|mera kaam|kaam)$/.test(lower)
  ) {
    return { kind: "tasks", who: "me" };
  }
  if (/^(all tasks?|team tasks?|everyone'?s tasks?|sab(ke)? tasks?|sabka kaam)$/.test(lower)) {
    return { kind: "tasks", who: "all" };
  }

  const report = /^reports?\b(.*)$/.exec(lower);
  if (report) {
    let days = 1;
    const rest: string[] = [];
    for (const word of report[1].split(" ").filter(Boolean)) {
      const period = periodOf(word);
      if (period) days = period;
      else if (!/^(of|for|ka|ki|ke|last|this|the)$/.test(word)) rest.push(word);
    }
    return { kind: "report", member: rest.length ? rest.join(" ") : null, days };
  }

  const task = TASK_PREFIX.exec(text);
  if (task && !TIME_WORDS.test(task[1])) {
    const spec = specFromText(task[1]);
    if (spec.title) return { kind: "create", tasks: [spec] };
  }

  return null;
}

/**
 * The best that can be done without the AI, when it is not available or
 * did not answer: a list still becomes one task per line, a "task …"
 * message still becomes a task (times stay in the title), and anything
 * else gets the help message.
 */
export function fallbackCommand(input: string): TeamCommand {
  const list = splitTaskList(input);
  if (list) {
    const heading = /@([\p{L}\p{N}_.-]+)/u.exec(list.heading)?.[1] ?? null;
    const tasks = list.items
      .map((item) => ({ item, spec: specFromText(item.text) }))
      .filter(({ spec }) => spec.title)
      .map(({ item, spec }) => ({
        ...spec,
        category: item.category ?? spec.category,
        assignee: spec.assignee ?? heading,
      }));
    if (tasks.length) return { kind: "create", tasks };
  }
  const task = TASK_PREFIX.exec(clean(input));
  if (task) {
    const spec = specFromText(task[1]);
    if (spec.title) return { kind: "create", tasks: [spec] };
  }
  return { kind: "help" };
}

// ---------------------------------------------------------------------------
// Asking the AI
// ---------------------------------------------------------------------------

/** The system prompt that turns one message into one command. */
export function intentPrompt(input: {
  now: number;
  timeZone: string;
  members: TeamMember[];
  requester: TeamMember;
}): string {
  const names = input.members.map((member) => member.name).join(", ") || input.requester.name;
  const categories = CATEGORIES.map((category) => category.key).join(", ");
  return [
    "You read one WhatsApp message from a member of a small business's team and turn it into one instruction for their team assistant.",
    "The message can be in English, Hindi, Hinglish or Marathi. Earlier messages of the chat are given for context.",
    `Right now it is ${localNowText(input.now, input.timeZone)} in ${input.timeZone}.`,
    `The person writing is ${input.requester.name}. The team: ${names}.`,
    "",
    "Answer with one JSON object and nothing else, in one of these shapes:",
    '{"action":"create_tasks","tasks":[{"title":"Call Sharma ji about the order","assignee":null,"due":"2027-01-02T17:00","category":"sales","priority":"normal","repeat":null}]}',
    '{"action":"report","member":null,"days":1}  // numbers for the team (member null) or one person; days is 1 (today), 7 or 30',
    '{"action":"tasks","who":"me"}  // open tasks: "me", "all", or a team member\'s name',
    '{"action":"complete_task","number":12}',
    '{"action":"update_task","number":12,"assignee":null,"due":null,"category":null,"priority":null}  // only what changes; the rest null',
    '{"action":"delete_task","number":12}',
    '{"action":"checkin","who":null}  // go through open tasks one by one: null for the person writing, or a name',
    '{"action":"punch","direction":"in"}  // attendance: arrived ("in") or leaving ("out")',
    '{"action":"attendance"}',
    '{"action":"help"}',
    '{"action":"reply","text":"..."}',
    "",
    "Rules:",
    "- A list of several tasks becomes ONE create_tasks with every item, in the order given. Never drop an item, never merge two.",
    '- A heading above a list ("Vivek task", "1st January", "Rahul ke kaam") applies its person and day to every item under it.',
    '- A message that only talks about adding tasks ("add all tasks one by one") refers to the list in the earlier messages: create those.',
    `- category is one of: ${categories}. Meetings, calls with a fixed time, demos and visits are "meeting".`,
    '- priority is "urgent" only when the message says urgent, asap, jaldi, important; otherwise "normal".',
    '- repeat is "daily", "weekly" or "monthly" only when the task repeats ("every day", "roz", "har Monday"); otherwise null.',
    '- assignee and member are names from the team, or null for the person writing. "me", "mera", "mujhe" mean the person writing.',
    '- due is local time as YYYY-MM-DDTHH:MM, or null when no time or day is given. A day with no time means 18:00. "kal" about the future means tomorrow.',
    "- The task title is short, in the words of the message, without the person, the time, the number or the category.",
    "- Use reply only for a greeting or a question none of the other actions answer. One short sentence, in the language of the message.",
  ].join("\n");
}

function jsonObject(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(raw.slice(start, end + 1)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim() && value.trim().toLowerCase() !== "null"
    ? clean(value)
    : null;

const localTime = (value: unknown): string | null => {
  const text = str(value);
  return text && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) ? text.slice(0, 16) : null;
};

function readSpec(value: unknown): TaskSpec | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const title = str(data.title)?.slice(0, TITLE_MAX);
  if (!title) return null;
  const repeat = data.repeat;
  return {
    title,
    assignee: str(data.assignee),
    due: localTime(data.due),
    category: isCategory(data.category) ? data.category : guessCategory(title),
    priority: data.priority === "urgent" ? "urgent" : guessPriority(title),
    repeat: repeat === "daily" || repeat === "weekly" || repeat === "monthly" ? repeat : null,
  };
}

const positive = (value: unknown): number | null => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
};

/** The AI's answer as a command, or null when it is not one. */
export function readIntent(raw: string): TeamCommand | null {
  const data = jsonObject(raw);
  if (!data) return null;
  switch (data.action) {
    case "create_tasks":
    case "create_task": {
      const list = Array.isArray(data.tasks) ? data.tasks : [data];
      const tasks = list
        .map(readSpec)
        .filter((spec): spec is TaskSpec => spec !== null)
        .slice(0, LIST_MAX);
      return tasks.length ? { kind: "create", tasks } : null;
    }
    case "report": {
      const days = Number(data.days);
      return {
        kind: "report",
        member: str(data.member),
        days: days >= 30 ? 30 : days >= 7 ? 7 : 1,
      };
    }
    case "tasks":
      return { kind: "tasks", who: str(data.who) ?? "me" };
    case "complete_task": {
      const number = positive(data.number);
      return number ? { kind: "complete", number } : null;
    }
    case "update_task": {
      const number = positive(data.number);
      if (!number) return null;
      return {
        kind: "update",
        number,
        assignee: str(data.assignee),
        due: localTime(data.due),
        category: isCategory(data.category) ? data.category : null,
        priority: data.priority === "urgent" || data.priority === "normal" ? data.priority : null,
      };
    }
    case "delete_task": {
      const number = positive(data.number);
      return number ? { kind: "delete", number } : null;
    }
    case "checkin":
      return { kind: "checkin", who: str(data.who) };
    case "punch":
      return { kind: "punch", direction: data.direction === "out" ? "out" : "in" };
    case "attendance":
      return { kind: "attendance" };
    case "help":
      return { kind: "help" };
    case "reply": {
      const text = str(data.text);
      return text ? { kind: "reply", text: text.slice(0, 400) } : { kind: "help" };
    }
    default:
      return null;
  }
}

/**
 * The AI's reading of a pasted list, kept only when it has every item: a
 * list of 25 that comes back as 24 is read line by line instead, so no
 * task is ever lost. A "Sales:" heading in the list beats the AI's box.
 */
export function mergeListIntent(
  command: TeamCommand | null,
  list: { items: ListItem[] },
  input: string,
): TeamCommand {
  if (command?.kind === "create" && command.tasks.length === list.items.length) {
    return {
      kind: "create",
      tasks: command.tasks.map((task, index) => ({
        ...task,
        category: list.items[index].category ?? task.category,
      })),
    };
  }
  return fallbackCommand(input);
}

// ---------------------------------------------------------------------------
// Going through tasks one by one
// ---------------------------------------------------------------------------

/** A typed answer to the task being asked about. */
export function checkinWord(text: string): "done" | "later" | "help" | null {
  const lower = clean(text)
    .toLowerCase()
    .replace(/[!.]+$/, "");
  if (
    /^(✅\s*)?(done|completed?|finished|ho ?gaya|ho ?gayi|ho gya|kar diya|kar di|yes done|✅)$/.test(
      lower,
    )
  ) {
    return "done";
  }
  if (/^(⏰\s*)?(later|baad mein|baad me|skip|next|not yet|abhi nahi)$/.test(lower)) return "later";
  if (/^(🙋\s*)?(need help|help needed|stuck|help chahiye|madad chahiye)$/.test(lower)) {
    return "help";
  }
  return null;
}

export const checkinButtons = (taskId: string) => [
  { id: buttonId("done", taskId), title: "✅ Done" },
  { id: buttonId("later", taskId), title: "⏰ Later" },
  { id: buttonId("help", taskId), title: "🙋 Need help" },
];

export const startButton = () => [{ id: START_BUTTON, title: "▶️ Start" }];

/** Urgent first, then what is due soonest, then the oldest. */
export function checkinOrder<
  T extends { number: number; dueAt: string | null; priority?: Priority },
>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => {
    const urgent = Number(b.priority === "urgent") - Number(a.priority === "urgent");
    if (urgent) return urgent;
    const left = a.dueAt ? Date.parse(a.dueAt) : Infinity;
    const right = b.dueAt ? Date.parse(b.dueAt) : Infinity;
    return left - right || a.number - b.number;
  });
}

/** The evening wrap-up goes out once a day, from this local hour. */
export const DIGEST_HOUR = 20;

export const digestDue = (now: number, timeZone: string, sentOn: string | null): boolean =>
  localHour(now, timeZone) >= DIGEST_HOUR && localDate(now, timeZone) !== sentOn;

// ---------------------------------------------------------------------------
// Who is meant
// ---------------------------------------------------------------------------

const SELF = new Set([
  "me",
  "my",
  "mine",
  "myself",
  "mera",
  "meri",
  "mere",
  "mujhe",
  "main",
  "self",
  "i",
]);

const normal = (text: string): string =>
  text
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

export type MemberMatch = { member: TeamMember } | { choices: TeamMember[] } | { missing: string };

/** The team member a name in a message means. */
export function matchMember(
  query: string | null,
  members: TeamMember[],
  requester: TeamMember,
): MemberMatch {
  const wanted = normal(query ?? "");
  if (!wanted || SELF.has(wanted)) return { member: requester };

  const exact = members.filter((member) => normal(member.name) === wanted);
  if (exact.length === 1) return { member: exact[0] };

  const byWord = members.filter((member) =>
    normal(member.name)
      .split(" ")
      .some((word) => word === wanted || word.startsWith(wanted)),
  );
  if (byWord.length === 1) return { member: byWord[0] };
  if (byWord.length > 1) return { choices: byWord };

  const inside = members.filter((member) => normal(member.name).includes(wanted));
  if (inside.length === 1) return { member: inside[0] };
  if (inside.length > 1) return { choices: inside };
  return { missing: query ?? "" };
}

/** "Priya Shah or Priya Patel" */
export const orList = (members: TeamMember[]): string => {
  const names = members.map((member) => member.name);
  return names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
};

export function notFoundText(query: string, members: TeamMember[]): string {
  const names = members.map((member) => member.name).join(", ");
  return `I couldn't find "${query}" on your team.${names ? ` Your team: ${names}.` : ""}`;
}

// ---------------------------------------------------------------------------
// Time, in the business's own time zone
// ---------------------------------------------------------------------------

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string;
}

export function safeZone(timeZone: string | null | undefined): string {
  const zone = (timeZone ?? "").trim() || "Asia/Kolkata";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return "Asia/Kolkata";
  }
}

function partsIn(ms: number, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeZone(timeZone),
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    weekday: get("weekday"),
  };
}

/** Minutes the zone is ahead of UTC at that moment. */
function offsetMinutes(ms: number, timeZone: string): number {
  const minute = ms - (((ms % 60000) + 60000) % 60000);
  const p = partsIn(minute, timeZone);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - minute) / 60000);
}

/** "2027-01-02T17:00" in the zone → the moment, or null if it is not a time. */
export function localToUtc(local: string, timeZone: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let result = guess - offsetMinutes(guess, timeZone) * 60000;
  result = guess - offsetMinutes(result, timeZone) * 60000;
  return result;
}

/** Midnight, local time, at the start of a report covering this many days. */
export function startOfPeriod(now: number, days: number, timeZone: string): number {
  const p = partsIn(now, timeZone);
  const midnight = Date.UTC(p.year, p.month - 1, p.day - (Math.max(1, days) - 1));
  return midnight - offsetMinutes(midnight, timeZone) * 60000;
}

/** "2027-01-01": the local calendar day, for attendance. */
export function localDate(now: number, timeZone: string): string {
  const p = partsIn(now, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export const localHour = (now: number, timeZone: string): number => partsIn(now, timeZone).hour;

/** The next time a repeating task is due. */
export function nextDue(dueAt: number, repeat: Repeat, timeZone: string): number {
  if (repeat === "daily") return dueAt + 86400_000;
  if (repeat === "weekly") return dueAt + 7 * 86400_000;
  const p = partsIn(dueAt, timeZone);
  const month = p.month === 12 ? 1 : p.month + 1;
  const year = p.month === 12 ? p.year + 1 : p.year;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const local = `${year}-${String(month).padStart(2, "0")}-${String(Math.min(p.day, last)).padStart(2, "0")}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
  return localToUtc(local, timeZone) ?? dueAt + 30 * 86400_000;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const clock = (p: LocalParts): string =>
  `${p.hour % 12 || 12}:${String(p.minute).padStart(2, "0")} ${p.hour < 12 ? "am" : "pm"}`;

export const clockText = (ms: number, timeZone: string): string => clock(partsIn(ms, timeZone));

export function localNowText(now: number, timeZone: string): string {
  const p = partsIn(now, timeZone);
  const date = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  return `${p.weekday} ${date} ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

/** "today 5:00 pm", "tomorrow 10:00 am", "Mon 6 Jan, 5:00 pm". */
export function dueLabel(dueAt: string, now: number, timeZone: string): string {
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return "";
  const d = partsIn(due, timeZone);
  const n = partsIn(now, timeZone);
  const dayGap = Math.round(
    (Date.UTC(d.year, d.month - 1, d.day) - Date.UTC(n.year, n.month - 1, n.day)) / 86400000,
  );
  const day =
    dayGap === 0
      ? "today"
      : dayGap === 1
        ? "tomorrow"
        : dayGap === -1
          ? "yesterday"
          : `${d.weekday} ${d.day} ${MONTHS[d.month - 1]}${d.year === n.year ? "" : ` ${d.year}`},`;
  return `${day} ${clock(d)}`;
}

/** "8 h 45 min" */
export function hoursText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours} h${rest ? ` ${rest} min` : ""}` : `${rest} min`;
}

// ---------------------------------------------------------------------------
// Tasks, in words
// ---------------------------------------------------------------------------

export interface TaskView {
  id?: string;
  number: number;
  title: string;
  dueAt: string | null;
  assigneeName: string | null;
  category?: Category;
  priority?: Priority;
  repeat?: Repeat | null;
}

export const isOverdue = (task: { dueAt: string | null }, now: number): boolean =>
  Boolean(task.dueAt) && Date.parse(task.dueAt as string) < now;

function taskLine(task: TaskView, now: number, timeZone: string, showAssignee: boolean): string {
  const urgent = task.priority === "urgent" ? "🔴 " : "";
  const due = task.dueAt
    ? isOverdue(task, now)
      ? ` – ⚠️ was due ${dueLabel(task.dueAt, now, timeZone)}`
      : ` – ${dueLabel(task.dueAt, now, timeZone)}`
    : "";
  const repeat = task.repeat ? ` 🔁 ${repeatLabel(task.repeat)}` : "";
  const who = showAssignee && task.assigneeName ? ` (${task.assigneeName})` : "";
  return `${urgent}#${task.number} ${task.title}${due}${repeat}${who}`;
}

/** Tasks under a heading per box: "💰 Sales", "🎬 Content". */
export function groupedLines(
  tasks: TaskView[],
  options: { now: number; timeZone: string; showAssignee: boolean; max?: number },
): string[] {
  const max = options.max ?? 30;
  const lines: string[] = [];
  let shown = 0;
  for (const category of CATEGORIES) {
    const inBox = tasks.filter((task) => (task.category ?? "other") === category.key);
    if (inBox.length === 0 || shown >= max) continue;
    lines.push("", `${category.emoji} *${category.label}*`);
    for (const task of inBox) {
      if (shown >= max) break;
      lines.push(taskLine(task, options.now, options.timeZone, options.showAssignee));
      shown += 1;
    }
  }
  if (tasks.length > shown) lines.push("", `…and ${tasks.length - shown} more on the Tasks page.`);
  return lines;
}

export function tasksText(
  tasks: TaskView[],
  options: {
    now: number;
    timeZone: string;
    heading: string;
    showAssignee: boolean;
    doneToday?: TaskView[];
  },
): string {
  const done = options.doneToday ?? [];
  const doneLine = done.length
    ? `\n\n✅ *Done today (${done.length}):* ${done
        .slice(0, 12)
        .map((task) => `#${task.number}`)
        .join(", ")}${done.length > 12 ? "…" : ""}`
    : "";
  if (tasks.length === 0) {
    return `🎉 ${options.heading}: nothing open.${doneLine}\nAdd one: *task Call Sharma ji tomorrow 5pm*`;
  }
  const lines = groupedLines(tasks, options);
  return `*📋 ${options.heading} (${tasks.length})*${lines.join("\n")}${doneLine}\n\nReply *start* to go through them one by one, or *done ${tasks[0].number}* to finish one.`;
}

export type NotifyOutcome = "sent" | "not_linked" | "window_closed" | "failed" | "self";

/** What the person giving the tasks is told after a batch is added. */
export function tasksCreatedText(
  tasks: TaskView[],
  options: {
    now: number;
    timeZone: string;
    notices: Array<{ name: string; count: number; outcome: NotifyOutcome }>;
  },
): string {
  if (tasks.length === 1) {
    const [task] = tasks;
    const notice = options.notices.find((entry) => entry.outcome !== "self");
    return taskCreatedText(task, {
      now: options.now,
      timeZone: options.timeZone,
      notified: notice?.outcome ?? "self",
    });
  }
  const showAssignee =
    new Set(tasks.map((task) => task.assigneeName)).size > 1 ||
    options.notices.some((n) => n.outcome !== "self");
  const lines = [
    `📝 *Added ${tasks.length} tasks* (#${tasks[0].number}–#${tasks[tasks.length - 1].number})`,
    ...groupedLines(tasks, { now: options.now, timeZone: options.timeZone, showAssignee, max: 40 }),
  ];
  const told = options.notices.filter((entry) => entry.outcome === "sent");
  const waiting = options.notices.filter(
    (entry) => entry.outcome === "window_closed" || entry.outcome === "failed",
  );
  const unlinked = options.notices.filter((entry) => entry.outcome === "not_linked");
  if (told.length || waiting.length || unlinked.length) lines.push("");
  if (told.length) {
    lines.push(
      `✅ Told on WhatsApp: ${told.map((entry) => `${entry.name} (${entry.count})`).join(", ")}.`,
    );
  }
  if (waiting.length) {
    lines.push(
      `⏳ ${waiting.map((entry) => entry.name).join(", ")} will get theirs when they next message me (WhatsApp's 24-hour rule).`,
    );
  }
  if (unlinked.length) {
    lines.push(
      `📵 Not connected to WhatsApp yet: ${unlinked.map((entry) => entry.name).join(", ")}. It's on their Tasks page.`,
    );
  }
  lines.push("", "Type *start* to go through your own one by one.");
  return lines.join("\n");
}

export function taskCreatedText(
  task: TaskView,
  options: { now: number; timeZone: string; notified: NotifyOutcome },
): string {
  const box = categoryInfo(task.category);
  const due = task.dueAt ? ` – due ${dueLabel(task.dueAt, options.now, options.timeZone)}` : "";
  const repeat = task.repeat ? ` 🔁 ${repeatLabel(task.repeat)}` : "";
  const urgent = task.priority === "urgent" ? "🔴 " : "";
  const forWhom =
    options.notified === "self" || !task.assigneeName ? "" : ` for ${task.assigneeName}`;
  const head = `📝 ${urgent}Task #${task.number} added${forWhom}: ${task.title}${due}${repeat}. ${box.emoji} ${box.label}`;
  const name = task.assigneeName ?? "They";
  switch (options.notified) {
    case "sent":
      return `${head}\nI've told ${name} on WhatsApp.`;
    case "not_linked":
      return `${head}\n${name} hasn't connected WhatsApp yet, so I couldn't tell them. It's on their Tasks page.`;
    case "window_closed":
      return `${head}\nWhatsApp only lets me message people who wrote to me in the last 24 hours, so ${name} will see it when they type *tasks*.`;
    case "failed":
      return `${head}\nI couldn't reach ${name} on WhatsApp just now. It's on their Tasks page.`;
    default:
      return task.dueAt ? `${head}\nI'll remind you when it's due.` : head;
  }
}

/** What the person who got the tasks is told. Sent with a Start button. */
export function newTasksText(
  tasks: TaskView[],
  options: { byName: string; now: number; timeZone: string },
): string {
  if (tasks.length === 1) {
    const [task] = tasks;
    const due = task.dueAt ? `\n⏰ Due ${dueLabel(task.dueAt, options.now, options.timeZone)}` : "";
    const box = categoryInfo(task.category);
    return `📝 New task from ${options.byName} · ${box.emoji} ${box.label}\n*#${task.number} ${task.title}*${due}\n\nTap *Start* when you're ready, or reply *done ${task.number}* when it's finished.`;
  }
  const lines = groupedLines(tasks, {
    now: options.now,
    timeZone: options.timeZone,
    showAssignee: false,
    max: 15,
  });
  return `📝 *${options.byName} gave you ${tasks.length} new tasks*${lines.join("\n")}\n\nTap *Start* and I'll go through them with you one by one.`.slice(
    0,
    1000,
  );
}

/** One task at a time, with Done / Later / Need help buttons under it. */
export function checkinText(
  task: TaskView,
  options: { position: number; total: number; now: number; timeZone: string },
): string {
  const box = categoryInfo(task.category);
  const urgent = task.priority === "urgent" ? "🔴 Urgent · " : "";
  const due = task.dueAt
    ? isOverdue(task, options.now)
      ? `\n⚠️ Was due ${dueLabel(task.dueAt, options.now, options.timeZone)}`
      : `\n⏰ Due ${dueLabel(task.dueAt, options.now, options.timeZone)}`
    : "";
  return `*Task ${options.position} of ${options.total}* · ${urgent}${box.emoji} ${box.label}\n\n*#${task.number} ${task.title}*${due}\n\nHow is it going?`;
}

export const checkinFinishedText = (done: number, total: number): string =>
  done > 0
    ? `🎉 That's all of them. You finished ${done} of ${total}. Type *tasks* to see what's still open.`
    : "🎉 That's all your open tasks for now. Type *tasks* to see the list.";

export const noOpenTasksText = (): string =>
  "🎉 You have no open tasks. Add one: *task Call Sharma ji tomorrow 5pm*";

export const reminderText = (task: TaskView, now: number, timeZone: string): string => {
  const box = categoryInfo(task.category);
  const when =
    task.category === "meeting" && task.dueAt && Date.parse(task.dueAt) > now
      ? `starts ${dueLabel(task.dueAt, now, timeZone)}`
      : "is due now";
  return `⏰ Reminder · ${box.emoji} ${box.label}\n*#${task.number} ${task.title}* ${when}.`;
};

export const remindersText = (tasks: TaskView[], now: number, timeZone: string): string =>
  `⏰ *${tasks.length} tasks are due now*${groupedLines(tasks, { now, timeZone, showAssignee: false, max: 15 }).join("\n")}\n\nTap *Start* to go through them.`.slice(
    0,
    1000,
  );

export const taskDoneText = (task: TaskView): string =>
  `✅ Done: #${task.number} ${task.title}. Nice work!`;

export const taskFinishedNotice = (task: TaskView, byName: string): string =>
  `✅ ${byName} finished task #${task.number}: ${task.title}.`;

export const helpRequestText = (task: TaskView, byName: string): string =>
  `🙋 ${byName} needs help with *#${task.number} ${task.title}*. Message them, or reply *tasks* to see the list.`;

export const nextRepeatText = (task: TaskView, now: number, timeZone: string): string =>
  `🔁 Next one added: #${task.number}${task.dueAt ? `, due ${dueLabel(task.dueAt, now, timeZone)}` : ""}.`;

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export interface AttendanceRow {
  name: string;
  inAt: string | null;
  outAt: string | null;
}

export function punchInText(input: {
  name: string;
  at: number;
  already: boolean;
  openTasks: number;
  timeZone: string;
}): string {
  const first = input.name.split(" ")[0] || "there";
  const head = input.already
    ? `🟢 You're already in since ${clockText(input.at, input.timeZone)}.`
    : `🟢 Good to see you, ${first}! In at ${clockText(input.at, input.timeZone)}.`;
  const tasks =
    input.openTasks > 0
      ? `\nYou have ${input.openTasks} open task${input.openTasks === 1 ? "" : "s"}. Tap *Start* to go through them.`
      : "\nNo open tasks right now.";
  return `${head}${tasks}`;
}

export function punchOutText(input: {
  name: string;
  inAt: number | null;
  outAt: number;
  doneToday: number;
  openTasks: number;
  timeZone: string;
}): string {
  const worked = input.inAt ? ` You worked ${hoursText(input.outAt - input.inAt)} today.` : "";
  return `🔴 Out at ${clockText(input.outAt, input.timeZone)}.${worked}\n✅ Done today: ${input.doneToday} · 📝 Still open: ${input.openTasks}\nSee you tomorrow!`;
}

export function attendanceText(rows: AttendanceRow[], timeZone: string, now: number): string {
  const present = rows.filter((row) => row.inAt);
  const lines = rows.map((row) => {
    if (!row.inAt) return `⚪ ${row.name} – not in yet`;
    const inAt = Date.parse(row.inAt);
    if (row.outAt) {
      const outAt = Date.parse(row.outAt);
      return `🔴 ${row.name} – ${clockText(inAt, timeZone)} to ${clockText(outAt, timeZone)} (${hoursText(outAt - inAt)})`;
    }
    return `🟢 ${row.name} – in since ${clockText(inAt, timeZone)} (${hoursText(now - inAt)})`;
  });
  return `*🕘 Attendance today · ${present.length} of ${rows.length} in*\n${lines.join("\n")}`;
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export interface MemberStats {
  userId: string;
  name: string;
  replies: number;
  answered: number;
  medianSeconds: number | null;
  tasksDone: number;
  tasksOpen: number;
  tasksOverdue: number;
}

export interface TeamTotals {
  answered: number;
  medianSeconds: number | null;
  waiting: number;
  newContacts: number;
}

export const periodLabel = (days: number): string =>
  days <= 1 ? "Today" : days <= 7 ? "Last 7 days" : "Last 30 days";

const openTasksText = (stats: MemberStats): string =>
  stats.tasksOverdue > 0
    ? `${stats.tasksOpen} (${stats.tasksOverdue} overdue)`
    : `${stats.tasksOpen}`;

export function memberReportText(stats: MemberStats, days: number): string {
  const lines = [
    `*📊 ${stats.name} · ${periodLabel(days)}*`,
    `💬 Messages sent: ${stats.replies}`,
    `🙋 Customers answered: ${stats.answered}`,
    `⏱ Usual first reply: ${stats.medianSeconds === null ? "—" : formatWait(stats.medianSeconds)}`,
    `✅ Tasks done: ${stats.tasksDone}`,
    `📝 Open tasks: ${openTasksText(stats)}`,
  ];
  if (stats.replies === 0 && stats.answered === 0) {
    lines.push(
      "",
      `No customer replies from ${stats.name} ${days <= 1 ? "yet today" : "in this period"}.`,
    );
  }
  return lines.join("\n");
}

const TEAM_MAX = 15;

export function teamReportText(rows: MemberStats[], totals: TeamTotals, days: number): string {
  const sorted = [...rows].sort(
    (a, b) => b.tasksDone - a.tasksDone || b.replies - a.replies || b.answered - a.answered,
  );
  const reply =
    totals.medianSeconds === null ? "" : ` · usual first reply ${formatWait(totals.medianSeconds)}`;
  const lines = [
    `*📊 Team report · ${periodLabel(days)}*`,
    `🙋 Customers answered: ${totals.answered}${reply}`,
    `⏳ Waiting for a reply now: ${totals.waiting}`,
    `👤 New customers: ${totals.newContacts}`,
    "",
    ...sorted
      .slice(0, TEAM_MAX)
      .map(
        (row) =>
          `*${row.name}* – ✅ ${row.tasksDone} done · 📝 ${openTasksText(row)} open · 💬 ${row.replies} sent${
            row.medianSeconds === null ? "" : ` · ⏱ ${formatWait(row.medianSeconds)}`
          }`,
      ),
  ];
  if (sorted.length > TEAM_MAX) lines.push(`…and ${sorted.length - TEAM_MAX} more.`);
  if (sorted[0]) lines.push("", `Type *report ${sorted[0].name.split(" ")[0]}* for one person.`);
  return lines.join("\n");
}

/** The evening wrap-up sent to owners and admins. */
export function digestText(input: {
  rows: MemberStats[];
  totals: TeamTotals;
  present: number;
  teamSize: number;
}): string {
  const done = input.rows.reduce((sum, row) => sum + row.tasksDone, 0);
  const open = input.rows.reduce((sum, row) => sum + row.tasksOpen, 0);
  const overdue = input.rows.reduce((sum, row) => sum + row.tasksOverdue, 0);
  const top = [...input.rows].sort((a, b) => b.tasksDone - a.tasksDone)[0];
  const lines = [
    "*🌙 Today's wrap-up*",
    `✅ Tasks done: ${done}`,
    `📝 Still open: ${open}${overdue ? ` (${overdue} overdue)` : ""}`,
    `🕘 Attendance: ${input.present} of ${input.teamSize}`,
    `🙋 Customers answered: ${input.totals.answered}${
      input.totals.medianSeconds === null
        ? ""
        : ` · usual reply ${formatWait(input.totals.medianSeconds)}`
    }`,
    `⏳ Waiting for a reply: ${input.totals.waiting}`,
  ];
  if (top && top.tasksDone > 0) lines.push(`🏆 Most tasks done: ${top.name} (${top.tasksDone})`);
  lines.push("", "Type *report* for the full list, or *digest off* to stop these.");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Fixed replies
// ---------------------------------------------------------------------------

export function helpText(input: { name: string; isAdmin: boolean }): string {
  const first = input.name.split(" ")[0] || "there";
  return [
    `*Hi ${first}! I'm your team assistant.* 👋`,
    "Type what you need, in English or Hinglish:",
    "",
    "📝 *task Call Sharma ji tomorrow 5pm @Priya* – give a task",
    "📋 Paste a numbered list – every line becomes its own task",
    "▶️ *start* – go through your tasks one by one",
    "📋 *tasks* – your open tasks, by box (Sales, Marketing, Content…)",
    "✅ *done 12* · 🗑 *delete 12* · 👤 *assign 12 to Rahul*",
    input.isAdmin
      ? "📊 *report* – today's team numbers · *report Rahul week*"
      : "📊 *report* – your numbers today",
    input.isAdmin ? "🙋 *ask Rahul* – go through Rahul's tasks with him" : "",
    "🕘 *in* / *out* – attendance" + (input.isAdmin ? " · *attendance* – who is in" : ""),
    "🧪 *customer mode* – test your own chatbot from this phone for an hour",
    "",
    "Tip: add *#sales*, *#content*, *urgent* or *every day* to a task.",
  ]
    .filter(Boolean)
    .join("\n");
}

export const linkedText = (name: string, isAdmin: boolean): string =>
  `✅ Your WhatsApp is connected.\n\n${helpText({ name, isAdmin })}`;

export const pausedText = (): string =>
  `🧪 Customer mode is on for ${PAUSE_MINUTES} minutes. Your messages now go to your chatbot and AI, the way a customer's would.\nType *team* to come back sooner.`;

export const resumedText = (): string => "👋 Back in team mode. Type *help* to see what I can do.";

export const typedOnlyText = (): string =>
  "I can only read typed messages for now. Type *help* to see what I can do.";

export const reportNotAllowedText = (): string =>
  "Only owners and admins can see other people's reports. Type *report* for your own.";

export const tasksNotAllowedText = (): string =>
  "Only owners and admins can see other people's tasks. Here are yours:";

export const taskMissingText = (number: number): string =>
  `I couldn't find an open task #${number}. Type *tasks* to see yours.`;

export const completeNotAllowedText = (number: number): string =>
  `Task #${number} can be changed by the person it's for, the person who gave it, or an admin.`;

export const assignNotAllowedText = (): string =>
  "Only owners and admins can give tasks to other people. Leave out the name to add it for yourself.";

export const attendanceNotAllowedText = (): string =>
  "Only owners and admins can see everyone's attendance. Type *in* or *out* for your own.";

export function unknownAssigneeText(names: string[]): string {
  const list = [...new Set(names)].map((name) => `"${name}"`).join(", ");
  return `ℹ️ I couldn't find ${list} on your team, so I kept those tasks for you. Type *assign 12 to Rahul* to move one.`;
}

export const slowDownText = (): string =>
  "⏸ That's a lot of messages at once, so I've paused for a minute. If another bot is answering me, switch it off for this number.";
