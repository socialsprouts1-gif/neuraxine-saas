// Working out why Meta will not let this token touch this account.
//
// `POST /{waba-id}/message_templates` answering 100/33 means "cannot see
// that item". Three different mistakes produce it and the response says
// nothing about which:
//
//   1. The account id stored against the number is not the account the
//      number is actually on. Typed in by hand, or copied from the
//      Business Account id, which is a different number entirely.
//   2. The token's System User was never given that account as an asset.
//   3. The token belongs to a different business altogether.
//
// Comparing the stored id with the accounts the token genuinely covers
// separates them. The first is a mistake this app can correct by itself
// when the answer is unambiguous; the others are a sentence somebody can
// act on rather than a paragraph listing possibilities.
//
// Pure, so the decision can be tested without a Graph call. The caller
// asks Meta for the list and passes it in.

export type WabaVerdict =
  /** The stored account is one the token covers; the fault is elsewhere. */
  | { kind: "stored_is_fine" }
  /** Exactly one other account, so the stored id is simply wrong. */
  | { kind: "use_instead"; wabaId: string; message: string }
  /** Several, and we must not guess which. */
  | { kind: "ambiguous"; wabaIds: string[]; message: string }
  /** The token manages no accounts at all. */
  | { kind: "none"; message: string }
  /** The question could not be asked. */
  | { kind: "unknown" };

/**
 * What to do about a 100/33, given the accounts the token really covers.
 *
 * `manageable` is null when Meta would not answer — which is not the
 * same as an empty list, and must not be reported as "you have no
 * accounts".
 */
export function diagnoseWabaMismatch(
  storedWabaId: string,
  manageable: string[] | null
): WabaVerdict {
  if (manageable === null) return { kind: "unknown" };

  const stored = storedWabaId.trim();
  if (stored && manageable.includes(stored)) return { kind: "stored_is_fine" };

  const others = manageable.filter((id) => id && id !== stored);

  if (others.length === 0) {
    return {
      kind: "none",
      message:
        "This number's access token is not allowed to manage any WhatsApp Business Account, so it cannot create templates. Reconnect the number under Integrations — that issues a fresh token with the right permission.",
    };
  }

  if (others.length === 1) {
    return {
      kind: "use_instead",
      wabaId: others[0],
      message: `This number was saved against account ${stored || "(none)"}, but its token actually manages ${others[0]}. Corrected, and the template was created on the right one.`,
    };
  }

  return {
    kind: "ambiguous",
    wabaIds: others,
    message: `This number is saved against account ${
      stored || "(none)"
    }, which its token cannot manage. The token covers ${others.join(
      " and "
    )} — open Integrations, reconnect this number, and pick the account it really sits on.`,
  };
}
