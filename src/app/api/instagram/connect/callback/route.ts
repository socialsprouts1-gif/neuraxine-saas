import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken } from "@/lib/crypto";
import { exchangeCode, instagramEnv, subscribeToWebhooks } from "@/lib/instagram-api";
import { readStateFull } from "@/lib/instagram-state";

// Where Instagram sends the customer back.
//
// Everything here ends in a redirect to /instagram carrying a short
// reason, because this page is never read by a person — they see
// whatever the dashboard shows next. A raw error body at this URL is a
// customer staring at JSON after approving a permission screen.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function back(reason: string, appUrl: string) {
  return NextResponse.redirect(new URL(`/instagram?${reason}`, appUrl));
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;

  // Read first, so every way out — a cancel included — lands the customer
  // back on the agency's domain when that is where they started.
  const signed = readStateFull(params.get("state") ?? "");
  const appUrl = signed?.returnHost
    ? `https://${signed.returnHost}`
    : (process.env.NEXT_PUBLIC_APP_URL ?? "https://neurachat.in");

  const env = instagramEnv();
  if ("error" in env) return back("setup=1", appUrl);

  // The customer pressed Cancel on Instagram's screen. Not an error.
  if (params.get("error")) return back("cancelled=1", appUrl);

  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) return back("failed=missing", appUrl);

  // Signed on the way out, so a forged or stale state stops here rather
  // than attaching an account to the wrong workspace.
  const orgId = signed?.orgId ?? null;
  if (!orgId) return back("failed=state", appUrl);

  const account = await exchangeCode(code, env);
  if ("error" in account) {
    console.error("Instagram connect failed", account.error);
    return back("failed=exchange", appUrl);
  }

  const admin = createAdminClient();

  // Whoever connects the account owns it. The unique index on ig_user_id
  // is what makes that true rather than hoped for: two workspaces both
  // claiming one account would give an inbound DM two destinations.
  const { data: existing } = await admin
    .from("instagram_connections")
    .select("id, org_id")
    .eq("ig_user_id", account.igUserId)
    .maybeSingle();

  if (existing && existing.org_id !== orgId) {
    return back("failed=claimed", appUrl);
  }

  // Split because org_id and ig_user_id are insert-only: reconnecting an
  // account refreshes its token, it does not move it to another
  // workspace. The types enforce that rather than trusting this file to.
  const refreshed = {
    // Refreshed rather than insert-only: a connection made before this
    // column existed has it null, and reconnecting should fill it in
    // rather than leaving messaging webhooks homeless.
    ig_scoped_id: account.igScopedId,
    username: account.username,
    account_name: account.accountName,
    profile_picture_url: account.profilePictureUrl,
    access_token_encrypted: account.accessTokenEncrypted,
    token_expires_at: account.expiresAt,
    status: "active",
    last_error: null,
    last_error_at: null,
    updated_at: new Date().toISOString(),
  };

  const { error } = existing
    ? await admin.from("instagram_connections").update(refreshed).eq("id", existing.id)
    : await admin.from("instagram_connections").insert({
        org_id: orgId,
        ig_user_id: account.igUserId,
        ig_scoped_id: account.igScopedId,
        username: account.username,
        account_name: account.accountName,
        profile_picture_url: account.profilePictureUrl,
        access_token_encrypted: account.accessTokenEncrypted,
        token_expires_at: account.expiresAt,
        status: "active",
        // Proves an inbound webhook is Meta's, the same way the WhatsApp
        // side does. Generated once and never shown to the browser.
        webhook_verify_token: randomBytes(24).toString("base64url"),
      });

  if (error) {
    console.error("Could not save the Instagram connection", error);
    return back(error.code === "42P01" ? "failed=migration" : "failed=save", appUrl);
  }

  // Subscribing the account to this app's webhooks, here, so nobody ever
  // has to know the step exists.
  //
  // Authorising grants the permissions and delivers nothing: without
  // this call Meta sends no comment and no message for the account, and
  // the connection looks perfect from both ends while being completely
  // inert. It was the one piece of the setup still being done by hand,
  // in Meta, by people who should never have to open it.
  //
  // A failure is recorded on the connection rather than thrown away.
  // It does not fail the connect — they are connected, and an account
  // that is subscribed a minute later by the repair on the Instagram
  // screen is better than an authorisation they have to do again.
  const subscription = await subscribeToWebhooks(
    account.igUserId,
    decryptToken(account.accessTokenEncrypted)
  );

  if (!subscription.ok) {
    console.error("Connected the Instagram account but could not subscribe it", subscription.error);
    await admin
      .from("instagram_connections")
      .update({
        last_error: `Connected, but Instagram has not started sending us anything yet: ${subscription.error}`,
        last_error_at: new Date().toISOString(),
      })
      .eq("ig_user_id", account.igUserId);
  }

  return back("connected=1", appUrl);
}
