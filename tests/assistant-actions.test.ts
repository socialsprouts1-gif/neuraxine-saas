import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  SAVE_LIMITS,
  SLOTS_IN_PROMPT,
  bookingInstructions,
  normaliseFieldName,
  readBookingOffer,
  readSaveOffer,
  saveInstructions,
  type BookableSlot,
  type BookableType,
} from "../src/lib/assistant-actions.ts";

const SLOTS: BookableSlot[] = [
  { startsAt: "2026-09-11T05:00:00.000Z", dateLabel: "Thu 11 Sep", timeLabel: "10:30 am" },
  { startsAt: "2026-09-11T06:00:00.000Z", dateLabel: "Thu 11 Sep", timeLabel: "11:30 am" },
  { startsAt: "2026-09-12T05:00:00.000Z", dateLabel: "Fri 12 Sep", timeLabel: "10:30 am" },
];

const TYPES: BookableType[] = [
  { name: "Consultation", durationMinutes: 30 },
  { name: "Site visit", durationMinutes: 60 },
];

// ---------------------------------------------------------------------
// Booking.

test("the free times are listed, not described", () => {
  // A model told "offer some times this week" invents them, and a
  // customer offered a slot on a day the business is shut turns up.
  const prompt = bookingInstructions(SLOTS, TYPES);
  for (const slot of SLOTS) {
    assert.ok(prompt.includes(slot.startsAt), `${slot.startsAt} is not in the prompt`);
    assert.ok(prompt.includes(slot.timeLabel), `${slot.timeLabel} is not in the prompt`);
  }
});

test("an empty diary tells the assistant not to offer", () => {
  const prompt = bookingInstructions([], TYPES);
  assert.ok(/do not offer to book/i.test(prompt), prompt);
  assert.ok(!prompt.includes("[[book:"), "it must not teach a marker it cannot honour");
});

test("only a dozen slots reach the prompt", () => {
  // Three hundred five-minute slots would crowd out the knowledge base
  // and the business's own instructions.
  const many: BookableSlot[] = Array.from({ length: 300 }, (_, index) => ({
    startsAt: new Date(Date.UTC(2026, 8, 11, 5, index)).toISOString(),
    dateLabel: "Thu 11 Sep",
    timeLabel: `10:${String(index).padStart(2, "0")} am`,
  }));
  const lines = bookingInstructions(many).split("\n").filter((line) => line.includes("→"));
  assert.equal(lines.length, SLOTS_IN_PROMPT);
});

test("a booking the assistant was offered is taken", () => {
  const offer = readBookingOffer(
    "Lovely — I have put you in for Thursday morning.\n[[book: 2026-09-11T05:00:00.000Z]]",
    SLOTS
  );
  assert.equal(offer.startsAt, "2026-09-11T05:00:00.000Z");
  assert.equal(offer.text, "Lovely — I have put you in for Thursday morning.");
});

test("a time nobody offered is refused", () => {
  // The whole reason this is a marker and not a free-text field. A
  // customer booked into a Sunday the business is shut turns up to a
  // locked door, and blames the business.
  const offer = readBookingOffer(
    "See you Sunday!\n[[book: 2026-09-13T05:00:00.000Z]]",
    SLOTS
  );
  assert.equal(offer.startsAt, undefined);
  // And the marker still comes out of the text.
  assert.equal(offer.text, "See you Sunday!");
  assert.ok(!offer.text.includes("[[book"));
});

test("the same instant written differently still matches", () => {
  // "...T05:00:00Z" and "...T05:00:00.000Z" are the same moment, and
  // refusing one would look like booking silently not working.
  const offer = readBookingOffer("Done.\n[[book: 2026-09-11T05:00:00Z]]", SLOTS);
  assert.equal(offer.startsAt, "2026-09-11T05:00:00.000Z");
});

test("nonsense in the marker is dropped, not booked", () => {
  for (const bad of ["tomorrow at 3", "", "null", "2026-13-45T99:00:00Z"]) {
    const offer = readBookingOffer(`Sure.\n[[book: ${bad}]]`, SLOTS);
    assert.equal(offer.startsAt, undefined, `"${bad}" should not book`);
    assert.ok(!offer.text.includes("[[book"), `"${bad}" left the marker in the text`);
  }
});

