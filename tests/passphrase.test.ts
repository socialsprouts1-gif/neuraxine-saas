import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  PASSWORD_ALPHABET,
  PASSWORD_LENGTH,
  generatePassword,
} from "../src/lib/passphrase.ts";

// This generates the password that opens a client's workspace. A bug here
// is invisible in the output — a short password and a long one look the
// same, and a biased one looks random.

test("the alphabet has no character that gets misread", () => {
  for (const pair of ["0O", "1lI", "5S", "2Z", "8B"]) {
    const present = [...pair].filter((character) => PASSWORD_ALPHABET.includes(character));
    assert.ok(
      present.length <= 1,
      `${pair.split("").join(" and ")} are both in the alphabet: ${present.join("")}`
    );
  }
});

test("the alphabet has no repeats", () => {
  // A duplicate would quietly make one character twice as likely.
  assert.equal(new Set(PASSWORD_ALPHABET).size, PASSWORD_ALPHABET.length);
});

test("a password is the length asked for, from the alphabet", () => {
  let n = 0;
  const counting = () => (n++ * 37) % 256;

  const password = generatePassword(counting);
  assert.equal(password.length, PASSWORD_LENGTH);
  for (const character of password) {
    assert.ok(PASSWORD_ALPHABET.includes(character), `"${character}" is not in the alphabet`);
  }
});

test("bytes that would bias the result are rejected, not folded in", () => {
  // 256 is not a multiple of 54, so bytes at or above 216 have to be
  // thrown away. Feeding one in must not produce a character — it must
  // cause another byte to be drawn.
  const size = PASSWORD_ALPHABET.length;
  const limit = Math.floor(256 / size) * size;

  const fed: number[] = [255, limit, limit + 1, 0];
  let index = 0;
  const source = () => fed[index++];

  const password = generatePassword(source, 1);

  // All four bytes were consumed: the three out-of-range ones rejected,
  // and the fourth used.
  assert.equal(index, 4);
  assert.equal(password, PASSWORD_ALPHABET[0]);
});

test("every character of the alphabet is reachable", () => {
  // A modulo that silently clipped the top of the alphabet would still
  // produce passwords that look fine.
  const seen = new Set<string>();
  let byte = 0;
  const source = () => byte++ % 256;

  for (let i = 0; i < 40; i += 1) seen.add(generatePassword(source, PASSWORD_ALPHABET.length));

  const characters = new Set([...seen].join(""));
  assert.equal(
    characters.size,
    PASSWORD_ALPHABET.length,
    `only ${characters.size} of ${PASSWORD_ALPHABET.length} characters ever appear`
  );
});

test("two passwords from real randomness differ", () => {
  const source = () => Math.floor(Math.random() * 256);
  assert.notEqual(generatePassword(source), generatePassword(source));
});
