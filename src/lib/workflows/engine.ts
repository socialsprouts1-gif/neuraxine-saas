// The decisions a flow makes, without any of its I/O.
//
// Where to go next, whether a condition holds, which path of a splitter a
// person lands on, whether the shop is open, whether an event is one a
// flow is listening for. The runner does the sending; this decides. Pure,
// so every one of those decisions is tested rather than discovered on a
// customer's phone.

import {
  STEPS,
  isTriggerType,
  stepDef,
  triggerDef,
  type Outlet,
  type StepKind,
  type TriggerType,
} from "./catalog.ts";

export const TRIGGER_NODE_ID = "trigger";

export interface WorkflowNode {
  id: string;
  kind: "trigger" | StepKind;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  /** Which way out of the source: "yes", "failed", a splitter path… */
  sourceHandle?: string | null;
}

export interface WorkflowGraph {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

/** Everything a step can read with {{ }}. Always strings. */
export type Variables = Record<string, string>;

/** A run never takes more steps than this — a flow drawn as a loop stops. */
export const MAX_STEPS = 60;

/** Longest a single Wait may be. */
export const MAX_DELAY_MS = 30 * 24 * 60 * 60 * 1000;

// --- the graph ----------------------------------------------------------------

export function emptyGraph(trigger: TriggerType): WorkflowGraph {
  return {
    nodes: [
      { id: TRIGGER_NODE_ID, kind: "trigger", position: { x: 0, y: 0 }, data: { type: trigger } },
    ],
    edges: [],
  };
}

/** A stored graph, read without trusting it. */
export function readGraph(raw: unknown): WorkflowGraph {
  const value = (raw ?? {}) as { nodes?: unknown; edges?: unknown };
  const nodes = Array.isArray(value.nodes)
    ? value.nodes.filter(
        (node): node is WorkflowNode =>
          Boolean(node) &&
          typeof (node as WorkflowNode).id === "string" &&
          typeof (node as WorkflowNode).kind === "string"
      )
    : [];
  const edges = Array.isArray(value.edges)
    ? value.edges.filter(
        (edge): edge is WorkflowEdge =>
          Boolean(edge) &&
          typeof (edge as WorkflowEdge).source === "string" &&
          typeof (edge as WorkflowEdge).target === "string"
      )
    : [];
  return {
    nodes: nodes.map((node) => ({
      ...node,
      position: node.position ?? { x: 0, y: 0 },
      data: node.data && typeof node.data === "object" ? node.data : {},
    })),
    edges: edges.map((edge) => ({ ...edge, id: edge.id || `${edge.source}-${edge.target}` })),
  };
}

export interface Branch {
  id: string;
  label: string;
  percent: number;
}

/** A splitter's paths, read without trusting them. */
export function branchesOf(data: Record<string, unknown>): Branch[] {
  const raw = Array.isArray(data.branches) ? data.branches : [];
  return raw
    .map((entry) => entry as Partial<Branch>)
    .filter((entry) => typeof entry.id === "string" && entry.id)
    .map((entry) => ({
      id: String(entry.id),
      label: String(entry.label ?? entry.id),
      percent: Number.isFinite(Number(entry.percent)) ? Number(entry.percent) : 0,
    }));
}

/** The ways out of a step, in the order the builder draws them. */
export function outletsOf(node: Pick<WorkflowNode, "kind" | "data">): Outlet[] {
  if (node.kind === "trigger") return [{ id: "next", label: "Start" }];
  if (node.kind === "splitter") {
    return branchesOf(node.data).map((branch) => ({
      id: branch.id,
      label: `${branch.label} · ${branch.percent}%`,
    }));
  }
  if (node.kind === "wa_ask") return askOutlets(node.data);
  const def = stepDef(node.kind);
  return def?.outlets ?? [{ id: "next", label: "Next" }];
}

/**
 * The step after this one, down the given way out.
 *
 * A line drawn from a step with one way out may carry that outlet's id or
 * none at all, depending on where in the node it was dragged from; both
 * mean the same line.
 */
export function nextNodeId(graph: WorkflowGraph, nodeId: string, outlet: string): string | null {
  const from = graph.edges.filter((edge) => edge.source === nodeId);
  const exact = from.find((edge) => edge.sourceHandle === outlet);
  if (exact) return exact.target;
  if (outlet === "next") {
    const plain = from.find((edge) => !edge.sourceHandle);
    if (plain) return plain.target;
  }
  return null;
}

export function findNode(graph: WorkflowGraph, id: string | null | undefined): WorkflowNode | null {
  if (!id) return null;
  return graph.nodes.find((node) => node.id === id) ?? null;
}

/** Every step a run could reach from the trigger. */
export function reachable(graph: WorkflowGraph): Set<string> {
  const seen = new Set<string>([TRIGGER_NODE_ID]);
  const queue = [TRIGGER_NODE_ID];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const edge of graph.edges) {
      if (edge.source === id && !seen.has(edge.target)) {
        seen.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return seen;
}

// --- values -------------------------------------------------------------------

/** {{ contact.name }} filled in. Anything unknown becomes nothing, not "undefined". */
export function interpolate(template: string, variables: Variables): string {
  return String(template ?? "").replace(/\{\{\s*([\w.\-]+)\s*\}\}/g, (_match, name: string) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : ""
  );
}

const MAX_FLAT_KEYS = 200;
const MAX_VALUE_CHARS = 2000;

/**
 * An event's payload as flat {{ }} names: `{ order: { total: 5 } }` under
 * "trigger" becomes `trigger.order.total = "5"`. Bounded, because a
 * payload is somebody else's JSON and can be any size.
 */
export function flatten(
  prefix: string,
  value: unknown,
  out: Variables = {},
  depth = 0
): Variables {
  if (Object.keys(out).length >= MAX_FLAT_KEYS) return out;
  if (value === null || value === undefined) {
    out[prefix] = "";
    return out;
  }
  if (typeof value !== "object") {
    out[prefix] = String(value).slice(0, MAX_VALUE_CHARS);
    return out;
  }
  if (depth >= 4) {
    out[prefix] = JSON.stringify(value).slice(0, MAX_VALUE_CHARS);
    return out;
  }
  if (Array.isArray(value)) {
    // The list itself too, readable, for a message that names it all.
    out[prefix] = value
      .map((entry) => (entry !== null && typeof entry === "object" ? JSON.stringify(entry) : String(entry)))
      .join(", ")
      .slice(0, MAX_VALUE_CHARS);
    value.slice(0, 20).forEach((entry, index) => flatten(`${prefix}.${index}`, entry, out, depth + 1));
    return out;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    flatten(prefix ? `${prefix}.${key}` : key, entry, out, depth + 1);
  }
  return out;
}

/** "₹1,250.50" → 1250.5. Not a number → NaN. */
export function toNumber(value: string): number {
  const cleaned = String(value ?? "").replace(/[^\d.\-]/g, "");
  return cleaned && cleaned !== "-" && cleaned !== "." ? Number(cleaned) : Number.NaN;
}

const plain = (value: string) => String(value ?? "").trim().toLowerCase();

/** Whether a Condition step holds. */
export function evaluateCondition(data: Record<string, unknown>, variables: Variables): boolean {
  const left = interpolate(String(data.left ?? ""), variables);
  const right = interpolate(String(data.right ?? ""), variables);
  switch (String(data.operator ?? "equals")) {
    case "equals":
      return plain(left) === plain(right);
    case "not_equals":
      return plain(left) !== plain(right);
    case "contains":
      return plain(right) !== "" && plain(left).includes(plain(right));
    case "not_contains":
      return plain(right) === "" || !plain(left).includes(plain(right));
    case "starts_with":
      return plain(right) !== "" && plain(left).startsWith(plain(right));
    case "greater_than": {
      const [a, b] = [toNumber(left), toNumber(right)];
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case "less_than": {
      const [a, b] = [toNumber(left), toNumber(right)];
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    case "is_set":
      return left.trim() !== "";
    case "is_empty":
      return left.trim() === "";
    default:
      return false;
  }
}

/**
 * Which splitter path a person takes, given a roll between 0 and 100.
 *
 * Shares that do not add up to 100 are scaled rather than refused at run
 * time — validation says so in the builder, but a run that has already
 * started should still go somewhere.
 */
export function chooseBranch(branches: Branch[], roll: number): string | null {
  const usable = branches.filter((branch) => branch.percent > 0);
  if (usable.length === 0) return branches[0]?.id ?? null;
  const total = usable.reduce((sum, branch) => sum + branch.percent, 0);
  const point = (Math.min(Math.max(roll, 0), 99.999999) / 100) * total;
  let running = 0;
  for (const branch of usable) {
    running += branch.percent;
    if (point < running) return branch.id;
  }
  return usable[usable.length - 1].id;
}

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function minutesOf(value: unknown): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Whether the business is open at this moment, in its own time zone.
 *
 * Closing before opening means overnight — 20:00 to 02:00 is open late,
 * not never.
 */
export function isOpen(data: Record<string, unknown>, now: Date): boolean {
  const zone = typeof data.timezone === "string" && data.timezone ? data.timezone : "Asia/Kolkata";
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  }
  const weekday = (parts.find((part) => part.type === "weekday")?.value ?? "").slice(0, 3).toLowerCase();
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const at = hour * 60 + minute;

  const days = Array.isArray(data.days)
    ? data.days.map((day) => String(day).toLowerCase())
    : ["mon", "tue", "wed", "thu", "fri", "sat"];
  const start = minutesOf(data.start) ?? 9 * 60;
  const end = minutesOf(data.end) ?? 18 * 60;

  if (start === end) return days.includes(weekday);
  if (start < end) return days.includes(weekday) && at >= start && at < end;

  // Overnight: the early hours belong to the day before.
  if (at >= start) return days.includes(weekday);
  if (at < end) {
    const yesterday = DAY_KEYS[(DAY_KEYS.indexOf(weekday as (typeof DAY_KEYS)[number]) + 6) % 7];
    return days.includes(yesterday);
  }
  return false;
}

/** How long a Wait step waits, clamped to a minute and thirty days. */
export function delayMs(data: Record<string, unknown>): number {
  const amount = Number(data.amount);
  const unit = String(data.unit ?? "hours");
  const factor = unit === "minutes" ? 60_000 : unit === "days" ? 86_400_000 : 3_600_000;
  if (!Number.isFinite(amount) || amount <= 0) return 60_000;
  return Math.min(MAX_DELAY_MS, Math.max(60_000, Math.round(amount * factor)));
}

/** Comma-separated words, any of which may appear. Empty means anything. */
export function keywordHit(keywords: unknown, text: string): boolean {
  const words = String(keywords ?? "")
    .split(",")
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);
  if (words.length === 0) return true;
  const haystack = String(text ?? "").toLowerCase();
  return words.some((word) => haystack.includes(word));
}

// --- triggers -------------------------------------------------------------------

/** Something that happened, as a flow's trigger sees it. */
export interface TriggerEvent {
  type: TriggerType;
  /** An order's new status, or what happened to an appointment. */
  status?: string | null;
  adId?: string | null;
  formId?: string | null;
  /** In rupees (or the order's currency), not paise. */
  total?: number | null;
  mediaId?: string | null;
  text?: string | null;
  eventName?: string | null;
}

/** Whether a flow with these trigger settings starts for this event. */
export function triggerMatches(
  type: string,
  config: Record<string, unknown>,
  event: TriggerEvent
): boolean {
  if (type !== event.type) return false;
  const setting = (key: string) => String(config[key] ?? "").trim();

  switch (event.type) {
    case "wa_ad_click":
      return !setting("ad_id") || setting("ad_id") === String(event.adId ?? "");
    case "wa_form_submitted":
      return !setting("form_id") || setting("form_id") === String(event.formId ?? "");
    case "wa_order_received":
    case "payment_received": {
      const minimum = toNumber(setting("min_total"));
      return !Number.isFinite(minimum) || (event.total ?? 0) >= minimum;
    }
    case "ig_comment":
      return (
        (!setting("media_id") || setting("media_id") === String(event.mediaId ?? "")) &&
        keywordHit(config.keywords, event.text ?? "")
      );
    case "ig_story_reply":
      return keywordHit(config.keywords, event.text ?? "");
    case "api_event":
      return setting("event_name") !== "" && plain(setting("event_name")) === plain(event.eventName ?? "");
    case "order_status_changed":
      return !setting("status") || setting("status") === String(event.status ?? "");
    case "appointment":
      // No event chosen is not "every event": a flow written for bookings
      // must not also fire on cancellations.
      return setting("event") !== "" && setting("event") === String(event.status ?? "");
    default:
      return true;
  }
}

/**
 * Who an inbound webhook is about, from whatever shape the other app
 * sends. Website forms, Shopify, Zapier and a hand-written script all
 * spell "phone" differently.
 */
export function contactFromPayload(payload: Record<string, unknown>): {
  phone: string;
  name: string;
  email: string;
} {
  const flat = flatten("", payload);
  const pick = (patterns: RegExp[]) => {
    for (const pattern of patterns) {
      for (const [key, value] of Object.entries(flat)) {
        const leaf = key.split(".").pop() ?? key;
        if (pattern.test(leaf) && value.trim()) return value.trim();
      }
    }
    return "";
  };
  const phone = pick([
    /^(wa_?id|whatsapp(_?number)?)$/i,
    /^(phone(_?number)?|mobile(_?number)?|contact_?number|tel(ephone)?)$/i,
  ]);
  const name = pick([/^(full_?name|name|customer_?name)$/i, /^first_?name$/i]);
  const email = pick([/^e-?mail(_?address)?$/i]);
  return { phone, name, email };
}

// --- checking a flow before it goes live -------------------------------------------

export interface WorkflowCheck {
  /** Things that stop the flow being switched on. */
  errors: string[];
  /** Things worth knowing that do not. */
  warnings: string[];
}

const needsUrl = new Set<string>(["webhook", "http_request", "chat_alert"]);

function isHttps(value: unknown): boolean {
  try {
    const url = new URL(String(value ?? "").trim());
    return url.protocol === "https:" && url.hostname.includes(".");
  } catch {
    return false;
  }
}

/** What stands between this flow and being switched on, in words. */
export function checkWorkflow(triggerType: string, triggerConfig: Record<string, unknown>, graph: WorkflowGraph): WorkflowCheck {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isTriggerType(triggerType)) {
    return { errors: ["Choose what starts this flow."], warnings };
  }
  const trigger = triggerDef(triggerType)!;

  for (const field of trigger.fields) {
    if (field.required && !String(triggerConfig[field.name] ?? "").trim()) {
      errors.push(`The trigger needs “${field.label}”.`);
    }
  }

  const steps = graph.nodes.filter((node) => node.kind !== "trigger");
  if (steps.length === 0 || !nextNodeId(graph, TRIGGER_NODE_ID, "next")) {
    errors.push("Add a first step and connect it to the trigger.");
  }

  const live = reachable(graph);

  for (const node of steps) {
    const def = stepDef(node.kind);
    if (!def) {
      errors.push(`A step of an unknown kind (${node.kind}) is on the canvas. Delete it.`);
      continue;
    }
    const name = `“${def.label}”`;

    if (!live.has(node.id)) {
      warnings.push(`${name} isn't connected to the trigger, so it will never run.`);
      continue;
    }

    if (def.channel && def.channel !== trigger.channel) {
      errors.push(
        `${name} is a ${def.channel === "instagram" ? "Instagram" : "WhatsApp"} step, but this flow starts from ${trigger.label.toLowerCase()}.`
      );
    }
    if (def.onlyAfter && !def.onlyAfter.includes(triggerType)) {
      errors.push(`${name} only works when the flow starts from a comment.`);
    }

    for (const field of def.fields) {
      if (!field.required) continue;
      const value = node.data[field.name];
      if (value === undefined || value === null || String(value).trim() === "") {
        errors.push(`${name} needs “${field.label}”.`);
      }
    }

    if (needsUrl.has(node.kind) && String(node.data.url ?? "").trim() && !isHttps(node.data.url)) {
      errors.push(`${name} needs a full https:// address.`);
    }

    if ((node.kind === "ig_dm" || node.kind === "ig_private_reply") && String(node.data.button_label ?? "").trim()) {
      if (!isHttps(node.data.button_url)) errors.push(`${name}: the button needs a full https:// link.`);
    }

    if (node.kind === "condition") {
      const operator = String(node.data.operator ?? "equals");
      if (operator !== "is_set" && operator !== "is_empty" && !String(node.data.right ?? "").trim()) {
        errors.push(`${name} needs something to compare with.`);
      }
    }

    if (node.kind === "update_contact" && node.data.field === "custom" && !String(node.data.custom_key ?? "").trim()) {
      errors.push(`${name} needs the custom field's name.`);
    }

    if (node.kind === "splitter") {
      const branches = branchesOf(node.data);
      const total = branches.reduce((sum, branch) => sum + branch.percent, 0);
      if (branches.length < 2) errors.push(`${name} needs at least two paths.`);
      else if (Math.round(total) !== 100) errors.push(`${name}: the paths add up to ${total}%, not 100%.`);
    }

    if (node.kind === "counter" && String(node.data.every ?? "").trim()) {
      const every = Number(node.data.every);
      if (!Number.isInteger(every) || every < 2) {
        errors.push(`${name}: “every Nth” has to be a whole number of 2 or more.`);
      }
    }

    if (node.kind === "delay") {
      const amount = Number(node.data.amount);
      const unit = String(node.data.unit ?? "hours");
      const asked = amount * (unit === "minutes" ? 60_000 : unit === "days" ? 86_400_000 : 3_600_000);
      if (!Number.isFinite(amount) || amount <= 0) errors.push(`${name} needs how long to wait.`);
      else if (asked > MAX_DELAY_MS) warnings.push(`${name} is longer than 30 days, and will wait 30.`);
    }

    if (node.kind === "wa_ask") {
      const buttons = askButtons(node.data);
      const raw = Array.isArray(node.data.buttons) ? node.data.buttons : [];
      if (raw.length > 3) errors.push(`${name} can have at most three buttons.`);
      if (buttons.some((button) => !button.title.trim())) errors.push(`${name}: a button has no text.`);
      if (buttons.some((button) => button.title.length > 20)) {
        errors.push(`${name}: button text stops at 20 characters.`);
      }
      const titles = buttons.map((button) => button.title.trim().toLowerCase());
      if (new Set(titles).size !== titles.length) errors.push(`${name}: two buttons say the same thing.`);
      const hours = Number(node.data.wait_hours);
      if (String(node.data.wait_hours ?? "").trim() && (!Number.isFinite(hours) || hours <= 0 || hours > 168)) {
        errors.push(`${name}: wait between a few minutes and 168 hours (7 days).`);
      }
    }

    if (node.kind === "wa_media" && String(node.data.url ?? "").trim() && !isHttps(node.data.url)) {
      if (!String(node.data.url).includes("{{")) errors.push(`${name} needs a full https:// link to the file.`);
    }

    if (node.kind === "format_value") {
      const operation = String(node.data.operation ?? "");
      const argument = String(node.data.argument ?? "").trim();
      if (["add", "subtract", "multiply", "divide", "percent_off", "date_plus_days"].includes(operation)) {
        if (!argument) errors.push(`${name} needs a number in “With”.`);
        else if (!argument.includes("{{") && !Number.isFinite(toNumber(argument))) {
          errors.push(`${name}: “With” has to be a number.`);
        }
      }
      if (operation === "replace" && !argument) errors.push(`${name} needs the text to find, in “With”.`);
    }

    if (node.kind === "email_alert" && String(node.data.to ?? "").trim()) {
      const addresses = emailList(String(node.data.to));
      if (addresses === null) errors.push(`${name}: “To” has an address that isn't an email.`);
      else if (addresses.length > 5) errors.push(`${name} can email at most five addresses.`);
    }

    // A branch with nothing on either side decides nothing. Any other
    // step at the end of a line is simply the last step.
    if (["condition", "splitter", "working_hours", "wa_ask"].includes(node.kind)) {
      const connected = outletsOf(node).filter((outlet) => nextNodeId(graph, node.id, outlet.id));
      if (connected.length === 0) warnings.push(`${name} has nothing connected to its paths.`);
    }
  }

  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}

/** Whether the palette knows a step kind. */
export function isStepKind(value: unknown): value is StepKind {
  return typeof value === "string" && STEPS.some((step) => step.kind === value);
}

/** "Authorization: Bearer x" lines, as headers. Anything malformed is skipped. */
export function parseHeaders(text: string, variables: Variables): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index <= 0) continue;
    const name = line.slice(0, index).trim();
    const value = interpolate(line.slice(index + 1).trim(), variables);
    if (/^[A-Za-z0-9-]+$/.test(name) && !/[\r\n]/.test(value)) headers[name] = value;
  }
  return headers;
}

