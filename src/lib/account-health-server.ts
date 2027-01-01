import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  describeMetaError,
  getMessagingLimit,
  getPaymentMethod,
  getPhoneNumber,
  getWabaDetails,
  InvalidAccessTokenError,
  MetaApiError,
  metaErrorDetail,
  type MetaPhoneNumber,
} from "@/lib/meta-whatsapp";
import { ensureIncomingMessages, type InboundResult } from "@/lib/inbound-subscription";
import { probeTemplateManagement } from "@/lib/template-diagnosis";
import { problemFromMetaError, UNREADABLE_LOGIN } from "@/lib/number-problems";
import { countTemplates, type HealthFacts } from "@/lib/account-health";

// Gathers the account health checklist's facts from Meta and stores them
// on the number. Never throws: a question Meta will not answer becomes a
// blank in the snapshot, which the checklist shows as "couldn't check".

type Admin = ReturnType<typeof createAdminClient>;
type Writer = Pick<Admin, "from">;

export interface HealthTarget {
  id: string;
  orgId: string;
  wabaId: string;
  phoneNumberId: string;
  metaAppId: string | null;
  accessToken: string;
}

/** What the caller already asked Meta, so the daily job does not ask twice. */
export interface KnownAnswers {
  number?: MetaPhoneNumber | null;
  inbound?: InboundResult | null;
}

export interface Gathered {
  facts: HealthFacts;
  /**
   * Meta did not answer at all. Says nothing about the account, so the
   * last good snapshot is kept rather than replaced by an alarm.
   */
  transient: boolean;
}

export async function gatherHealth(
  supabase: Writer,
  target: HealthTarget,
  known: KnownAnswers = {},
): Promise<Gathered> {
  const checkedAt = new Date().toISOString();

  let number = known.number ?? null;
  if (!number) {
    try {
      number = await getPhoneNumber(target.phoneNumberId, target.accessToken);
    } catch (error) {
      let reachProblem = "Meta did not answer this time. Press Check now to try again.";
      let transient = true;
      if (error instanceof MetaApiError) {
        const detail = metaErrorDetail(error.body);
        const problem = problemFromMetaError(
          detail.code,
          detail.subcode,
          describeMetaError(error.status, error.body),
        );
        reachProblem = problem.message;
        transient = !problem.cutOff;
      } else if (error instanceof InvalidAccessTokenError) {
        reachProblem = UNREADABLE_LOGIN.message;
        transient = false;
      }
      return { facts: { checkedAt, reachable: false, reachProblem }, transient };
    }
  }

  // One after another: when the login cannot open the account, each of
  // these fails the same way, and Meta counts every call against the app.
  const waba = await getWabaDetails(target.wabaId, target.accessToken).catch(() => null);
  const messagingLimit = await getMessagingLimit(target.phoneNumberId, target.accessToken);
  const hasPaymentMethod = await getPaymentMethod(target.wabaId, target.accessToken);
  const manage = await probeTemplateManagement(target.wabaId, target.accessToken).catch(() => null);
  const inbound =
    known.inbound ??
    (await ensureIncomingMessages(target.wabaId, target.accessToken, target.metaAppId).catch(
      () => null,
    ));

  const { data: templates } = await supabase
    .from("message_templates")
    .select("status, created_at, updated_at")
    .eq("org_id", target.orgId)
    .eq("waba_id", target.wabaId)
    .limit(1000);

  const facts: HealthFacts = {
    checkedAt,
    reachable: true,
    numberStatus: number.status ?? null,
    nameStatus: number.name_status ?? null,
    verifiedName: number.verified_name ?? null,
    businessVerification: waba?.business_verification_status ?? null,
    accountReview: waba?.account_review_status ?? null,
    hasPaymentMethod,
    messagingLimit,
    quality: number.quality_rating ?? null,
    inbound: inbound?.state ?? null,
    inboundFixed: inbound?.fixed ?? null,
    canManageTemplates: manage ? manage.can : null,
    templates: templates ? countTemplates(templates, Date.parse(checkedAt)) : null,
  };
  return { facts, transient: false };
}

/**
 * Saves a snapshot onto the number. Quietly does nothing until SQL part
 * 54 adds the columns, so the rest of a check still lands.
 */
export async function storeHealth(
  supabase: Writer,
  id: string,
  facts: HealthFacts,
): Promise<boolean> {
  const { error } = await supabase
    .from("waba_connections")
    .update({ health: facts, health_checked_at: facts.checkedAt })
    .eq("id", id);
  if (error) {
    if (!/health/.test(error.message)) console.error("Could not store account health", error);
    return false;
  }
  return true;
}
