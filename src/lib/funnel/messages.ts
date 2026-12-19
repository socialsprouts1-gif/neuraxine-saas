// Builds the concrete WhatsApp payload for each funnel step. Pure (no I/O).

import type { FunnelLeadRow } from "./types.ts";
import type { MetaReplyButton, MetaTemplateComponent } from "@/lib/meta-whatsapp";

export type TemplateComponent = MetaTemplateComponent;

/** Reply buttons, optionally under an image or video header. */
export interface InteractiveButtonsMessage {
  body: string;
  buttons: MetaReplyButton[];
  footer?: string;
  header?: { type: "image" | "video"; link: string };
}
import { BUTTONS, FEATURES, TEMPLATES, type ButtonId } from "./config.ts";
import { copyFor, type Copy, type LeadFacts } from "./copy.ts";
import { closedHoursPerWeek, isAlwaysOpen, usualClosingTime, type PlacesOpeningHours } from "./hours.ts";
import type { MessageKey, PaymentLinkReason } from "./stages.ts";

export type OutboundMessage =
  | { kind: "text"; body: string }
  | { kind: "buttons"; message: InteractiveButtonsMessage }
  | {
      kind: "template";
      name: string;
      components: TemplateComponent[];
      /** Human-readable text for the message log. */
      summary: string;
    };

export type LeadForMessages = Pick<
  FunnelLeadRow,
  "business_name" | "category" | "city" | "rating" | "review_count" | "hours" | "locale"
>;

export function leadFacts(lead: LeadForMessages): LeadFacts {
  const hours = (lead.hours ?? null) as PlacesOpeningHours | null;
  return {
    name: lead.business_name ?? "there",
    category: lead.category,
    city: lead.city,
    rating: lead.rating === null ? null : Number(lead.rating),
    reviewCount: lead.review_count,
    closedHoursPerWeek: hours ? closedHoursPerWeek(hours) : null,
    usualClosingTime: hours ? usualClosingTime(hours) : null,
    alwaysOpen: hours ? isAlwaysOpen(hours) : false,
  };
}

const BUTTON_COPY_KEY: Record<ButtonId, keyof Copy["buttons"]> = {
  [BUTTONS.seeReport]: "seeReport",
  [BUTTONS.notNow]: "notNow",
  [BUTTONS.fixThis]: "fixThis",
  [BUTTONS.tryDemo]: "tryDemo",
  [BUTTONS.showVideo]: "showVideo",
  [BUTTONS.triedIt]: "triedIt",
  [BUTTONS.price]: "price",
  [BUTTONS.startTrial]: "startTrial",
  [BUTTONS.talkToPerson]: "talkToPerson",
  [BUTTONS.iHavePaid]: "iHavePaid",
  [BUTTONS.helpPayment]: "helpPayment",
  [BUTTONS.retryPayment]: "retryPayment",
  [BUTTONS.continue]: "continue",
  [BUTTONS.stop]: "stop",
};

/**
 * Maps an inbound button back to our id. Interactive replies carry our id;
 * template quick replies carry the payload we set, but fall back to the
 * button text if a payload was missing.
 */
export function buttonIdFromReply(idOrPayload: string | null, title: string | null): ButtonId | null {
  const all = Object.keys(BUTTON_COPY_KEY) as ButtonId[];
  if (idOrPayload && (all as string[]).includes(idOrPayload)) return idOrPayload as ButtonId;
  const text = (title ?? idOrPayload ?? "").trim().toLowerCase();
  if (!text) return null;
  const en = copyFor("en").buttons;
  for (const id of all) {
    if (en[BUTTON_COPY_KEY[id]].toLowerCase() === text) return id;
  }
  if (text === "try it") return BUTTONS.tryDemo; // nc_demo_expiring
  if (text === "talk to us") return BUTTONS.talkToPerson; // template quick reply
  return null;
}