/**
 * Whether a step may call this address: https, a real public host.
 *
 * A flow's API and webhook steps run on our servers with addresses a
 * workspace typed in. Refusing private and loopback hosts keeps a step
 * from being pointed at the platform's own internals.
 */
export function isPublicHttpsUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(String(value ?? "").trim());
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !host.includes(":")) return false;
  if (host === "localhost" || /\.(local|internal|localhost)$/.test(host)) return false;

  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
  }
  if (host.includes(":")) {
    if (host === "::1" || host === "::" || /^f[cd]/.test(host) || /^fe80/.test(host)) return false;
    if (host.startsWith("::ffff:")) return false;
  }
  return true;
}

/**
 * {{ }} filled in for a JSON body: every value escaped as the inside of a
 * JSON string, so a customer called O"Brien — or a message with a line
 * break in it — cannot break the request it is placed into.
 */
export function interpolateJson(template: string, variables: Variables): string {
  return String(template ?? "").replace(/\{\{\s*([\w.\-]+)\s*\}\}/g, (_match, name: string) =>
    Object.prototype.hasOwnProperty.call(variables, name)
      ? JSON.stringify(variables[name]).slice(1, -1)
      : ""
  );
}

/** "a, {{b}}, c" as separate values, each filled in. */
export function splitValues(raw: unknown, variables: Variables): string[] {
  return String(raw ?? "")
    .split(",")
    .map((part) => interpolate(part.trim(), variables).trim())
    .filter((part, index, all) => part !== "" || index < all.length - 1);
}


