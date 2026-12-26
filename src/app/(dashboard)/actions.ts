"use server";

import { randomBytes } from "node:crypto";
import { plainWriteError } from "@/lib/data-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { loadEntitlement, loadUsage } from "@/lib/entitlement";
import { checkLimit } from "@/lib/limits";
import { parseContactsCsv } from "@/lib/csv-contacts";
import { resolveConnection } from "@/lib/connections";
import { encryptToken, decryptToken } from "@/lib/crypto";
import { checkAccessToken } from "@/lib/access-token";
import { diagnoseTemplateAccess } from "@/lib/template-diagnosis";
import { ensureIncomingMessages } from "@/lib/inbound-subscription";
import { setAsideNumberId } from "@/lib/number-problems";
import { headers } from "next/headers";
import {
  EMBEDDED_SIGNUP_SETUP_MESSAGE,
  createSignupState,
  embeddedSignupUrl,
  type SignupMode,
  getEmbeddedSignupEnv,
  wabaScopesForToken,
} from "@/lib/embedded-signup";
import {
  MetaApiError,
  InvalidAccessTokenError,
  describeMetaError,
  getPhoneNumber,
  getWabaDetails,
  createMessageTemplate,
} from "@/lib/meta-whatsapp";

export interface ActionResult {
  ok: boolean;
  error?: string;
  message?: string;
}

// Every action re-derives the org server-side from the session. The org is
// never taken from the form, so a tampered payload cannot write into another
// tenant even before RLS gets involved.

export async function connectWaba(formData: FormData): Promise<ActionResult> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can connect a WhatsApp number." };
  }

  const wabaId = String(formData.get("waba_id") ?? "").trim();
  const phoneNumberId = String(formData.get("phone_number_id") ?? "").trim();
  const metaAppId = String(formData.get("meta_app_id") ?? "").trim();
  const accessTokenRaw = String(formData.get("access_token") ?? "");

  if (!wabaId || !phoneNumberId || !metaAppId || !accessTokenRaw.trim()) {
    return { ok: false, error: "All fields are required." };
  }

  // A token carrying a smart quote or an em dash cannot go in an HTTP header,
  // so it would be stored happily and then fail every send with a TypeError
  // naming a character index. Refuse it here, where the paste just happened
  // and the fix is obvious.
  const check = checkAccessToken(accessTokenRaw);
  if (!check.ok) return { ok: false, error: check.error! };
  const accessToken = check.token!;

  let encrypted: string;
  try {
    encrypted = encryptToken(accessToken);
  } catch (err) {
    // Surface the real reason. Swallowing it made a missing variable and a
    // mis-pasted one look identical, which is the difference between "add
    // it" and "fix it".
    return {
      ok: false,
      error: `Can't store the access token securely — ${
        err instanceof Error ? err.message : "encryption failed"
      } Add it in Vercel → Settings → Environment Variables, then redeploy.`,
    };
  }

  const supabase = await createClient();

  // Reuse the existing verify token when this number is already connected.
  // Regenerating it on every save silently breaks a webhook already
  // registered with Meta — reconnecting to rotate an expiring access token
  // would invalidate the handshake, and Meta's only feedback is a generic
  // "couldn't be validated". The token is a handshake secret, not a
  // credential that needs rotating alongside the access token.
  const { data: existing } = await supabase
    .from("waba_connections")
    .select("webhook_verify_token")
    .eq("phone_number_id", phoneNumberId)
    .maybeSingle();

  // How many numbers the plan allows. Checked only when this is a new
  // number — reconnecting one that is already here to rotate its token
  // must not be refused for being over a limit it is already inside.
  if (!existing) {
    const refusal = await numberLimitRefusal(supabase, orgId);
    if (refusal) return { ok: false, error: refusal };
  }

  const { error } = await supabase.from("waba_connections").upsert(
    {
      org_id: orgId,
      waba_id: wabaId,
      phone_number_id: phoneNumberId,
      meta_app_id: metaAppId,
      access_token_encrypted: encrypted,
      // Generated here rather than typed by the user: it is a shared secret
      // Meta echoes back during verification, so it should be unguessable.
      webhook_verify_token:
        existing?.webhook_verify_token ?? randomBytes(24).toString("base64url"),
      status: "active",
    },
    { onConflict: "phone_number_id" }
  );

  if (error) return { ok: false, error: plainWriteError(error) };

  // Pasting a token is the fix for a credential rejection, so clear the
  // recorded failure. Kept out of the upsert above deliberately: these
  // columns are newer than the table, and a database that has not run the
  // latest migration must still be able to store a token — that is the one
  // operation someone needs when their number has stopped sending.
  await supabase
    .from("waba_connections")
    .update({ last_error: null, last_error_at: null })
    .eq("org_id", orgId)
    .eq("phone_number_id", phoneNumberId);

  // Connecting by pasting a token skips the step Meta's own dialog does:
  // asking the account to pass customers' messages on to this app. Without
  // it the number sends fine and no reply ever arrives. Best effort — a
  // refusal here must not undo a connection that can already send.
  await ensureIncomingMessages(wabaId, accessToken, metaAppId).catch(() => null);

  revalidatePath("/settings");
  revalidatePath("/integrations");
  const message = existing
    ? "WhatsApp number updated. The verify token is unchanged, so your webhook stays registered."
    : "WhatsApp number connected.";
  return { ok: true, message: check.warning ?? message };
}

