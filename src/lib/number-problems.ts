// What is wrong with a WhatsApp number, in words a business owner can act on.
//
// Pure by design: no fetch, no env, no server-only, so it can be tested.
//
// One place decides three things for every way a number can break: the
// sentence on the number's card, whether customers are now cut off, and
// whether the owner should be emailed about it. The daily check, the
// Check with Meta button and Meta's own account notices all go through
// here, so they can never disagree about whether a number is broken.

import type { InboundState } from "./number-health.ts";

export type ProblemKind =
  | "lost_access"
  | "login_expired"
  | "not_switched_on"
  | "moved"
  | "banned"
  | "messages_off"
  | "messages_elsewhere"
  | "account_removed"
  | "account_disabled"
  | "warning"
  | "meta_error";

export interface NumberProblem {
  kind: ProblemKind;
  /** The sentence shown on the number's card and in the owner's email. */
  message: string;
  /**
   * True when customers can no longer reach this number's inbox, bots or
   * flows — the cases worth an email and a warning across the dashboard.
   */
  cutOff: boolean;
}

export const RECONNECT_STEP =
  "Reconnect it: Integrations → Connect or reconnect a number, and pick this number in Meta's window.";

const LOST_ACCESS: NumberProblem = {
  kind: "lost_access",
  message: `Neura Chat has lost access to this number on Meta's side, so it cannot send or receive messages. ${RECONNECT_STEP}`,
  cutOff: true,
};

const LOGIN_EXPIRED: NumberProblem = {
  kind: "login_expired",
  message: `Neura Chat's Meta login for this number has stopped working, so it cannot send or receive messages. ${RECONNECT_STEP}`,
  cutOff: true,
};

/**
 * A failed read of the number, from Meta's error code.
 *
 * 100/33 — the number is invisible to this login: access to the account
 * was removed, or the number was deleted or moved. 190 — the login itself
 * is dead. 10 and the 200 range — the login lost a permission. Anything
 * else is reported in Meta's own words and not treated as a cut-off, so a
 * passing outage at Meta never emails anyone.
 */
export function problemFromMetaError(
  code: number | null,
  subcode: number | null,
  fallback: string
): NumberProblem {
  if (code === 100 && subcode === 33) return LOST_ACCESS;
  if (code === 190) return LOGIN_EXPIRED;
  if (code === 10 || (code !== null && code >= 200 && code < 300)) return LOST_ACCESS;
  return { kind: "meta_error", message: fallback, cutOff: false };
}

/** The saved login could not be read at all. */
export const UNREADABLE_LOGIN: NumberProblem = {
  kind: "login_expired",
  message: `Neura Chat's saved Meta login for this number can't be read any more. ${RECONNECT_STEP}`,
  cutOff: true,
};

/** Meta's status for a number, or null when it is connected. */
export function problemFromStatus(status: string | null | undefined): NumberProblem | null {
  const value = (status ?? "").trim().toUpperCase();
  // Absence is not a failure: Meta omits the field for some tokens.
  if (!value || value === "CONNECTED") return null;

  switch (value) {
    case "PENDING":
      return {
        kind: "not_switched_on",
        message:
          "Meta hasn't finished switching this number on, so it cannot send or receive. Press Register number and choose a 6-digit PIN to finish.",
        cutOff: true,
      };
    case "DISCONNECTED":
    case "UNVERIFIED":
    case "DELETED":
      return {
        kind: "not_switched_on",
        message:
          "This number is switched off on Meta's side, so nothing reaches it. Press Register number and enter its 6-digit PIN to switch it back on.",
        cutOff: true,
      };
    case "MIGRATED":
      return {
        kind: "moved",
        message: `This number has been moved to a different WhatsApp account, so it can no longer send or receive from this one. ${RECONNECT_STEP}`,
        cutOff: true,
      };
    case "BANNED":
      return {
        kind: "banned",
        message:
          "Meta has banned this number, so it cannot send or receive. Appeal from Meta Business Suite → Account Quality.",
        cutOff: true,
      };
    case "FLAGGED":
      return {
        kind: "warning",
        message:
          "Meta has flagged this number for low quality. It still works, but its daily sending limit will not grow while flagged.",
        cutOff: false,
      };
    case "RESTRICTED":
      return {
        kind: "warning",
        message:
          "This number has reached its sending limit for the last 24 hours. Sending resumes when the window rolls over.",
        cutOff: false,
      };
    case "RATE_LIMITED":
      return {
        kind: "warning",
        message: "Meta is slowing this number's sending down for a short while. It resumes by itself.",
        cutOff: false,
      };
    default:
      return {
        kind: "warning",
        message: `Meta reports this number as ${value.toLowerCase().replace(/_/g, " ")}.`,
        cutOff: false,
      };
  }
}

/** Whether customers' messages reach us, as a problem — or null when they do. */
export function problemFromInbound(state: InboundState): NumberProblem | null {
  if (state === "off") {
    return {
      kind: "messages_off",
      message: `Customers' messages to this number are not reaching Neura Chat, and Meta would not switch them back on. ${RECONNECT_STEP}`,
      cutOff: true,
    };
  }
  if (state === "elsewhere") {
    return {
      kind: "messages_elsewhere",
      message: `Customers' messages to this number are going to another service, so Neura Chat never sees them. ${RECONNECT_STEP}`,
      cutOff: true,
    };
  }
  return null;
}

// --- Meta's own notices about an account ----------------------------------

export interface AccountNotice {
  field: string;
  event: string | null;
  /** Digits of the number Meta named, when it named one. */
  phoneDigits: string | null;
  problem: NumberProblem | null;
}

const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

export const digitsOf = (value: string | null | undefined): string =>
  (value ?? "").replace(/\D/g, "");