test("the kind of appointment is taken only when it exists", () => {
  const good = readBookingOffer(
    "Booked.\n[[book: 2026-09-11T05:00:00.000Z | Site visit]]",
    SLOTS,
    TYPES
  );
  assert.equal(good.typeName, "Site visit");

  const invented = readBookingOffer(
    "Booked.\n[[book: 2026-09-11T05:00:00.000Z | Helicopter tour]]",
    SLOTS,
    TYPES
  );
  // The booking still stands — the time was real. Only the made-up kind
  // is dropped, because losing the appointment over it would be worse.
  assert.equal(invented.startsAt, "2026-09-11T05:00:00.000Z");
  assert.equal(invented.typeName, undefined);
});

test("a reply with no marker is returned untouched", () => {
  const offer = readBookingOffer("We open at nine.", SLOTS);
  assert.equal(offer.text, "We open at nine.");
  assert.equal(offer.startsAt, undefined);
});

// ---------------------------------------------------------------------
// Notes.

test("what the customer said is kept, and the marker is not shown", () => {
  const offer = readSaveOffer(
    "Thanks Priya, noted.\n[[save: name = Priya; city = Pune]]"
  );
  assert.deepEqual(offer.fields, { name: "Priya", city: "Pune" });
  assert.equal(offer.text, "Thanks Priya, noted.");
});

test("field names are reduced to one spelling", () => {
  // Otherwise a hundred conversations produce "Budget", "budget" and
  // "budget range" as three columns of the same thing.
  assert.equal(normaliseFieldName("  Budget Range "), "budget_range");
  assert.equal(normaliseFieldName("Interested In?"), "interested_in");
  assert.equal(normaliseFieldName("e-mail"), "e_mail");

  const offer = readSaveOffer("ok\n[[save: Budget Range = 50 lakh]]");
  assert.deepEqual(offer.fields, { budget_range: "50 lakh" });
});

test("a whitelist drops anything the business did not ask for", () => {
  const offer = readSaveOffer(
    "ok\n[[save: name = Priya; favourite_colour = blue]]",
    ["name", "city"]
  );
  assert.deepEqual(offer.fields, { name: "Priya" });
});

test("two markers in one reply are merged", () => {
  const offer = readSaveOffer("ok\n[[save: name = Priya]]\nand\n[[save: city = Pune]]");
  assert.deepEqual(offer.fields, { name: "Priya", city: "Pune" });
  assert.ok(!offer.text.includes("[[save"));
});

test("empty values are left out rather than stored blank", () => {
  // A blank overwriting a real answer from an earlier message is the
  // quiet way this loses data.
  const offer = readSaveOffer("ok\n[[save: name = Priya; city = ; email=]]");
  assert.deepEqual(offer.fields, { name: "Priya" });
});

test("a runaway marker cannot write a hundred columns", () => {
  const pairs = Array.from({ length: 40 }, (_, i) => `field${i} = value${i}`).join("; ");
  const offer = readSaveOffer(`ok\n[[save: ${pairs}]]`);
  assert.equal(Object.keys(offer.fields).length, SAVE_LIMITS.fields);
});

test("a very long value is cut rather than stored whole", () => {
  const offer = readSaveOffer(`ok\n[[save: note = ${"x".repeat(1000)}]]`);
  assert.equal(offer.fields.note.length, SAVE_LIMITS.valueLength);
});

test("a value containing an equals sign survives", () => {
  // "formula = a=b" splits on the first = only.
  const offer = readSaveOffer("ok\n[[save: note = size=large]]");
  assert.deepEqual(offer.fields, { note: "size=large" });
});

test("the named fields are what the prompt asks for", () => {
  const prompt = saveInstructions(["name", "city", "budget"]);
  for (const field of ["name", "city", "budget"]) {
    assert.ok(prompt.includes(field), `${field} missing from the prompt`);
  }
  assert.ok(/copied exactly/i.test(prompt));
});

test("with no named fields the assistant is told to be consistent anyway", () => {
  const prompt = saveInstructions([]);
  assert.ok(/Reuse the same name/i.test(prompt), prompt);
});

test("a reply with no marker keeps its text and records nothing", () => {
  const offer = readSaveOffer("We open at nine.");
  assert.equal(offer.text, "We open at nine.");
  assert.deepEqual(offer.fields, {});
});
