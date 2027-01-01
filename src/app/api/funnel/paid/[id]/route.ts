import { after, NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { claimHref } from "@/lib/plan-checkout";
import { checkoutState } from "@/lib/funnel/payment";
import { handleCheckoutPaid } from "@/lib/funnel/engine";

// Where Razorpay sends the payer after the ₹100 trial. The query string it
// adds is not trusted: Razorpay's own API decides whether this is paid.
// Paid → the ordinary claim page, where they create their login and the
// 7-day trial starts. The WhatsApp welcome (M7) goes out alongside.

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.redirect(new URL("/", request.url));

  const supabase = createAdminClient();
  const state = await checkoutState(supabase, id);

  if (state.state !== "paid") {
    // Not paid (yet), or Razorpay could not be asked: back to the link.
    return NextResponse.redirect(new URL(`/api/funnel/pay/${id}`, request.url));
  }

  after(async () => {
    try {
      await handleCheckoutPaid(createAdminClient(), id);
    } catch (err) {
      console.error(`[funnel/paid] could not move lead for checkout ${id}`, err);
    }
  });

  return NextResponse.redirect(new URL(claimHref(state.claimToken), request.url));
}
