import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { decideSend, type GateInput } from "../../src/lib/funnel/send-gate.ts";
import type { OutboundMessage } from "../../src/lib/funnel/messages.ts";

const now = new Date("2026-12-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

const text: OutboundMessage = { kind: "text", body: "hi" };
const template: OutboundMessage = { kind: "template", name: "nc_report_ready", components: [], summary: "t" };

const open: GateInput = { optInAt: hoursAgo(2), optedOut: false, lastInboundAt: hoursAgo(1), freeWindowUntil: null };

describe("send gate", () => {
  it("never sends without a recorded opt-in, template or not", () => {
    const noConsent = { ...open, optInAt: null };
    expect(decideSend(noConsent, text, template, now)).toEqual({ send: false, reason: "no_consent" });
    expect(decideSend(noConsent, template, null, now)).toEqual({ send: false, reason: "no_consent" });
  });

  it("never sends after STOP, template or not", () => {
    const stopped = { ...open, optedOut: true };
    expect(decideSend(stopped, text, template, now)).toEqual({ send: false, reason: "stopped" });
    expect(decideSend(stopped, template, null, now)).toEqual({ send: false, reason: "stopped" });
  });

  it("sends free-form inside the 24 h window", () => {
    expect(decideSend(open, text, template, now)).toEqual({ send: true, message: text });
  });

  it("falls back to the template once the window has closed", () => {
    const closed = { ...open, lastInboundAt: hoursAgo(25) };
    expect(decideSend(closed, text, template, now)).toEqual({ send: true, message: template });
  });

  it("sends nothing when the window is closed and there is no template", () => {
    const closed = { ...open, lastInboundAt: hoursAgo(25) };
    expect(decideSend(closed, text, null, now)).toEqual({ send: false, reason: "no_window" });
  });

  it("a form opt-in with no chat yet can only get a template", () => {
    const formOnly = { ...open, lastInboundAt: null };
    expect(decideSend(formOnly, text, null, now)).toEqual({ send: false, reason: "no_window" });
    expect(decideSend(formOnly, template, null, now)).toEqual({ send: true, message: template });
  });

  it("the CTWA free window alone does not allow free-form after 24 h", () => {
    const ctwa = { ...open, lastInboundAt: hoursAgo(30), freeWindowUntil: new Date(now.getTime() + 3_600_000).toISOString() };
    expect(decideSend(ctwa, text, null, now)).toEqual({ send: false, reason: "no_window" });
  });
});
