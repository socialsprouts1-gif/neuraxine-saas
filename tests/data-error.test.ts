import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  loadFaultFor,
  loadHeading,
  plainLoadError,
  describeLoadFailure,
  storageFaultFor,
  plainStorageError,
  writeFaultFor,
  plainWriteError,
  type WriteFault,
  type WriteErrorLike,
} from "../src/lib/data-error.ts";

// Forty screens tell somebody about their own data from this mapping, so
// a code in the wrong bucket sends them to fix the wrong thing.

test("a missing table or column is a setup problem", () => {
  assert.equal(loadFaultFor('relation "reminders" does not exist', "42P01"), "not_ready");
  assert.equal(loadFaultFor('column "party_size" does not exist', "42703"), "not_ready");
  // Supabase's client often reports this one with no code at all.
  assert.equal(
    loadFaultFor("Could not find the table 'public.scheduled_messages' in the schema cache"),
    "not_ready"
  );
});

test("a policy refusal is not reported as a missing table", () => {
  // Both mention the table by name. Told to re-run a migration, somebody
  // spends an afternoon on a database that was never the problem.
  assert.equal(
    loadFaultFor('permission denied for table "invoices"', "42501"),
    "no_permission"
  );
  assert.equal(
    loadFaultFor('new row violates row-level security policy for table "contacts"'),
    "no_permission"
  );
  assert.equal(loadFaultFor("JWT expired", "PGRST301"), "no_permission");
});

test("a dropped connection is its own cause", () => {
  assert.equal(loadFaultFor("fetch failed"), "unreachable");
  assert.equal(loadFaultFor("connect ETIMEDOUT 10.0.0.1:5432"), "unreachable");
  assert.equal(loadFaultFor("socket hang up"), "unreachable");
});

test("a code always wins over the words around it", () => {
  // PostgREST sends a permission code with a message that names the
  // table, which the text rules would read as a missing table.
  assert.equal(loadFaultFor('relation "x" does not exist', "42501"), "no_permission");
});

test("nothing at all falls through to unknown", () => {
  assert.equal(loadFaultFor(null), "unknown");
  assert.equal(loadFaultFor(""), "unknown");
  assert.equal(loadFaultFor("something nobody has seen before"), "unknown");
});

test("no fault speaks in database", () => {
  const faults = ["not_ready", "no_permission", "unreachable", "unknown"] as const;
  const jargon = [
    "relation",
    "column",
    "supabase",
    "sql",
    "migration",
    "postgres",
    "schema",
    "rls",
    "row-level",
    "jwt",
    "token",
    "42p01",
  ];

  for (const fault of faults) {
    const heading = loadHeading(fault);
    const message = plainLoadError(fault);

    assert.ok(heading.length > 0, fault);
    // Short enough to read at a glance, which is all an empty state gets.
    assert.ok(heading.length <= 40, `${fault} heading is too long: "${heading}"`);
    assert.ok(message.length <= 120, `${fault} message is too long: "${message}"`);

    for (const word of jargon) {
      assert.ok(
        !heading.toLowerCase().includes(word),
        `${fault} heading says "${word}": "${heading}"`
      );
      assert.ok(
        !message.toLowerCase().includes(word),
        `${fault} message says "${word}": "${message}"`
      );
    }
    // No codes, no file names, no numbers at all.
    assert.ok(!/\d/.test(message), `${fault} message has a number in it: "${message}"`);
  }
});

test("describeLoadFailure turns a Postgres sentence into a plain one", () => {
  const described = describeLoadFailure('relation "public.reminders" does not exist', "42P01");
  assert.equal(described.fault, "not_ready");
  assert.equal(described.heading, loadHeading("not_ready"));
  assert.ok(!described.message.includes("relation"));
  assert.ok(!described.message.includes("reminders"));
});

test("storage failures are told apart", () => {
  assert.equal(storageFaultFor("Bucket not found"), "not_set_up");
  assert.equal(
    storageFaultFor("new row violates row-level security policy"),
    "refused"
  );
  assert.equal(storageFaultFor("The object exceeded the maximum allowed size"), "too_large");
  assert.equal(storageFaultFor("mime type image/heic is not supported"), "wrong_type");
  assert.equal(storageFaultFor(null), "unknown");
});

