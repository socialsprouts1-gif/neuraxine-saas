import { test } from "node:test";
import assert from "node:assert/strict";
import { healthChecks, inboundCheck, inboundState } from "../src/lib/number-health.ts";

const APP = "999813322854160";

test("our app on the list means messages arrive", () => {
  assert.equal(inboundState([{ appId: APP }], APP), "on");
  assert.equal(inboundState([{ appId: "123" }, { appId: APP, overrideCallback: null }], APP), "on");
});

test("our app missing from the list means no replies ever arrive", () => {
  assert.equal(inboundState([], APP), "off");
  assert.equal(inboundState([{ appId: "123" }], APP), "off");
});

test("an override to another address sends messages elsewhere", () => {
  assert.equal(
    inboundState([{ appId: APP, overrideCallback: "https://other.example.com/hook" }], APP, "https://www.neurachat.in"),
    "elsewhere"
  );
});

test("an override to our own address still counts as on", () => {
  assert.equal(
    inboundState(
      [{ appId: APP, overrideCallback: "https://neurachat.in/api/webhooks/whatsapp" }],
      APP,
      "https://www.neurachat.in"
    ),
    "on"
  );
});

test("no list or no app id cannot be judged", () => {
  assert.equal(inboundState(null, APP), "unknown");
  assert.equal(inboundState([{ appId: APP }], null), "unknown");
  assert.equal(inboundState([{ appId: APP }], "  "), "unknown");
});

test("the check line reads plainly for each state", () => {
  assert.equal(inboundCheck("on").tone, "ok");
  assert.match(inboundCheck("on", true).detail, /switched back on/i);
  assert.equal(inboundCheck("off").tone, "bad");
  assert.equal(inboundCheck("elsewhere").tone, "bad");
  assert.equal(inboundCheck("unknown").tone, "unknown");
});

test("health checks show incoming messages right after the account line, only when asked", () => {
  const base = { wabaId: "1", phoneNumberId: "2", numberOnWaba: true, wabaNumbers: [] };
  const without = healthChecks(base);
  assert.ok(!without.some((check) => check.label === "Incoming messages"));
  const withIt = healthChecks({ ...base, inbound: "off" });
  assert.equal(withIt[1].label, "Incoming messages");
  assert.equal(withIt[1].tone, "bad");
});