/** Meta rejects the whole message past these, so check rather than truncate. */
export const BUTTON_LIMITS = { maxButtons: 3, maxTitle: 20, maxBody: 1024, maxFooter: 60 } as const;

export function assertButtonsValid(message: InteractiveButtonsMessage): void {
  const { maxButtons, maxTitle, maxBody, maxFooter } = BUTTON_LIMITS;
  if (message.buttons.length < 1 || message.buttons.length > maxButtons) {
    throw new Error(`Needs 1-${maxButtons} buttons, got ${message.buttons.length}`);
  }
  for (const b of message.buttons) {
    if (b.title.length > maxTitle) throw new Error(`Button "${b.title}" is over ${maxTitle} characters`);
  }
  if (new Set(message.buttons.map((b) => b.id)).size !== message.buttons.length) {
    throw new Error("Button ids must be unique");
  }
  if (message.body.length > maxBody) throw new Error(`Body is over ${maxBody} characters`);
  if (message.footer && message.footer.length > maxFooter) {
    throw new Error(`Footer is over ${maxFooter} characters`);
  }
}

function buttons(copy: Copy, ids: ButtonId[]) {
  return ids.map((id) => ({ id, title: copy.buttons[BUTTON_COPY_KEY[id]] }));
}

function buttonMessage(
  copy: Copy,
  body: string,
  ids: ButtonId[],
  header?: InteractiveButtonsMessage["header"]
): OutboundMessage {
  return {
    kind: "buttons",
    message: { body, buttons: buttons(copy, ids), footer: copy.footer, ...(header ? { header } : {}) },
  };
}

export interface MessageContext {
  reportImageUrl?: string | null;
  demoLink?: string | null;
  videoUrl?: string | null;
  repName?: string | null;
  /** Where a paid lead creates their login (M7). */
  claimUrl?: string | null;
}

/** M3's buttons depend on which Phase 3 features are live. */
export function pitchButtons(
  features: { demoBot: boolean; demoVideo: boolean } = FEATURES
): ButtonId[] {
  const ids: ButtonId[] = [];
  if (features.demoBot) ids.push(BUTTONS.tryDemo);
  if (features.demoVideo) ids.push(BUTTONS.showVideo);
  if (ids.length < 2) ids.push(BUTTONS.price);
  if (ids.length < 2) ids.push(BUTTONS.talkToPerson);
  return ids;
}

/** Free-form (in-window) version of a step. */
export function buildMessage(
  key: MessageKey,
  lead: LeadForMessages,
  ctx: MessageContext = {}
): OutboundMessage {
  const copy = copyFor(lead.locale);
  const f = leadFacts(lead);

  switch (key) {
    case "M1":
      return buttonMessage(copy, copy.reportReady(f), [BUTTONS.seeReport, BUTTONS.notNow]);
    case "M2":
      return buttonMessage(
        copy,
        copy.reportCaption(f),
        [BUTTONS.fixThis],
        ctx.reportImageUrl ? { type: "image", link: ctx.reportImageUrl } : undefined
      );
    case "M3":
      return buttonMessage(copy, copy.pitch(f, FEATURES.demoBot), pitchButtons());
    case "M4A":
      if (!ctx.demoLink) throw new Error("M4A needs a demo link");
      return buttonMessage(copy, copy.tryDemo(ctx.demoLink), [BUTTONS.triedIt, BUTTONS.price]);
    case "M4B":
      if (!ctx.videoUrl) throw new Error("M4B needs a video url");
      return buttonMessage(
        copy,
        copy.pitch(f, FEATURES.demoBot),
        [BUTTONS.tryDemo, BUTTONS.price],
        { type: "video", link: ctx.videoUrl }
      );
    case "M5":
      return buttonMessage(copy, copy.price(), [BUTTONS.startTrial, BUTTONS.talkToPerson]);
    case "M7":
      if (!ctx.claimUrl) throw new Error("M7 needs a claim url");
      return { kind: "text", body: copy.welcome(ctx.claimUrl) };
    case "H":
      return { kind: "text", body: copy.handoff(ctx.repName ?? null) };
    case "NOT_NOW":
      return buttonMessage(copy, copy.notNow(), [BUTTONS.seeReport]);
    case "ONBOARDING_THANKS":
      return { kind: "text", body: copy.onboardingThanks() };
  }
}

