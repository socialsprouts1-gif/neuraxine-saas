// Keeping credentials out of error messages.
//
// An AI provider that refuses a key quotes the key back at you. OpenAI's
// 401 body is literally `Incorrect API key provided: sk-pr***XYZ.`, and
// this app put that sentence on the inbox screen and in bot_runs, where
// it stays. Anyone who can open the inbox could read a prefix of the
// workspace's key off the thread header, and a screenshot of a slow
// inbox would carry it out of the building.
//
// So every provider message is passed through here before it is shown or
// stored. Over-redacting an error message costs nothing — the status
// code and the sentence around it are what makes it diagnosable — and
// under-redacting costs a key rotation.
//
// Pure and tested, because the thing being tested is whether a secret
// can get through.

/** What a redacted run looks like, so the message still reads sensibly. */
const MASK = "[hidden]";

/**
 * Anything shaped like a credential.
 *
 * Deliberately broad. In order: provider-prefixed keys (OpenAI, Google,
 * Anthropic, Meta), bearer tokens, and then any long unbroken run of
 * key-ish characters — which is what catches the next provider's format
 * without anybody remembering to add it.
 */
const PATTERNS: RegExp[] = [
  // sk-..., sk-ant-..., sk-proj-...
  /\bsk-[A-Za-z0-9_-]{4,}/g,
  // Google
  /\bAIza[A-Za-z0-9_-]{10,}/g,
  // Meta / Facebook access tokens
  /\bEAA[A-Za-z0-9]{20,}/g,
  // Anything introduced as a bearer token
  /\b[Bb]earer\s+[A-Za-z0-9._-]{8,}/g,
  // A long opaque run: 24 characters or more of base64-ish text with no
  // spaces. Catches a format nobody has thought of yet.
  /\b[A-Za-z0-9_-]{24,}\b/g,
];

/**
 * The phrase providers use when quoting a key back.
 *
 * Handled on its own because the value after the colon is often short —
 * somebody typing a word into the key box — and short values do not
 * match any of the patterns above. The whole remainder of the phrase
 * goes, because whatever is there was offered as a key.
 */
const QUOTED_KEY =
  /\b((?:incorrect|invalid|bad|unknown|unrecognized|unrecognised)\s+(?:api[\s_-]?key|token|credential)s?\s*(?:provided|given)?\s*[:=]\s*)(\S+)/gi;

/**
 * An error message with anything credential-shaped taken out.
 *
 * Safe to call on text that holds no secret: it returns it unchanged.
 */
export function redactSecrets(text: string): string {
  if (!text) return text;

  let out = text.replace(QUOTED_KEY, (_whole, label: string) => `${label}${MASK}`);
  for (const pattern of PATTERNS) {
    out = out.replace(pattern, MASK);
  }
  return out;
}
