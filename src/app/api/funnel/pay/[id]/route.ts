import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { claimHref } from "@/lib/plan-checkout";

// The link in the trial message. Records that it was opened (Phase 2
// nudges people who opened it and did not pay), then sends them on to
// Razorpay, or straight to their login page if they have already paid.

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const home = new URL("/", request.url);
  if (!UUID.test(id)) return NextResponse.redirect(home);

  const supabase = createAdminClient();

  const { data: checkout } = await supabase
    .from("guest_checkouts")
    .select("status, claim_token")
    .eq("id", id)
    .maybeSingle();
  if (!checkout) return NextResponse.redirect(home);

  if (checkout.status === "paid" || checkout.status === "claimed") {
    return NextResponse.redirect(new URL(claimHref(checkout.claim_token), request.url));
  }

  const { data: lead } = await supabase
    .from("funnel_leads")
    .select("id, checkout_url, link_opened_at")
    .eq("checkout_id", id)
    .maybeSingle();

  if (!lead?.checkout_url) return NextResponse.redirect(home);

  if (!lead.link_opened_at) {
    await supabase
      .from("funnel_leads")
      .update({ link_opened_at: new Date().toISOString() })
      .eq("id", lead.id);
  }

  return NextResponse.redirect(lead.checkout_url);
}
