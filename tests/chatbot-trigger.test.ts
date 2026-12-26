import test from "node:test";
import assert from "node:assert/strict";
import { fuzzyMatches, triggerMatches } from "../src/lib/flow-engine.ts";
import type { FlowNode } from "../src/types/flow.ts";

const trigger = (keywords: string[], fuzzy = false, sensitivity = 80): FlowNode => ({
  id: "t",
  kind: "on_message",
  position: { x: 0, y: 0 },
  data: { keywords, fuzzy, sensitivity },
});

test("a keyword matches as a whole word, never inside another word", () => {
  for (const fuzzy of [false, true]) {
    const hi = trigger(["hi"], fuzzy, 80);
    assert.ok(triggerMatches(hi, "Hi"), `fuzzy=${fuzzy}`);
    assert.ok(triggerMatches(hi, "hi there"), `fuzzy=${fuzzy}`);
    for (const message of ["this is great", "which one?", "nothing", "I think so", "chicken"]) {
      assert.equal(triggerMatches(hi, message), false, `"${message}" fuzzy=${fuzzy}`);
    }
  }
});

test("typo-friendly matching forgives a typo in a longer word", () => {
  const bot = trigger(["admission", "coaching"], true, 65);
  assert.ok(triggerMatches(bot, "admision details"));
  assert.ok(triggerMatches(bot, "coching classes"));
  assert.ok(!triggerMatches(bot, "admin panel"));
});

test("without typo-friendly matching, a typo does not match", () => {
  assert.equal(triggerMatches(trigger(["admission"], false), "admision"), false);
});

test("short words need to be exact even when typos are forgiven", () => {
  const bot = trigger(["batch", "fees", "demo"], true, 65);
  assert.ok(triggerMatches(bot, "fees?"));
  for (const message of ["watch this", "match today", "feed", "memo"]) {
    assert.equal(triggerMatches(bot, message), false, message);
  }
});

test("a two-word keyword matches as a phrase", () => {
  const bot = trigger(["police bharti"], true, 65);
  assert.ok(triggerMatches(bot, "police bharti batch kab hai"));
  assert.equal(triggerMatches(bot, "police station"), false);
});

test("no keywords means any message", () => {
  assert.ok(triggerMatches(trigger([]), "anything at all"));
});

test("fuzzyMatches at full strictness is whole-word", () => {
  assert.equal(fuzzyMatches("this is it", "hi", 100), false);
  assert.equal(fuzzyMatches("hi there", "hi", 100), true);
});

test("a bot whose keywords match goes ahead of a bot that takes every message", async () => {
  const { keywordBotsFirst, isCatchAllFlow } = await import("../src/lib/flow-engine.ts");
  const bot = (name: string, keywords: string[]) => ({
    name,
    nodes: [trigger(keywords)],
    edges: [],
    entry_node_id: "t",
  });
  const anything = bot("anything", []);
  const coaching = bot("coaching", ["hi", "admission"]);
  const salon = bot("salon", ["salon"]);

  assert.equal(isCatchAllFlow(anything), true);
  assert.equal(isCatchAllFlow(coaching), false);
  assert.deepEqual(
    keywordBotsFirst([anything, coaching, salon]).map((b) => b.name),
    ["coaching", "salon", "anything"]
  );
  // Nothing else is reordered.
  assert.deepEqual(keywordBotsFirst([salon, coaching]).map((b) => b.name), ["salon", "coaching"]);
});
