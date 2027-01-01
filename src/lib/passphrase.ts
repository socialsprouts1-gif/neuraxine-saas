// A password worth handing to somebody else.
//
// The screen that creates an account for a client asked staff to type one
// in, with "at least 8 characters" underneath — and what gets typed into a
// box like that is a word, a year, or a walk across the keyboard. Those
// are the first things a guessing tool tries, and this particular password
// is the one that opens a workspace holding somebody's entire customer
// list.
//
// So the box gets a Generate button, and this is what it calls.
//
// Pure, and tested: an alphabet with a repeated character, or a modulo
// that favours the start of it, is a weakness nobody can see by reading
// the output.

/**
 * The alphabet, with every pair that gets misread removed.
 *
 * A generated password is read off a screen and typed into a phone, or
 * dictated down a call. 0/O, 1/l/I, 5/S, 2/Z and 8/B each cost a support
 * conversation, so only one of each pair is in here. What is left is 53
 * characters, which is more than enough.
 */
export const PASSWORD_ALPHABET =
  "ACDEFGHJKLMNPQRTUVWXYabcdefghijkmnpqrstuvwxyz23456789";

/** How many characters a generated password gets. */
export const PASSWORD_LENGTH = 20;

/**
 * Random bytes, rejecting the ones that would bias the result.
 *
 * `byte % alphabet.length` looks fine and is not: 256 does not divide by
 * 53, so the first 44 characters of the alphabet come up slightly more
 * often than the rest. The bias is small and completely invisible in the
 * output, which is exactly why it has to be handled here rather than
 * noticed later. Bytes at or above the largest whole multiple of the
 * alphabet length are thrown away and redrawn.
 */
function unbiasedIndex(random: () => number, size: number): number {
  const limit = Math.floor(256 / size) * size;
  for (;;) {
    const byte = random();
    if (byte < limit) return byte % size;
  }
}

/**
 * A password to give to somebody, generated in the browser.
 *
 * Twenty characters from a 53-character alphabet is about 114 bits, which
 * is not guessable by anything, ever — and it is still short enough to
 * read off a screen and type into a phone.
 *
 * The randomness comes from the caller so this can be tested; in the app
 * it is always crypto.getRandomValues. Math.random is not an acceptable
 * substitute and is never passed here.
 */
export function generatePassword(
  randomByte: () => number,
  length: number = PASSWORD_LENGTH
): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += PASSWORD_ALPHABET[unbiasedIndex(randomByte, PASSWORD_ALPHABET.length)];
  }
  return out;
}

/** The browser's own generator, wrapped as a byte source. */
export function cryptoByteSource(): () => number {
  return () => {
    const buffer = new Uint8Array(1);
    crypto.getRandomValues(buffer);
    return buffer[0];
  };
}