export function buildAskBusiness(lead: LeadForMessages, notFound: boolean): OutboundMessage {
  const copy = copyFor(lead.locale);
  return { kind: "text", body: notFound ? copy.businessNotFound() : copy.askBusiness() };
}

/** M6 / M8 / "not received yet": the payment link with the right buttons. */
export function buildPaymentLinkMessage(
  lead: LeadForMessages,
  url: string,
  reason: PaymentLinkReason
): OutboundMessage {
  const copy = copyFor(lead.locale);
  switch (reason) {
    case "failed":
      return buttonMessage(copy, copy.paymentFailed(url), [
        BUTTONS.retryPayment,
        BUTTONS.talkToPerson,
      ]);
    case "not_yet":
      return buttonMessage(copy, copy.paymentNotYet(url), [BUTTONS.iHavePaid, BUTTONS.helpPayment]);
    case "start":
    case "retry":
      return buttonMessage(copy, copy.paymentLink(url), [
        BUTTONS.iHavePaid,
        BUTTONS.helpPayment,
      ]);
  }
}

// ─── template (out-of-window) versions ─────────────────────────────────

function quickReplies(startIndex: number, payloads: ButtonId[]): TemplateComponent[] {
  return payloads.map((payload, i) => ({
    type: "button",
    sub_type: "quick_reply",
    index: startIndex + i,
    parameters: [{ type: "payload", payload }],
  }));
}

/** `{category}, {city}` for template variable 2, never empty (Meta rejects empty params). */
export function placeLabel(lead: LeadForMessages): string {
  return [lead.category, lead.city].filter(Boolean).join(", ") || "your business";
}

/** M1 as the approved `nc_report_ready` template (used for form opt-ins). */
export function buildReportReadyTemplate(lead: LeadForMessages): OutboundMessage {
  const name = lead.business_name ?? "your business";
  return {
    kind: "template",
    name: TEMPLATES.reportReady,
    summary: copyFor(lead.locale).reportReady(leadFacts(lead)),
    components: [
      {
        type: "body",
        parameters: [
          { type: "text", text: name },
          { type: "text", text: placeLabel(lead) },
        ],
      },
      // Order must match the template: See report, Not now, Talk to us, STOP.
      ...quickReplies(0, [BUTTONS.seeReport, BUTTONS.notNow, BUTTONS.talkToPerson, BUTTONS.stop]),
    ],
  };
}

/** M8 as the approved `nc_payment_retry` template. `payToken` fills the URL button suffix. */
export function buildPaymentRetryTemplate(lead: LeadForMessages, payToken: string): OutboundMessage {
  const name = lead.business_name ?? "your business";
  return {
    kind: "template",
    name: TEMPLATES.paymentRetry,
    summary: `[template ${TEMPLATES.paymentRetry}] payment retry for ${name}`,
    components: [
      { type: "body", parameters: [{ type: "text", text: name }] },
      { type: "button", sub_type: "url", index: 0, parameters: [{ type: "text", text: payToken }] },
      // Order must match the template: [Pay now URL], Talk to us, STOP.
      ...quickReplies(1, [BUTTONS.talkToPerson, BUTTONS.stop]),
    ],
  };
}

/** Plain text of any outbound message, for the inbox log. */
export function messageSummary(m: OutboundMessage): string {
  if (m.kind === "text") return m.body;
  if (m.kind === "template") return m.summary;
  const titles = m.message.buttons.map((b) => `[${b.title}]`).join(" ");
  return `${m.message.body}\n${titles}`;
}
