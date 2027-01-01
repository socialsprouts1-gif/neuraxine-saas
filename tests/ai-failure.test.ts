import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  failingAssistants,
  aiFaultFor,
  assistantProblem,
  pastedKeyVerdict,
  describeAiFailure,
  plainAiError,
} from "../src/lib/ai-failure.ts";

// The sentences this produces appear on the customer panel, beside a
// real customer's name. A fault in the wrong bucket sends somebody to
// top up an account that is fine, or to wait out a key that will never
// start working.

test("the message that was on the panel becomes one instruction", () => {
  // Verbatim from the screenshot, stray double full stop and all.
  const described = describeAiFailure(
    "OpenAI rejected the API key (401): Your API key has expired. Create a new API key to continue.. Check the key on the assistant's AI Configuration tab.",
    "the score"
  );
  assert.equal(described.fault, "key_rejected");
  assert.equal(
    described.message,
    "Your AI key is no longer working. Add a new one under Integrations to see the score."
  );
});

test("no key at all is told apart from a key that stopped working", () => {
  // Different sentences because they are different jobs: one person has
  // never added a key, the other has one that needs replacing.
  assert.equal(aiFaultFor("This assistant has no API key set."), "no_key");
  assert.equal(aiFaultFor("Anthropic rejected the API key (401): invalid x-api-key"), "key_rejected");
});

test("out of credit is not reported as a rate limit", () => {
  // Both arrive as 429. One is fixed with money and the other with a
  // minute, so telling somebody to wait when their account is empty
  // leaves them waiting forever.
  assert.equal(
    aiFaultFor("OpenAI rate-limited or out of credit (429): You exceeded your current quota"),
    "no_credit"
  );
  assert.equal(
    aiFaultFor("OpenAI rate-limited or out of credit (429): Rate limit reached for requests"),
    "rate_limited"
  );
});

test("a missing model is its own answer", () => {
  assert.equal(
    aiFaultFor("OpenAI does not have a model named for this assistant (404): The model gpt-9 does not exist"),
    "model_missing"
  );
});

test("a dropped connection is not blamed on the key", () => {
  for (const message of ["fetch failed", "connect ETIMEDOUT", "socket hang up"]) {
    assert.equal(aiFaultFor(message), "unreachable", message);
  }
});

test("nothing at all falls through to unknown", () => {
  assert.equal(aiFaultFor(null), "unknown");
  assert.equal(aiFaultFor(""), "unknown");
  assert.equal(aiFaultFor("   "), "unknown");
});

test("the thing that failed is named in the sentence", () => {
  assert.ok(plainAiError("no_key", "the score").includes("the score"));
  assert.ok(plainAiError("no_key", "a reply").includes("a reply"));
});

test("no message names a provider, a status code or a key", () => {
  const faults = [
    "no_key",
    "key_rejected",
    "no_credit",
    "rate_limited",
    "model_missing",
    "unreachable",
    "unknown",
  ] as const;

  for (const fault of faults) {
    const message = plainAiError(fault, "the score");
    assert.ok(message.length > 0, fault);
    // Short enough for a line beside a customer's name.
    assert.ok(message.length <= 100, `${fault} is too long: "${message}"`);

    for (const word of [
      "openai",
      "anthropic",
      "gemini",
      "401",
      "403",
      "429",
      "404",
      "api key provided",
      "sk-",
      "token",
    ]) {
      assert.ok(
        !message.toLowerCase().includes(word),
        `${fault} says "${word}": "${message}"`
      );
    }
  }
});

test("every fault has an instruction, not just a description", () => {
  // "Something went wrong" is not an answer. Each of these either says
  // what to do or says to try again.
  for (const fault of ["no_key", "key_rejected", "no_credit", "model_missing"] as const) {
    assert.ok(
      /add|top it up|pick another/i.test(plainAiError(fault, "the score")),
      `${fault} does not say what to do`
    );
  }
  for (const fault of ["rate_limited", "unreachable", "unknown"] as const) {
    assert.ok(/try again/i.test(plainAiError(fault, "the score")), `${fault} does not say to retry`);
  }
});

test("an assistant card says why it is not replying, only for faults that need fixing", () => {
  // Verbatim from the run log behind "the assistant is not working".
  assert.equal(
    assistantProblem(
      "OpenAI rejected the API key (401): Incorrect API key provided: [hidden] You can find your API key at https://platform.openai.com/account/api-keys.. Check the key on the assistant's Model step."
    ),
    "Not replying: the AI key was refused. Paste a new key on the Model step and save."
  );
  assert.match(assistantProblem("You exceeded your current quota") ?? "", /out of credit/);
  // Passing trouble is not a reason to paint the card red.
  assert.equal(assistantProblem("OpenAI is rate-limited (429). Try again shortly."), null);
  assert.equal(assistantProblem("fetch failed"), null);
  assert.equal(assistantProblem(null), null);
});

test("a pasted key that the provider refuses is not saved", () => {
  const refused = pastedKeyVerdict(
    "OpenAI rejected the API key (401): Incorrect API key provided: [hidden].",
    "OpenAI"
  );
  assert.equal(refused.save, false);
  assert.match(refused.message ?? "", /OpenAI refused this key, so it was not saved/);

  // The right key on an empty account is still the right key.
  const broke = pastedKeyVerdict("You exceeded your current quota", "OpenAI");
  assert.equal(broke.save, true);
  assert.match(broke.message ?? "", /no credit/);

  // A test call that worked, or one that failed for a passing reason,
  // saves without comment.
  assert.deepEqual(pastedKeyVerdict(null, "OpenAI"), { save: true, message: null });
  assert.deepEqual(pastedKeyVerdict("fetch failed", "OpenAI"), { save: true, message: null });
});


test("the dashboard lists switched-on assistants whose latest reply failed after the last save", () => {
  const assistants = [
    { id: "a", name: "Sales", is_active: true, updated_at: "2026-12-20T00:00:00Z" },
    { id: "b", name: "Support", is_active: true, updated_at: "2026-12-20T00:00:00Z" },
    { id: "c", name: "Off", is_active: false, updated_at: "2026-12-20T00:00:00Z" },
    { id: "d", name: "Saved since", is_active: true, updated_at: "2026-12-26T00:00:00Z" },
  ];
  const expired = "OpenAI rejected the API key (401): Your API key has expired.";
  const runs = [
    // Newest first.
    { matched_id: "a", outcome: "failed", error: expired, created_at: "2026-12-25T10:00:00Z" },
    { matched_id: "b", outcome: "replied", error: null, created_at: "2026-12-25T09:00:00Z" },
    { matched_id: "b", outcome: "failed", error: expired, created_at: "2026-12-24T09:00:00Z" },
    { matched_id: "c", outcome: "failed", error: expired, created_at: "2026-12-25T09:00:00Z" },
    { matched_id: "d", outcome: "failed", error: expired, created_at: "2026-12-25T09:00:00Z" },
  ];
  const result = failingAssistants(assistants, runs);
  assert.deepEqual(
    result.map((row) => row.id),
    ["a"]
  );
  assert.match(result[0].problem, /key/i);
});

test("a failure nobody can fix from the dashboard is not listed", () => {
  const result = failingAssistants(
    [{ id: "a", name: "Sales", is_active: true, updated_at: "2026-12-20T00:00:00Z" }],
    [{ matched_id: "a", outcome: "failed", error: "socket hang up", created_at: "2026-12-25T10:00:00Z" }]
  );
  assert.deepEqual(result, []);
});
