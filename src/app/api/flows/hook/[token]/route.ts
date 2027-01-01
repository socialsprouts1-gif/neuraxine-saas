import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { contactFromPayload } from "@/lib/workflows/engine";
import { fireWorkflows } from "@/lib/workflows/fire";

// A flow's own web address.
//
// Another app — a website form, Shopify, Zapier, n8n, a CRM — POSTs JSON
// here and the flow behind this address starts. The token in the path is
// the only key, so it is long, random and replaceable from the builder.
// Whoever the data is about is read from whichever field looks like a
// phone number, because every app spells it differently.

export const dynamic = "force-dynamic";

const MAX_BODY = 64 * 1024;

async function readBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  const raw = (await request.text()).slice(0, MAX_BODY + 1);
  if (raw.length > MAX_BODY) return null;
  if (!raw.trim()) return {};
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    return { data: parsed };
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ ok: false, error: "Not configured." }, { status: 503 });
  }
  const { token } = await params;
  if (!/^[\w-]{16,64}$/.test(token)) {
    return NextResponse.json({ ok: false, error: "No flow has this address." }, { status: 404 });
  }

  const admin = createAdminClient();
  const { data: flow } = await admin
    .from("workflows")
    .select("id, org_id, is_active, trigger_type")
    .eq("hook_token", token)
    .maybeSingle();

  if (!flow || flow.trigger_type !== "inbound_webhook") {
    return NextResponse.json({ ok: false, error: "No flow has this address." }, { status: 404 });
  }
  if (!flow.is_active) {
    return NextResponse.json(
      { ok: false, error: "This flow is switched off. Switch it on in Neura Chat to accept data." },
      { status: 409 }
    );
  }

  const payload = await readBody(request);
  if (!payload) {
    return NextResponse.json({ ok: false, error: "Send JSON (or a form post) under 64 KB." }, { status: 400 });
  }

  const who = contactFromPayload(payload);
  const idempotency = request.headers.get("idempotency-key")?.slice(0, 120) ?? null;

  const result = await fireWorkflows(
    {
      orgId: flow.org_id,
      workflowId: flow.id,
      event: { type: "inbound_webhook" },
      dedupeKey: idempotency ? `hook:${idempotency}` : null,
      contact: { phone: who.phone || null, name: who.name || null, email: who.email || null },
      payload,
    },
    admin
  );

  return NextResponse.json({
    ok: true,
    started: result.started,
    run_id: result.runIds[0] ?? null,
    contact_found: Boolean(who.phone),
  });
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    message: "This is a Neura Chat flow address. Send a POST with JSON to start the flow.",
  });
}
