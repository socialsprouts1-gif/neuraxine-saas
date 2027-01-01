import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BadArgument,
  TOOLS,
  TOOL_NAME_PATTERN,
  boundedInt,
  oneOf,
  optionalString,
  optionalStrings,
  requiredString,
  toolByName,
  waId,
} from "../src/lib/mcp/tools.ts";

test("every tool name is one the protocol allows, and unique", () => {
  const seen = new Set<string>();
  for (const tool of TOOLS) {
    assert.match(tool.name, TOOL_NAME_PATTERN, tool.name);
    assert.ok(tool.name.length <= 128, tool.name);
    assert.ok(!seen.has(tool.name), `duplicate tool: ${tool.name}`);
    seen.add(tool.name);
  }
});

test("every tool says what it does, in enough words to act on", () => {
  for (const tool of TOOLS) {
    assert.ok(tool.title.length > 2, tool.name);
    assert.ok(tool.description.length > 80, `${tool.name}: description is too thin`);
    assert.ok(tool.description.length < 1200, `${tool.name}: description is too long`);
  }
});

test("every input schema is a closed object whose required fields exist", () => {
  for (const tool of TOOLS) {
    const schema = tool.inputSchema as {
      type: string;
      properties?: Record<string, unknown>;
      required?: string[];
      additionalProperties?: boolean;
    };
    assert.equal(schema.type, "object", tool.name);
    // Closed, so a model inventing an argument is told rather than ignored.
    assert.equal(schema.additionalProperties, false, tool.name);
    for (const field of schema.required ?? []) {
      assert.ok(schema.properties?.[field], `${tool.name}: requires ${field} but does not declare it`);
    }
  }
});

test("the tools that reach a customer are marked as doing so", () => {
  // A client decides whether to ask the person first from these hints.
  // A send that claims to be read-only is a message going out without
  // anybody being asked.
  const sends = ["send_whatsapp_message", "send_template_message", "trigger_event"];
  for (const name of sends) {
    const tool = toolByName(name);
    assert.ok(tool, name);
    assert.equal(tool.annotations.readOnlyHint, false, name);
    assert.equal(tool.annotations.openWorldHint, true, name);
  }
});

test("a tool that only reads says so", () => {
  for (const name of ["list_contacts", "get_contact", "read_conversation", "list_templates"]) {
    assert.equal(toolByName(name)?.annotations.readOnlyHint, true, name);
  }
});

test("every declared tool is actually implemented", () => {
  // The bug this catches: a tool in the catalogue with no case in the
  // executor lists fine, and fails only when somebody calls it.
  const source = readFileSync(new URL("../src/lib/mcp/execute.ts", import.meta.url), "utf8");
  for (const tool of TOOLS) {
    assert.ok(
      source.includes(`case "${tool.name}":`),
      `${tool.name} is offered but the executor has no case for it`
    );
  }
});

test("a phone number is read however a model writes it", () => {
  assert.equal(waId("+91 98765 43210"), "919876543210");
  assert.equal(waId("919876543210"), "919876543210");
  assert.equal(waId("+1 (415) 555-2671"), "14155552671");
});

test("something that is not a phone number is refused with a usable sentence", () => {
  assert.throws(() => waId("hello"), BadArgument);
  assert.throws(() => waId("12345"), BadArgument);
  assert.throws(() => waId("9".repeat(16)), BadArgument);
  try {
    waId("hello");
  } catch (error) {
    assert.match((error as Error).message, /international form/);
  }
});

test("a required argument that is missing or blank is named", () => {
  assert.throws(() => requiredString({}, "text"), BadArgument);
  assert.throws(() => requiredString({ text: "   " }, "text"), BadArgument);
  assert.throws(() => requiredString({ text: 7 }, "text"), BadArgument);
  assert.equal(requiredString({ text: " hi " }, "text"), "hi");
  assert.throws(() => requiredString({ text: "x".repeat(20) }, "text", 10), BadArgument);
});

test("an absent optional argument is absent, not empty", () => {
  assert.equal(optionalString({}, "name"), undefined);
  assert.equal(optionalString({ name: "" }, "name"), undefined);
  assert.equal(optionalString({ name: null }, "name"), undefined);
  assert.equal(optionalString({ name: " Ravi " }, "name"), "Ravi");
});

test("a list argument drops what is not text and caps what is", () => {
  assert.deepEqual(optionalStrings({ tags: ["a", 2, null, " b "] }, "tags", 10), ["a", "b"]);
  assert.equal(optionalStrings({}, "tags", 10), undefined);
  assert.throws(() => optionalStrings({ tags: "a,b" }, "tags", 10), BadArgument);
  assert.throws(() => optionalStrings({ tags: ["a", "b", "c"] }, "tags", 2), BadArgument);
});

test("a limit is clamped rather than refused", () => {
  assert.equal(boundedInt({}, "limit", 25, 1, 100), 25);
  assert.equal(boundedInt({ limit: 5000 }, "limit", 25, 1, 100), 100);
  assert.equal(boundedInt({ limit: 0 }, "limit", 25, 1, 100), 1);
  assert.equal(boundedInt({ limit: "12" }, "limit", 25, 1, 100), 12);
  assert.throws(() => boundedInt({ limit: "many" }, "limit", 25, 1, 100), BadArgument);
});

test("a choice outside the list is refused with the list", () => {
  assert.equal(oneOf({ stage: "WON" }, "stage", ["won", "lost"] as const), "won");
  assert.equal(oneOf({}, "stage", ["won", "lost"] as const), undefined);
  try {
    oneOf({ stage: "maybe" }, "stage", ["won", "lost"] as const);
    assert.fail("expected a refusal");
  } catch (error) {
    assert.match((error as Error).message, /won, lost/);
  }
});
