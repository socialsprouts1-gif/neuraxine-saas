import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { listConnections, optionLabel } from "@/lib/connections";
import { EmptyState, LoadFailed } from "@/components/ui/primitives";
import ConversationList, {
  type ConversationRow,
  type Teammate,
} from "./ConversationList";
import Thread, { type ThreadMessage } from "./Thread";
import type { LeadStage } from "@/types/portal";
// Shared with the copilot, which had its own copy. The two had already
// drifted — one could read a template message and the other could not.
import { renderMessageBody, renderButtons } from "@/lib/message-preview";
import { resolveTemplateShape } from "@/lib/template-unpack";
import { templateVariables } from "@/lib/template-variables";
import { hasInstagram, hasWhatsApp, phonesInText } from "@/lib/contact-merge";

type Channel = "whatsapp" | "instagram";

/** How many of a thread's newest messages are loaded. */
const MESSAGE_LIMIT = 300;

// WhatsApp only delivers free-form replies within 24 hours of the customer's
// last inbound message. Outside it, only an approved template goes through.
const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Whether a free-form reply would still deliver to this contact. */
function isWindowOpen(lastInboundAt: string | null): boolean {
  if (!lastInboundAt) return false;
  return Date.now() - Date.parse(lastInboundAt) < SERVICE_WINDOW_MS;
}


