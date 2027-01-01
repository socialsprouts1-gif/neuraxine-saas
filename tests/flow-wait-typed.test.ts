import { strict as assert } from "node:assert";
import { test } from "node:test";
import { waitForTypedAnswer } from "../src/lib/flow-engine.ts";
import type { FlowNode } from "../src/types/flow.ts";

const question = { id: "q", kind: "ask_question", position: { x: 0, y: 0 }, data: { body: "Your name?" } } as FlowNode;
const location = { id: "l", kind: "ask_location", position: { x: 0, y: 0 }, data: {} } as FlowNode;

test("a file with no words while a question waits is not re-asked", () => {
  assert.equal(waitForTypedAnswer(question, "", null), true);
  assert.equal(waitForTypedAnswer(question, "   ", undefined), true);
});

test("typed words and taps are still judged, and a location question still takes a pin", () => {
  assert.equal(waitForTypedAnswer(question, "Vivek", null), false);
  assert.equal(waitForTypedAnswer(question, "", "btn_0"), false);
  assert.equal(waitForTypedAnswer(location, "", null), false);
});