export async function regenerateVerifyToken(formData: FormData): Promise<ActionResult> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can regenerate the verify token." };
  }

  const id = String(formData.get("id") ?? "");
  const supabase = await createClient();
  const { error } = await supabase
    .from("waba_connections")
    .update({ webhook_verify_token: randomBytes(24).toString("base64url") })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/settings");
  return {
    ok: true,
    message: "New verify token generated. Re-register the webhook in Meta with the new value.",
  };
}

export async function disconnectWaba(formData: FormData): Promise<ActionResult> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can disconnect a number." };
  }

  const id = String(formData.get("id") ?? "");
  const supabase = await createClient();

  const { data: row } = await supabase
    .from("waba_connections")
    .select("phone_number_id")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!row) return { ok: false, error: "That number is no longer in this workspace." };

  // Switched off, not deleted. Deleting unlinked every conversation on the
  // number, and a customer who also had an older unlinked conversation made
  // that impossible — so Disconnect failed with an error about names. The
  // row stays as a record: its conversations keep their history, its login
  // is wiped, and its number id is set aside so the same number can be
  // connected again, here or in another workspace.
  const { error } = await supabase
    .from("waba_connections")
    .update({
      status: "disabled",
      access_token_encrypted: "",
      phone_number_id: setAsideNumberId(row.phone_number_id),
      is_default: false,
      last_error: null,
      last_error_at: null,
    })
    .eq("id", id)
    .eq("org_id", orgId);
  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/settings");
  revalidatePath("/integrations");
  revalidatePath("/numbers");
  return { ok: true, message: "Number disconnected." };
}

export async function renameOrganization(formData: FormData): Promise<ActionResult> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can rename the organization." };
  }

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false, error: "Name cannot be empty." };

  const supabase = await createClient();
  const { error } = await supabase.from("organizations").update({ name }).eq("id", orgId);
  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/settings");
  return { ok: true, message: "Organization renamed." };
}

/** How many rows one import may carry. Beyond this it belongs in a job. */
const IMPORT_ROW_LIMIT = 5000;

/**
 * Adds a spreadsheet of contacts in one go.
 *
 * Takes an uploaded .csv or text pasted straight out of a spreadsheet,
 * because half the people with a list have a file and the other half
 * have a column they can copy.
 *
 * Upserts rather than inserts: importing the same list twice updates the
 * names and leaves one row per person, which is what somebody re-running
 * a corrected export expects. It is also why the plan check counts only
 * the numbers that are genuinely new.
 */
