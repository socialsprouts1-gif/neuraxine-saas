import { after, NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { FORM_OPT_IN } from "@/lib/funnel/config";
import { applyEvent, funnelOrgId, saveBusiness } from "@/lib/funnel/engine";
import { funnelEnv } from "@/lib/funnel/env";
import { normaliseIndianMobile } from "@/lib/funnel/phone";
import { parsePrefill } from "@/lib/funnel/prefill";
import { resolveBusiness } from "@/lib/funnel/places";

// "Get my free report" form on neurachat.in. Records the opt-in on a lead
// in the sales workspace, looks the business up on Google, then sends M1
// as the approved nc_report_ready template: we cannot message first
// free-form.

export const dynamic = "force-dynamic";

interface OptInBody {
  phone?: string;
  maps_link?: string;
  business?: string;
  city?: string;
  consent?: boolean;
  ref?: string;
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = funnelEnv.allowedOrigins();
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(request.headers.get("origin")) });
}

export async function POST(request: NextRequest) {
  const headers = corsHeaders(request.headers.get("origin"));
  const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers });

  let body: OptInBody;
  try {
    body = (await request.json()) as OptInBody;
  } catch {
    return fail(400, "Invalid JSON");
  }

  if (body.consent !== true) return fail(400, "Please tick the WhatsApp consent box.");
  const waPhone = normaliseIndianMobile(body.phone);
  if (!waPhone) return fail(400, "Please enter a valid Indian mobile number.");

  const mapsUrl = body.maps_link ? parsePrefill(body.maps_link).mapsUrl : null;
  const query = [body.business, body.city].map((s) => s?.trim()).filter(Boolean).join(", ") || null;
  if (!mapsUrl && !query) return fail(400, "Share your Google Maps link or business name and city.");

  const supabase = createAdminClient();
  const orgId = await funnelOrgId(supabase);
  if (!orgId) return fail(503, "The free report is not available right now. Please try again later.");

  let business;
  try {
    business = await resolveBusiness({ mapsUrl, query });
  } catch (err) {
    console.error("[funnel/optin] Places lookup failed", err);
    return fail(502, "We couldn't reach Google Maps. Please try again in a minute.");
  }
  if (!business) {
    return fail(422, "We couldn't find that business on Google Maps. Please paste your Maps link.");
  }

  // Insert only if new: an existing contact keeps its own source and name.
  await supabase
    .from("contacts")
    .upsert(
      { org_id: orgId, wa_id: waPhone, name: business.name, source: "Sales funnel form" },
      { onConflict: "org_id,wa_id", ignoreDuplicates: true }
    );
  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("id, opted_out")
    .eq("org_id", orgId)
    .eq("wa_id", waPhone)
    .maybeSingle();
  if (contactError || !contact) {
    console.error("[funnel/optin] contact upsert failed", contactError);
    return fail(500, "Something went wrong. Please try again.");
  }

  const { data: existing } = await supabase
    .from("funnel_leads")
    .select("*")
    .eq("org_id", orgId)
    .eq("contact_id", contact.id)
    .maybeSingle();

  // Already mid-funnel: a repeat submit must not send M1 again.
  if (existing && existing.stage !== "new" && existing.stage !== "stopped") {
    return NextResponse.json({ ok: true, alreadyInFunnel: true }, { headers });
  }

  const now = new Date().toISOString();

  // A fresh, explicit opt-in on the form lifts an earlier STOP.
  if (contact.opted_out) {
    await supabase
      .from("contacts")
      .update({ opted_out: false, opted_out_at: null, opt_out_reason: null, updated_at: now })
      .eq("id", contact.id);
  }

  const refCode = body.ref?.trim().toUpperCase().slice(0, 40) || null;
  const optIn = {
    opt_in_at: now,
    opt_in_source: FORM_OPT_IN.version,
    opt_in_text: FORM_OPT_IN.text,
    opt_in_ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null,
    entry_point: refCode ? ("referral" as const) : ("form" as const),
    ref_code: refCode,
    stage: "new" as const,
  };

  const { data: lead, error } = existing
    ? await supabase.from("funnel_leads").update(optIn).eq("id", existing.id).select("*").single()
    : await supabase
        .from("funnel_leads")
        .insert({ org_id: orgId, contact_id: contact.id, wa_phone: waPhone, ...optIn })
        .select("*")
        .single();
  if (error || !lead) {
    console.error("[funnel/optin] lead upsert failed", error);
    return fail(500, "Something went wrong. Please try again.");
  }

  await saveBusiness(supabase, lead, business);

  after(async () => {
    try {
      await applyEvent(createAdminClient(), lead, { type: "business_resolved" });
    } catch (err) {
      console.error(`[funnel/optin] M1 failed for lead ${lead.id}`, err);
    }
  });

  return NextResponse.json({ ok: true, business: business.name }, { headers });
}
