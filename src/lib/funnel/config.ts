// Single source of truth for the NeuraChat sales funnel: pricing, timings,
// template names, button ids and feature flags. Message wording lives in
// copy.en.ts. This file has no imports so scripts can load it directly.

// ─── pricing (paise) ─────────────────────────────────────────────────────

export const PRICING = {
  currency: "INR",
  regularYearlyPaise: 1_000_000, // ₹10,000/year, 1 number (Starter yearly)
  launchYearlyPaise: 500_000, // ₹5,000/year, 1 number: bulk messaging + Instagram automation
  trialPaise: 10_000, // ₹100
  trialDays: 7,
  /** Only shown if a lead asks. */
  otherPlans: [
    { numbers: 2, yearlyPaise: 1_200_000 },
    { numbers: 5, yearlyPaise: 1_400_000 },
  ],
} as const;

/** "₹5,000" style, Indian digit grouping, no paise. */
export function formatRupees(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

// ─── timings ─────────────────────────────────────────────────────────────

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const TIMINGS = {
  /** Meta customer service window: free-form messages allowed this long after the last inbound. */
  serviceWindowMs: 24 * HOUR,
  /** CTWA free entry point window, counted from our first reply. */
  ctwaFreeWindowMs: 72 * HOUR,
  followupF1Ms: 4 * HOUR,
  followupF2Ms: 22 * HOUR,
  followupF3Ms: 3 * DAY,
  demoSessionMs: 72 * HOUR,
  linkOpenedNudgeMs: 2 * HOUR,
  stuckAfterPricedMs: 48 * HOUR,
  /** The ₹100 trial link stops working after this long; a fresh one is sent on request. */
  paymentLinkExpiryMs: 48 * HOUR,
  /** Renewal reminder (₹5,000/year link) goes out this long after the trial starts. */
  trialRenewalReminderMs: 5 * DAY,
  /** Ask for a Maps link / name + city at most this many times before handing off. */
  maxBusinessLookupAttempts: 2,
} as const;

// ─── feature flags ───────────────────────────────────────────────────────
// Demo bot and video arrive in Phase 3. While off, M3 offers price / a person
// instead of buttons that lead nowhere.

export const FEATURES = {
  demoBot: false,
  demoVideo: false,
} as const;

// ─── Meta templates (submitted by scripts/submit-templates.ts) ───────────

export const TEMPLATE_LANGUAGE = "en";

export const TEMPLATES = {
  reportReady: "nc_report_ready",
  nudgeSoft: "nc_nudge_soft",
  demoExpiring: "nc_demo_expiring",
  paymentRetry: "nc_payment_retry",
  trialRenewal: "nc_trial_renewal",
} as const;

// ─── button ids ──────────────────────────────────────────────────────────
// Used as interactive reply ids and as template quick-reply payloads.

export const BUTTONS = {
  seeReport: "nc:see_report",
  notNow: "nc:not_now",
  fixThis: "nc:fix_this",
  tryDemo: "nc:try_demo",
  showVideo: "nc:show_video",
  triedIt: "nc:tried_it",
  price: "nc:price",
  startTrial: "nc:start_trial",
  talkToPerson: "nc:talk_to_person",
  iHavePaid: "nc:i_have_paid",
  helpPayment: "nc:help_payment",
  retryPayment: "nc:retry_payment",
  continue: "nc:continue",
  stop: "nc:stop",
} as const;

export type ButtonId = (typeof BUTTONS)[keyof typeof BUTTONS];

export const ALL_BUTTON_IDS: readonly ButtonId[] = Object.values(BUTTONS);

export function isButtonId(value: string): value is ButtonId {
  return (ALL_BUTTON_IDS as readonly string[]).includes(value);
}

// ─── storage ─────────────────────────────────────────────────────────────

export const ASSET_BUCKET = "funnel-assets";

// ─── brand (report + mock-up images) ─────────────────────────────────────

export const BRAND = {
  graphite: "#111111",
  graphiteRaised: "#1F1F1F",
  lime: "#C6F432",
  light: "#F2F2F0",
  muted: "#7A7A7A",
} as const;

// ─── opt-in ──────────────────────────────────────────────────────────────

/**
 * Exact checkbox wording on the neurachat.in "Get my free report" form.
 * Stored on the lead as proof of consent. Bump the version when you change it.
 */
export const FORM_OPT_IN = {
  version: "form-v1",
  text:
    "Send my free Missed-Enquiry Report and NeuraChat updates to this number on WhatsApp. " +
    "I can reply STOP anytime.",
} as const;
