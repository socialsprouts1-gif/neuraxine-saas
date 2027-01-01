import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { handleComment } from "@/lib/instagram-comments";
import { parseStoryEvents } from "@/lib/workflows/instagram-events";
import { instagramCommentFlows, instagramStoryFlows } from "@/lib/workflows/hooks";
import { handleDirectMessage } from "@/lib/instagram-dm";
import { isAccountId, parseDirectMessage, parsePostbacks } from "@/lib/instagram";
import { handlePostback } from "@/lib/instagram-postback";
import { sweepInstagramFollowups } from "@/lib/instagram-followups";

// Where Instagram delivers comments and direct messages.
//
// One URL for every customer: Instagram webhooks are configured on the
// app, not per account, so each delivery says which Instagram account it
// is about and this looks up whose workspace that is. That is the
// opposite of the WhatsApp side, where each connection carries its own
// verify token, and it is why the token here is an environment variable.
//
// Answers 200 to everything it can parse. Meta retries a non-200 with
// backoff and eventually disables the subscription, so a bug in handling
// one comment must not take the whole channel down — the work happens
// after the response, and failures land in the log instead.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Meta's subscription handshake.
 *
 * It sends the verify token you typed into the dashboard and expects the
 * challenge echoed back as plain text. A JSON body here fails with a
 * message that does not explain itself.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");

  const expected = process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN;
  if (!expected) {
    console.error("INSTAGRAM_WEBHOOK_VERIFY_TOKEN is not set");
    return new NextResponse("Not configured", { status: 500 });
  }

  if (mode === "subscribe" && token === expected && challenge) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
  }

  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(request: NextRequest) {
  // Read once, as text: the signature is over the exact bytes, so
  // parsing first and re-serialising changes them and every delivery
  // fails to verify.
  const raw = await request.text();

  if (!signatureValid(raw, request.headers.get("x-hub-signature-256"))) {
    // Said out loud, because this is the one failure with no other
    // trace at all. A delivery that cannot be verified is dropped before
    // it reaches any workspace, so nothing appears in any activity log,
    // and the only symptom is Instagram going quiet. In practice it
    // means one thing: INSTAGRAM_APP_SECRET and Meta no longer agree,
    // usually because the secret was reset and Vercel was not redeployed.
    console.error(
      "Instagram delivery refused: the signature does not match INSTAGRAM_APP_SECRET. Reset the secret in Meta, put it in Vercel, and redeploy."
    );
    return new NextResponse("Invalid signature", { status: 403 });
  }

  let payload: InstagramWebhook;
  try {
    payload = JSON.parse(raw) as InstagramWebhook;
  } catch {
    return NextResponse.json({ received: true });
  }

  if (payload.object !== "instagram") return NextResponse.json({ received: true });

  // Answer first, work afterwards. Meta's delivery timeout is short and
  // a private reply is two API calls; holding the response open for them
  // is how a subscription gets disabled for being slow.
  after(async () => {
    try {
      await dispatch(payload);
    } catch (error) {
      console.error("Instagram webhook handling failed", error);
    }
    // Any follow-ups now due. An account receiving comments drains its
    // own queue, which is the difference between a ten-minute delay
    // and "whenever the nightly job runs".
    try {
      await sweepInstagramFollowups();
    } catch (error) {
      console.error("Instagram follow-up sweep failed", error);
    }
  });

  return NextResponse.json({ received: true });
}