// --- asking a question --------------------------------------------------------------

export interface AskButton {
  id: string;
  title: string;
}

/** The buttons on a question, read without trusting them. At most three. */
export function askButtons(data: Record<string, unknown>): AskButton[] {
  const raw = Array.isArray(data.buttons) ? data.buttons : [];
  return raw
    .map((entry) => entry as Partial<AskButton>)
    .filter((entry) => typeof entry.id === "string" && entry.id)
    .slice(0, 3)
    .map((entry) => ({ id: String(entry.id), title: String(entry.title ?? "").slice(0, 40) }));
}

/** One way out per button, then any other answer, then no answer at all. */
export function askOutlets(data: Record<string, unknown>): Outlet[] {
  const buttons = askButtons(data);
  return [
    ...buttons.map((button) => ({ id: button.id, label: button.title || "Button" })),
    { id: "answered", label: buttons.length > 0 ? "Typed something else" : "Replied" },
    { id: "no_reply", label: "No reply" },
  ];
}

/**
 * Which way out a reply takes: the button they tapped, or the button whose
 * words they typed, or "anything else".
 */
export function matchReply(
  data: Record<string, unknown>,
  reply: { text?: string | null; buttonId?: string | null }
): string {
  const buttons = askButtons(data);
  if (reply.buttonId) {
    const tapped = buttons.find((button) => button.id === reply.buttonId || reply.buttonId?.endsWith(`:${button.id}`));
    if (tapped) return tapped.id;
  }
  const typed = plain(reply.text ?? "");
  const named = buttons.find((button) => typed !== "" && plain(button.title) === typed);
  return named ? named.id : "answered";
}

