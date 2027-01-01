"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { plainWriteError } from "@/lib/data-error";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { resolveConnection, listConnections } from "@/lib/connections";
import {
  assistantClaimedMessage,
  assistantHoldingNumber,
  chatbotHoldingNumber,
  claimedMessage,
} from "@/lib/number-claims";
import {
  getPhoneNumber,
  getWabaDetails,
  listWabaPhoneNumbers,
  registerPhoneNumber,
  describeMetaError,
  MetaApiError,
  getConversationalAutomation,
  setConversationalAutomation,
} from "@/lib/meta-whatsapp";
import {
  automationBody,
  cleanStarters,
  readAutomation,
  STARTERS_CACHE_TAG,
} from "@/lib/conversation-starters";
import { healthChecks, headline, type Check } from "@/lib/number-health";
import { probeTemplateManagement } from "@/lib/template-diagnosis";
import { getEmbeddedSignupEnv } from "@/lib/embedded-signup";
import { ensureIncomingMessages } from "@/lib/inbound-subscription";
import { inspectNumber, recordInspection } from "@/lib/number-watch";
import { gatherHealth, storeHealth } from "@/lib/account-health-server";
import type { HealthFacts } from "@/lib/account-health";
import type { ActionResult } from "../actions";

// Managing the set of WhatsApp numbers in a workspace.
//
// The numbers themselves are created by the connect flow; this is what a
// person does with them afterwards — name them, pick which one is used by
// default, and ask Meta what it currently thinks of each.

function refreshScreens() {
  // Every screen that shows a number or a number picker has to re-read.
  for (const path of [
    "/numbers",
    "/integrations",
    "/inbox",
    "/chatbot",
    "/ai-assistant",
    "/campaigns",
  ]) {
    revalidatePath(path);
  }
}

/**
 * Asks Meta what this number is called and how it is rated, and stores it.
 *
 * Without this the app only knows the phone_number_id, so every screen
 * shows a 15-digit id nobody recognises instead of +91 92724 47307.
 */
export async function refreshNumber(
  id: string
): Promise<ActionResult & { inboundFixed?: boolean }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const connection = await resolveConnection(supabase, orgId, { connectionId: id });
  if ("error" in connection) {
    // Kept on the number's card, not only in a note beside the button that
    // is gone on the next page load — otherwise a check that never reached
    // Meta leaves no trace at all.
    await supabase
      .from("waba_connections")
      .update({ last_error: connection.error, last_error_at: new Date().toISOString() })
      .eq("id", id)
      .eq("org_id", orgId);
    refreshScreens();
    return { ok: false, error: connection.error };
  }

  // The same check the daily job runs, so the button and the morning
  // email can never disagree about whether a number works. It also
  // switches customers' messages back on when they have stopped.
  const inspection = await inspectNumber(connection);
  await recordInspection(supabase, id, inspection);
  refreshScreens();

  const fixed = inspection.inbound?.fixed ?? false;
  if (inspection.problem) {
    return { ok: false, error: inspection.problem.message, inboundFixed: fixed };
  }

  const number = inspection.number;
  return {
    ok: true,
    inboundFixed: fixed,
    message: `${number?.display_phone_number ?? "This number"} is connected${
      number?.verified_name ? ` as "${number.verified_name}"` : ""
    } and can send.${
      fixed ? " Customers' messages had stopped reaching Neura Chat — switched back on." : ""
    }`,
  };
}

/** Refreshes every number, for the button at the top of the Numbers screen. */
export async function refreshAllNumbers(): Promise<ActionResult & { checked?: number }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const connections = await listConnections(supabase, orgId);
  let failed = 0;
  let fixed = 0;

  for (const connection of connections) {
    const result = await refreshNumber(connection.id);
    if (!result.ok) failed += 1;
    if (result.inboundFixed) fixed += 1;
  }

  refreshScreens();
  const checked =
    failed > 0
      ? `Checked ${connections.length}, ${failed} need${failed === 1 ? "s" : ""} attention.`
      : `Checked ${connections.length} number${connections.length === 1 ? "" : "s"}.`;
  const repaired =
    fixed > 0
      ? ` Turned incoming messages back on for ${fixed} number${fixed === 1 ? "" : "s"}.`
      : "";
  return {
    ok: true,
    checked: connections.length,
    message: checked + repaired,
  };
}

/**
 * Chooses the number used when nothing more specific applies.
 *
 * The old default is cleared first: a unique index allows one per
 * workspace, so setting a second without clearing the first fails on the
 * constraint rather than switching.
 */
export async function setDefaultNumber(id: string): Promise<ActionResult> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can change the default number." };
  }

  const supabase = await createClient();

  const { data: target } = await supabase
    .from("waba_connections")
    .select("id, status")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!target) return { ok: false, error: "That number is not in this workspace." };
  if (target.status !== "active") {
    return { ok: false, error: "Only an active number can be the default." };
  }

  await supabase
    .from("waba_connections")
    .update({ is_default: false })
    .eq("org_id", orgId)
    .eq("is_default", true);

  const { error } = await supabase
    .from("waba_connections")
    .update({ is_default: true })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  refreshScreens();
  return { ok: true, message: "Default number updated." };
}