export async function importContacts(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const file = formData.get("file");
  const pasted = String(formData.get("pasted") ?? "");
  const countryCode = String(formData.get("country_code") ?? "").replace(/[^\d]/g, "");
  const importTag = String(formData.get("import_tag") ?? "").trim();

  let text = pasted.trim();
  if (!text && file instanceof File && file.size > 0) {
    // 5 MB is far more than a contact list needs and small enough that
    // reading it into memory cannot hurt anybody.
    if (file.size > 5_000_000) {
      return { ok: false, error: "That file is larger than 5 MB. Split it and import in parts." };
    }
    text = (await file.text()).trim();
  }

  if (!text) {
    return { ok: false, error: "Choose a CSV file, or paste the rows into the box." };
  }

  const parsed = parseContactsCsv(text, {
    defaultCountryCode: countryCode || undefined,
    extraTags: importTag ? [importTag] : [],
  });

  if (parsed.contacts.length === 0) {
    const first = parsed.problems[0];
    return {
      ok: false,
      error: first
        ? `Nothing could be imported. The first problem is on line ${first.line}: ${first.problem}.`
        : "No contacts were found in that file. The first column should hold the WhatsApp number.",
    };
  }

  if (parsed.contacts.length > IMPORT_ROW_LIMIT) {
    return {
      ok: false,
      error: `That file holds ${parsed.contacts.length} contacts. Import up to ${IMPORT_ROW_LIMIT} at a time.`,
    };
  }

  const supabase = await createClient();

  // Which of these are already here. Counted before the plan check,
  // because re-importing a list that is already saved uses no allowance
  // and refusing it would be nonsense.
  const numbers = parsed.contacts.map((contact) => contact.waId);
  const existing = new Set<string>();
  for (let start = 0; start < numbers.length; start += 500) {
    const { data } = await supabase
      .from("contacts")
      .select("wa_id")
      .eq("org_id", orgId)
      .in("wa_id", numbers.slice(start, start + 500));
    for (const row of data ?? []) existing.add(row.wa_id);
  }

  const fresh = parsed.contacts.length - existing.size;

  const [entitlement, usage] = await Promise.all([
    loadEntitlement(supabase, orgId),
    loadUsage(supabase, orgId),
  ]);
  const room = checkLimit("contacts", entitlement.limits.contact_limit, usage.contacts, fresh);
  if (!room.ok) {
    return {
      ok: false,
      error:
        room.reason ??
        `This import would add ${fresh} contacts, which is more than your plan allows.`,
    };
  }

  // In batches, so one oversized request cannot fail the whole import.
  let saved = 0;
  for (let start = 0; start < parsed.contacts.length; start += 500) {
    const batch = parsed.contacts.slice(start, start + 500).map((contact) => ({
      org_id: orgId,
      wa_id: contact.waId,
      name: contact.name,
      tags: contact.tags,
    }));

    const { error } = await supabase
      .from("contacts")
      .upsert(batch, { onConflict: "org_id,wa_id" });

    if (error) {
      return {
        ok: false,
        error:
          saved > 0
            ? `${saved} contacts were imported, then it stopped: ${error.message}`
            : error.message,
      };
    }
    saved += batch.length;
  }

  revalidatePath("/contacts");

  // The count of what did not arrive matters as much as what did. A
  // silent "imported 180" against a file of 200 is how a business finds
  // out months later that twenty customers were never messaged.
  const notes: string[] = [];
  if (parsed.duplicates > 0) {
    notes.push(`${parsed.duplicates} repeated number${parsed.duplicates === 1 ? "" : "s"} skipped`);
  }
  if (parsed.problems.length > 0) {
    const sample = parsed.problems
      .slice(0, 3)
      .map((problem) => `line ${problem.line}: ${problem.problem}`)
      .join("; ");
    notes.push(
      `${parsed.problems.length} row${parsed.problems.length === 1 ? "" : "s"} could not be read (${sample}${parsed.problems.length > 3 ? "; …" : ""})`
    );
  }

  const added = fresh;
  const updated = saved - fresh;

  return {
    ok: true,
    message:
      `Imported ${saved} contact${saved === 1 ? "" : "s"} — ${added} new` +
      (updated > 0 ? `, ${updated} already on file and updated` : "") +
      (notes.length > 0 ? `. ${notes.join(". ")}.` : "."),
  };
}

