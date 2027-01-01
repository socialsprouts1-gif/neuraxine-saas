// Why the AI did not answer, in words the person reading can act on.
//
// Pressing "Score this lead" with an expired key produced this, on the
// customer panel, next to a real customer's name:
//
//   OpenAI rejected the API key (401): Your API key has expired. Create
//   a new API key to continue.. Check the key on the assistant's AI
//   Configuration tab.
//
// Three things wrong with it. It names the provider, which is nobody's
// business but the operator's. It quotes a 401 at somebody who was
// trying to look at a lead. And the one useful fact — add a key — is at
// the end of the second sentence, after a stray double full stop.
//
// There are only a handful of ways an AI call fails, and each has
// exactly one thing to do about it. This is that mapping. The provider's
// own sentence stays available to whoever can act on it; it is simply
// not the thing on screen.
//
// Pure and tested, like the delivery and database equivalents, because
// the classification is what decides whether somebody is sent to add a
// key or to wait a minute.

export type AiFault =
  /** No key configured at all. */
  | "no_key"
  /** A key that is wrong, expired, or revoked. */
  | "key_rejected"
  /** The account has run out of credit, or has no billing set up. */
  | "no_credit"
  /** Too many requests just now. */
  | "rate_limited"
  /** The model named does not exist on this account. */
  | "model_missing"
  /** Nothing answered. */
  | "unreachable"
  | "unknown";

/**
 * Which kind of failure this is.
 *
 * Matched on the words because that is all the providers agree on — the
 * status code is in the sentence that describeProviderError builds, and
 * the three providers phrase everything else differently.
 *
 * Order matters: a quota message is a 429 and so is a rate limit, and
 * "add a payment method" and "slow down" are opposite instructions.
 */
export function aiFaultFor(message: string | null | undefined): AiFault {
  const text = (message ?? "").toLowerCase();
  if (!text.trim()) return "unknown";

  // This app's own wording, from the place that checks before calling.
  if (
    text.includes("no api key") ||
    text.includes("no key") ||
    text.includes("key is not set") ||
    text.includes("add a key") ||
    text.includes("not configured")
  ) {
    return "no_key";
  }

  // Checked before the generic 429: a quota failure is a 429 whose fix
  // is money, not patience.
  //
  // Not "out of credit", even though that reads like the obvious phrase
  // to look for. This app's own wrapper for every 429 says "rate-limited
  // or out of credit", so matching it would file every rate limit as an
  // empty account and tell somebody to top up a wallet that is full.
  // Only the provider's own words count, and they are specific.
  if (
    text.includes("quota") ||
    text.includes("insufficient_quota") ||
    text.includes("credit balance") ||
    text.includes("billing")
  ) {
    return "no_credit";
  }

  if (
    text.includes("rejected the api key") ||
    text.includes("incorrect api key") ||
    text.includes("invalid api key") ||
    text.includes("expired") ||
    text.includes("401") ||
    text.includes("403") ||
    text.includes("unauthorized") ||
    text.includes("authentication")
  ) {
    return "key_rejected";
  }

  if (text.includes("rate limit") || text.includes("too many requests") || text.includes("429")) {
    return "rate_limited";
  }

  if (
    text.includes("does not have a model") ||
    text.includes("model not found") ||
    text.includes("does not exist") ||
    text.includes("404")
  ) {
    return "model_missing";
  }

  if (
    text.includes("fetch failed") ||
    text.includes("network") ||
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("etimedout") ||
    text.includes("econnreset") ||
    text.includes("socket hang up")
  ) {
    return "unreachable";
  }

  return "unknown";
}

/**
 * The sentence to show, naming the thing that did not happen.
 *
 * `what` is the thing the person pressed for — "the score", "a reply",
 * "a summary" — so the same mapping serves the customer panel and the
 * inbox without either inventing its own wording.
 */
