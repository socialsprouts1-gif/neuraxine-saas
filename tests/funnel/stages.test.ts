import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { BUTTONS } from "../../src/lib/funnel/config.ts";
import { transition, type FunnelAction, type StateLead } from "../../src/lib/funnel/stages.ts";
import type { FunnelStage } from "../../src/lib/funnel/types.ts";

const lead = (stage: FunnelStage, stopped = false): StateLead => ({ stage, stopped });
const sends = (actions: FunnelAction[]) =>
  actions.flatMap((a) => (a.type === "send" ? [a.message] : []));
const types = (actions: FunnelAction[]) => actions.map((a) => a.type);

describe("happy path: opt-in → paid", () => {
  it("walks every step with the right message and stage", () => {
    const steps: Array<[FunnelStage, Parameters<typeof transition>[1], FunnelStage | null, string[]]> = [
      ["new", { type: "business_resolved" }, "report_sent", ["M1"]],
      ["report_sent", { type: "button", id: BUTTONS.seeReport }, "report_seen", ["M2"]],
      ["report_seen", { type: "button", id: BUTTONS.fixThis }, "pitched", ["M3"]],
      ["pitched", { type: "button", id: BUTTONS.price }, "priced", ["M5"]],
      ["priced", { type: "button", id: BUTTONS.startTrial }, "link_sent", []],
      ["link_sent", { type: "payment_captured" }, "paid", ["M7"]],
    ];
    for (const [stage, event, nextStage, messages] of steps) {
      const t = transition(lead(stage), event);
      expect(t.stage, `${stage} + ${JSON.stringify(event)}`).toBe(nextStage);
      expect(sends(t.actions)).toEqual(messages);
    }
  });

  it("M1 is sent before the report render starts", () => {
    expect(types(transition(lead("new"), { type: "business_resolved" }).actions)).toEqual([
      "send",
      "generate_report",
    ]);
  });

  it("Start trial sends the ₹100 link", () => {
    const t = transition(lead("priced"), { type: "button", id: BUTTONS.startTrial });
    expect(t.stage).toBe("link_sent");
    expect(t.actions).toContainEqual({ type: "send_payment_link", reason: "start" });
  });

  it("payment sends the login link (M7) and alerts sales", () => {
    const t = transition(lead("link_sent"), { type: "payment_captured" });
    expect(types(t.actions)).toEqual(["cancel_followups", "send", "alert_sales"]);
    expect(sends(t.actions)).toEqual(["M7"]);
  });
});

describe("payments", () => {
  it("ignores a duplicate payment_captured once paid", () => {
    expect(transition(lead("paid"), { type: "payment_captured" })).toEqual({ stage: null, actions: [] });
    expect(transition(lead("onboarding"), { type: "payment_captured" }).actions).toEqual([]);
  });

  it("failed payment sends a fresh link (M8)", () => {
    const t = transition(lead("link_sent"), { type: "payment_failed" });
    expect(t.stage).toBe("payment_failed");
    expect(t.actions).toEqual([{ type: "send_payment_link", reason: "failed" }]);
  });

  it("'I have paid' asks Razorpay, never trusts the tap", () => {
    const t = transition(lead("link_sent"), { type: "button", id: BUTTONS.iHavePaid });
    expect(t.stage).toBeNull();
    expect(types(t.actions)).toEqual(["cancel_followups", "check_payment"]);
  });

  it("not received → re-sends the open link", () => {
    const t = transition(lead("link_sent"), { type: "payment_not_received" });
    expect(t.actions).toEqual([{ type: "send_payment_link", reason: "not_yet" }]);
  });

  it("'Try again' after a failure sends a fresh link", () => {
    const t = transition(lead("payment_failed"), { type: "button", id: BUTTONS.retryPayment });
    expect(t.stage).toBe("link_sent");
    expect(t.actions).toContainEqual({ type: "send_payment_link", reason: "retry" });
  });
});

