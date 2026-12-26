// The funnel state machine. Pure: (lead, event) → (next stage, actions).
// No I/O here, so every path is unit-tested; engine.ts carries out the actions.

import type { FunnelStage } from "./types.ts";
import { BUTTONS, TIMINGS, type ButtonId } from "./config.ts";

export type MessageKey =
  | "M1" // report ready
  | "M2" // report image + caption
  | "M3" // pitch
  | "M4A" // try demo bot
  | "M4B" // demo video
  | "M5" // price
  | "M7" // welcome after payment
  | "H" // handoff to a person
  | "NOT_NOW"
  | "ONBOARDING_THANKS";

export type SalesAlertReason =
  | "asked_for_person"
  | "payment_help"
  | "unclassified_text"
  | "business_not_found"
  | "paid"
  | "onboarding_reply"
  /** Opted back in with START after a STOP. */
  | "restarted";

export type FunnelEvent =
  /** Opt-in done and Google Places resolved the business. */
  | { type: "business_resolved" }
  /** We still don't know the business. `attempts` = lookups tried so far, incl. this one. */
  | { type: "business_unresolved"; attempts: number; hadHint: boolean }
  | { type: "button"; id: ButtonId }
  /** Free text that isn't STOP and isn't a business lookup. */
  | { type: "text" }
  /** STOP (any wording the inbox recognises). The inbox sends the confirmation. */
  | { type: "stop" }
  /** START after a STOP: the inbox has already cleared the opt-out. */
  | { type: "start" }
  | { type: "payment_captured" }
  | { type: "payment_failed" }
  /** "I have paid" was tapped and Razorpay says it isn't paid yet. */
  | { type: "payment_not_received" };

export type PaymentLinkReason = "start" | "retry" | "failed" | "not_yet";

export type FunnelAction =
  | { type: "cancel_followups" }
  | { type: "mark_stopped" }
  | { type: "send"; message: MessageKey }
  | { type: "ask_business"; notFound: boolean }
  | { type: "generate_report" }
  | { type: "send_payment_link"; reason: PaymentLinkReason }
  | { type: "check_payment" }
  | { type: "alert_sales"; reason: SalesAlertReason };

export interface StateLead {
  stage: FunnelStage;
  stopped: boolean;
}

export interface Transition {
  /** New stage, or null to leave it unchanged. */
  stage: FunnelStage | null;
  actions: FunnelAction[];
}

const NOTHING: Transition = { stage: null, actions: [] };

const AFTER_SALE: ReadonlySet<FunnelStage> = new Set(["paid", "onboarding"]);

export function transition(lead: StateLead, event: FunnelEvent): Transition {
  // ── STOP always wins. The inbox's opt-out handler has already recorded
  // it on the contact and confirmed it once; the funnel only stands down.
  if (event.type === "stop") {
    if (lead.stage === "stopped") return NOTHING;
    return {
      stage: "stopped",
      actions: [{ type: "cancel_followups" }, { type: "mark_stopped" }],
    };
  }

  // ── START: a person picks the chat back up rather than the bot resuming
  // a pitch the lead walked away from.
  if (event.type === "start") {
    if (lead.stage !== "stopped") return NOTHING;
    return { stage: "human", actions: [{ type: "alert_sales", reason: "restarted" }] };
  }

  // ── Stopped leads get no messages. A payment still reaches the team;
  // the payer gets their login link on Razorpay's return page instead.
  if (lead.stopped) {
    if (event.type === "payment_captured") {
      return { stage: null, actions: [{ type: "alert_sales", reason: "paid" }] };
    }
    return NOTHING;
  }

  switch (event.type) {
    case "business_resolved":
      return {
        stage: "report_sent",
        // Reply first (fast, opens the CTWA free window), then render the report before they tap.
        actions: [{ type: "send", message: "M1" }, { type: "generate_report" }],
      };

    case "business_unresolved":
      if (event.attempts > TIMINGS.maxBusinessLookupAttempts) {
        return handoff("business_not_found");
      }
      return { stage: null, actions: [{ type: "ask_business", notFound: event.hadHint }] };

    case "payment_captured":
      if (AFTER_SALE.has(lead.stage)) return NOTHING; // duplicate webhook / button
      return {
        stage: "paid",
        actions: [
          { type: "cancel_followups" },
          { type: "send", message: "M7" },
          { type: "alert_sales", reason: "paid" },
        ],
      };

    case "payment_failed":
      if (AFTER_SALE.has(lead.stage)) return NOTHING;
      return {
        stage: "payment_failed",
        actions: [{ type: "send_payment_link", reason: "failed" }],
      };

    case "payment_not_received":
      return {
        stage: null,
        actions: [{ type: "send_payment_link", reason: "not_yet" }],
      };

    case "text":
      return withInbound(onText(lead));

    case "button":
      return withInbound(onButton(lead, event.id));
  }
}

