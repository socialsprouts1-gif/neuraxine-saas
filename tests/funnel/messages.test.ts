import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { BUTTONS, FEATURES, PRICING, formatRupees } from "../../src/lib/funnel/config.ts";
import {
  assertButtonsValid,
  buildMessage,
  buildPaymentLinkMessage,
  buildPaymentRetryTemplate,
  buildReportReadyTemplate,
  buttonIdFromReply,
  pitchButtons,
  type LeadForMessages,
  type OutboundMessage,
} from "../../src/lib/funnel/messages.ts";
import type { MessageKey } from "../../src/lib/funnel/stages.ts";

const full: LeadForMessages = {
  business_name: "Glow Salon",
  category: "Hair salon",
  city: "Pune",
  rating: 4.6,
  review_count: 1234,
  hours: { periods: [1, 2, 3, 4, 5, 6].map((d) => ({ open: { day: d, hour: 10, minute: 0 }, close: { day: d, hour: 21, minute: 0 } })) },
  locale: "en",
};
const bare: LeadForMessages = { business_name: "Glow Salon", category: null, city: null, rating: null, review_count: null, hours: null, locale: "en" };

const text = (m: OutboundMessage) =>
  m.kind === "text" ? m.body : m.kind === "buttons" ? m.message.body : m.summary;

describe("every in-window step fits WhatsApp limits", () => {
  const keys: MessageKey[] = ["M1", "M2", "M3", "M5", "M7", "H", "NOT_NOW", "ONBOARDING_THANKS"];
  for (const key of keys) {
    it(key, () => {
      for (const lead of [full, bare]) {
        const m = buildMessage(key, lead, { claimUrl: "https://neurachat.in/auth/register?claim=x" });
        if (m.kind === "buttons") expect(() => assertButtonsValid(m.message)).not.toThrow();
      }
    });
  }

  it("M7 carries the login link", () => {
    const m = buildMessage("M7", full, { claimUrl: "https://neurachat.in/auth/register?claim=abc" });
    expect(text(m)).toContain("https://neurachat.in/auth/register?claim=abc");
    expect(() => buildMessage("M7", full)).toThrow();
  });

  it("payment link messages", () => {
    for (const reason of ["start", "retry", "failed", "not_yet"] as const) {
      const m = buildPaymentLinkMessage(full, "https://neurachat.in/api/funnel/pay/x", reason);
      if (m.kind === "buttons") assertButtonsValid(m.message);
      expect(text(m)).toContain("https://neurachat.in/api/funnel/pay/x");
    }
  });
});

describe("no invented numbers", () => {
  it("M2 uses only Places data and hours arithmetic", () => {
    const body = text(buildMessage("M2", full, { reportImageUrl: "https://x/r.png" }));
    expect(body).toContain("4.6★ from 1,234 Google reviews");
    expect(body).toContain("102 hours a week"); // 168 − 6 × 11
    expect(body).toContain("9:00 pm");
    const digits = body.match(/\d[\d,.:]*\d|\d/g) ?? [];
    expect(digits.sort()).toEqual(["1,234", "102", "4.6", "9:00"].sort());
  });

  it("M2 with no Google data states no figures at all", () => {
    expect(text(buildMessage("M2", bare))).not.toMatch(/\d/);
  });

  it("M5 prices come from config", () => {
    const body = text(buildMessage("M5", full));
    expect(body).toContain(formatRupees(PRICING.trialPaise));
    expect(body).toContain(formatRupees(PRICING.launchYearlyPaise));
    expect(body).toContain(formatRupees(PRICING.regularYearlyPaise));
    expect(body).toBe(
      "Try NeuraChat for 7 days at just ₹100. Then ₹5,000/year instead of ₹10,000 for 1 number. Setup included."
    );
  });
});

describe("buttons", () => {
  it("M3 hides demo/video buttons until Phase 3 features are on", () => {
    expect(pitchButtons({ demoBot: false, demoVideo: false })).toEqual([BUTTONS.price, BUTTONS.talkToPerson]);
    expect(pitchButtons({ demoBot: true, demoVideo: true })).toEqual([BUTTONS.tryDemo, BUTTONS.showVideo]);
    expect(pitchButtons(FEATURES)).toHaveLength(2);
  });

  it("maps replies back by id, payload or title", () => {
    expect(buttonIdFromReply(BUTTONS.seeReport, "See report")).toBe(BUTTONS.seeReport);
    expect(buttonIdFromReply(null, "What does it cost?")).toBe(BUTTONS.price);
    expect(buttonIdFromReply("Talk to us", "Talk to us")).toBe(BUTTONS.talkToPerson);
    expect(buttonIdFromReply("random", "random")).toBeNull();
  });
});

describe("templates", () => {
  it("nc_report_ready never sends an empty variable", () => {
    const t = buildReportReadyTemplate(bare);
    if (t.kind !== "template") throw new Error("expected template");
    const params = t.components.find((c) => c.type === "body")!.parameters;
    for (const p of params ?? []) if (p.type === "text") expect(String(p.text).trim()).not.toBe("");
  });

  it("the trial link promises no mandate and no later charge", () => {
    const body = text(buildPaymentLinkMessage(full, "https://x", "start"));
    expect(body).toContain("No AutoPay");
    expect(body).not.toMatch(/mandate|charged only after/i);
  });

  it("nc_payment_retry fills the URL suffix and STOP payload", () => {
    const t = buildPaymentRetryTemplate(full, "pay-id-123");
    if (t.kind !== "template") throw new Error("expected template");
    expect(t.components).toContainEqual({
      type: "button",
      sub_type: "url",
      index: 0,
      parameters: [{ type: "text", text: "pay-id-123" }],
    });
    expect(JSON.stringify(t.components)).toContain(BUTTONS.stop);
  });
});
