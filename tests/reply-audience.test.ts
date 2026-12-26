import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  audienceProblem,
  describeAudience,
  forContact,
  parseNumberList,
  reachesContact,
  readReplyAudience,
  samePhone,
} from "../src/lib/reply-audience.ts";

test("numbers are read however they were typed or pasted", () => {
  assert.deepEqual(parseNumberList("+91 98765-43210\n0091 70201 06607, 98765 43210;123\n\n"), [
    "919876543210",
    "917020106607",
    "9876543210",
  ]);
});

test("a number without its country code still matches the contact", () => {
  assert.equal(samePhone("9876543210", "919876543210"), true);
  assert.equal(samePhone("+91 98765 43210", "919876543210"), true);
  assert.equal(samePhone("919876543211", "919876543210"), false);
  // Too short to be a phone number: never a suffix match.
  assert.equal(samePhone("43210", "919876543210"), false);
});

test("everyone, only and except decide who gets an automatic reply", () => {
  const friend = { waId: "919876543210", tags: [] };
  const tagged = { waId: "918888888888", tags: ["Friends"] };
  const customer = { waId: "917777777777", tags: ["lead"] };

  const except = readReplyAudience({ mode: "except", numbers: ["98765 43210"], tags: ["friends"] });
  assert.equal(reachesContact(except, friend), false);
  assert.equal(reachesContact(except, tagged), false);
  assert.equal(reachesContact(except, customer), true);

  const only = readReplyAudience({ mode: "only", numbers: ["+91 98765 43210"], tags: [] });
  assert.equal(reachesContact(only, friend), true);
  assert.equal(reachesContact(only, customer), false);

  assert.equal(reachesContact(readReplyAudience(null), customer), true);
  assert.equal(reachesContact(readReplyAudience({ mode: "nonsense" }), customer), true);
});

test("Instagram contacts are matched by tag, never by number", () => {
  const only = readReplyAudience({ mode: "only", numbers: ["1234567890"], tags: ["vip"] });
  assert.equal(reachesContact(only, { waId: "ig:1234567890", tags: [] }), false);
  assert.equal(reachesContact(only, { waId: "ig:1234567890", tags: ["VIP"] }), true);
});

test("the runner keeps allowed bots and names the skipped ones", () => {
  const bots = [
    { name: "Sales bot", reply_audience: { mode: "except", numbers: ["9876543210"], tags: [] } },
    { name: "Old bot" },
  ];
  const { allowed, skipped } = forContact(bots, { waId: "919876543210", tags: [] });
  assert.deepEqual(allowed.map((bot) => bot.name), ["Old bot"]);
  assert.deepEqual(skipped, ["Sales bot"]);
});

test("the card describes the list in plain words, and refuses an empty only-list", () => {
  assert.equal(describeAudience(readReplyAudience(undefined)), "Replies to everyone");
  assert.equal(
    describeAudience(readReplyAudience({ mode: "except", numbers: ["9876543210", "9876543211"], tags: ["friends"] })),
    "Replies to everyone except 2 numbers and tag friends"
  );
  assert.equal(describeAudience(readReplyAudience({ mode: "only", numbers: ["9876543210"] })), "Replies only to 1 number");
  assert.match(audienceProblem(readReplyAudience({ mode: "only" })) ?? "", /at least one/);
  assert.equal(audienceProblem(readReplyAudience({ mode: "except" })), null);
});
