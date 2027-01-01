import { test } from "node:test";
import assert from "node:assert/strict";

import {
  contactLabel,
  mergeProblem,
  mergeSuggestions,
  pairKey,
  phonesInText,
  pickSurvivor,
  samePhoneNumber,
  type MergeContact,
} from "../src/lib/contact-merge.ts";

function contact(partial: Partial<MergeContact> & { id: string; wa_id: string }): MergeContact {
  return {
    ig_user_id: null,
    ig_username: null,
    name: null,
    email: null,
    created_at: "2026-12-01T00:00:00Z",
    ...partial,
  };
}

const wa = contact({
  id: "w1",
  wa_id: "919876543210",
  name: "Priya Sharma",
  email: "priya@example.com",
});
const ig = contact({ id: "i1", wa_id: "ig:555", ig_user_id: "555", ig_username: "priya.s" });

test("phone numbers are found in what people actually type", () => {
  assert.deepEqual(phonesInText("my number is 98765 43210"), ["9876543210"]);
  assert.deepEqual(phonesInText("call +91-98765-43210 please"), ["919876543210"]);
  assert.deepEqual(phonesInText("(+91) 98765.43210"), ["919876543210"]);
  assert.deepEqual(phonesInText("order #4521 for ₹1299"), []);
  assert.deepEqual(phonesInText(""), []);
  assert.deepEqual(phonesInText(null), []);
});

test("a number with or without the country code is the same phone", () => {
  assert.equal(samePhoneNumber("9876543210", "919876543210"), true);
  assert.equal(samePhoneNumber("+91 98765 43210", "919876543210"), true);
  assert.equal(samePhoneNumber("9876543211", "919876543210"), false);
  assert.equal(samePhoneNumber("12345", "12345"), false);
});

test("an Instagram contact and a WhatsApp contact can be merged", () => {
  assert.equal(mergeProblem(ig, wa), null);
});

test("two different numbers or two different Instagram accounts cannot", () => {
  const otherWa = contact({ id: "w2", wa_id: "919999999999" });
  assert.match(mergeProblem(wa, otherWa) ?? "", /different WhatsApp number/);
  const otherIg = contact({ id: "i2", wa_id: "ig:777", ig_user_id: "777" });
  assert.match(mergeProblem(ig, otherIg) ?? "", /different Instagram account/);
  assert.match(mergeProblem(wa, wa) ?? "", /same contact/);
});

test("the WhatsApp contact is the one kept", () => {
  assert.equal(pickSurvivor(ig, wa).keep.id, "w1");
  assert.equal(pickSurvivor(wa, ig).keep.id, "w1");
  const older = contact({
    id: "a",
    wa_id: "ig:1",
    ig_user_id: "1",
    created_at: "2026-01-01T00:00:00Z",
  });
  const newer = contact({
    id: "b",
    wa_id: "ig:1",
    ig_user_id: "1",
    created_at: "2026-06-01T00:00:00Z",
  });
  assert.equal(pickSurvivor(newer, older).keep.id, "a");
});

test("a phone number sent in a DM is the strongest suggestion", () => {
  const phones = new Map([["i1", ["9876543210"]]]);
  const result = mergeSuggestions([wa, ig], phones, new Set());
  assert.equal(result.length, 1);
  assert.equal(result[0].reason, "phone_in_dm");
  assert.equal(result[0].whatsapp.id, "w1");
  assert.equal(result[0].instagram.id, "i1");
});

test("same email, then same two-word name, are suggested too", () => {
  const byEmail = contact({ id: "i2", wa_id: "ig:2", ig_user_id: "2", email: "PRIYA@example.com" });
  assert.equal(mergeSuggestions([wa, byEmail], new Map(), new Set())[0]?.reason, "same_email");

  const byName = contact({ id: "i3", wa_id: "ig:3", ig_user_id: "3", name: "priya  sharma" });
  assert.equal(mergeSuggestions([wa, byName], new Map(), new Set())[0]?.reason, "same_name");

  const oneWord = contact({ id: "i4", wa_id: "ig:4", ig_user_id: "4", name: "Priya" });
  const waOneWord = contact({ id: "w4", wa_id: "911111111111", name: "Priya" });
  assert.equal(mergeSuggestions([waOneWord, oneWord], new Map(), new Set()).length, 0);
});

test("a name shared by two WhatsApp contacts is not a match", () => {
  const twin = contact({ id: "w9", wa_id: "918888888888", name: "Priya Sharma" });
  const byName = contact({ id: "i3", wa_id: "ig:3", ig_user_id: "3", name: "Priya Sharma" });
  assert.equal(mergeSuggestions([wa, twin, byName], new Map(), new Set()).length, 0);
});

test("a pair answered 'not the same person' is not asked again", () => {
  const phones = new Map([["i1", ["9876543210"]]]);
  const dismissed = new Set([pairKey("w1", "i1")]);
  assert.equal(mergeSuggestions([wa, ig], phones, dismissed).length, 0);
});

test("a WhatsApp contact that already has Instagram is not offered", () => {
  const linked = { ...wa, ig_user_id: "999" };
  const phones = new Map([["i1", ["9876543210"]]]);
  assert.equal(mergeSuggestions([linked, ig], phones, new Set()).length, 0);
});

test("contacts are named without showing the internal Instagram id", () => {
  assert.equal(contactLabel(ig), "@priya.s");
  assert.equal(contactLabel({ name: null, wa_id: "ig:1", ig_username: null }), "Instagram user");
  assert.equal(
    contactLabel({ name: null, wa_id: "919876543210", ig_username: null }),
    "+919876543210",
  );
  assert.equal(contactLabel(wa), "Priya Sharma");
});
