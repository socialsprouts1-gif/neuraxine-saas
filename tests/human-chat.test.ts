import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAPTION_LIMIT,
  FIRST_PHOTOS,
  humanStyleInstructions,
  itemCaption,
  itemPhotos,
  matchName,
  mergeTurns,
  photoBatch,
  photoInstructions,
  quickReaction,
  reactionInstructions,
  readPhotoRequest,
  readReaction,
  readingDelayMs,
  splitBubbles,
  typingDelayMs,
  type PhotoItem,
} from "../src/lib/human-chat.ts";

const tigor: PhotoItem = {
  id: "p1",
  name: "2023 Tata Tigor EV XM Ziptron",
  priceCents: 375_000_00,
  currency: "INR",
  details: "🚗 2023 Model | Single Owner\n🔋 26 kWh Battery\n📍 Driven: 1,05,000 KM",
  photos: ["https://x.test/1.jpg", "https://x.test/2.jpg"],
};

test("|| separates messages", () => {
  assert.deepEqual(splitBubbles("Hi!\n||\nAapko kaise help kar sakti hoon?"), [
    "Hi!",
    "Aapko kaise help kar sakti hoon?",
  ]);
  assert.deepEqual(splitBubbles("Ok || Kaunsi gadi dekhni hai?"), ["Ok", "Kaunsi gadi dekhni hai?"]);
});

test("short paragraphs become separate messages when the model forgot the marker", () => {
  assert.deepEqual(splitBubbles("Hi!\n\nKoi gadi dekhni hai?"), ["Hi!", "Koi gadi dekhni hai?"]);
});

test("a long paragraph is not chopped into a stutter", () => {
  const long = "a".repeat(200);
  assert.deepEqual(splitBubbles(`${long}\n\nshort`), [`${long}\n\nshort`]);
});

test("never more than three messages, and nothing is dropped", () => {
  const parts = splitBubbles("one || two || three || four || five");
  assert.equal(parts.length, 3);
  assert.deepEqual(parts, ["one", "two", "three\nfour\nfive"]);
});

test("empty text is no messages", () => {
  assert.deepEqual(splitBubbles("   "), []);
  assert.deepEqual(splitBubbles("|| ||"), []);
});

test("a reaction marker is read and removed", () => {
  const read = readReaction("[[react: 👍]] Kaunsi gadi dekhni hai?");
  assert.equal(read.emoji, "👍");
  assert.equal(read.text, "Kaunsi gadi dekhni hai?");
});

test("a reaction can be the whole reply", () => {
  const read = readReaction("[[react: 🙏]]");
  assert.equal(read.emoji, "🙏");
  assert.equal(read.text, "");
});

test("a heart with or without the variation selector is the same heart", () => {
  assert.equal(readReaction("[[react: ❤]] nice").emoji, "❤️");
});

test("an emoji off the list is stripped and not sent", () => {
  const read = readReaction("[[react: 🤡]] hmm");
  assert.equal(read.emoji, null);
  assert.equal(read.text, "hmm");
});

test("only the first allowed reaction counts", () => {
  assert.equal(readReaction("[[react: 👍]] ok [[react: 🙏]]").emoji, "👍");
});

test("a photo request finds the item by a short name", () => {
  const read = readPhotoRequest("Ye dekho [[photos: Tigor]]", [tigor.name, "Honda City 2015"]);
  assert.deepEqual(read.request, { name: tigor.name, more: false });
  assert.equal(read.text, "Ye dekho");
});

test("more photos is its own request", () => {
  const read = readPhotoRequest("[[more photos: 2023 tata tigor ev xm ziptron]]", [tigor.name]);
  assert.deepEqual(read.request, { name: tigor.name, more: true });
});

test("an ambiguous name sends nothing rather than the wrong car", () => {
  assert.equal(matchName("Honda", ["Honda City 2015", "Honda Amaze 2019"]), null);
  const read = readPhotoRequest("[[photos: Honda]]", ["Honda City 2015", "Honda Amaze 2019"]);
  assert.equal(read.request, null);
  assert.equal(read.text, "");
});

