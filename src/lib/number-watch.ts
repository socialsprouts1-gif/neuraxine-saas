import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken } from "@/lib/crypto";
import {
  describeMetaError,
  getPhoneNumber,
  InvalidAccessTokenError,
  MetaApiError,
  metaErrorDetail,
  type MetaPhoneNumber,
} from "@/lib/meta-whatsapp";
import { ensureIncomingMessages, type InboundResult } from "@/lib/inbound-subscription";
import { sendEmail } from "@/lib/email";
import { numberAlertEmail } from "@/lib/email-templates";
import { ownerEmail } from "@/lib/billing-emails";
import {
  alertKey,
  problemFromInbound,
  problemFromMetaError,
  problemFromStatus,
  UNREADABLE_LOGIN,
  type NumberProblem,
} from "@/lib/number-problems";
import { gatherHealth, storeHealth } from "@/lib/account-health-server";

// Keeps every WhatsApp number honest, every day, for every workspace.
//
// A number can stop working on Meta's side without anything here noticing:
// access removed in Business settings, the number moved to another account,
// the account dropping our app from its message subscriptions. Until now
// the first sign was a customer asking why nobody answered. This asks Meta
// about each number, repairs what can be repaired without a person (the
// message subscription), writes what cannot onto the number's card, and
// tells the workspace owner by email.

type Admin = ReturnType<typeof createAdminClient>;

export interface CheckableNumber {
  id: string;
  wabaId: string;
  phoneNumberId: string;
  metaAppId: string | null;
  accessToken: string;
}

export interface Inspection {
  number: MetaPhoneNumber | null;
  inbound: InboundResult | null;
  problem: NumberProblem | null;
}

/** Asks Meta about one number. Never throws. */
export async function inspectNumber(target: CheckableNumber): Promise<Inspection> {
  let number: MetaPhoneNumber;
  try {
    number = await getPhoneNumber(target.phoneNumberId, target.accessToken);
  } catch (error) {
    if (error instanceof MetaApiError) {
      const detail = metaErrorDetail(error.body);
      return {
        number: null,
        inbound: null,
        problem: problemFromMetaError(
          detail.code,
          detail.subcode,
          describeMetaError(error.status, error.body)
        ),
      };
    }
    if (error instanceof InvalidAccessTokenError) {
      return { number: null, inbound: null, problem: UNREADABLE_LOGIN };
    }
    // A network failure says nothing about the number. Recorded, never
    // treated as a cut-off, so a blip at Meta emails nobody.
    return {
      number: null,
      inbound: null,
      problem: {
        kind: "meta_error",
        message: "Meta did not answer this time. Neura Chat will check again tomorrow.",
        cutOff: false,
      },
    };
  }

  const inbound = await ensureIncomingMessages(target.wabaId, target.accessToken, target.metaAppId);
  const problem = problemFromStatus(number.status) ?? problemFromInbound(inbound.state);
  return { number, inbound, problem };
}

/** Writes what was found onto the number's card. */
export async function recordInspection(
  supabase: Pick<Admin, "from">,
  id: string,
  inspection: Inspection
): Promise<void> {
  const now = new Date().toISOString();
  const patch: {
    last_checked_at: string;
    last_error: string | null;
    last_error_at: string | null;
    display_phone_number?: string;
    verified_name?: string;
    quality_rating?: string;
  } = {
    last_checked_at: now,
    last_error: inspection.problem?.message ?? null,
    last_error_at: inspection.problem ? now : null,
  };
  // Only what Meta actually returned: an answer missing a field must not
  // blank out a name that is already right.
  if (inspection.number?.display_phone_number) {
    patch.display_phone_number = inspection.number.display_phone_number;
  }
  if (inspection.number?.verified_name) patch.verified_name = inspection.number.verified_name;
  if (inspection.number?.quality_rating) patch.quality_rating = inspection.number.quality_rating;

  const { error } = await supabase.from("waba_connections").update(patch).eq("id", id);
  if (error) console.error("Could not record a number check", error);
}

