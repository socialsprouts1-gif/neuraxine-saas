import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database";
import { encryptToken } from "@/lib/crypto";
import { randomBytes } from "node:crypto";
import { MetaApiError, describeMetaError } from "@/lib/meta-whatsapp";
import { digitsOf } from "@/lib/number-problems";
import {
  exchangeCodeForToken,
  generateRegistrationPin,
  getEmbeddedSignupEnv,
  phoneNumbersForWaba,
  readSignupState,
  registerPhoneNumber,
  subscribeAppToWaba,
  wabaIdsForToken,
} from "@/lib/embedded-signup";

// Where Meta sends the operator once they finish the dialog. Everything the
// manual form used to ask for is derived here instead: the token comes from
// the code, the WABA from the token, the numbers from the WABA.
//
// Uses the service-role client on purpose — this is a redirect back from
// facebook.com and carries no Supabase session cookie for the tenant. The
// signed state is what proves which org the flow belongs to.

export const dynamic = "force-dynamic";

type WabaConnectionInsert = Database["public"]["Tables"]["waba_connections"]["Insert"];

function back(request: NextRequest, params: Record<string, string>): NextResponse {
  const url = new URL("/integrations", request.nextUrl.origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return NextResponse.redirect(url);
}

export function redirectUriFor(origin: string): string {
  return `${origin}/api/whatsapp/embedded-signup/callback`;
}

export async function GET(request: NextRequest) {
  const env = getEmbeddedSignupEnv();
  if (!env) {
    return back(request, { wa_error: "Embedded Signup is not configured on this deployment." });
  }

  const params = request.nextUrl.searchParams;

  // The operator pressed Cancel, or Meta refused. Both arrive here.
  const metaError = params.get("error_description") ?? params.get("error");
  if (metaError) {
    return back(request, { wa_error: `Meta cancelled the connection: ${metaError}` });
  }

  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) {
    return back(request, { wa_error: "Meta redirected back without an authorization code." });
  }

  const parsed = readSignupState(state, env.appSecret);
  if (!parsed) {
    return back(request, {
      wa_error: "That connection link is invalid or expired. Start the connection again.",
    });
  }

  const redirectUri = redirectUriFor(request.nextUrl.origin);

  try {
    const token = await exchangeCodeForToken(code, env, redirectUri);

    const wabaIds = await wabaIdsForToken(token, env);
    if (wabaIds.length === 0) {
      return back(request, {
        wa_error:
          "Meta granted a token with no WhatsApp Business Account attached. Run the connection again and make sure you select a business.",
      });
    }

    const supabase = createAdminClient();
    const encrypted = encryptToken(token);
    const connected: string[] = [];
    const notes: string[] = [];

    for (const wabaId of wabaIds) {
      // The step with no UI in Meta's dashboard, and the reason a correct
      // callback URL can still deliver nothing.
      await subscribeAppToWaba(wabaId, token);

      const numbers = await phoneNumbersForWaba(wabaId, token);
      if (numbers.length === 0) {
        notes.push(`No phone number is attached to WABA ${wabaId} yet.`);
        continue;
      }

      for (const number of numbers) {
        // Coexistence numbers are already live on the WhatsApp Business
        // app, and Meta registers them as part of its own in-app approval.
        // Registering again here is at best redundant and at worst takes
        // the number off the app, which is the one thing the operator
        // chose this mode to avoid.
        //
        // A number already live is left alone too. Registering sets a
        // two-step PIN when there is none, and this one is random — so a
        // reconnect used to leave a working number locked behind a PIN
        // nobody knows, which only surfaces the day it needs registering.
        const live = (number.status ?? "").toUpperCase() === "CONNECTED";
        if (parsed.mode !== "coexistence" && !live) {
          const problem = await registerPhoneNumber(number.id, token, generateRegistrationPin());
          if (problem) notes.push(problem);
        }

        // Reuse the verify token if this number was connected before, so a
        // reconnect does not invalidate a webhook already registered.
        const { data: existing } = await supabase
          .from("waba_connections")
          .select("id, org_id, webhook_verify_token")
          .eq("phone_number_id", number.id)
          .maybeSingle();

        const shown = number.display_phone_number ?? number.id;

        // One number belongs to one workspace. Saving it here used to move
        // it silently out of whichever workspace had it — its inbox, bots
        // and login along with it — because the row is keyed by number.
        if (existing && existing.org_id !== parsed.orgId) {
          notes.push(
            `${shown} is already connected in another Neura Chat workspace, so it was left there. Disconnect it in that workspace first to move it here.`
          );
          continue;
        }

        // The same phone, under a new id. Meta issues a new id when a
        // number moves to another WhatsApp account or is added again —
        // the usual way a disconnected number comes back. Saving it as a
        // new row left every bot, campaign and conversation pointing at
        // the dead one, so the number "worked" and nothing answered on it.
        // Carry the old row over instead, keeping everything attached.
        if (!existing && number.display_phone_number) {
          // Includes a number that was disconnected here: reconnecting it
          // brings back its bots and conversations. A live row wins over a
          // disconnected one when both match.
          const { data: sameWorkspace } = await supabase
            .from("waba_connections")
            .select("id, display_phone_number, status")
            .eq("org_id", parsed.orgId)
            .neq("phone_number_id", number.id);
          const matches = (sameWorkspace ?? []).filter(
            (row) => digitsOf(row.display_phone_number) === digitsOf(number.display_phone_number)
          );
          const previous =
            matches.find((row) => row.status !== "disabled") ?? matches[0];
          if (previous) {
            const { error: moveError } = await supabase
              .from("waba_connections")
              .update({
                waba_id: wabaId,
                phone_number_id: number.id,
                meta_app_id: env.appId,
                access_token_encrypted: encrypted,
                status: "active",
                last_error: null,
                last_error_at: null,
                display_phone_number: number.display_phone_number,
                ...(number.verified_name ? { verified_name: number.verified_name } : {}),
              })
              .eq("id", previous.id);
            if (moveError) {
              console.error("Embedded Signup could not carry a number over", moveError);
              return back(request, { wa_error: `Could not save the connection: ${moveError.message}` });
            }
            connected.push(shown);
            continue;
          }
        }

        const row: WabaConnectionInsert = {
          org_id: parsed.orgId,
          waba_id: wabaId,
          phone_number_id: number.id,
          meta_app_id: env.appId,
          access_token_encrypted: encrypted,
          webhook_verify_token:
            existing?.webhook_verify_token ?? randomBytes(24).toString("base64url"),
          status: "active",
          last_error: null,
          last_error_at: null,
        };

        // Meta already told us what this number is called — keeping it is
        // the difference between every picker in the app reading
        // "Sales · +91 92724 47307" and reading a fifteen-digit id that
        // matches no phone the operator owns. Set only when present, so a
        // reconnect whose answer omits the field cannot blank out a name
        // that is already right.
        if (number.display_phone_number) row.display_phone_number = number.display_phone_number;
        if (number.verified_name) row.verified_name = number.verified_name;

        const { error } = await supabase
          .from("waba_connections")
          .upsert(row, { onConflict: "phone_number_id" });

        if (error) {
          console.error("Embedded Signup stored no connection", error);
          return back(request, { wa_error: `Could not save the connection: ${error.message}` });
        }

        connected.push(number.display_phone_number ?? number.id);
      }
    }

    if (connected.length === 0) {
      return back(request, {
        wa_error: notes[0] ?? "Meta returned no phone numbers to connect.",
      });
    }

    return back(request, {
      wa_connected: connected.join(", "),
      ...(notes.length > 0 ? { wa_note: notes.join(" ") } : {}),
    });
  } catch (error) {
    if (error instanceof MetaApiError) {
      console.error("Embedded Signup failed", error.body);
      return back(request, { wa_error: describeMetaError(error.status, error.body) });
    }
    console.error("Embedded Signup failed", error);
    return back(request, {
      wa_error: error instanceof Error ? error.message : "The connection could not be completed.",
    });
  }
}
