import { strict as assert } from "node:assert";
import { test } from "node:test";
import { PROVIDERS, currentModel, defaultModelFor } from "../src/lib/ai-providers.ts";

// OpenAI shut gpt-5 and gpt-5-mini off on 11 December 2026, and every
// assistant saved on them stopped replying with a 404.

test("a model OpenAI has shut off is read as its named replacement", () => {
  assert.equal(currentModel("openai", "gpt-5"), "gpt-6.2-sol");
  assert.equal(currentModel("openai", "gpt-5-mini"), "gpt-6.1-terra");
  assert.equal(currentModel("openai", "gpt-5-nano"), "gpt-6-luna");
  // Anything still running is left as it is.
  assert.equal(currentModel("openai", "gpt-6.1-terra"), "gpt-6.1-terra");
  assert.equal(currentModel("anthropic", "claude-sonnet-5"), "claude-sonnet-5");
});

test("no retired model is offered, and a new OpenAI assistant starts on a live one", () => {
  const offered = PROVIDERS.find((p) => p.id === "openai")!.models.map((m) => m.value);
  for (const retired of ["gpt-5", "gpt-5-mini", "gpt-5-nano"]) {
    assert.ok(!offered.includes(retired), `${retired} is still offered`);
  }
  assert.equal(defaultModelFor("openai"), "gpt-6.1-terra");
});