/**
 * Emails the workspace owner that a number stopped working.
 *
 * Only for problems that cut customers off, and at most once a month per
 * number and kind of problem — the dedupe lives in the email log.
 */
export async function alertOwner(
  admin: Admin,
  target: { id: string; orgId: string; display: string | null },
  problem: NumberProblem
): Promise<boolean> {
  if (!problem.cutOff) return false;

  const to = await ownerEmail(admin, target.orgId);
  if (!to) return false;

  const { data: org } = await admin
    .from("organizations")
    .select("name")
    .eq("id", target.orgId)
    .maybeSingle();

  const result = await sendEmail({
    to,
    orgId: target.orgId,
    kind: "number_alert",
    dedupeKey: alertKey(target.id, problem.kind, new Date()),
    body: (brand) =>
      numberAlertEmail(brand, {
        number: target.display ?? "your WhatsApp number",
        workspace: org?.name?.trim() || "your workspace",
        problem: problem.message,
      }),
  });
  return result.ok && !result.skipped;
}

export interface NumberSweep {
  checked: number;
  /** Numbers whose customer messages had stopped and were switched back on. */
  healed: number;
  problems: number;
  alerted: number;
}

/** The daily job: every active number in every workspace. */
export async function checkAllNumbers(): Promise<NumberSweep> {
  const admin = createAdminClient();
  const startedAt = Date.now();
  // Leaves the rest of the daily run its time. Anything not reached today
  // is first in line tomorrow, because the oldest check goes first.
  const budgetMs = 120_000;

  const { data, error } = await admin
    .from("waba_connections")
    .select("id, org_id, waba_id, phone_number_id, meta_app_id, access_token_encrypted, display_phone_number")
    .eq("status", "active")
    .order("last_checked_at", { ascending: true, nullsFirst: true })
    .limit(500);
  if (error) throw new Error(error.message);

  const sweep: NumberSweep = { checked: 0, healed: 0, problems: 0, alerted: 0 };

  for (const row of data ?? []) {
    if (Date.now() - startedAt > budgetMs) break;
    sweep.checked += 1;

    let inspection: Inspection;
    let accessToken: string | null = null;
    try {
      accessToken = decryptToken(row.access_token_encrypted);
      inspection = await inspectNumber({
        id: row.id,
        wabaId: row.waba_id,
        phoneNumberId: row.phone_number_id,
        metaAppId: row.meta_app_id,
        accessToken,
      });
    } catch {
      // Only decryption can throw here; inspectNumber never does.
      inspection = { number: null, inbound: null, problem: UNREADABLE_LOGIN };
    }

    await recordInspection(admin, row.id, inspection);

    // The account health checklist, refreshed with what was just asked,
    // so the Numbers page and the admin view show this morning's answer.
    // A morning Meta did not answer keeps yesterday's snapshot.
    if (inspection.number && accessToken) {
      const gathered = await gatherHealth(
        admin,
        {
          id: row.id,
          orgId: row.org_id,
          wabaId: row.waba_id,
          phoneNumberId: row.phone_number_id,
          metaAppId: row.meta_app_id,
          accessToken,
        },
        { number: inspection.number, inbound: inspection.inbound }
      );
      if (!gathered.transient) await storeHealth(admin, row.id, gathered.facts);
    } else if (inspection.problem?.cutOff) {
      await storeHealth(admin, row.id, {
        checkedAt: new Date().toISOString(),
        reachable: false,
        reachProblem: inspection.problem.message,
      });
    }

    if (inspection.inbound?.fixed) sweep.healed += 1;

    if (inspection.problem) {
      sweep.problems += 1;
      const sent = await alertOwner(
        admin,
        {
          id: row.id,
          orgId: row.org_id,
          display: inspection.number?.display_phone_number ?? row.display_phone_number,
        },
        inspection.problem
      );
      if (sent) sweep.alerted += 1;
    }
  }

  return sweep;
}