/** How long a question waits for its answer: five minutes to seven days, a day by default. */
export function askWaitMs(data: Record<string, unknown>): number {
  const raw = String(data.wait_hours ?? "").trim();
  const hours = raw ? Number(raw) : 24;
  if (!Number.isFinite(hours) || hours <= 0) return 24 * 3_600_000;
  return Math.min(7 * 86_400_000, Math.max(5 * 60_000, Math.round(hours * 3_600_000)));
}

/** The name an answer is saved under: letters, digits, dots and dashes. */
export function variableName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? "").trim().replace(/^\{\{\s*|\s*\}\}$/g, "").replace(/[^\w.\-]/g, "_");
  return cleaned || fallback;
}

// --- formatting a value ---------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function tidyNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, "");
}

/**
 * One small change to a value, as the Format step does it.
 *
 * Never throws: a number that is not a number comes out empty, so the
 * next step can check for that instead of the run failing on a typo.
 */
export function formatValue(
  operation: string,
  input: string,
  argument: string,
  replaceWith: string,
  now: Date,
  timeZone = "Asia/Kolkata"
): string {
  const value = String(input ?? "");
  switch (operation) {
    case "first_word":
      return value.trim().split(/\s+/)[0] ?? "";
    case "upper":
      return value.toUpperCase();
    case "lower":
      return value.toLowerCase();
    case "capitalize":
      return value
        .toLowerCase()
        .replace(/(^|[\s\-'])(\p{L})/gu, (_match, before: string, letter: string) => before + letter.toUpperCase());
    case "trim":
      return value.replace(/\s+/g, " ").trim();
    case "digits":
      return value.replace(/\D/g, "");
    case "add":
      return tidyNumber(toNumber(value) + toNumber(argument));
    case "subtract":
      return tidyNumber(toNumber(value) - toNumber(argument));
    case "multiply":
      return tidyNumber(toNumber(value) * toNumber(argument));
    case "divide": {
      const by = toNumber(argument);
      return by === 0 ? "" : tidyNumber(toNumber(value) / by);
    }
    case "percent_off":
      return tidyNumber(toNumber(value) * (1 - toNumber(argument) / 100));
    case "round":
      return tidyNumber(Math.round(toNumber(value)));
    case "date_plus_days": {
      const days = toNumber(argument);
      if (!Number.isFinite(days)) return "";
      const at = new Date(now.getTime() + days * 86_400_000);
      let parts: Intl.DateTimeFormatPart[];
      try {
        parts = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "numeric", year: "numeric" }).formatToParts(at);
      } catch {
        parts = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(at);
      }
      const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
      return `${part("day")} ${MONTHS[part("month") - 1]} ${part("year")}`;
    }
    case "replace":
      return argument ? value.split(argument).join(replaceWith) : value;
    case "default":
      return value.trim() ? value : argument;
    default:
      return value;
  }
}

/** "a@b.in, c@d.in" as addresses, or null when one of them is not an address. */
export function emailList(raw: string): string[] | null {
  const parts = String(raw ?? "")
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.some((part) => !part.includes("{{") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part))) return null;
  return parts;
}