export async function createContact(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const waId = String(formData.get("wa_id") ?? "").replace(/[^\d]/g, "");
  const name = String(formData.get("name") ?? "").trim();
  const tags = String(formData.get("tags") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  if (!waId) return { ok: false, error: "A WhatsApp number is required (digits only, with country code)." };

  const supabase = await createClient();

  // The plan's contact allowance. Checked before the insert rather than
  // relying on a database constraint, so the answer is a sentence about
  // the plan rather than a unique-violation code.
  const [entitlement, usage] = await Promise.all([
    loadEntitlement(supabase, orgId),
    loadUsage(supabase, orgId),
  ]);
  const room = checkLimit("contacts", entitlement.limits.contact_limit, usage.contacts);
  if (!room.ok) return { ok: false, error: room.reason ?? "No room for another contact." };
  const { error } = await supabase
    .from("contacts")
    .upsert({ org_id: orgId, wa_id: waId, name: name || null, tags }, { onConflict: "org_id,wa_id" });

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/contacts");
  return { ok: true, message: "Contact saved." };
}

export async function deleteContact(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "");

  const supabase = await createClient();
  const { error } = await supabase.from("contacts").delete().eq("id", id).eq("org_id", orgId);
  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/contacts");
  return { ok: true, message: "Contact deleted." };
}