/** Any reply from the lead cancels pending follow-ups. */
function withInbound(t: Transition): Transition {
  return { stage: t.stage, actions: [{ type: "cancel_followups" }, ...t.actions] };
}

function handoff(reason: SalesAlertReason): Transition {
  return {
    stage: "human",
    actions: [
      { type: "send", message: "H" },
      { type: "alert_sales", reason },
    ],
  };
}

function onText(lead: StateLead): Transition {
  if (lead.stage === "paid") {
    return {
      stage: "onboarding",
      actions: [
        { type: "send", message: "ONBOARDING_THANKS" },
        { type: "alert_sales", reason: "onboarding_reply" },
      ],
    };
  }
  // A person owns the chat now: log it, don't auto-reply.
  if (lead.stage === "human" || lead.stage === "onboarding") return NOTHING;
  // Phase 2 puts the intent classifier in front of this; until then free text goes to a person.
  return handoff("unclassified_text");
}

function onButton(lead: StateLead, id: ButtonId): Transition {
  if (AFTER_SALE.has(lead.stage) && id !== BUTTONS.talkToPerson) return NOTHING;

  switch (id) {
    case BUTTONS.seeReport:
      return send("report_seen", "M2");
    case BUTTONS.notNow:
      return send(null, "NOT_NOW");
    case BUTTONS.fixThis:
      return send("pitched", "M3");
    case BUTTONS.tryDemo:
      return send(null, "M4A");
    case BUTTONS.showVideo:
      return send(null, "M4B");
    case BUTTONS.triedIt:
    case BUTTONS.price:
      return send("priced", "M5");
    case BUTTONS.startTrial:
      return link("start");
    case BUTTONS.retryPayment:
      return link("retry");
    case BUTTONS.iHavePaid:
      return { stage: null, actions: [{ type: "check_payment" }] };
    case BUTTONS.talkToPerson:
      return handoff("asked_for_person");
    case BUTTONS.helpPayment:
      return handoff("payment_help");
    case BUTTONS.continue:
      return resume(lead.stage);
    case BUTTONS.stop:
      // The engine turns the STOP button into a `stop` event before it gets here.
      return NOTHING;
  }
}

function send(stage: FunnelStage | null, message: MessageKey): Transition {
  return { stage, actions: [{ type: "send", message }] };
}

function link(reason: PaymentLinkReason): Transition {
  return { stage: "link_sent", actions: [{ type: "send_payment_link", reason }] };
}

/** "Continue" (from a nudge) re-sends the step the lead stopped at. */
function resume(stage: FunnelStage): Transition {
  switch (stage) {
    case "new":
    case "report_sent":
      return send(null, "M1");
    case "report_seen":
      return send(null, "M2");
    case "pitched":
      return send(null, "M3");
    case "demo_tried":
    case "priced":
      return send(null, "M5");
    case "link_sent":
    case "payment_failed":
      return { stage: null, actions: [{ type: "send_payment_link", reason: "not_yet" }] };
    default:
      return NOTHING;
  }
}
