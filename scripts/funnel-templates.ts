// Submits the funnel's WhatsApp templates to Meta for review.
//
//   npm run funnel:templates               # dry run: prints the payloads
//   npm run funnel:templates -- --submit   # sends them to Meta
//
// Needs FUNNEL_WABA_ID, META_ACCESS_TOKEN and NEXT_PUBLIC_APP_URL (read from
// .env.local if present). Node 22.18+ runs this TypeScript file directly.
// Meta rules baked in: a variable can't start or end the body; quick replies
// are grouped together; every template carries "Talk to us" and STOP.

import { existsSync } from "node:fs";
import { formatRupees, PRICING, TEMPLATE_LANGUAGE, TEMPLATES } from "../src/lib/funnel/config.ts";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const GRAPH = "https://graph.facebook.com/v21.0";
const site = (process.env.NEXT_PUBLIC_APP_URL ?? "https://neurachat.in").replace(/\/+$/, "");
const payUrl = `${site}/api/funnel/pay/{{1}}`;
const payExample = `${site}/api/funnel/pay/3f6c2a1e-1111-4d2b-9c1e-6b5a7d8e9f00`;

const quick = (text: string) => ({ type: "QUICK_REPLY", text });
const TALK = quick("Talk to us");
const STOP = quick("STOP");

const body = (text: string, example: string[]) => ({
  type: "BODY",
  text,
  example: { body_text: [example] },
});

export const TEMPLATE_DEFINITIONS = [
  {
    name: TEMPLATES.reportReady,
    category: "MARKETING",
    components: [
      body(
        "Hi! The WhatsApp Missed-Enquiry Report for {{1}} ({{2}}) is ready. It shows how many hours a week customers can't get a reply from you on WhatsApp.",
        ["Glow Salon", "Hair salon, Pune"]
      ),
      { type: "BUTTONS", buttons: [quick("See report"), quick("Not now"), TALK, STOP] },
    ],
  },
  {
    name: TEMPLATES.nudgeSoft,
    category: "MARKETING",
    components: [
      body(
        "Hi! You were checking how {{1}} could answer every WhatsApp enquiry automatically. Want to pick up where you left off?",
        ["Glow Salon"]
      ),
      { type: "BUTTONS", buttons: [quick("Continue"), TALK, STOP] },
    ],
  },
  {
    name: TEMPLATES.demoExpiring,
    category: "MARKETING",
    components: [
      body(
        "The demo bot we built for {{1}} is live for 48 more hours. Message it like a customer would and see how it replies.",
        ["Glow Salon"]
      ),
      { type: "BUTTONS", buttons: [quick("Try it"), TALK, STOP] },
    ],
  },
  {
    name: TEMPLATES.paymentRetry,
    category: "MARKETING",
    components: [
      body(
        "Your NeuraChat payment for {{1}} didn't go through. Tap below to try again with UPI or card.",
        ["Glow Salon"]
      ),
      {
        type: "BUTTONS",
        buttons: [{ type: "URL", text: "Pay now", url: payUrl, example: [payExample] }, TALK, STOP],
      },
    ],
  },
  {
    name: TEMPLATES.trialRenewal,
    category: "MARKETING",
    components: [
      body(
        `Your NeuraChat trial for {{1}} ends in 1 day. Continue at ${formatRupees(PRICING.launchYearlyPaise)}/year to keep every enquiry answered.`,
        ["Glow Salon"]
      ),
      {
        type: "BUTTONS",
        buttons: [{ type: "URL", text: "Continue", url: payUrl, example: [payExample] }, TALK, STOP],
      },
    ],
  },
].map((t) => ({ ...t, language: TEMPLATE_LANGUAGE }));

async function main() {
  const submit = process.argv.includes("--submit");
  if (!submit) {
    console.log(JSON.stringify(TEMPLATE_DEFINITIONS, null, 2));
    console.log(`\nDry run: ${TEMPLATE_DEFINITIONS.length} templates. Re-run with --submit to send to Meta.`);
    return;
  }

  const wabaId = process.env.FUNNEL_WABA_ID;
  const token = process.env.META_ACCESS_TOKEN;
  if (!wabaId || !token) throw new Error("FUNNEL_WABA_ID and META_ACCESS_TOKEN must be set");

  for (const template of TEMPLATE_DEFINITIONS) {
    const res = await fetch(`${GRAPH}/${wabaId}/message_templates`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(template),
    });
    const json = await res.json();
    if (res.ok) {
      console.log(`✓ ${template.name}: ${json.status} (id ${json.id}, category ${json.category})`);
    } else {
      const err = json?.error;
      console.error(`✗ ${template.name}: ${err?.error_user_msg ?? err?.message ?? res.status}`);
    }
  }
}

if (process.argv[1]?.endsWith("funnel-templates.ts")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
