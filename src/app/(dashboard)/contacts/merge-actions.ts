"use server";

import { revalidatePath } from "next/cache";
import { requireOrg } from "@/lib/org";
import { createAdminClient } from "@/lib/supabase/admin";
import { normaliseWaNumber } from "@/lib/whatsapp-link";
import {
  isInstagramOnly,
  mergeProblem,
  pairKey,
  pickSurvivor,
  type MergeContact,
} from "@/lib/contact-merge";
import type { ActionResult } from "@/app/(dashboard)/actions";

// Joining one customer's WhatsApp and Instagram contacts into one.
//
// Every write goes through the service role, after requireOrg() has said
// who is asking and each contact has been checked to be in their
// workspace. The merge itself is one database function, so it happens
// completely or not at all.

const COLUMNS = "id, wa_id, ig_user_id, ig_username, name, email, created_at";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NOT_YET =
  "This needs a database update first. Run part 52 in Supabase (SQL editor), then try again.";

function refresh() {
  revalidatePath("/contacts");
  revalidatePath("/inbox");
}

async function loadTwo(orgId: string, firstId: string, secondId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("contacts")
    .select(COLUMNS)
    .eq("org_id", orgId)
    .in("id", [firstId, secondId]);
  const rows = (data ?? []) as MergeContact[];
  return {
    admin,
    first: rows.find((row) => row.id === firstId) ?? null,
    second: rows.find((row) => row.id === secondId) ?? null,
  };
}

function plainMergeError(error: { code?: string; message?: string }): string {
  // The function, or the table beside it, is not there yet.
  if (["PGRST202", "PGRST205", "42883", "42P01"].includes(error.code ?? "")) return NOT_YET;
  const text = error.message ?? "";
  if (
    /different WhatsApp number|different Instagram account|cannot be combined|same contact/i.test(
      text,
    )
  ) {
    return text.replace(/^.*?:\s*/, "");
  }
  return "Could not merge these two. Nothing was changed.";
}

async function runMerge(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  keepId: string,
  dropId: string,
): Promise<string | null> {
  const { error } = await admin.rpc("merge_contacts", {
    p_org: orgId,
    p_keep: keepId,
    p_drop: dropId,
  });
  return error ? plainMergeError(error) : null;
}

/** Make two contacts one. The one with the WhatsApp number is kept. */
export async function mergeContactPair(firstId: string, secondId: string): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  if (!UUID.test(firstId) || !UUID.test(secondId)) {
    return { ok: false, error: "One of these contacts no longer exists." };
  }
  const { admin, first, second } = await loadTwo(orgId, firstId, secondId);
  if (!first || !second) return { ok: false, error: "One of these contacts no longer exists." };

  const problem = mergeProblem(first, second);
  if (problem) return { ok: false, error: problem };

  const { keep, drop } = pickSurvivor(first, second);
  const failed = await runMerge(admin, orgId, keep.id, drop.id);
  if (failed) return { ok: false, error: failed };

  refresh();
  return { ok: true, message: "Merged. Both chats now belong to one contact." };
}

/** "Not the same person": stop suggesting this pair. */
export async function dismissMergePair(firstId: string, secondId: string): Promise<ActionResult> {
  const { orgId, user } = await requireOrg();
  if (!UUID.test(firstId) || !UUID.test(secondId)) {
    return { ok: false, error: "One of these contacts no longer exists." };
  }
  const admin = createAdminClient();
  const { error } = await admin
    .from("contact_merge_dismissed")
    .upsert(
      { org_id: orgId, pair_key: pairKey(firstId, secondId), created_by: user.id },
      { onConflict: "org_id,pair_key" },
    );
  if (error) return { ok: false, error: plainMergeError(error) };
  refresh();
  return { ok: true, message: "Okay, we will not suggest these two again." };
}

/**
 * Give an Instagram contact its WhatsApp number.
 *
 * If somebody in the workspace already has that number, the two are the
 * same person and are merged. If nobody does, the number is simply put on
 * this contact, which can then be messaged on WhatsApp as well.
 */
export async function linkWhatsAppNumber(contactId: string, number: string): Promise<ActionResult> {
  const { orgId } = await requireOrg();
  if (!UUID.test(contactId)) return { ok: false, error: "That contact no longer exists." };
  const waId = normaliseWaNumber(number);
  if (!waId || waId.length < 10) {
    return {
      ok: false,
      error: "Enter the full WhatsApp number with the country code, like 919876543210.",
    };
  }

  const admin = createAdminClient();
  const { data: rows } = await admin
    .from("contacts")
    .select(COLUMNS)
    .eq("org_id", orgId)
    .or(`id.eq.${contactId},wa_id.eq.${waId}`);
  const all = (rows ?? []) as MergeContact[];
  const contact = all.find((row) => row.id === contactId);
  if (!contact) return { ok: false, error: "That contact no longer exists." };
  if (!isInstagramOnly(contact)) {
    return { ok: false, error: "This contact already has a WhatsApp number." };
  }

  const existing = all.find((row) => row.id !== contactId && row.wa_id === waId);
  if (existing) {
    const problem = mergeProblem(existing, contact);
    if (problem) return { ok: false, error: problem };
    const failed = await runMerge(admin, orgId, existing.id, contact.id);
    if (failed) return { ok: false, error: failed };
    refresh();
    return { ok: true, message: "That number was already a contact, so the two are now one." };
  }

  const { error } = await admin
    .from("contacts")
    .update({ wa_id: waId, updated_at: new Date().toISOString() })
    .eq("id", contactId)
    .eq("org_id", orgId);
  if (error) {
    return {
      ok: false,
      error:
        error.code === "23505"
          ? "That number was just added to another contact. Refresh and try again."
          : "Could not save the number. Nothing was changed.",
    };
  }
  refresh();
  return { ok: true, message: "Number added. You can message them on WhatsApp too." };
}
