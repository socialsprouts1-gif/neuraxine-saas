// All funnel wording, English. To add Hindi/Hinglish, copy this file to
// copy.hi.ts, translate the strings, and register it in copy.ts.
//
// Rule: every number shown to a lead comes from the facts passed in (Google
// Places data, our pricing config, or arithmetic on the business's own
// opening hours). Never type a figure into this file.
// Button titles: max 20 characters (WhatsApp limit, checked at send time).

import { formatRupees, PRICING } from "./config.ts";

/** Facts about the lead's business. Anything unknown is null and the copy leaves it out. */
export interface LeadFacts {
  name: string;
  category: string | null;
  city: string | null;
  rating: number | null;
  reviewCount: number | null;
  closedHoursPerWeek: number | null;
  usualClosingTime: string | null;
  alwaysOpen: boolean;
}

const trial = formatRupees(PRICING.trialPaise);
const launch = formatRupees(PRICING.launchYearlyPaise);
const regular = formatRupees(PRICING.regularYearlyPaise);

function place(f: LeadFacts): string {
  const parts = [f.category, f.city].filter(Boolean);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

function ratingLine(f: LeadFacts): string | null {
  if (f.rating === null || f.reviewCount === null) return null;
  return `${f.rating.toFixed(1)}★ from ${f.reviewCount.toLocaleString("en-IN")} Google reviews.`;
}

export const copyEn = {
  buttons: {
    seeReport: "See report",
    notNow: "Not now",
    fixThis: "What can fix this?",
    tryDemo: "Try my demo bot",
    showVideo: "Show me a video",
    triedIt: "I tried it",
    price: "What does it cost?",
    startTrial: "Start trial",
    talkToPerson: "Talk to a person",
    iHavePaid: "I have paid",
    helpPayment: "Help with payment",
    retryPayment: "Retry",
    continue: "Continue",
    stop: "STOP",
  },

  /** M1 */
  reportReady: (f: LeadFacts) =>
    `Hi ${f.name}, your WhatsApp Missed-Enquiry Report${place(f)} is ready. ` +
    `It shows how many hours a week customers can't get a reply from you on WhatsApp.`,

  /** M2 caption under the report image. */
  reportCaption: (f: LeadFacts) => {
    const lines: string[] = [];
    const rating = ratingLine(f);
    if (rating) lines.push(rating);
    if (f.alwaysOpen) {
      lines.push("Google lists you as open 24 hours. Can someone reply on WhatsApp at 3 am too?");
    } else if (f.closedHoursPerWeek !== null) {
      const close = f.usualClosingTime ? ` You usually close at ${f.usualClosingTime}.` : "";
      lines.push(
        `Your listed hours leave ${f.closedHoursPerWeek} hours a week closed.${close} ` +
          `Any WhatsApp enquiry in that time waits until you're back.`
      );
    } else {
      lines.push(
        "Your opening hours aren't listed on Google, so customers can't tell when you'll reply."
      );
    }
    return lines.join("\n\n");
  },

  /** M3 */
  pitch: (f: LeadFacts, demoReady: boolean) =>
    `NeuraChat replies to every WhatsApp enquiry in seconds, 24x7: prices, timings, bookings.` +
    (demoReady ? ` I've already built a demo bot for ${f.name}.` : ""),

  /** M4a */
  tryDemo: (demoLink: string) =>
    `Message this number as if you were a customer:\n${demoLink}`,

  /** M5 */
  price: () =>
    `Try NeuraChat for ${PRICING.trialDays} days at just ${trial}. ` +
    `Then ${launch}/year instead of ${regular} for 1 number. Setup included.`,

  /** M6 */
  paymentLink: (link: string) =>
    `Here's your secure Razorpay link to pay ${trial} for the ${PRICING.trialDays}-day trial. ` +
    `No AutoPay: nothing more is charged, and we'll remind you before the trial ends.

${link}`,

  /** M7 */
  welcome: (claimUrl: string) =>
    `Payment received. Welcome to NeuraChat! Create your login here to start your ${PRICING.trialDays}-day trial:\n${claimUrl}\n\n` +
    `Then send us your price list or menu photo and we'll set your bot up.`,

  /** M8 */
  paymentFailed: (link: string) =>
    `Your payment didn't go through. Try again with UPI or card:\n${link}`,

  paymentNotYet: (link: string) =>
    `We haven't received your payment yet. If you've just paid, give it a minute and tap "I have paid" again. ` +
    `Or pay here:\n${link}`,

  /** H */
  handoff: (repName: string | null) =>
    repName
      ? `Connecting you to ${repName} from our team. They'll reply here shortly.`
      : `Connecting you to our team. Someone will reply here shortly.`,

  askBusiness: () =>
    `To build your report, share your Google Maps link, or your business name and city ` +
    `(for example: "Glow Salon, Pune").`,

  businessNotFound: () =>
    `I couldn't find that on Google Maps. Please send the Google Maps link to your business ` +
    `(open your listing in Google Maps → Share → Copy link).`,

  notNow: () => `No problem. Your report stays ready; tap "See report" whenever you like.`,

  onboardingThanks: () => `Got it, thank you! Our team will set this up and reply here.`,

  /** Footer under button messages that keeps the opt-out visible. */
  footer: "Reply STOP to opt out",
} as const;

export type Copy = typeof copyEn;
