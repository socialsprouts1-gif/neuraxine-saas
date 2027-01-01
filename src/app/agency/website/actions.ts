"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAgency } from "@/lib/agency";
import { brandBaseContent, loadSiteContentRaw } from "@/lib/site-content-server";
import { cleanPosted } from "@/lib/website-editor";
import { parseHex } from "@/lib/brand";
import { isMissingColumn } from "@/lib/data-error";
import type { ActionResult } from "@/app/(dashboard)/actions";

// An agency's own words for its own website.
//
// The service role writes, so the owner check is requireAgency at the top
// of each action: the brand written to is always the one this person owns,
// never one named by the browser.

const NOT_YET =
  "Your website editor starts working once the latest database update is run. Ask the platform owner to run it.";

function missingTable(error: { code?: string | null; message?: string | null }): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /relation .* does not exist|could not find the table|schema cache/i.test(error.message ?? "")
  );
}

function refresh() {
  // Every public page reads these words.
  revalidatePath("/", "layout");
  revalidatePath("/agency/website");
}

/** Saves one part of the agency's home page, whole. */
export async function saveAgencyWebsitePart(
  key: string,
  value: Record<string, unknown>
): Promise<ActionResult> {
  const { brand, userId } = await requireAgency();

  const base = brandBaseContent(await loadSiteContentRaw(), brand);
  const clean = cleanPosted(key, value, base);
  if (!clean) return { ok: false, error: "That part of the page can't be changed here." };

  const { error } = await createAdminClient()
    .from("brand_site_content")
    .upsert(
      {
        brand_id: brand.id,
        key,
        value: clean,
        updated_at: new Date().toISOString(),
        updated_by: userId,
      },
      { onConflict: "brand_id,key" }
    );

  if (error) return { ok: false, error: missingTable(error) ? NOT_YET : error.message };
  refresh();
  return { ok: true, message: "Saved. Your website shows it now." };
}

/** Puts one part back to how it started. */
export async function resetAgencyWebsitePart(key: string): Promise<ActionResult> {
  const { brand } = await requireAgency();

  const { error } = await createAdminClient()
    .from("brand_site_content")
    .delete()
    .eq("brand_id", brand.id)
    .eq("key", key);

  if (error && !missingTable(error)) return { ok: false, error: error.message };
  refresh();
  return { ok: true, message: "Back to the original words." };
}

/** The two colours of the agency's site and panel. */
export async function saveAgencyColours(main: string, second: string): Promise<ActionResult> {
  const { brand } = await requireAgency();

  const accent = main.trim().toUpperCase();
  const accent2 = second.trim().toUpperCase();
  if (accent && !parseHex(accent)) return { ok: false, error: "Pick a colour, or type one like #16A34A." };
  if (accent2 && !parseHex(accent2)) {
    return { ok: false, error: "Pick a second colour, or type one like #0D9488." };
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("brands")
    .update({ accent_hex: accent, accent2_hex: accent2 })
    .eq("id", brand.id);

  if (error && isMissingColumn(error)) {
    // Before update 51 there is no second colour to save. Keep the first.
    const retry = await admin.from("brands").update({ accent_hex: accent }).eq("id", brand.id);
    if (retry.error) return { ok: false, error: retry.error.message };
    refresh();
    return {
      ok: true,
      message: "Main colour saved. The second colour starts working once the latest database update is run.",
    };
  }
  if (error) return { ok: false, error: error.message };

  refresh();
  revalidatePath("/agency", "layout");
  return { ok: true, message: "Colours saved. Your website and panel use them now." };
}
