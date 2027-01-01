// Getting back into an account nobody can remember the password for.
//
// Pure: the rules and the sentences, so both screens say the same thing
// and the wording can be tested without a browser or an auth service.

/** The same floor the sign-up form uses. Two different minimums would be
 *  a password that is accepted at reset and refused at registration. */
export const MIN_PASSWORD = 8;

/**
 * What is wrong with the new password, or null.
 *
 * Both boxes are checked together because the second exists only to
 * catch a typo in the first, and "they do not match" is the one thing a
 * person cannot see for themselves behind the dots.
 */
export function passwordProblem(password: string, confirm: string): string | null {
  if (!password) return "Choose a new password.";
  if (password.length < MIN_PASSWORD) {
    return `Use a password of at least ${MIN_PASSWORD} characters.`;
  }
  if (password !== confirm) return "The two passwords do not match.";
  return null;
}

/**
 * What the screen says once the request has gone in.
 *
 * Deliberately the same whether or not an account exists at that
 * address. "No account with that email" tells anybody who asks which of
 * your customers' addresses are real, and the person who genuinely
 * mistyped their own address is helped by "check it and try again"
 * just as well.
 */
export function sentMessage(email: string): string {
  const shown = email.trim();
  return `If ${shown || "that address"} has an account, a link to set a new password is on its way. It expires in an hour, and only the most recent one works.`;
}

/**
 * The auth service's complaint, in words a customer can act on.
 *
 * The rate limit is the one that actually happens: somebody presses the
 * button three times because nothing appeared in two seconds, and the
 * raw message is about "security purposes" and a number of seconds.
 */
export function describeResetFailure(message: string): string {
  const text = (message || "").toLowerCase();

  if (text.includes("rate limit") || text.includes("too many") || text.includes("security purposes")) {
    const seconds = /(\d+)\s*second/.exec(text)?.[1];
    return seconds
      ? `Another link was just sent. Wait ${seconds} seconds and try again — and check the spam folder in the meantime.`
      : "A link was just sent. Wait a minute before asking for another, and check the spam folder in the meantime.";
  }
  if (text.includes("invalid") && text.includes("email")) {
    return "That does not look like an email address.";
  }
  if (text.includes("email") && text.includes("not") && text.includes("enabled")) {
    return "Password reset emails are switched off for this deployment. Ask us to turn them on.";
  }
  if (!message) return "The link could not be sent just now. Try again in a moment.";
  return message;
}

/** What a reset link that is no longer usable should say. */
export const LINK_EXPIRED =
  "This link has expired or has already been used. Ask for a new one — they last an hour, and only the most recent link works.";