function signatureValid(raw: string, header: string | null): boolean {
  const secret = process.env.INSTAGRAM_APP_SECRET;
  if (!secret) {
    console.error("INSTAGRAM_APP_SECRET is not set, so no delivery can be verified");
    return false;
  }
  if (!header?.startsWith("sha256=")) return false;

  const expected = Buffer.from(createHmac("sha256", secret).update(raw, "utf8").digest("hex"));
  const actual = Buffer.from(header.slice("sha256=".length));
  // Length first: timingSafeEqual throws on a mismatch rather than
  // returning false, which would turn a forged header into a 500.
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

interface InstagramWebhook {
  object?: string;
  entry?: {
    id?: string;
    time?: number;
    changes?: { field?: string; value?: Record<string, unknown> }[];
    messaging?: Record<string, unknown>[];
  }[];
}

async function dispatch(payload: InstagramWebhook): Promise<void> {
  const admin = createAdminClient();

  for (const entry of payload.entry ?? []) {
    // The account the event is about. Every entry carries it, and it is
    // the only way to know whose workspace this belongs to.
    const igUserId = entry.id;
    if (!igUserId) continue;

    // Matched on either id.
    //
    // Instagram calls the same account by two numbers and uses them in
    // different webhooks: a comment carries the professional account id,
    // a direct message or a tapped button carries the app-scoped one.
    // Matching only the first meant comments found their workspace and
    // messages silently did not — so a follow gate could ask a question
    // it was structurally unable to hear the answer to.
    const { data: matches } = await admin
      .from("instagram_connections")
      .select(
        "id, org_id, ig_user_id, ig_scoped_id, access_token_encrypted, status, sends_per_hour, sends_per_day, automation_paused_at, automation_paused_reason"
      )
      .or(`ig_user_id.eq.${igUserId},ig_scoped_id.eq.${igUserId}`)
      .limit(1);

    const connection = matches?.[0] ?? null;

    // An account that is not connected here, or one whose connection was
    // switched off. Logged rather than dropped: this line used to be the
    // quietest failure in the system, sitting in front of every
    // diagnostic that was supposed to explain it.
    if (!connection || connection.status !== "active") {
      console.error(
        `Instagram delivery for ${igUserId} matched no active connection (${describe(entry)})`
      );
      continue;
    }

    const taps = parsePostbacks(entry);
    const messages = parseDirectMessage(entry);
    // Story replies and mentions, for flows. A mention has no text, so
    // the message parser above never sees it.
    const stories = parseStoryEvents(entry).filter((story) => isAccountId(connection, story.toId));
    const comments = (entry.changes ?? []).filter((change) => change.field === "comments");

    // What Instagram actually sent.
    //
    // Written down because its absence is invisible: when a tap never
    // arrives, the app does exactly what it does when a tap arrives and
    // is mishandled — nothing. One row here tells those apart without
    // a server log nobody can reach.
    // Flows first: one that starts from a story reply answers it, and the
    // chatbot then only files the message in the inbox rather than
    // replying a second time.
    const answeredByFlow = new Set<string>();
    for (const story of stories) {
      const started = await instagramStoryFlows(admin, {
        orgId: connection.org_id,
        igConnectionId: connection.id,
        kind: story.kind,
        messageId: story.messageId,
        fromId: story.fromId,
        text: story.text,
        storyUrl: story.storyUrl,
      });
      if (started > 0) answeredByFlow.add(story.messageId);
    }

    if (taps.length === 0 && messages.length === 0 && comments.length === 0 && stories.length === 0) {
      await admin.from("instagram_comment_events").insert({
        org_id: connection.org_id,
        connection_id: connection.id,
        kind: "delivery",
        outcome: "nothing_to_do",
        comment_text: `Instagram sent: ${describe(entry)}`,
      });
    }

    // A tapped button. Handled before messages because a postback has
    // no `message` field, so the message parser drops it — and a gate
    // whose button does nothing is worse than no gate.
    for (const postback of taps) {
      await handlePostback(connection, postback);
    }

    // Direct messages arrive under `messaging`, comments under
    // `changes`. One delivery can carry both, so neither is an else.
    for (const message of messages) {
      // Someone else's conversation, delivered on this entry. Instagram
      // puts the business on one side of every messaging event; if it is
      // not the recipient, this is an echo of something it sent.
      //
      // Either id counts. This compared against the professional account
      // id alone, and a messaging webhook carries the app-scoped one — so
      // on every account where the two differ, which is most of them,
      // each inbound DM hit this line and was dropped. Silently: no
      // reply, no event, nothing in any log, and an automation that
      // looked broken with no way at all to find out why.
      if (!isAccountId(connection, message.toId)) {
        await admin.from("instagram_comment_events").insert({
          org_id: connection.org_id,
          connection_id: connection.id,
          kind: "delivery",
          outcome: "nothing_to_do",
          comment_text: `A message addressed to ${message.toId} arrived on this account. It was not answered because that is neither of this account's ids.`,
        });
        continue;
      }
      await handleDirectMessage(connection, message, {
        quiet: answeredByFlow.has(message.messageId),
      });
    }

    for (const change of entry.changes ?? []) {
      if (change.field !== "comments") continue;
      const value = change.value ?? {};

      const commentId = asText(value.id);
      if (!commentId) continue;

      const from = value.from as { id?: string; username?: string } | undefined;
      const media = value.media as { id?: string } | undefined;

      // A flow listening for comments takes this one. Instagram allows a
      // single private reply per comment, so the comment automations stand
      // aside rather than both trying and one being refused.
      const flowsStarted = await instagramCommentFlows(admin, {
        orgId: connection.org_id,
        igConnectionId: connection.id,
        commentId,
        mediaId: asText(media?.id),
        text: asText(value.text) ?? "",
        fromId: asText(from?.id),
        fromUsername: asText(from?.username),
      });
      if (flowsStarted > 0) continue;

      await handleComment(connection, {
        commentId,
        mediaId: asText(media?.id),
        text: asText(value.text) ?? "",
        fromId: asText(from?.id),
        fromUsername: asText(from?.username),
        // Present when this comment is a reply to another comment.
        // Instagram refuses a private reply to one of those, so it has
        // to be known before the send rather than discovered as a
        // refusal nobody can act on.
        parentId: asText(value.parent_id),
        // Meta sends seconds; the seven-day check needs milliseconds.
        createdAt: entry.time ? new Date(entry.time * 1000).toISOString() : null,
      });
    }
  }
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * The shape of a delivery, in words.
 *
 * Field names only — no message text, no ids. This ends up on a screen
 * and in a database, and "what did Instagram send" is answerable
 * without keeping a copy of what somebody wrote.
 */
function describe(entry: {
  changes?: { field?: string }[];
  messaging?: Record<string, unknown>[];
}): string {
  const parts: string[] = [];
  for (const change of entry.changes ?? []) {
    parts.push(`change:${change.field ?? "unnamed"}`);
  }
  for (const item of entry.messaging ?? []) {
    parts.push(
      Object.keys(item)
        .filter((key) => key !== "sender" && key !== "recipient" && key !== "timestamp")
        .map((key) => `messaging:${key}`)
        .join(" ") || "messaging:empty"
    );
  }
  return parts.join(", ") || "an empty delivery";
}