/** A name the team recognises: "Support", "Sales", "Test number". */
export async function renameNumber(id: string, label: string): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const { error } = await supabase
    .from("waba_connections")
    .update({ label: label.trim().slice(0, 40) || null })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  refreshScreens();
  return { ok: true, message: "Renamed." };
}

/** The things that can be pinned to one number. */
export type Pinnable = "chatbot" | "assistant" | "automation" | "campaign";

/**
 * Pins a bot, assistant or campaign to one number — or unpins it.
 *
 * Null means "any number", and it is the right default: a workspace that
 * has only ever had one number should not have to attach it to every bot
 * before anything replies.
 */
export async function setAutomationNumber(
  kind: Pinnable,
  id: string,
  connectionId: string | null
): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  if (connectionId) {
    const { data: owned } = await supabase
      .from("waba_connections")
      .select("id")
      .eq("id", connectionId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!owned) return { ok: false, error: "That number is not in this workspace." };

    // One active chatbot per number. Checked here as well as in the
    // picker, because the picker only greys the option out — and an
    // action that trusts its own form is an action with no rule at all.
    if (kind === "chatbot") {
      const holder = await chatbotHoldingNumber(supabase, orgId, connectionId, id);
      if (holder) return { ok: false, error: claimedMessage(holder.name) };
    }
  }

  // One live assistant per number — "any number" included, since two live
  // assistants there means one of them never answers. A paused one can
  // move anywhere; the check happens again when it is switched on.
  if (kind === "assistant") {
    const { data: own } = await supabase
      .from("ai_assistants")
      .select("is_active")
      .eq("id", id)
      .eq("org_id", orgId)
      .maybeSingle();
    if (own?.is_active) {
      const holder = await assistantHoldingNumber(supabase, orgId, connectionId, id);
      if (holder) return { ok: false, error: assistantClaimedMessage(holder.name, !connectionId) };
    }
  }

  // Written out per table rather than through a lookup: each table has its
  // own Update type, and a computed table name collapses them to never.
  const patch = { connection_id: connectionId };
  const { error } =
    kind === "chatbot"
      ? await supabase.from("chatbot_flows").update(patch).eq("id", id).eq("org_id", orgId)
      : kind === "assistant"
        ? await supabase.from("ai_assistants").update(patch).eq("id", id).eq("org_id", orgId)
        : kind === "automation"
          ? await supabase.from("automation_flows").update(patch).eq("id", id).eq("org_id", orgId)
          : await supabase.from("campaigns").update(patch).eq("id", id).eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  refreshScreens();
  return { ok: true, message: connectionId ? "Number set." : "Now runs on any number." };
}


/**
 * Turns the number on for the Cloud API.
 *
 * A number can be on the account with every credential valid and still be
 * unregistered — WhatsApp then tells anyone who opens the chat that the
 * business is "not on WhatsApp", and no message reaches it. This is what
 * fixes that, and there is nowhere else in the product to do it.
 */
export async function registerNumber(id: string, pin: string): Promise<ActionResult> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can register a number." };
  }

  const cleaned = pin.replace(/\D/g, "");
  if (cleaned.length !== 6) {
    return {
      ok: false,
      error: "The PIN is the 6-digit two-step verification PIN from Meta, not your password.",
    };
  }

  const supabase = await createClient();
  const connection = await resolveConnection(supabase, orgId, { connectionId: id });
  if ("error" in connection) return { ok: false, error: connection.error };

  try {
    await registerPhoneNumber(connection.phoneNumberId, connection.accessToken, cleaned);
  } catch (error) {
    const reason =
      error instanceof MetaApiError
        ? describeMetaError(error.status, error.body)
        : error instanceof Error
          ? error.message
          : "Meta refused the registration.";

    await supabase
      .from("waba_connections")
      .update({ last_error: reason, last_error_at: new Date().toISOString() })
      .eq("id", id)
      .eq("org_id", orgId);

    refreshScreens();
    return { ok: false, error: reason };
  }

  // Read it straight back: registration is asynchronous enough that a
  // success here does not on its own mean the number is CONNECTED.
  return refreshNumber(id);
}

/**
 * Asks Meta about the account this number sends from, and reports back.
 *
 * refreshNumber asks about the number. This asks about the account behind
 * it, which is where every gate that blocks templates, campaigns and Flow
 * publishing actually lives.
 *
 * The reason it exists: Meta Business Suite shows one account at a time,
 * a portfolio routinely holds several with the same name, and the
 * WhatsApp Business app sits in the same list as the Cloud API accounts.
 * Somebody can look at a verified account with a card on it, next to a
 * green tick, and be looking at a different account from the one the app
 * sends from — and there is nothing on that screen to say so. This reads
 * the same fields back for the exact WABA id in the connection.
 */
