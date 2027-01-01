import "server-only";
import crypto from "node:crypto";
import { ImageResponse } from "next/og";

// Renders personalised images and stores them in Supabase Storage so Meta
// can fetch them by URL. Phase 1: the report. Phase 3 adds the mock-up.

import type { createAdminClient } from "@/lib/supabase/admin";
import type { FunnelLeadRow } from "./types.ts";
import { ASSET_BUCKET } from "./config.ts";
import { ReportCard, REPORT_SIZE } from "./report-card.tsx";

type Admin = ReturnType<typeof createAdminClient>;

function today(): string {
  return new Date().toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
}

export function renderReportImage(lead: FunnelLeadRow): ImageResponse {
  return new ImageResponse(<ReportCard lead={lead} generatedOn={today()} />, REPORT_SIZE);
}

/** Renders the report, uploads it, records it in funnel_assets. Returns the public URL or null. */
export async function generateReport(supabase: Admin, lead: FunnelLeadRow): Promise<string | null> {
  await supabase
    .from("funnel_assets")
    .upsert({ lead_id: lead.id, kind: "report", status: "pending", error: null }, { onConflict: "lead_id,kind" });

  try {
    const png = Buffer.from(await renderReportImage(lead).arrayBuffer());
    const path = `reports/${lead.id}/${crypto.randomUUID()}.png`;
    const { error: uploadError } = await supabase.storage
      .from(ASSET_BUCKET)
      .upload(path, png, { contentType: "image/png", upsert: false });
    if (uploadError) throw uploadError;

    const url = supabase.storage.from(ASSET_BUCKET).getPublicUrl(path).data.publicUrl;
    await supabase
      .from("funnel_assets")
      .update({ status: "ready", url, storage_path: path })
      .eq("lead_id", lead.id)
      .eq("kind", "report");
    return url;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[funnel/assets] report failed for lead ${lead.id}: ${message}`);
    await supabase
      .from("funnel_assets")
      .update({ status: "failed", error: message })
      .eq("lead_id", lead.id)
      .eq("kind", "report");
    return null;
  }
}

/** The ready report URL, generating it now if the background job hasn't finished. */
export async function ensureReport(supabase: Admin, lead: FunnelLeadRow): Promise<string | null> {
  const { data } = await supabase
    .from("funnel_assets")
    .select("status, url")
    .eq("lead_id", lead.id)
    .eq("kind", "report")
    .maybeSingle();
  if (data?.status === "ready" && data.url) return data.url;
  return generateReport(supabase, lead);
}
