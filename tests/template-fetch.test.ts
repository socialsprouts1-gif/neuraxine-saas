import { strict as assert } from "node:assert";
import { test } from "node:test";
import { selectWithCards, type SelectOutcome } from "../src/lib/template-fetch.ts";

const FIELDS = "id, body_text";

test("the cards column is asked for first", async () => {
  const asked: string[] = [];
  const result = await selectWithCards(FIELDS, (fields) => {
    asked.push(fields);
    return Promise.resolve<SelectOutcome<{ id: string }>>({ data: { id: "a" }, error: null });
  });

  assert.deepEqual(asked, ["id, body_text, cards"]);
  assert.deepEqual(result.data, { id: "a" });
});

test("a database without the column still answers", async () => {
  // The whole point. A workspace that has not run the migration has no
  // catalogs to send and must notice nothing at all.
  const asked: string[] = [];
  const result = await selectWithCards(FIELDS, (fields) => {
    asked.push(fields);
    if (fields.includes("cards")) {
      return Promise.resolve<SelectOutcome<{ id: string }>>({
        data: null,
        error: { code: "42703", message: 'column message_templates.cards does not exist' },
      });
    }
    return Promise.resolve<SelectOutcome<{ id: string }>>({ data: { id: "a" }, error: null });
  });

  assert.deepEqual(asked, ["id, body_text, cards", "id, body_text"]);
  assert.equal(result.error, null);
  assert.deepEqual(result.data, { id: "a" });
});

test("any other failure is returned as it came, once", async () => {
  // Retrying a permissions refusal produces the same refusal more
  // slowly, and hides which query actually failed.
  let calls = 0;
  const refusal = { code: "42501", message: "permission denied" };
  const result = await selectWithCards(FIELDS, () => {
    calls += 1;
    return Promise.resolve<SelectOutcome<unknown>>({ data: null, error: refusal });
  });

  assert.equal(calls, 1);
  assert.equal(result.error, refusal);
});

test("a missing table is not retried either", async () => {
  // 42P01, not 42703. Asking again without one column cannot help.
  let calls = 0;
  const result = await selectWithCards(FIELDS, () => {
    calls += 1;
    return Promise.resolve<SelectOutcome<unknown>>({
      data: null,
      error: { code: "42P01", message: "relation does not exist" },
    });
  });

  assert.equal(calls, 1);
  assert.equal(result.error?.code, "42P01");
});
