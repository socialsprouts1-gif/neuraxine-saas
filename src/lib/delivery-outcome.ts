// What happened to one message, in words a shop owner can act on.
//
// There are two audiences for a WhatsApp failure and they need opposite
// things. Whoever runs the platform wants the code, the subcode and
// Meta's own sentence, because that is what finds the answer — and
// describeMetaError gives them exactly that. The business sending a
// campaign wants to know whether the number was wrong, whether they left
// it too long, or whether to try again later. "Meta error 131026" tells
// them none of that and reads as a fault in the product.
//
// So this classifies a failure into a handful of causes. The category is
// what the campaign report counts, and the sentence is what the screen
// shows. One classification serving both means the report and the error
// message can never disagree.
//
// Pure and tested: the mapping is the whole substance, and getting a
// code into the wrong bucket means a report that confidently states the
// wrong thing about two thousand students.

export type FailureKind =
  | "not_on_whatsapp"
  | "number_invalid"
  | "window_closed"
  | "template_problem"
  | "limit_reached"
  | "billing"
  | "account_problem"
  | "temporary"
  /** WhatsApp held a marketing message back; it can be tried again later. */
  | "held_by_meta"
  /** The person asked not to receive marketing messages. */
  | "opted_out"
  | "unknown";

/** Meta's codes, grouped by what the business would do about them. */
const BY_CODE: Record<number, FailureKind> = {
  // The number cannot receive this.
  1013: "not_on_whatsapp",
  131026: "not_on_whatsapp",
  131009: "number_invalid",
  131021: "number_invalid",
  131051: "number_invalid",

  // Too long since the customer wrote.
  470: "window_closed",
  471: "window_closed",
  131047: "window_closed",

  // Something about the template itself.
  132000: "template_problem",
  132001: "template_problem",
  132005: "template_problem",
  132007: "template_problem",
  132012: "template_problem",
  132015: "template_problem",
  132016: "template_problem",
  132068: "template_problem",
  132069: "template_problem",

  // Sending too fast, or too much today.
  80007: "limit_reached",
  130429: "limit_reached",
  131048: "limit_reached",

  131042: "billing",

  // WhatsApp's own limit on how many offers one person gets, and people
  // Meta keeps out of marketing while it tests delivery.
  131049: "held_by_meta",
  130472: "held_by_meta",

  // The person turned marketing messages off for this business.
  131050: "opted_out",

  // A template's picture or file could not be fetched or used.
  131008: "template_problem",
  131053: "template_problem",

  // The connection or the account behind it.
  0: "account_problem",
  3: "account_problem",
  10: "account_problem",
  102: "account_problem",
  190: "account_problem",
  200: "account_problem",
  131005: "account_problem",
  131030: "account_problem",
  131031: "account_problem",
  133010: "account_problem",

  // Worth trying again.
  131000: "temporary",
  131016: "temporary",
  131056: "temporary",
};

/**
 * Which cause a failure belongs to.
 *
 * The code decides it. The text is only consulted when there is no code
 * at all — a network failure, or an error written by this app rather
 * than returned by Meta.
 */
export function failureKindFor(code: number | null, text?: string | null): FailureKind {
  if (code !== null && BY_CODE[code]) return BY_CODE[code];

  const haystack = (text ?? "").toLowerCase();
  if (!haystack) return "unknown";

  // Checked before the generic phrases below: several of this app's own
  // messages say "no WhatsApp number", which is about the contact, and
  // one says "24 hours", which is about the window.
  if (haystack.includes("not on whatsapp") || haystack.includes("no whatsapp")) {
    return "not_on_whatsapp";
  }
  if (haystack.includes("24 hour") || haystack.includes("24-hour")) return "window_closed";
  if (haystack.includes("template")) return "template_problem";
  if (haystack.includes("opted out") || haystack.includes("opt-out")) return "opted_out";
  if (haystack.includes("rate limit") || haystack.includes("too many")) return "limit_reached";
  if (haystack.includes("timeout") || haystack.includes("temporarily")) return "temporary";

  return "unknown";
}

/**
 * The one-line reason, for a screen a customer of the business reads.
 *
 * Short on purpose. These appear in a table, one per row, next to two
 * thousand others — a sentence that wraps is a table nobody scans.
 */
export function plainFailure(kind: FailureKind): string {
  switch (kind) {
    case "not_on_whatsapp":
      return "No WhatsApp on this number";
    case "number_invalid":
      return "The number is not valid";
    case "window_closed":
      return "Too long since they last messaged";
    case "template_problem":
      return "The template was rejected";
    case "limit_reached":
      return "Sending limit reached";
    case "billing":
      return "WhatsApp billing needs attention";
    case "account_problem":
      return "The WhatsApp connection needs attention";
    case "temporary":
      return "WhatsApp was busy — worth retrying";
    case "held_by_meta":
      return "WhatsApp held it back for now";
    case "opted_out":
      return "They turned off your offers";
    case "unknown":
      return "WhatsApp could not deliver this";
  }
}

/**
 * What to do next, for the summary at the top of a report.
 *
 * Only where there is something the business can actually do. An empty
 * string means "nothing useful to add", which is better than inventing
 * advice for a failure nobody can fix from here.
 */
export function failureAdvice(kind: FailureKind): string {
  switch (kind) {
    case "not_on_whatsapp":
      return "Check these numbers, or remove them from your list.";
    case "number_invalid":
      return "Check the country code and that the number has no spaces or symbols.";
    case "window_closed":
      return "These need an approved template rather than a plain message.";
    case "template_problem":
      return "Check the template is approved and has the right number of variables.";
    case "limit_reached":
      return "Send the rest in a few hours, or raise your limit with Meta.";
    case "billing":
      return "Add a payment method in Meta Business Suite.";
    case "account_problem":
      return "Reconnect the number, then send the remaining messages again.";
    case "temporary":
      return "Send to these again — they usually go through on a second attempt.";
    case "held_by_meta":
      return "WhatsApp limits how many offers one person gets each day, from every business. These are tried again automatically a day later.";
    case "opted_out":
      return "They asked not to get offers from you. Leave them out of marketing campaigns.";
    case "unknown":
      return "";
  }
}

/** Short heading for the report's breakdown. */
export function failureHeading(kind: FailureKind): string {
  switch (kind) {
    case "not_on_whatsapp":
      return "Not on WhatsApp";
    case "number_invalid":
      return "Invalid number";
    case "window_closed":
      return "Outside the reply window";
    case "template_problem":
      return "Template problem";
    case "limit_reached":
      return "Limit reached";
    case "billing":
      return "Billing";
    case "account_problem":
      return "Connection problem";
    case "temporary":
      return "Temporary problem";
    case "held_by_meta":
      return "Held back by WhatsApp";
    case "opted_out":
      return "Turned off offers";
    case "unknown":
      return "Other";
  }
}

/**
 * Pulls Meta's numeric code out of a stored error string.
 *
 * The failures already in the database are sentences, because that is
 * what describeMetaError produced and what was written to the row. They
 * end in "(Meta error 131026)" or "(Meta error 132000/2388023)", so the
 * code can be recovered and the row classified without re-sending
 * anything.
 */
export function codeFromStoredError(error: string | null): number | null {
  if (!error) return null;
  const match = /Meta error (\d+)/.exec(error);
  return match ? Number(match[1]) : null;
}

/** The whole translation, from whatever was stored against a recipient. */
export function describeFailure(error: string | null): {
  kind: FailureKind;
  message: string;
} {
  const kind = failureKindFor(codeFromStoredError(error), error);
  return { kind, message: plainFailure(kind) };
}