export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; channel?: string }>;
}) {
  const { orgId, user } = await requireOrg();
  const { c: selectedId, channel: wantedChannel } = await searchParams;

  // Only the two we have. Anything else in the URL opens on everything,
  // which is what somebody who typed it by hand expects.
  const initialChannel =
    wantedChannel === "instagram" || wantedChannel === "whatsapp" ? wantedChannel : undefined;
  const supabase = await createClient();

  // Everything that does not depend on anything else, started together.
  //
  // These used to run one after another — connections, then
  // conversations, then previews, then the six below, then profiles —
  // which on a click is seven round trips to the database laid end to
  // end before a single pixel changes. None of them needs the one
  // before it.
  const [
    connections,
    { data: conversations, error },
    { data: previewRows },
    { data: members },
    { data: canned },
    { data: templates },
    { data: media },
    { data: forms },
    { data: pendingReminders },
  ] = await Promise.all([
    listConnections(supabase, orgId),
    supabase
      .from("conversations")
      .select(
        "id, status, channel, last_message_at, last_read_at, last_inbound_at, assigned_to, contact_id, connection_id, bot_enabled, ai_mode, priority, closed_at, needs_human, needs_human_reason, ai_summary, ai_next_action, ai_intent, ai_sentiment, contacts(id, wa_id, ig_user_id, ig_username, name, email, tags, opted_out, lead_stage, lead_score, lead_score_reasons, source, campaign, deal_value, created_at)"
      )
      .eq("org_id", orgId)
      // Closed threads leave the active inbox; the "closed" view brings them
      // back when someone needs one.
      .is("closed_at", null)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(200),
    // One row per conversation, from the view. This used to be the six
    // hundred newest messages in the workspace, filtered down in
    // JavaScript — slower, and blank for every conversation that fell
    // outside those six hundred.
    supabase
      .from("conversation_previews")
      .select("conversation_id, type, content")
      .eq("org_id", orgId),
    supabase.from("org_members").select("user_id").eq("org_id", orgId),
    supabase
      .from("canned_messages")
      .select("id, shortcut, title, body")
      .eq("org_id", orgId)
      .order("use_count", { ascending: false })
      .limit(50),
    supabase
      .from("message_templates")
      // The body and the components too: what the composer has to ask
      // for before it can send is decided by the template, not guessed.
      .select("id, name, language, category, body_text, header_format, header_media_url, components_json")
      .eq("org_id", orgId)
      .eq("status", "approved")
      .order("name"),
    supabase
      .from("media_assets")
      .select("id, name, url, media_type")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(50),
    // Only forms that exist at Meta. One that has never been uploaded
    // cannot open in a chat, so offering it would be offering a failure.
    supabase
      .from("whatsapp_flows")
      .select("id, name, description, status")
      .eq("org_id", orgId)
      .not("meta_flow_id", "is", null)
      .order("name"),
    supabase
      .from("reminders")
      .select("conversation_id")
      .eq("org_id", orgId)
      .eq("status", "pending"),
  ]);

  // Only worth naming the receiving number when there is more than one to
  // confuse it with; a single-number workspace does not need the noise.
  const numberById = new Map(
    connections.map((connection) => [connection.id, optionLabel(connection)])
  );
  const showNumbers = connections.length > 1;

  if (error) {
    return (
      <div className="p-6 md:p-8">
        <LoadFailed error={error.message} />
      </div>
    );
  }

  const list = conversations ?? [];

  if (list.length === 0) {
    return (
      <div className="p-6 md:p-8">
        <EmptyState
          title="No conversations yet"
          description="Conversations appear here as soon as Meta delivers an inbound message. If you have connected a number and nothing arrives, the webhook registration is the usual cause — Admin → Webhook logs shows whether Meta has ever called."
          action={
            <div className="flex flex-wrap gap-2 justify-center">
              <Link href="/integrations" className="btn-primary text-sm">
                WhatsApp connection
              </Link>
              <Link href="/admin/webhook-logs" className="btn-secondary text-sm">
                Check webhook logs
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  const active = selectedId ? list.find((row) => row.id === selectedId) : list[0];

  const previews = new Map<string, string>();
  for (const row of previewRows ?? []) {
    previews.set(
      row.conversation_id,
      renderMessageBody(row.type, (row.content ?? {}) as Record<string, unknown>)
    );
  }

  const withReminder = new Set(
    (pendingReminders ?? [])
      .map((reminder) => reminder.conversation_id)
      .filter((id): id is string => Boolean(id))
  );

  // Names come from profiles rather than the join: org_members has no
  // declared foreign key to it, so PostgREST cannot embed one in the other.
  const memberIds = (members ?? []).map((member) => member.user_id);
  const { data: profiles } = memberIds.length
    ? await supabase
        .from("profiles")
        .select("user_id, full_name, email")
        .in("user_id", memberIds)
    : { data: [] };

  const teammates: Teammate[] = (members ?? []).map((member) => {
    const profile = (profiles ?? []).find((row) => row.user_id === member.user_id);
    return {
      userId: member.user_id,
      // A user id is not a name. Fall back through what we have rather than
      // showing a raw uuid in an assignment menu.
      name: profile?.full_name || profile?.email || `Member ${member.user_id.slice(0, 6)}`,
    };
  });

  const rows: ConversationRow[] = list.map((row) => {
    const contact = row.contacts as {
      id: string;
      wa_id: string;
      ig_user_id: string | null;
      ig_username: string | null;
      name: string | null;
      tags: string[];
      opted_out: boolean;
      lead_stage: string;
      lead_score: number | null;
    } | null;

    // An Instagram contact has no phone number, so wa_id holds a
    // prefixed form of their Instagram id. Falling back to it the way a
    // WhatsApp thread does would label the conversation "ig:17841476…",
    // which reads as a bug rather than as a person.
    const isInstagram = row.channel === "instagram";
    const label = isInstagram
      ? contact?.name || (contact?.ig_username ? `@${contact.ig_username}` : "Instagram user")
      : contact?.name || contact?.wa_id || "Unknown";

    return {
      id: row.id,
      contactId: contact?.id ?? "",
      name: label,
      channel: isInstagram ? "instagram" : "whatsapp",
      waId: contact?.wa_id ?? "",
      tags: contact?.tags ?? [],
      preview: previews.get(row.id) ?? "",
      connectionId: row.connection_id,
      lastMessageAt: row.last_message_at,
      // Never read, or a message arrived since it was last opened.
      unread:
        Boolean(row.last_message_at) &&
        (!row.last_read_at || Date.parse(row.last_message_at!) > Date.parse(row.last_read_at)),
      status: row.status,
      assignedTo: row.assigned_to,
      assignedName: teammates.find((mate) => mate.userId === row.assigned_to)?.name ?? null,
      score: contact?.lead_score ?? null,
      stage: contact?.lead_stage ?? "new",
      needsHuman: row.needs_human,
      hasReminder: withReminder.has(row.id),
      priority: row.priority,
      // One person on both channels: the row says where else they are.
      alsoOn:
        contact && hasWhatsApp(contact) && hasInstagram(contact)
          ? isInstagram
            ? "whatsapp"
            : "instagram"
          : null,
    };
  });

  const allTags = [...new Set(rows.flatMap((row) => row.tags))].sort();

  // The open thread's own four, together. The messages, the last bot
  // run, the notes and the timeline are what actually change when
  // somebody clicks a different customer — and they used to be three
  // waits in a row on top of everything above.
  //
  // The newest messages, not the oldest: a long thread used to open on
  // its first three hundred and never show what was said today.
  const [
    { data: newestFirst },
    { data: lastRun },
    { data: notes },
    { data: events },
    { data: siblings },
  ] = active
    ? await Promise.all([
        supabase
          .from("messages")
          .select("id, direction, type, content, status, created_at")
          .eq("conversation_id", active.id)
          .order("created_at", { ascending: false })
          .limit(MESSAGE_LIMIT),
        supabase
          .from("bot_runs")
          .select("outcome, matched_label, error")
          .eq("conversation_id", active.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("conversation_notes")
          .select("id, body, author_id, created_at")
          .eq("conversation_id", active.id)
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("conversation_events")
          .select("id, label, created_at")
          .eq("conversation_id", active.id)
          .order("created_at", { ascending: false })
          .limit(20),
        // The same person's other chats: their Instagram beside their
        // WhatsApp, once the two contacts are one.
        active.contact_id
          ? supabase
              .from("conversations")
              .select("id, channel")
              .eq("org_id", orgId)
              .eq("contact_id", active.contact_id)
              .neq("id", active.id)
              .limit(5)
          : Promise.resolve({ data: [] as Array<{ id: string; channel: string | null }> }),
      ])
    : [{ data: null }, { data: null }, { data: null }, { data: null }, { data: null }];

  const messages = [...(newestFirst ?? [])].reverse();
  const otherChats = (siblings ?? []).map((row) => ({
    id: row.id,
    channel: (row.channel === "instagram" ? "instagram" : "whatsapp") as Channel,
  }));

  // Their other chats' messages, woven into this one by time. Only back as
  // far as this thread reaches, so a long history on one side does not
  // push in ahead of where this one starts.
  let otherMessages: Array<{
    id: string;
    conversation_id: string;
    direction: string;
    type: string;
    content: Record<string, unknown>;
    status: string;
    created_at: string;
  }> = [];
  //
  // Only the other channel's: the same person on a second WhatsApp number
  // of yours stays its own thread, as it always was.
  const openChannel: Channel = active?.channel === "instagram" ? "instagram" : "whatsapp";
  const woven = otherChats.filter((chat) => chat.channel !== openChannel);
  if (woven.length > 0) {
    const { data } = await supabase
      .from("messages")
      .select("id, conversation_id, direction, type, content, status, created_at")
      .in(
        "conversation_id",
        woven.map((chat) => chat.id)
      )
      .order("created_at", { ascending: false })
      .limit(200);
    const from = messages.length >= MESSAGE_LIMIT ? Date.parse(messages[0]?.created_at ?? "") : NaN;
    otherMessages = (data ?? []).filter(
      (row) => Number.isNaN(from) || Date.parse(row.created_at) >= from
    );
  }

  const activeContact = active?.contacts as {
    id: string;
    wa_id: string;
    ig_user_id: string | null;
    ig_username: string | null;
    name: string | null;
    opted_out: boolean;
    tags: string[];
    lead_stage: LeadStage;
    lead_score: number | null;
    lead_score_reasons: string[];
    source: string | null;
    campaign: string | null;
    deal_value: number | null;
    created_at: string;
  } | null;

  const windowOpen = isWindowOpen(active?.last_inbound_at ?? null);

  const activeChannel = openChannel;
  const channelOf = new Map(woven.map((chat) => [chat.id, chat.channel]));

  const threadMessages: ThreadMessage[] = [
    ...messages.map((message) => ({ ...message, from: null as Channel | null })),
    ...otherMessages.map((message) => ({
      ...message,
      from: (channelOf.get(message.conversation_id) ?? null) as Channel | null,
    })),
  ]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .map((message) => ({
      id: message.id,
      direction: message.direction as "inbound" | "outbound",
      body: renderMessageBody(message.type, message.content),
      buttons: message.direction === "outbound" ? renderButtons(message.content) : [],
      status: message.status,
      createdAt: message.created_at,
      otherChannel: message.from,
    }));

  // An Instagram contact's wa_id is "ig:<id>": a key, never something to
  // show. What is shown is their number, or their handle.
  const phone = activeContact && hasWhatsApp(activeContact) ? activeContact.wa_id : null;
  const shownId = activeContact
    ? phone ?? (activeContact.ig_username ? `@${activeContact.ig_username}` : "Instagram")
    : "";

  // A number they typed into an Instagram chat, offered as theirs.
  const numbersInChat =
    activeContact && !phone
      ? [
          ...new Set(
            threadMessages
              .filter((message) => message.direction === "inbound")
              .flatMap((message) => phonesInText(message.body))
          ),
        ].slice(-3)
      : [];

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      <ConversationList
        rows={rows}
        initialChannel={initialChannel}
        activeId={active?.id ?? null}
        teammates={teammates}
        allTags={allTags}
        currentUserId={user.id}
        orgId={orgId}
        numbers={connections
          .filter((connection) => connection.status === "active")
          .map((connection) => ({
            id: connection.id,
            label: optionLabel(connection),
            status: connection.status,
          }))}
      />

      {active && activeContact ? (
        <Thread
          orgId={orgId}
          conversationId={active.id}
          contactId={activeContact.id}
          name={activeContact.name ?? ""}
          waId={shownId}
          combinedWith={
            threadMessages.some((message) => message.otherChannel)
              ? activeChannel === "instagram"
                ? "WhatsApp"
                : "Instagram"
              : null
          }
          replyChannel={activeChannel === "instagram" ? "Instagram" : "WhatsApp"}
          viaNumber={
            showNumbers && active.connection_id
              ? (numberById.get(active.connection_id) ?? null)
              : null
          }
          optedIn={!activeContact.opted_out}
          aiMode={active.ai_mode}
          botEnabled={active.bot_enabled}
          lastBotRun={
            lastRun
              ? {
                  outcome: lastRun.outcome,
                  label: lastRun.matched_label,
                  error: lastRun.error,
                }
              : null
          }
          priority={active.priority}
          closed={Boolean(active.closed_at)}
          needsHuman={active.needs_human}
          needsHumanReason={active.needs_human_reason}
          windowOpen={windowOpen}
          assignedTo={active.assigned_to}
          unread={rows.find((row) => row.id === active.id)?.unread ?? false}
          teammates={teammates}
          messages={threadMessages}
          customer={{
            conversationId: active.id,
            contactId: activeContact.id,
            name: activeContact.name ?? "",
            waId: shownId,
            phone,
            channels: {
              contactId: activeContact.id,
              current: activeChannel,
              phone,
              instagram: activeContact.ig_user_id
                ? activeContact.ig_username
                  ? `@${activeContact.ig_username}`
                  : "Instagram account"
                : null,
              otherChats,
              numbersInChat,
            },
            tags: activeContact.tags ?? [],
            stage: activeContact.lead_stage,
            score: activeContact.lead_score,
            scoreReasons: activeContact.lead_score_reasons ?? [],
            intent: active.ai_intent,
            sentiment: active.ai_sentiment,
            summary: active.ai_summary,
            nextAction: active.ai_next_action,
            source: activeContact.source,
            campaign: activeContact.campaign,
            dealValue: activeContact.deal_value,
            createdAt: activeContact.created_at,
            notes: (notes ?? []).map((note) => ({
              id: note.id,
              body: note.body,
              author:
                teammates.find((mate) => mate.userId === note.author_id)?.name ?? "Someone",
              createdAt: note.created_at,
            })),
            events: (events ?? []).map((event) => ({
              id: event.id,
              label: event.label,
              createdAt: event.created_at,
            })),
          }}
          canned={canned ?? []}
          templates={(templates ?? []).map((template) => {
            // Meta's own copy wins over our columns, the same way every
            // sender resolves it — so a template written in WhatsApp
            // Manager asks for its variables even before a Sync.
            const shape = resolveTemplateShape(template);
            const format = (shape.headerFormat ?? "NONE").toUpperCase();
            return {
              id: template.id,
              name: template.name,
              language: template.language,
              category: template.category,
              variables: templateVariables(shape.bodyText).map((slot) => slot.token),
              needsMedia: format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT",
            };
          })}
          media={(media ?? []).map((asset) => ({
            id: asset.id,
            name: asset.name,
            url: asset.url,
            type: asset.media_type,
          }))}
          forms={forms ?? []}
        />
      ) : (
        <div className="hidden md:grid flex-1 place-items-center text-sm text-white/40">
          Select a conversation
        </div>
      )}
    </div>
  );
}