/**
 * Reads a webhook change Meta sends about the account rather than a
 * message: access removed, account deleted or disabled, a policy strike,
 * a quality flag.
 *
 * These are the only first-hand record of why a number stopped working.
 * They used to be dropped unread, which is why a disconnect could only
 * ever be guessed at afterwards.
 */
export function readAccountNotice(field: string, value: unknown): AccountNotice {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const event = str(v.event)?.toUpperCase() ?? null;
  const phoneDigits =
    digitsOf(str(v.phone_number) ?? str(v.display_phone_number)) || null;

  const notice = (problem: NumberProblem | null): AccountNotice => ({
    field,
    event,
    phoneDigits,
    problem,
  });

  if (field === "account_update") {
    switch (event) {
      case "PARTNER_APP_UNINSTALLED":
      case "PARTNER_REMOVED":
      case "ACCOUNT_OFFBOARDED":
        return notice({
          kind: "account_removed",
          message: `Neura Chat's access to this WhatsApp account was removed in Meta, so this number can no longer send or receive here. ${RECONNECT_STEP}`,
          cutOff: true,
        });
      case "ACCOUNT_DELETED":
        return notice({
          kind: "account_removed",
          message: `This WhatsApp account was deleted in Meta, so this number can no longer send or receive here. ${RECONNECT_STEP}`,
          cutOff: true,
        });
      case "DISABLED_UPDATE": {
        const ban = v.ban_info && typeof v.ban_info === "object" ? (v.ban_info as Record<string, unknown>) : {};
        const state = str(ban.waba_ban_state)?.toUpperCase() ?? "";
        if (state === "DISABLE") {
          return notice({
            kind: "account_disabled",
            message:
              "Meta has disabled this WhatsApp account, so this number cannot send or receive. Appeal from Meta Business Suite → Account Quality.",
            cutOff: true,
          });
        }
        if (state === "SCHEDULE_FOR_DISABLE") {
          return notice({
            kind: "warning",
            message:
              "Meta has warned it will disable this WhatsApp account. Check Meta Business Suite → Account Quality now to stop it.",
            cutOff: false,
          });
        }
        return notice(null);
      }
      case "ACCOUNT_VIOLATION": {
        const info =
          v.violation_info && typeof v.violation_info === "object"
            ? (v.violation_info as Record<string, unknown>)
            : {};
        const type = str(info.violation_type);
        return notice({
          kind: "warning",
          message: `Meta reported a policy problem on this WhatsApp account${
            type ? ` (${type.toLowerCase().replace(/_/g, " ")})` : ""
          }. Repeated problems can get it disabled — see Meta Business Suite → Account Quality.`,
          cutOff: false,
        });
      }
      case "ACCOUNT_RESTRICTION":
        return notice({
          kind: "warning",
          message:
            "Meta has restricted what this WhatsApp account can send. See Meta Business Suite → Account Quality for how long.",
          cutOff: false,
        });
      default:
        return notice(null);
    }
  }

  if (field === "phone_number_quality_update" && (event === "FLAGGED" || event === "DOWNGRADE")) {
    return notice({
      kind: "warning",
      message:
        event === "FLAGGED"
          ? "Meta has flagged this number for low quality. It still works, but its daily sending limit will not grow while flagged."
          : "Meta has lowered this number's daily sending limit because of its quality rating.",
      cutOff: false,
    });
  }

  return notice(null);
}

// --- telling cut-offs apart on the card ------------------------------------

/**
 * Every sentence that means customers are cut off.
 *
 * The card stores the sentence, not the kind, so the dashboard warning
 * recognises a cut-off by its wording. The daily check rewrites the
 * sentence every morning, so a wording change here catches up within a day.
 */
const CUT_OFF_SENTENCES = new Set<string>(
  [
    LOST_ACCESS,
    LOGIN_EXPIRED,
    UNREADABLE_LOGIN,
    problemFromStatus("PENDING"),
    problemFromStatus("DISCONNECTED"),
    problemFromStatus("MIGRATED"),
    problemFromStatus("BANNED"),
    problemFromInbound("off"),
    problemFromInbound("elsewhere"),
    readAccountNotice("account_update", { event: "PARTNER_REMOVED" }).problem,
    readAccountNotice("account_update", { event: "ACCOUNT_DELETED" }).problem,
    readAccountNotice("account_update", {
      event: "DISABLED_UPDATE",
      ban_info: { waba_ban_state: "DISABLE" },
    }).problem,
  ]
    .filter((problem): problem is NumberProblem => Boolean(problem?.cutOff))
    .map((problem) => problem.message)
);

export function isCutOffMessage(message: string | null | undefined): boolean {
  return Boolean(message && CUT_OFF_SENTENCES.has(message));
}

/**
 * Dedupe key for the owner's email: once per number, per kind of problem,
 * per calendar month. Enough to be told; not a daily nag about a test
 * number nobody uses.
 */
export function alertKey(connectionId: string, kind: ProblemKind, now: Date): string {
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  return `number-alert:${connectionId}:${kind}:${month}`;
}

// --- disconnecting ----------------------------------------------------------

const SET_ASIDE = "disconnected:";

/**
 * The number id a disconnected row keeps, so the real one is free again.
 *
 * Number ids are unique across the platform, so a disconnected row holding
 * on to its id would stop that number ever being connected again. Stamped
 * with the time so disconnecting the same number twice cannot collide.
 */
export function setAsideNumberId(phoneNumberId: string, now: Date = new Date()): string {
  if (isSetAside(phoneNumberId)) return phoneNumberId;
  return `${SET_ASIDE}${now.getTime()}:${phoneNumberId}`;
}

export function isSetAside(phoneNumberId: string | null | undefined): boolean {
  return Boolean(phoneNumberId?.startsWith(SET_ASIDE));
}