export async function createAutomation(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const name = String(formData.get("name") ?? "").trim();
  const triggerType = String(formData.get("trigger_type") ?? "keyword");
  const keyword = String(formData.get("keyword") ?? "").trim();
  const reply = String(formData.get("reply") ?? "").trim();

  if (!name) return { ok: false, error: "Automation name is required." };
  if (triggerType === "keyword" && !keyword) {
    return { ok: false, error: "A keyword is required for keyword triggers." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("automation_flows").insert({
    org_id: orgId,
    name,
    trigger_type: triggerType,
    trigger_config: triggerType === "keyword" ? { keyword } : {},
    actions_json: reply ? [{ type: "send_text", body: reply }] : [],
    is_active: true,
  });

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/automations");
  return { ok: true, message: "Automation created." };
}

export async function toggleAutomation(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const id = String(formData.get("id") ?? "");
  const isActive = String(formData.get("is_active") ?? "") === "true";

  const supabase = await createClient();
  const { error } = await supabase
    .from("automation_flows")
    .update({ is_active: !isActive })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/automations");
  return { ok: true };
}

export async function createSupportTicket(formData: FormData): Promise<ActionResult> {
  const { orgId, user } = await requireOrg();

  const subject = String(formData.get("subject") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const priority = String(formData.get("priority") ?? "normal");

  if (!subject || !body) return { ok: false, error: "Subject and message are required." };

  const supabase = await createClient();
  const { error } = await supabase.from("support_tickets").insert({
    org_id: orgId,
    created_by: user.id,
    subject,
    body,
    priority: priority as "low" | "normal" | "high" | "urgent",
  });

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/settings");
  return { ok: true, message: "Support ticket raised." };
}

// ---------------------------------------------------------------- Inbox

/** Marks a thread read for the whole team. Unread is derived from this. */
export async function markConversationRead(id: string): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("conversations")
    .update({ last_read_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  return { ok: true };
}

/** Hands a thread to a teammate, or back to the unassigned pile. */
export async function assignConversation(
  id: string,
  userId: string | null
): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  if (userId) {
    // Assigning to someone outside the org would hide the thread from
    // everyone who can actually see it.
    const { data: member } = await supabase
      .from("org_members")
      .select("user_id")
      .eq("org_id", orgId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!member) return { ok: false, error: "That person is not in this workspace." };
  }

  const { error } = await supabase
    .from("conversations")
    .update({ assigned_to: userId })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/inbox");
  return { ok: true, message: userId ? "Assigned." : "Unassigned." };
}

export async function setConversationStatus(
  id: string,
  status: "open" | "pending" | "resolved" | "closed"
): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();
  const { error } = await supabase
    .from("conversations")
    .update({ status })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/inbox");
  return { ok: true, message: `Marked ${status}.` };
}

/** Renames the person behind a thread — the pencil beside their name. */
export async function renameContact(id: string, name: string): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: "Give the contact a name." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("contacts")
    .update({ name: trimmed, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/inbox");
  return { ok: true, message: "Contact renamed." };
}

/**
 * The opt-in switch in the thread header.
 *
 * Opting out stops campaigns and broadcasts reaching this person. It does
 * not gag a reply inside an open service window — that is a response to a
 * message they sent, and withholding it would be the rude read of consent.
 */
export async function setContactOptIn(id: string, optedIn: boolean): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const { error } = await supabase
    .from("contacts")
    .update({
      opted_out: !optedIn,
      opted_out_at: optedIn ? null : new Date().toISOString(),
      opt_out_reason: optedIn ? null : "Set from the inbox",
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };
  revalidatePath("/inbox");
  return { ok: true, message: optedIn ? "Opted in." : "Opted out of campaigns." };
}

export async function toggleConversationBot(formData: FormData): Promise<ActionResult> {
  const { orgId } = await requireOrg();

  const id = String(formData.get("id") ?? "");
  const enable = String(formData.get("bot_enabled") ?? "") !== "true";

  const supabase = await createClient();
  const { error } = await supabase
    .from("conversations")
    // Turning the bot back on also clears any half-finished flow, so it
    // resumes by matching the next message fresh rather than replying from
    // wherever the customer abandoned it before a human stepped in.
    .update({
      bot_enabled: enable,
      bot_flow_id: null,
      bot_node_id: null,
      status: enable ? "open" : "pending",
    })
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: plainWriteError(error) };

  revalidatePath("/inbox");
  return {
    ok: true,
    message: enable ? "Automated replies resumed." : "Automated replies paused for this chat.",
  };
}

/**
 * Asks Meta whether the stored credentials can actually act on this number.
 *
 * Every credential fault so far — an expired token, a token mangled by
 * autocorrect, a System User without the WhatsApp Account assigned — could
 * only be discovered by sending a real message to a real phone and then
 * reading the server logs. This does the same permission check against the
 * same object without sending anything, and reports what Meta said.
 */
export async function verifyWabaConnection(formData: FormData): Promise<ActionResult> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can test the connection." };
  }

  const id = String(formData.get("id") ?? "");
  const supabase = await createClient();

  const { data: connection, error } = await supabase
    .from("waba_connections")
    .select("id, phone_number_id, waba_id, meta_app_id, access_token_encrypted")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (error || !connection) {
    return { ok: false, error: error?.message ?? "That connection no longer exists." };
  }

  let accessToken: string;
  try {
    accessToken = decryptToken(connection.access_token_encrypted);
  } catch (err) {
    return {
      ok: false,
      error: `The stored token could not be decrypted — ${
        err instanceof Error ? err.message : "unknown error"
      }. Paste it again with Update access token.`,
    };
  }

  try {
    const number = await getPhoneNumber(connection.phone_number_id, accessToken);

    // Proof the credentials work, so any recorded failure is stale — and
    // keep what Meta said, so every screen can show +91 92724 47307 rather
    // than the 15-digit id nobody recognises.
    await supabase
      .from("waba_connections")
      .update({
        display_phone_number: number.display_phone_number ?? null,
        verified_name: number.verified_name ?? null,
        quality_rating: number.quality_rating ?? null,
        last_checked_at: new Date().toISOString(),
        last_error: null,
        last_error_at: null,
      })
      .eq("id", connection.id);
    revalidatePath("/integrations");
    revalidatePath("/numbers");

    const name = number.verified_name ? ` as "${number.verified_name}"` : "";
    const shown = number.display_phone_number ? ` (${number.display_phone_number})` : "";
    const quality = number.quality_rating ? ` Quality rating: ${number.quality_rating}.` : "";

    // Sending works off the phone number id alone, so everything above can
    // pass with a waba_id that belongs to a different account entirely.
    // Templates and flows are the only things that read it, which is why a
    // wrong one stays invisible until the first template comes back refused
    // with an error that names nothing. Check it here instead.
    const problem = await diagnoseTemplateAccess({
      wabaId: connection.waba_id,
      phoneNumberId: connection.phone_number_id,
      appId: connection.meta_app_id,
      accessToken,
    });
    // Sending works off the phone number id alone, so it proves nothing
    // about the account the template would be created on.
    const waba = problem ? `This number sends fine, but ${problem[0].toLowerCase()}${problem.slice(1)}` : null;

    if (waba) {
      await supabase
        .from("waba_connections")
        .update({ last_error: waba, last_error_at: new Date().toISOString() })
        .eq("id", connection.id);
      revalidatePath("/integrations");
      revalidatePath("/numbers");
      return { ok: false, error: waba };
    }

    return {
      ok: true,
      message: `Meta accepted the token and returned this number${shown}${name}.${quality} The WhatsApp Business Account checks out too, so sending and templates should both work.`,
    };
  } catch (err) {
    const message =
      err instanceof MetaApiError
        ? describeMetaError(err.status, err.body)
        : err instanceof InvalidAccessTokenError
          ? err.message
          : `Could not reach Meta — ${err instanceof Error ? err.message : "unknown error"}.`;

    await supabase
      .from("waba_connections")
      .update({ last_error: message, last_error_at: new Date().toISOString() })
      .eq("id", connection.id);
    revalidatePath("/integrations");

    return { ok: false, error: message };
  }
}

