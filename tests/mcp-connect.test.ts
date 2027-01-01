import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLAUDE_CONNECTORS_URL,
  KEY_PLACEHOLDER,
  claudeCodeCommand,
  claudeCodeSteps,
  claudeSteps,
  mcpUrlFor,
} from "../src/lib/mcp/connect.ts";

test("the address is built from whatever shape the origin arrives in", () => {
  assert.equal(mcpUrlFor("https://www.neurachat.in"), "https://www.neurachat.in/api/mcp");
  assert.equal(mcpUrlFor("https://www.neurachat.in/"), "https://www.neurachat.in/api/mcp");
  assert.equal(mcpUrlFor("https://www.neurachat.in///"), "https://www.neurachat.in/api/mcp");
  assert.equal(mcpUrlFor("  https://www.neurachat.in  "), "https://www.neurachat.in/api/mcp");
});

test("a bare host is given a scheme, because Claude will not accept one without", () => {
  assert.equal(mcpUrlFor("www.neurachat.in"), "https://www.neurachat.in/api/mcp");
  assert.equal(mcpUrlFor("http://localhost:3000"), "http://localhost:3000/api/mcp");
});

test("no origin produces no address rather than a broken one", () => {
  assert.equal(mcpUrlFor(""), "");
  assert.equal(mcpUrlFor("   "), "");
});

test("the terminal command carries the header Claude Code needs", () => {
  const command = claudeCodeCommand("https://www.neurachat.in/api/mcp");
  assert.match(command, /^claude mcp add --transport http neura-chat /);
  assert.match(command, /--header "Authorization: Bearer nc_live_YOUR_KEY"/);
  assert.ok(command.includes("https://www.neurachat.in/api/mcp"));
});

test("a real key is never printed by default", () => {
  assert.ok(claudeCodeCommand("https://x/api/mcp").includes(KEY_PLACEHOLDER));
});

test("every step says something, and the address appears in the steps", () => {
  const url = "https://www.neurachat.in/api/mcp";
  for (const steps of [claudeSteps(url), claudeCodeSteps(url)]) {
    assert.ok(steps.length >= 3);
    for (const step of steps) {
      assert.ok(step.title.length > 2, step.title);
      assert.ok(step.detail.length > 20, step.detail);
    }
    assert.ok(steps.some((step) => step.detail.includes(url)), "no step shows the address");
  }
});

test("the settings link is the one the Claude documentation names", () => {
  assert.equal(CLAUDE_CONNECTORS_URL, "https://claude.ai/customize/connectors");
});
