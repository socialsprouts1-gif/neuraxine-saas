// Ready-made flows: the common jobs, already wired, so a business starts
// from something that works and changes a template instead of facing an
// empty canvas.
//
// Pure, and checked by the tests: every recipe must pass the same checks
// a hand-built flow does, apart from the choices only its owner can make
// (which template, which form).

import { stepDef, type StepKind, type TriggerType } from "./catalog.ts";
import { TRIGGER_NODE_ID, emptyGraph, type WorkflowGraph } from "./engine.ts";

export interface Recipe {
  id: string;
  name: string;
  description: string;
  trigger: TriggerType;
  /**
   * The steps in order. Each joins the one before by its first way out,
   * unless it names an earlier step (`from`, by position) and the way out
   * it hangs off (`via`) — which is how a recipe branches.
   */
  steps: Array<{ kind: StepKind; data?: Record<string, unknown>; via?: string; from?: number }>;
}

export const RECIPES: Recipe[] = [
  {
    id: "ad-welcome",
    name: "Welcome people from your ads",
    description: "Someone taps your click-to-WhatsApp ad: send them a welcome template and tag them as an ad lead.",
    trigger: "wa_ad_click",
    steps: [
      { kind: "wa_template", data: { variables: "{{contact.name}}" } },
      { kind: "add_tag", data: { tag: "ad-lead" } },
    ],
  },
  {
    id: "ask-and-route",
    name: "Ask what they want",
    description:
      "Someone taps your ad: ask what they need with buttons, tag the ones who want prices, hand the rest to your team.",
    trigger: "wa_ad_click",
    steps: [
      {
        kind: "wa_ask",
        data: {
          question: "Hi {{contact.name}}! 👋 What can we help you with?",
          buttons: [
            { id: "price", title: "Price list" },
            { id: "talk", title: "Talk to someone" },
          ],
          save_as: "interest",
          wait_hours: 24,
        },
      },
      { kind: "add_tag", data: { tag: "wants-prices" }, from: 0, via: "price" },
      { kind: "handoff", from: 0, via: "talk" },
      { kind: "add_tag", data: { tag: "no-reply" }, from: 0, via: "no_reply" },
    ],
  },
  {
    id: "comment-dm",
    name: "Comment to DM",
    description: "Someone comments a keyword on your post: DM them the link and reply publicly.",
    trigger: "ig_comment",
    steps: [
      { kind: "ig_private_reply", data: { body: "Hey! Here's the link you asked for 👇", button_label: "Open link", button_url: "https://" } },
      { kind: "ig_comment_reply", data: { body: "Sent you a DM! 📩" } },
      { kind: "add_tag", data: { tag: "instagram-lead" } },
    ],
  },
  {
    id: "story-thanks",
    name: "Thank story replies",
    description: "Someone replies to your story: thank them in a DM and tag them.",
    trigger: "ig_story_reply",
    steps: [
      { kind: "ig_dm", data: { body: "Thanks for the reply! 💚 Anything we can help you with?" } },
      { kind: "add_tag", data: { tag: "story-fan" } },
    ],
  },
  {
    id: "form-alert",
    name: "Form to your team",
    description: "A customer submits a WhatsApp form: tag them and post the answers to Slack, Discord or Google Chat.",
    trigger: "wa_form_submitted",
    steps: [
      { kind: "add_tag", data: { tag: "form-lead" } },
      {
        kind: "chat_alert",
        data: { message: "New form from {{contact.name}} ({{contact.phone}}) — {{trigger.form_name}}", url: "" },
      },
    ],
  },
  {
    id: "payment-thanks",
    name: "Thank you, then ask for a review",
    description: "A payment comes in: send a thank-you template, wait three days, then ask for a review.",
    trigger: "payment_received",
    steps: [
      { kind: "wa_template", data: { variables: "{{contact.name}}, {{trigger.reference}}" } },
      { kind: "delay", data: { amount: 3, unit: "days" } },
      { kind: "wa_template", data: { variables: "{{contact.name}}" } },
    ],
  },
  {
    id: "payment-nudge",
    name: "Rescue a failed payment",
    description: "A payment fails: wait an hour, then send a template with a fresh way to pay.",
    trigger: "payment_failed",
    steps: [
      { kind: "delay", data: { amount: 1, unit: "hours" } },
      { kind: "wa_template", data: { variables: "{{contact.name}}, {{trigger.reference}}" } },
    ],
  },
  {
    id: "website-lead",
    name: "Website lead to WhatsApp",
    description: "Your website or another app sends a lead: message them on WhatsApp within seconds.",
    trigger: "inbound_webhook",
    steps: [
      { kind: "wa_template", data: { variables: "{{contact.name}}" } },
      { kind: "add_tag", data: { tag: "website-lead" } },
    ],
  },
  {
    id: "order-confirm",
    name: "Confirm WhatsApp orders",
    description: "A cart arrives from your catalogue: confirm it with a template and tag the buyer.",
    trigger: "wa_order_received",
    steps: [
      { kind: "wa_template", data: { variables: "{{contact.name}}, {{trigger.total}}" } },
      { kind: "add_tag", data: { tag: "customer" } },
    ],
  },
];


export function recipe(id: string): Recipe | undefined {
  return RECIPES.find((entry) => entry.id === id);
}

/** Spacing between steps on the canvas, top to bottom. */
const GAP_Y = 190;

/** Spacing between branches side by side. */
const GAP_X = 290;

/** A recipe laid out as a graph, ready to save. */
export function recipeGraph(source: Recipe): WorkflowGraph {
  const graph = emptyGraph(source.trigger);
  const ids: string[] = [];
  const children = new Map<string, number>();
  let previous = TRIGGER_NODE_ID;

  source.steps.forEach((entry, index) => {
    const def = stepDef(entry.kind);
    const id = `${entry.kind}_${index + 1}`;
    const parent = entry.from !== undefined ? (ids[entry.from] ?? previous) : previous;
    const parentNode = graph.nodes.find((node) => node.id === parent)!;
    // Branches of one step stand side by side under it.
    const sibling = children.get(parent) ?? 0;
    children.set(parent, sibling + 1);
    const branching = source.steps.filter((other) => other.from !== undefined && (ids[other.from] ?? "") === parent).length;
    const offset = entry.from !== undefined && branching > 1 ? (sibling - (branching - 1) / 2) * GAP_X : 0;

    graph.nodes.push({
      id,
      kind: entry.kind,
      position: { x: parentNode.position.x + offset, y: parentNode.position.y + GAP_Y },
      data: { ...(def?.defaults ?? {}), ...(entry.data ?? {}) },
    });
    const outlet = parent === TRIGGER_NODE_ID ? "next" : (entry.via ?? firstOutlet(graph, parent));
    graph.edges.push({ id: `e_${parent}_${outlet}_${id}`, source: parent, target: id, sourceHandle: outlet });
    ids.push(id);
    previous = id;
  });
  return graph;
}

function firstOutlet(graph: WorkflowGraph, nodeId: string): string {
  const node = graph.nodes.find((entry) => entry.id === nodeId);
  const def = node ? stepDef(node.kind) : undefined;
  return def?.outlets?.[0]?.id ?? "next";
}
