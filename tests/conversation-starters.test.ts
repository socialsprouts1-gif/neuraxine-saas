import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STARTER_LIMITS,
  SUGGESTED_STARTERS,
  automationBody,
  cleanStarters,
  readAutomation,
  widgetQuestions,
} from "../src/lib/conversation-starters.ts";

test("questions are tidied, blanks and repeats dropped", () => {
  const { starters, problems } = cleanStarters([
    "  What are   your prices? ",
    "",
    "what are your prices?",
    "How do I place an order?",
    42,
  ]);
  assert.deepEqual(starters, ["What are your prices?", "How do I place an order?"]);
  assert.deepEqual(problems, []);
});

test("too long or too many is explained, not silently cut", () => {
  const long = "x".repeat(STARTER_LIMITS.length + 1);
  assert.equal(cleanStarters([long]).problems.length, 1);
  assert.match(cleanStarters([long]).problems[0], /81 characters/);

  const five = ["a", "b", "c", "d", "e"];
  const { starters, problems } = cleanStarters(five);
  assert.equal(starters.length, 5);
  assert.match(problems[0], /at most 4/);
});

test("every suggestion fits WhatsApp's limit", () => {
  for (const suggestion of SUGGESTED_STARTERS) {
    assert.ok(suggestion.length <= STARTER_LIMITS.length, suggestion);
  }
});

test("Meta's answer is read, and anything odd reads as nothing set", () => {
  const read = readAutomation({
    conversational_automation: {
      enable_welcome_message: true,
      prompts: ["Book a table", "", 7],
      commands: [{ command_name: "menu", command_description: "See the menu" }, { bad: true }],
    },
    id: "123",
  });
  assert.deepEqual(read, {
    starters: ["Book a table"],
    commands: [{ command_name: "menu", command_description: "See the menu" }],
    welcome: true,
  });
  assert.deepEqual(readAutomation({ id: "123" }), { starters: [], commands: [], welcome: false });
  assert.deepEqual(readAutomation(null), { starters: [], commands: [], welcome: false });
});

test("saving questions keeps the commands and welcome switch already there", () => {
  const body = automationBody(
    {
      starters: ["old"],
      commands: [{ command_name: "menu", command_description: "See the menu" }],
      welcome: true,
    },
    ["New question?"],
  );
  assert.deepEqual(body, {
    prompts: ["New question?"],
    commands: [{ command_name: "menu", command_description: "See the menu" }],
    enable_welcome_message: true,
  });
});

test("the website button uses the number's questions, or a general set", () => {
  assert.deepEqual(widgetQuestions(["Prices?", "Demo?"], "Acme"), ["Prices?", "Demo?"]);
  const fallback = widgetQuestions([], "Acme");
  assert.equal(fallback.length, 4);
  assert.equal(fallback[0], "What does Acme do?");
  assert.equal(widgetQuestions(["a", "b", "c", "d", "e"], "Acme").length, 4);
});