/**
 * Checks the stored WABA is real and actually holds this number.
 *
 * Returns a sentence when something is wrong, null when it is fine. Both
 * faults it catches are silent everywhere else: a WABA the token cannot see,
 * and a WABA that exists but belongs to a different set of numbers.
 */
/**
 * Asks Meta, in one go, everything that bears on creating a template.
 *
 * Five theories about this failure have now been wrong, each ruled out only
 * after a round trip through a person's browser. Meta states the reason in
 * fields describeMetaError deliberately never shows an operator — subcode,
 * error_data, fbtrace_id — and Vercel's log retention loses them before they
 * can be read.
 *
 * So this runs the real call with the smallest possible template: no header,
 * no buttons, one line of body. If that is refused, nothing about the
 * template's content is at fault and the account or the token is, which is a
 * different search. The whole envelope comes back verbatim.
 */
export async function diagnoseTemplates(
  formData: FormData
): Promise<ActionResult & { report?: string }> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can run this." };
  }

  const supabase = await createClient();
  const connection = await resolveConnection(supabase, orgId, {
    connectionId: String(formData.get("id") ?? ""),
  });
  if ("error" in connection) return { ok: false, error: connection.error };

  const lines: string[] = [
    `waba      ${connection.wabaId}`,
    `app       ${connection.metaAppId}`,
    `number    ${connection.phoneNumberId} (${connection.displayPhoneNumber ?? "?"})`,
  ];

  try {
    lines.push(`account   ${JSON.stringify(await getWabaDetails(connection.wabaId, connection.accessToken))}`);
  } catch (error) {
    lines.push(`account   unreadable — ${describeThrown(error)}`);
  }

  const env = getEmbeddedSignupEnv();
  if (env && env.appId === connection.metaAppId) {
    try {
      // Per account and per scope. Which accounts the token holds answers
      // half the question; whether it holds *management* on this one
      // answers the other half, and that is the half that decides whether
      // a template can be created at all.
      const granted = await wabaScopesForToken(connection.accessToken, env);
      lines.push(
        `granted   ${JSON.stringify(
          Object.fromEntries([...granted].map(([id, scopes]) => [id, [...scopes].sort()]))
        )}`
      );
    } catch (error) {
      lines.push(`granted   unreadable — ${describeThrown(error)}`);
    }
  } else {
    lines.push("granted   not checked (this connection is on a different Meta app)");
  }

  // The smallest template Meta accepts. Nothing here can be the fault.
  const name = `neura_diag_${Date.now()}`;
  try {
    const created = await createMessageTemplate(connection.wabaId, connection.accessToken, {
      name,
      language: "en_US",
      category: "UTILITY",
      components: [{ type: "BODY", text: "Diagnostic template. Please ignore." }],
    });
    lines.push(`create    OK — ${name} (${created.status}). Delete it in WhatsApp Manager.`);
  } catch (error) {
    lines.push(
      error instanceof MetaApiError
        ? `create    REFUSED ${error.status} ${JSON.stringify(error.body)}`
        : `create    REFUSED — ${describeThrown(error)}`
    );
  }

  return { ok: true, report: lines.join("\n") };
}