export function plainAiError(fault: AiFault, what = "this"): string {
  switch (fault) {
    case "no_key":
      return `Add your AI key under Integrations to see ${what}.`;
    case "key_rejected":
      return `Your AI key is no longer working. Add a new one under Integrations to see ${what}.`;
    case "no_credit":
      return `Your AI account is out of credit. Top it up to see ${what}.`;
    case "rate_limited":
      return "Too many requests just now. Try again in a minute.";
    case "model_missing":
      return "That AI model is not available on your account. Pick another one under Integrations.";
    case "unreachable":
      return `Could not reach the AI service. Try again in a moment to see ${what}.`;
    case "unknown":
      return `Could not work ${what} out just now. Try again.`;
  }
}

/** Both at once, from whatever the provider said. */
export function describeAiFailure(
  message: string | null | undefined,
  what = "this"
): { fault: AiFault; message: string } {
  const fault = aiFaultFor(message);
  return { fault, message: plainAiError(fault, what) };
}

/**
 * The note on an assistant's card when its last attempt to reply failed
 * for a reason that will not fix itself. Null for the passing kinds — a
 * rate limit or a network blip says nothing about the next message, and
 * a red note that is usually wrong teaches people to ignore red notes.
 *
 * Written for the owner, not a customer: it says where to go.
 */
export function assistantProblem(error: string | null | undefined): string | null {
  switch (aiFaultFor(error)) {
    case "key_rejected":
      return "Not replying: the AI key was refused. Paste a new key on the Model step and save.";
    case "no_key":
      return "Not replying: there is no AI key yet. Add one on the Model step.";
    case "no_credit":
      return "Not replying: the AI account is out of credit. Top it up, then send a test message.";
    case "model_missing":
      return "Not replying: that AI model is not available on this key. Pick another on the Model step.";
    default:
      return null;
  }
}

/**
 * What to do with a newly pasted key, from a one-line test call made
 * with it before saving. `error` is null when the test call answered.
 *
 * Only a refused key is kept out. Saving one used to look like success
 * and fail on the next customer's message, which is how an assistant sat
 * "Live" for hours answering nobody. A key that works on an empty account,
 * or with a model the account lacks, is still the right key, so it is
 * saved with the one thing left to fix. Anything passing — a timeout, a
 * busy provider — says nothing about the key, so it is saved quietly.
 */
export function pastedKeyVerdict(
  error: string | null,
  providerName: string
): { save: boolean; message: string | null } {
  if (!error) return { save: true, message: null };
  switch (aiFaultFor(error)) {
    case "key_rejected":
      return {
        save: false,
        message: `${providerName} refused this key, so it was not saved. Copy the whole key again from your ${providerName} account and paste it once more.`,
      };
    case "no_credit":
      return {
        save: true,
        message: `Saved. The key works, but the ${providerName} account has no credit, so replies will fail until it is topped up.`,
      };
    case "model_missing":
      return {
        save: true,
        message: "Saved. The key works, but this model is not available on it. Pick another model and save again.",
      };
    default:
      return { save: true, message: null };
  }
}

export interface AssistantHealthInput {
  id: string;
  name: string;
  is_active: boolean;
  updated_at: string;
}

export interface AssistantRunInput {
  matched_id: string | null;
  outcome: string;
  error: string | null;
  created_at: string;
}

/**
 * The switched-on assistants whose latest reply attempt failed for a
 * reason the owner can fix, with what to do about it.
 *
 * Only the latest attempt counts, and only one made after the assistant
 * was last saved: a failure from before a new key went in says nothing
 * about the new key. Runs are expected newest first.
 */
export function failingAssistants(
  assistants: AssistantHealthInput[],
  runs: AssistantRunInput[]
): Array<{ id: string; name: string; problem: string }> {
  const latest = new Map<string, AssistantRunInput>();
  for (const run of runs) {
    if (run.matched_id && !latest.has(run.matched_id)) latest.set(run.matched_id, run);
  }
  const out: Array<{ id: string; name: string; problem: string }> = [];
  for (const assistant of assistants) {
    if (!assistant.is_active) continue;
    const last = latest.get(assistant.id);
    if (!last || last.outcome !== "failed") continue;
    if (Date.parse(last.created_at) <= Date.parse(assistant.updated_at)) continue;
    const problem = assistantProblem(last.error);
    if (problem) out.push({ id: assistant.id, name: assistant.name, problem });
  }
  return out;
}
