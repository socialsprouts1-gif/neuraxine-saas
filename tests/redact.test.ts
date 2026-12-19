import { strict as assert } from "node:assert";
import { test } from "node:test";
import { redactSecrets } from "../src/lib/redact.ts";

// What is being tested here is whether a secret can get through. A test
// that passes for the wrong reason is worse than none, so each case
// asserts the secret is gone rather than that the output looks right.

test("the key OpenAI quotes back is removed", () => {
  // The exact sentence that was on screen in the inbox.
  const out = redactSecrets(
    "Incorrect API key provided: sk-proj-AbCd1234EfGh5678IjKl. You can find your API key at https://platform.openai.com/account/api-keys."
  );
  assert.ok(!out.includes("sk-proj-AbCd1234EfGh5678IjKl"), out);
  // And the rest of the sentence survives, or the error stops being useful.
  assert.ok(out.includes("Incorrect API key provided"), out);
  assert.ok(out.includes("platform.openai.com"), out);
});

test("a short word typed into the key box is removed too", () => {
  // No pattern matches "mnbvcxz09" — it is only a secret because of
  // where it appeared. The phrase is what gives it away.
  const out = redactSecrets("Incorrect API key provided: mnbvcxz09.");
  assert.ok(!out.includes("mnbvcxz09"), out);
});

test("every provider's key shape is caught", () => {
  const secrets = [
    "sk-abcdefghijklmnop",
    "sk-ant-api03-ZZZZZZZZZZZZZZZZZZZZ",
    "AIzaSyA1b2C3d4E5f6G7h8I9j0KlMnOpQrSt",
    "EAABwzLixnjYBO1234567890abcdefghijklmnop",
  ];
  for (const secret of secrets) {
    const out = redactSecrets(`The provider said: ${secret} is not valid.`);
    assert.ok(!out.includes(secret), `${secret} survived: ${out}`);
  }
});

test("a bearer token in a header dump is caught", () => {
  const out = redactSecrets("401 Unauthorized — sent Bearer eyJhbGciOiJIUzI1NiJ9.abc");
  assert.ok(!out.includes("eyJhbGciOiJIUzI1NiJ9"), out);
});

test("a long opaque run is caught even in an unknown format", () => {
  // The point of the catch-all: the next provider's format, which
  // nobody has added a pattern for.
  const secret = "QWxhZGRpbjpvcGVuIHNlc2FtZQQWxhZGRpbg";
  const out = redactSecrets(`Rejected credential ${secret}`);
  assert.ok(!out.includes(secret), out);
});

test("an ordinary error is left alone", () => {
  // Over-redaction that eats the message makes the error useless, which
  // is its own failure.
  for (const message of [
    "The model gpt-5 does not exist or you do not have access to it.",
    "Rate limit reached for requests. Please try again in 20s.",
    "Connection error.",
    "You exceeded your current quota, please check your plan and billing details.",
  ]) {
    assert.equal(redactSecrets(message), message);
  }
});

test("a URL in the message survives", () => {
  // https://platform.openai.com/account/api-keys has no long opaque run
  // in it and must not be mangled — it is the fix the message points at.
  const url = "See https://platform.openai.com/account/api-keys for the key.";
  assert.equal(redactSecrets(url), url);
});

test("empty input is returned unchanged", () => {
  assert.equal(redactSecrets(""), "");
});
