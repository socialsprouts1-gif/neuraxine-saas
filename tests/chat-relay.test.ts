import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ANSWERS_SHOWN,
  CHAT_LIMIT,
  chatPayload,
  chatStyleFor,
  eventSentence,
  money,
} from "../src/lib/chat-relay.ts";

test("recognises the three chat destinations from their own URL", () => {
  assert.equal(chatStyleFor("https://hooks.slack.com/services/T000/B000/xxx"), "slack");
  assert.equal(
    chatStyleFor("https://discord.com/api/webhooks/123/abc"),
    "discord"
  );
  assert.equal(
    chatStyleFor("https://canary.discordapp.com/api/webhooks/123/abc"),
    "discord"
  );
  assert.equal(
    chatStyleFor("https://chat.googleapis.com/v1/spaces/AAA/messages?key=k&token=t"),
    "google_chat"
  );
});

test("leaves every other destination alone", () => {
  // These take the signed JSON delivery. Reshaping it would break them.
  for (const url of [
    "https://hooks.zapier.com/hooks/catch/1/2/",
    "https://hook.eu2.make.com/abc",
    "https://n8n.example.com/webhook/abc",
    "https://script.google.com/macros/s/AAA/exec",
    "https://prod-12.westus.logic.azure.com:443/workflows/abc",
    "https://api.example.com/whatsapp",
  ]) {
    assert.equal(chatStyleFor(url), null, url);
  }
});

test("a URL that is not a URL is not a chat destination", () => {
  assert.equal(chatStyleFor("not a url"), null);
  assert.equal(chatStyleFor(""), null);
});

test("each destination gets the one envelope it accepts", () => {
  assert.deepEqual(chatPayload("slack", "hello"), { text: "hello" });
  assert.deepEqual(chatPayload("google_chat", "hello"), { text: "hello" });
  // Discord answers 400 to a body with no "content".
  assert.deepEqual(chatPayload("discord", "hello"), { content: "hello" });
});

test("never sends an empty message, which all three reject", () => {
  assert.equal(chatPayload("slack", "   ").text, "New activity on WhatsApp.");
});

test("clips to what the destination accepts", () => {
  const long = "x".repeat(5000);
  const content = chatPayload("discord", long).content as string;
  assert.ok(content.length <= CHAT_LIMIT.discord, `${content.length}`);
  assert.ok(content.endsWith("…"));
});

test("an inbound message reads as a sentence with the text quoted", () => {
  const line = eventSentence("message.received", {
    conversation_id: "c1",
    contact: { id: "x", wa_id: "919876543210", name: "Ravi" },
    message: { wa_message_id: "wamid.1", type: "text", text: "Where is my order?" },
  });
  assert.equal(line, "💬 New message from Ravi (+919876543210):\n> Where is my order?");
});

test("an image with no caption still says who it came from", () => {
  const line = eventSentence("message.received", {
    contact: { wa_id: "919876543210" },
    message: { type: "image", text: null },
  });
  assert.equal(line, "💬 New image message from +919876543210");
});

test("delivery states are spelled out, and failure is marked", () => {
  assert.equal(
    eventSentence("message.status", { recipient_wa_id: "919876543210", status: "delivered" }),
    "✅ Your message to +919876543210 was delivered."
  );
  assert.ok(
    eventSentence("message.status", { recipient_wa_id: "919876543210", status: "failed" }).startsWith(
      "⚠️"
    )
  );
  // An unknown state is reported, not swallowed.
  assert.match(
    eventSentence("message.status", { recipient_wa_id: "919876543210", status: "warped" }),
    /warped/
  );
});

test("an opt-out and an opt-in do not read the same", () => {
  const out = eventSentence("contact.opted_out", { wa_id: "919876543210", opted_out: true });
  const back = eventSentence("contact.opted_out", { wa_id: "919876543210", opted_out: false });
  assert.match(out, /stop receiving/);
  assert.match(back, /opted back in/);
});

test("a form submission lists its answers in words", () => {
  const line = eventSentence("form.submitted", {
    wa_id: "919876543210",
    answers: { full_name: "Ravi", city_name: "Pune", budget: 50000 },
  });
  assert.match(line, /• Full name: Ravi/);
  assert.match(line, /• City name: Pune/);
  assert.match(line, /• Budget: 50000/);
});

test("a long form is cut off rather than flooding the channel", () => {
  const answers: Record<string, string> = {};
  for (let i = 0; i < 20; i += 1) answers[`question_${i}`] = `answer ${i}`;
  const lines = eventSentence("form.submitted", { wa_id: "91", answers }).split("\n");
  // One heading line plus the capped answers.
  assert.equal(lines.length, ANSWERS_SHOWN + 1);
});

test("money is shown only when the currency is known", () => {
  assert.equal(money(125000, "INR"), "₹1,250.00");
  assert.equal(money(125000, "USD"), "$1,250.00");
  assert.equal(money(125000, "AED"), "1,250.00 AED");
  // A bare number would be read as rupees by an Indian team and as dollars
  // by anyone else, so it is left out entirely.
  assert.equal(money(125000, undefined), null);
  assert.equal(money(125000, ""), null);
  assert.equal(money(undefined, "INR"), null);
});

test("an order with no currency names the order, not an amount", () => {
  const line = eventSentence("order.created", {
    reference: "NC-1042",
    total_cents: 125000,
    items: 3,
  });
  assert.equal(line, "🛒 New order NC-1042 · 3 items");
  assert.ok(!line.includes("1,250"));
});

test("a payment says what was received", () => {
  assert.equal(
    eventSentence("order.paid", {
      reference: "NC-1042",
      total_cents: 125000,
      currency: "INR",
      provider: "razorpay",
    }),
    "💰 Payment received for order NC-1042 — ₹1,250.00"
  );
});

test("a payload of the wrong shape still produces a sentence", () => {
  // The dispatcher passes whatever it was given. A chat line is never
  // worth throwing over.
  for (const data of [null, undefined, "nonsense", 42, [], {}]) {
    for (const event of [
      "message.received",
      "message.status",
      "contact.created",
      "contact.opted_out",
      "form.submitted",
      "order.created",
      "order.paid",
      "order.status",
    ] as const) {
      const line = eventSentence(event, data);
      assert.equal(typeof line, "string");
      assert.ok(line.length > 0);
    }
  }
});