test("no storage message names a SQL file or a bucket", () => {
  const faults = ["not_set_up", "refused", "too_large", "wrong_type", "unknown"] as const;
  for (const fault of faults) {
    const message = plainStorageError(fault);
    assert.ok(message.length > 0, fault);
    assert.ok(message.length <= 120, `${fault}: "${message}"`);
    for (const word of ["supabase", "sql", "bucket", "policy", "rls", "mime", "storage.objects"]) {
      assert.ok(
        !message.toLowerCase().includes(word),
        `${fault} says "${word}": "${message}"`
      );
    }
  }
});

test("an actionable write failure stays actionable", () => {
  // The whole point. Flattened to "something went wrong", somebody who
  // typed a name that is taken has nothing to go on.
  assert.equal(
    writeFaultFor({
      code: "23505",
      message: 'duplicate key value violates unique constraint "tags_org_id_name_key"',
    }),
    "duplicate"
  );
  assert.match(plainWriteError({ code: "23505", message: "duplicate key" }), /that name/i);

  assert.equal(writeFaultFor({ code: "23503", message: "violates foreign key" }), "missing_link");
  assert.equal(writeFaultFor({ code: "23502", message: "null value in column" }), "required_missing");
  assert.equal(writeFaultFor({ code: "22001", message: "value too long" }), "too_long");
});

test("a write failure is classified without a code too", () => {
  // Supabase's client often drops the code.
  assert.equal(writeFaultFor("duplicate key value violates unique constraint"), "duplicate");
  assert.equal(writeFaultFor("insert violates foreign key constraint"), "missing_link");
  assert.equal(
    writeFaultFor("new row violates row-level security policy for table \"tags\""),
    "no_permission"
  );
  assert.equal(writeFaultFor('relation "tags" does not exist'), "not_ready");
  assert.equal(writeFaultFor("fetch failed"), "unreachable");
});

test("reads and writes never describe the same cause differently", () => {
  // A permissions problem that says one thing on load and another on
  // save reads as two separate bugs.
  for (const message of [
    'permission denied for table "contacts"',
    'relation "contacts" does not exist',
    "fetch failed",
  ]) {
    const read = loadFaultFor(message);
    const write = writeFaultFor(message);
    assert.equal(read, write, `"${message}" is ${read} on read and ${write} on write`);
  }
});

test("no write message speaks in database", () => {
  // Driven by a real error per fault rather than by a made-up code: a
  // code the classifier does not know falls through to "unknown", so a
  // table of invented codes would test one branch nine times and claim
  // to have tested nine.
  const samples: Array<[WriteFault, WriteErrorLike | string]> = [
    ["duplicate", { code: "23505", message: "duplicate key value violates unique constraint" }],
    ["missing_link", { code: "23503", message: "violates foreign key constraint" }],
    ["required_missing", { code: "23502", message: 'null value in column "name"' }],
    ["not_allowed", { code: "23514", message: "violates check constraint" }],
    ["too_long", { code: "22001", message: "value too long for type character varying(40)" }],
    ["no_permission", { code: "42501", message: 'permission denied for table "tags"' }],
    ["not_ready", { code: "42P01", message: 'relation "tags" does not exist' }],
    ["unreachable", "fetch failed"],
    ["unknown", "something nobody has seen before"],
  ];

  const seen = new Set<WriteFault>();

  for (const [expected, error] of samples) {
    assert.equal(writeFaultFor(error), expected);
    seen.add(expected);

    const message = plainWriteError(error);
    assert.ok(message.length > 0, expected);
    assert.ok(message.length <= 90, `${expected} is too long: "${message}"`);
    for (const word of [
      "constraint",
      "relation",
      "column",
      "supabase",
      "postgres",
      "sql",
      "row-level",
      "key value",
      "null value",
    ]) {
      assert.ok(
        !message.toLowerCase().includes(word),
        `${expected} says "${word}": "${message}"`
      );
    }
  }

  // Every fault in the union is covered, so adding one to the type
  // without a message fails here rather than reaching a toast.
  assert.equal(seen.size, 9);
});