function describeThrown(error: unknown): string {
  if (error instanceof MetaApiError) return `${error.status} ${JSON.stringify(error.body)}`;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Builds the Meta dialog URL for this org and hands it back to the client.
 *
 * The state is signed rather than stored: the callback arrives from
 * facebook.com with no Supabase session cookie, so it needs the org id in a
 * form it can trust, and an abandoned dialog should leave nothing behind.
 */
export async function startEmbeddedSignup(
  formData?: FormData
): Promise<ActionResult & { url?: string }> {
  const { orgId, role } = await requireOrg();
  if (role !== "owner" && role !== "admin") {
    return { ok: false, error: "Only owners and admins can connect a WhatsApp number." };
  }

  const env = getEmbeddedSignupEnv();
  if (!env) return { ok: false, error: EMBEDDED_SIGNUP_SETUP_MESSAGE };

  const host = (await headers()).get("host");
  if (!host) return { ok: false, error: "Could not work out this deployment's address." };
  const origin = `${host.startsWith("localhost") ? "http" : "https"}://${host}`;

  // Coexistence keeps the number on the WhatsApp Business app. Without it,
  // Meta refuses any number that already has WhatsApp on it — which is
  // most businesses — and the only way through is to delete the account
  // and lose the chat history.
  const mode: SignupMode =
    String(formData?.get("mode") ?? "") === "coexistence" ? "coexistence" : "new";

  return {
    ok: true,
    url: embeddedSignupUrl({
      env,
      // Must match the callback exactly, and must be listed under Valid
      // OAuth Redirect URIs in the Meta app — Meta compares it twice.
      redirectUri: `${origin}/api/whatsapp/embedded-signup/callback`,
      state: createSignupState(orgId, env.appSecret, mode),
      mode,
    }),
  };
}

/**
 * Why a workspace cannot connect another WhatsApp number, or null.
 *
 * Messages and contacts are unlimited on every plan, so the number count
 * is the one thing the tiers actually differ on — which makes it the one
 * that has to be enforced, or three prices buy the same product.
 *
 * Never throws and never blocks on its own failure: a limit check that
 * errors must not stop somebody connecting a number they have paid for.
 */
async function numberLimitRefusal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string
): Promise<string | null> {
  try {
    const { loadEntitlement } = await import("@/lib/entitlement");
    const { checkLimit } = await import("@/lib/limits");

    const entitlement = await loadEntitlement(supabase, orgId);
    const limit = entitlement.limits.number_limit;
    if (limit === null) return null;

    const { count } = await supabase
      .from("waba_connections")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId);

    const verdict = checkLimit("numbers", limit, count ?? 0);
    return verdict.ok ? null : (verdict.reason ?? null);
  } catch (error) {
    console.error("Could not check the WhatsApp number limit", error);
    return null;
  }
}