describe("STOP", () => {
  it("stops and cancels follow-ups; the inbox sends the one confirmation", () => {
    const t = transition(lead("pitched"), { type: "stop" });
    expect(t.stage).toBe("stopped");
    expect(types(t.actions)).toEqual(["cancel_followups", "mark_stopped"]);
    expect(sends(t.actions)).toEqual([]);
  });

  it("a second STOP does nothing", () => {
    expect(transition(lead("stopped", true), { type: "stop" })).toEqual({ stage: null, actions: [] });
  });

  it("START after STOP hands the chat to a person, never resumes the pitch", () => {
    const t = transition(lead("stopped", false), { type: "start" });
    expect(t.stage).toBe("human");
    expect(sends(t.actions)).toEqual([]);
    expect(t.actions).toEqual([{ type: "alert_sales", reason: "restarted" }]);
  });

  it("START from a lead who never stopped does nothing", () => {
    expect(transition(lead("pitched"), { type: "start" })).toEqual({ stage: null, actions: [] });
  });

  it("a stopped lead gets no messages for any event", () => {
    const stopped = lead("stopped", true);
    for (const event of [
      { type: "text" } as const,
      { type: "button", id: BUTTONS.price } as const,
      { type: "business_resolved" } as const,
      { type: "payment_failed" } as const,
    ]) {
      expect(sends(transition(stopped, event).actions)).toEqual([]);
    }
  });

  it("a stopped lead who pays gets no WhatsApp message; the team is told", () => {
    const t = transition(lead("stopped", true), { type: "payment_captured" });
    expect(sends(t.actions)).toEqual([]);
    expect(types(t.actions)).toEqual(["alert_sales"]);
  });
});

describe("replies and handoff", () => {
  it("any reply cancels pending follow-ups first", () => {
    for (const event of [{ type: "text" } as const, { type: "button", id: BUTTONS.seeReport } as const]) {
      expect(transition(lead("report_sent"), event).actions[0]).toEqual({ type: "cancel_followups" });
    }
  });

  it("free text hands off to a person", () => {
    const t = transition(lead("pitched"), { type: "text" });
    expect(t.stage).toBe("human");
    expect(sends(t.actions)).toEqual(["H"]);
    expect(t.actions).toContainEqual({ type: "alert_sales", reason: "unclassified_text" });
  });

  it("no auto-reply once a person owns the chat", () => {
    expect(sends(transition(lead("human"), { type: "text" }).actions)).toEqual([]);
  });

  it("first reply after paying moves to onboarding", () => {
    const t = transition(lead("paid"), { type: "text" });
    expect(t.stage).toBe("onboarding");
    expect(sends(t.actions)).toEqual(["ONBOARDING_THANKS"]);
  });

  it("sales buttons are ignored after payment", () => {
    expect(sends(transition(lead("paid"), { type: "button", id: BUTTONS.startTrial }).actions)).toEqual([]);
  });
});

describe("business lookup", () => {
  it("asks for the Maps link, then says not found, then hands off", () => {
    expect(transition(lead("new"), { type: "business_unresolved", attempts: 1, hadHint: false }).actions).toEqual([
      { type: "ask_business", notFound: false },
    ]);
    expect(transition(lead("new"), { type: "business_unresolved", attempts: 2, hadHint: true }).actions).toEqual([
      { type: "ask_business", notFound: true },
    ]);
    const t = transition(lead("new"), { type: "business_unresolved", attempts: 3, hadHint: true });
    expect(t.stage).toBe("human");
    expect(sends(t.actions)).toEqual(["H"]);
  });
});

describe("Continue (from a nudge)", () => {
  for (const [stage, message] of [
    ["report_sent", "M1"],
    ["report_seen", "M2"],
    ["pitched", "M3"],
    ["priced", "M5"],
  ] as const) {
    it(`at ${stage} resends ${message}`, () => {
      expect(sends(transition(lead(stage), { type: "button", id: BUTTONS.continue }).actions)).toEqual([message]);
    });
  }
});