export async function checkNumberHealth(
  id: string
): Promise<ActionResult & { checks?: Check[]; wabaId?: string; headline?: string }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const connection = await resolveConnection(supabase, orgId, { connectionId: id });
  if ("error" in connection) return { ok: false, error: connection.error };

  const { wabaId, phoneNumberId, accessToken } = connection;

  // Sequential rather than Promise.all: when the token cannot open the
  // account at all, the other two calls fail the same way, and three
  // copies of one error is a worse answer than one.
  let numbers: Awaited<ReturnType<typeof listWabaPhoneNumbers>>;
  try {
    numbers = await listWabaPhoneNumbers(wabaId, accessToken);
  } catch (error) {
    return {
      ok: false,
      error: `Meta would not open WhatsApp Business Account ${wabaId} with this token. ${
        error instanceof MetaApiError
          ? describeMetaError(error.status, error.body)
          : "Meta did not answer."
      }`,
    };
  }

  // Both are best-effort: a send-only token reads the number but not the
  // account's settings, and reporting nothing for those fields is more
  // honest than failing the whole check over them.
  const waba = await getWabaDetails(wabaId, accessToken).catch(() => null);
  const number = await getPhoneNumber(phoneNumberId, accessToken).catch(() => null);

  // Asked, not assumed. Sending and managing templates are separate
  // permissions, so a green inbox says nothing about whether a template
  // can be created here.
  const manage = await probeTemplateManagement(wabaId, accessToken).catch(() => null);

  const inbound = await ensureIncomingMessages(wabaId, accessToken, connection.metaAppId);

  const checks = healthChecks({
    wabaId,
    phoneNumberId,
    numberOnWaba: numbers.some((entry) => entry.id === phoneNumberId),
    wabaNumbers: numbers.map((entry) => entry.display_phone_number ?? entry.id),
    businessVerification: waba?.business_verification_status ?? null,
    accountReview: waba?.account_review_status ?? null,
    qualityRating: number?.quality_rating ?? null,
    platformType: number?.platform_type ?? null,
    numberStatus: number?.status ?? null,
    wabaName: waba?.name ?? null,
    ownershipType: waba?.ownership_type ?? null,
    canManageTemplates: manage ? manage.can : null,
    manageProblem: manage && manage.can === false ? manage.why : null,
    connectionAppId: connection.metaAppId,
    deploymentAppId: getEmbeddedSignupEnv()?.appId ?? null,
    inbound: inbound.state,
    inboundFixed: inbound.fixed,
  });

  return { ok: true, checks, wabaId, headline: headline(checks) };
}

/**
 * Runs the account health checklist for one number now, and saves it so
 * the Numbers page shows it until the next daily check.
 */
export async function checkAccountHealth(
  id: string
): Promise<ActionResult & { facts?: HealthFacts; saved?: boolean }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const connection = await resolveConnection(supabase, orgId, { connectionId: id });
  if ("error" in connection) return { ok: false, error: connection.error };

  const { facts, transient } = await gatherHealth(supabase, {
    id,
    orgId,
    wabaId: connection.wabaId,
    phoneNumberId: connection.phoneNumberId,
    metaAppId: connection.metaAppId,
    accessToken: connection.accessToken,
  });
  // A check Meta never answered is shown, not saved over the last good one.
  const saved = transient ? false : await storeHealth(supabase, id, facts);
  revalidatePath("/numbers");
  return { ok: true, facts, saved };
}

/** The questions customers can tap on this number, as Meta has them now. */
export async function loadStarters(
  id: string
): Promise<ActionResult & { starters?: string[] }> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const connection = await resolveConnection(supabase, orgId, { connectionId: id });
  if ("error" in connection) return { ok: false, error: connection.error };

  try {
    const current = readAutomation(
      await getConversationalAutomation(connection.phoneNumberId, connection.accessToken)
    );
    return { ok: true, starters: current.starters };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof MetaApiError
          ? describeMetaError(error.status, error.body)
          : "WhatsApp didn't answer. Try again in a minute.",
    };
  }
}

/**
 * Sets the questions customers can tap when they open a chat with this
 * number. An empty list takes them away.
 */
export async function saveStarters(
  id: string,
  input: string[]
): Promise<ActionResult & { starters?: string[] }> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can change these questions." };
  }

  const { starters, problems } = cleanStarters(Array.isArray(input) ? input : []);
  if (problems.length > 0) return { ok: false, error: problems.join(" ") };

  const supabase = await createClient();
  const connection = await resolveConnection(supabase, orgId, { connectionId: id });
  if ("error" in connection) return { ok: false, error: connection.error };

  try {
    // Read first: the commands and welcome switch are written in the same
    // request, and whatever is set there already is kept.
    const current = readAutomation(
      await getConversationalAutomation(connection.phoneNumberId, connection.accessToken)
    );
    await setConversationalAutomation(
      connection.phoneNumberId,
      connection.accessToken,
      automationBody(current, starters)
    );
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof MetaApiError
          ? describeMetaError(error.status, error.body)
          : "WhatsApp didn't answer. Try again in a minute.",
    };
  }

  // The website's WhatsApp button shows the same questions.
  revalidateTag(STARTERS_CACHE_TAG, { expire: 0 });
  return {
    ok: true,
    starters,
    message:
      starters.length === 0
        ? "Questions removed."
        : "Saved. New customers see these the first time they open a chat with this number.",
  };
}