test("an unknown item is stripped from the text", () => {
  const read = readPhotoRequest("Sure [[photos: Ferrari]]", [tigor.name]);
  assert.equal(read.request, null);
  assert.equal(read.text, "Sure");
});

test("photos: main first, no repeats, web links only", () => {
  assert.deepEqual(itemPhotos("https://a/1.jpg", ["https://a/2.jpg", "https://a/1.jpg", "ftp://x", " "]), [
    "https://a/1.jpg",
    "https://a/2.jpg",
  ]);
  assert.deepEqual(itemPhotos(null, null), []);
});

test("the first batch is a few photos, more is the rest", () => {
  const photos = Array.from({ length: 9 }, (_, index) => `https://a/${index}.jpg`);
  assert.equal(photoBatch(photos, false).length, FIRST_PHOTOS);
  assert.deepEqual(photoBatch(photos, true), photos.slice(FIRST_PHOTOS));
  assert.deepEqual(photoBatch(photos.slice(0, 3), true), []);
});

test("the caption names the item and adds the price only when the details do not", () => {
  const caption = itemCaption(tigor);
  assert.match(caption, /^\*2023 Tata Tigor EV XM Ziptron\*/);
  assert.match(caption, /26 kWh Battery/);
  assert.match(caption, /Price: ₹3,75,000/);

  const priced = itemCaption({ ...tigor, details: "💰 Price: ₹3,75,000" });
  assert.equal(priced.match(/3,75,000/g)?.length, 1);
});

test("a caption never passes WhatsApp's limit", () => {
  assert.ok(itemCaption({ ...tigor, details: "x".repeat(3000) }).length <= CAPTION_LIMIT);
});

test("the stock list leaves out items with no photos", () => {
  assert.equal(photoInstructions([{ ...tigor, photos: [] }]), "");
  const text = photoInstructions([tigor]);
  assert.match(text, /2023 Tata Tigor EV XM Ziptron — ₹3,75,000 — 2 photos/);
  assert.match(text, /\[\[photos: exact item name\]\]/);
});

test("texting like a person and reacting are separate instructions", () => {
  assert.doesNotMatch(humanStyleInstructions(), /\[\[react/);
  assert.match(humanStyleInstructions(), /\|\|/);
  assert.match(reactionInstructions(), /\[\[react: 👍\]\]/);
});

test("typing takes longer for a longer message, within bounds", () => {
  assert.ok(typingDelayMs("Ok") >= 900);
  assert.ok(typingDelayMs("a".repeat(60)) > typingDelayMs("Ok"));
  assert.equal(typingDelayMs("a".repeat(5000)), 4000);
  assert.ok(readingDelayMs("hi") >= 700 && readingDelayMs("a".repeat(5000)) === 1800);
});

test("back-to-back messages from one side read as one turn", () => {
  const merged = mergeTurns([
    { role: "user" as const, text: "hi" },
    { role: "assistant" as const, text: "Hi!" },
    { role: "assistant" as const, text: "Koi gadi dekhni hai?" },
    { role: "user" as const, text: "haa" },
  ]);
  assert.deepEqual(merged, [
    { role: "user", text: "hi" },
    { role: "assistant", text: "Hi!\nKoi gadi dekhni hai?" },
    { role: "user", text: "haa" },
  ]);
});

test("a bare ok, haan or thanks always gets the reaction a person would give", () => {
  for (const message of ["Ok", "okk", "Haa", "haan ji", "Yes", "theek hai", "done 👍", "Tigor"]) {
    const expected = message === "Tigor" ? null : "👍";
    assert.equal(quickReaction(message), expected, message);
  }
  for (const message of ["Thanks", "ok thanks", "Thank you so much", "dhanyawad bhai", "ok bye"]) {
    assert.equal(quickReaction(message), "🙏", message);
  }
  // Questions and greetings are answered in words, not reacted to.
  for (const message of ["hi", "What do you have", "Give me info", "ok what is the price", "thanks, how much is it?", "hai", ""]) {
    assert.equal(quickReaction(message), null, message);
  }
});
