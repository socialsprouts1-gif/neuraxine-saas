import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken } from "@/lib/crypto";
import { requireFeature } from "@/lib/org";
import { instagramAllowance } from "@/lib/entitlement";
import { Card } from "@/components/ui/primitives";
import { InstagramGlyph } from "@/components/landing/BrandGlyphs";
import InstagramTabs from "./InstagramTabs";
import { instagramEnv, scopedIdFor, subscribeToWebhooks } from "@/lib/instagram-api";
import { redirectUri, SCOPES } from "@/lib/instagram";
import { formatDate } from "@/types/admin";
import LocalTime from "@/components/ui/LocalTime";
import { CheckCircle2, Mail, MousePointerClick, Send, UserPlus } from "lucide-react";
import Accounts, { type AccountRow } from "./Accounts";
import Automations from "./Automations";
import SendingControls from "./SendingControls";
import { countRecentSends } from "@/lib/instagram-limits";
import type { AutomationRow } from "./AutomationEditor";

// Instagram, as a screen somebody can use.
//
// The hard-won lesson of the first version: the setup values — callback
// URL, verify token, scopes, redirect URI — are needed once, by one
// person, on one day. Leaving them at the top of the page made every
// visit after that one feel like reading a manual. They are at the
// bottom now, folded away, and the page opens on the thing the page is
// for.

export const dynamic = "force-dynamic";

// Three separate subscriptions, and missing one fails quietly.
//
// messaging_postbacks is the one everybody misses: it is not part of
// `messages`, so without it a button tap is never delivered and a follow
// gate asks, gets tapped, and goes silent forever.
const WEBHOOK_FIELDS = [
  { name: "comments", why: "someone comments on a post" },
  { name: "messages", why: "someone sends a direct message" },
  { name: "messaging_postbacks", why: "someone taps a button — needed for the follow gate" },
];

const OUTCOMES: Record<string, { label: string; tone: string }> = {
  matching: { label: "working on it", tone: "text-white/40" },
  no_rule: { label: "no automation matched", tone: "text-white/40" },
  sent: { label: "answered", tone: "text-accent-ink" },
  sent_with_errors: { label: "partly sent", tone: "text-[#FACC15]" },
  failed: { label: "failed", tone: "text-[#F87171]" },
  // The diagnostic outcomes. They exist because a gate that goes quiet
  // used to leave nothing behind, and the only way to find out why was
  // to photograph a phone.
  not_following_yet: { label: "not following yet", tone: "text-[#FACC15]" },
  tap_unreadable: { label: "tap not understood", tone: "text-[#F87171]" },
  tap_no_automation: { label: "automation deleted", tone: "text-[#F87171]" },
  tap_switched_off: { label: "automation is off", tone: "text-[#FACC15]" },
  tap_not_stored: { label: "could not record the tap", tone: "text-[#F87171]" },
  nothing_to_do: { label: "nothing to act on", tone: "text-white/40" },
  window_closed: { label: "follow-up skipped — no reply yet", tone: "text-[#FACC15]" },
  followup_queued: { label: "follow-up scheduled", tone: "text-white/40" },
  followup_failed: { label: "follow-up could not be scheduled", tone: "text-[#F87171]" },
  rules_unavailable: { label: "automations could not be loaded", tone: "text-[#F87171]" },
};

export default async function InstagramPage({
  searchParams,
}: {
  searchParams: Promise<{ failed?: string }>;
}) {
  const { failed } = await searchParams;
  const { orgId, isPlatformAdmin } = await requireFeature("instagram");
  const supabase = await createClient();

  const env = instagramEnv();
  const configured = !("error" in env);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://neurachat.in";
  const verifyTokenSet = Boolean(process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN);

  const { data: connections, error } = await supabase
    .from("instagram_connections")
    .select(
      "id, username, account_name, profile_picture_url, ig_user_id, status, created_at, token_expires_at, last_error, ig_scoped_id, access_token_encrypted, sends_per_hour, sends_per_day, automation_paused_at, automation_paused_reason"
    )
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  const needsMigration = error?.code === "42P01";
  const accounts = connections ?? [];
  const live = accounts.find((account) => account.status === "active") ?? null;

  // What each account has actually sent, counted in the database.
  const { hour: sentHour, day: sentDay, ready: limitsReady } = await countRecentSends(orgId);

  // How many more, if any. A platform admin is never held to a plan:
  // locking the operator out of their own tool to enforce a price is
  // the sort of thing only discovered at an awkward moment.
  const allowance = await instagramAllowance(supabase, orgId, isPlatformAdmin);

  // Dates formatted here so the accounts list can stay a client
  // component without the date code following it into the bundle.
  const formattedDates = Object.fromEntries(
    accounts.map((account) => [
      account.id,
      {
        connected: formatDate(account.created_at),
        renews: account.token_expires_at ? formatDate(account.token_expires_at) : null,
      },
    ])
  );

  // Heal a connection made before the second id was stored.
  //
  // One call to Instagram, once, rather than asking somebody to
  // reconnect an account that looks connected — which is a thing nobody
  // would do unprompted, because nothing on the screen looks wrong.
  await backfillScopedIds(accounts);
  await ensureSubscribed(accounts);

  const [{ data: ruleRows }, { data: eventRows }] = await Promise.all([
    supabase
      .from("instagram_comment_rules")
      .select("*")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false }),
    supabase
      .from("instagram_comment_events")
      .select("id, from_username, comment_text, outcome, error, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(8),
  ]);

  const rules: AutomationRow[] = ((ruleRows ?? []) as AutomationRow[]).map((row) => ({
    ...row,
    keywords: row.keywords ?? [],
    buttons: Array.isArray(row.buttons) ? row.buttons : [],
    followup_delay_minutes: row.followup_delay_minutes ?? 10,
    followup_count: row.followup_count ?? 0,
  }));
  const events = eventRows ?? [];

  // Summed here rather than in the database. The rows are already on
  // the page, and a second round trip to total a handful of numbers is
  // latency bought for nothing.
  const total = (field: keyof AutomationRow) =>
    rules.reduce((sum, rule) => sum + (Number(rule[field]) || 0), 0);

  const stats = [
    { label: "Messages sent", value: total("sent_count"), icon: Send, tint: "#E4405F" },
    { label: "Button taps", value: total("button_click_count"), icon: MousePointerClick, tint: "#405DE6" },
    { label: "New followers", value: total("follower_gain_count"), icon: UserPlus, tint: "#833AB4" },
    { label: "Emails", value: total("email_count"), icon: Mail, tint: "#F77737" },
  ];

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto">
      {/* --- who is connected -------------------------------------------- */}
      <div className="relative overflow-hidden rounded-3xl p-5 sm:p-7 mb-5 bg-gradient-to-br from-[#833AB4] via-[#E4405F] to-[#F77737]">
        <div className="absolute inset-0 bg-black/15" />
        <div className="relative flex flex-wrap items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-[#FFFFFF]/20 grid place-items-center flex-shrink-0">
            <InstagramGlyph className="w-7 h-7 text-[#FFFFFF]" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-2xl font-bold text-[#FFFFFF]">Instagram</h1>
            {live ? (
              <p className="text-[#FFFFFF]/85 text-sm mt-0.5 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Connected as @{live.username ?? live.account_name ?? "your account"}
              </p>
            ) : (
              <p className="text-[#FFFFFF]/85 text-sm mt-0.5">
                Answer comments and messages while you sleep.
              </p>
            )}
          </div>
          {!live && configured && allowance.ok && (
            <Link
              href="/api/instagram/connect"
              className="px-5 py-2.5 rounded-xl bg-[#FFFFFF] text-[#C13584] font-semibold text-sm hover:bg-[#FFFFFF]/90 transition-colors"
            >
              Connect Instagram
            </Link>
          )}
        </div>
      </div>

      {/* Instagram's own sections live here rather than in the sidebar:
          one entry in the rail, and the screens that belong to this
          channel behind it. */}
      <InstagramTabs />

      {/* --- what connecting actually asks of them ------------------------
          Two of these three are done inside the Instagram app on their
          phone, and the third is the button above. Nothing here involves
          Meta: the app, its webhook and its permissions are ours, set up
          once, already reviewed. Saying so is half the point — the page
          used to show them our setup values and they assumed the work
          was theirs. */}
      {!live && configured && (
        <div className="mb-5 rounded-2xl border border-white/10 bg-white/4 p-5">
          <h2 className="font-semibold mb-1">Connecting takes one tap</h2>
          <p className="text-sm text-white/55 leading-relaxed mb-4">
            There is nothing to set up in Meta. Our app is already reviewed and approved for
            Instagram messages and comments — you just say yes to it.
          </p>
          <ol className="space-y-3">
            {[
              {
                title: "Make the account Professional",
                detail:
                  "Instagram app → Settings and privacy → Account type and tools → Switch to professional account. Business or Creator, either is fine.",
              },
              {
                title: "Let tools reply to your messages",
                detail:
                  "Instagram app → Settings and privacy → Messages and story replies → Connected tools → Allow access to messages. Comments work without it; direct messages do not.",
              },
              {
                title: "Press Connect Instagram, and approve",
                detail:
                  "You will see Instagram's own permission screen, and land back here connected. That is the whole of it.",
              },
            ].map((step, index) => (
              <li key={step.title} className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-accent/15 text-accent-ink text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{step.title}</div>
                  <p className="text-[13px] text-white/50 leading-relaxed mt-0.5">{step.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Instagram is not switched on for this deployment. A client can do
          nothing about that and should not be shown which environment
          variable is missing — staff get that in the panel below. */}
      {!live && !configured && !isPlatformAdmin && (
        <div className="mb-5 rounded-2xl border border-[#FACC15]/25 bg-[#FACC15]/8 p-5">
          <h2 className="font-semibold mb-1">Instagram is not switched on yet</h2>
          <p className="text-sm text-white/55 leading-relaxed">
            This workspace cannot connect an Instagram account at the moment. Message us and we
            will turn it on — there is nothing for you to set up.
          </p>
        </div>
      )}

      {/* --- the brake ----------------------------------------------------
          Above the accounts, because the moment somebody needs it they
          need it immediately. The alternative, which is what actually
          happened, is opening each automation in turn and switching it
          off one at a time while it is still sending. */}
      {/* The database update has not been run. Said here, in red, at the
          top, because the consequence is invisible everywhere else: the
          cap cannot be counted, so it fails closed, so every DM and
          private reply stops while public comment replies carry on. That
          reads exactly like "Instagram has restricted me", and it is
          not. */}
      {accounts.length > 0 && !limitsReady && (
        <div className="mb-5 rounded-2xl border border-[#EF4444]/40 bg-[#EF4444]/10 p-5">
          <p className="text-[15px] font-semibold text-[#FCA5A5]">
            Direct messages are being held back
          </p>
          <p className="mt-2 text-[13.5px] leading-relaxed text-white/70">
            The table that counts what each account has sent is missing, so the sending
            limit cannot be checked. Rather than send blind, the automations hold every
            direct message and private reply back. Public replies under your posts still
            go out, which is why the automations look half-broken rather than stopped.
          </p>
          <details className="mt-2">
            <summary className="text-[12.5px] text-white/45 hover:text-white/70 cursor-pointer transition-colors list-none">
              How to fix it
            </summary>
            <p className="text-[12.5px] text-white/50 mt-2 leading-relaxed">
              Run supabase/updates/run-me-latest.sql in the Supabase SQL editor, then reload
              this page. Nothing else needs doing.
            </p>
          </details>
        </div>
      )}

      <SendingControls
        accounts={(accounts ?? []).map((account) => ({
          id: account.id,
          username: account.username,
          sends_per_hour: account.sends_per_hour ?? null,
          sends_per_day: account.sends_per_day ?? null,
          automation_paused_at: account.automation_paused_at ?? null,
          automation_paused_reason: account.automation_paused_reason ?? null,
        }))}
        sentHour={sentHour}
        sentDay={sentDay}
      />

      {/* --- the connected accounts -------------------------------------- */}
      {accounts.length > 0 && (
        <Card className="mb-5">
          <Accounts
            accounts={accounts as AccountRow[]}
            limit={allowance.limit}
            canConnect={allowance.ok && configured}
            formatted={formattedDates}
          />
        </Card>
      )}

      {failed === "limit" && (
        <Card className="mb-5 border-[#FACC15]/35">
          <p className="text-sm text-white/70 leading-relaxed">
            Your plan covers{" "}
            {allowance.limit === 1
              ? "one Instagram account"
              : `${allowance.limit} Instagram accounts`}
            , and {allowance.used === 1 ? "one is" : `${allowance.used} are`} already connected.
            Disconnect one below, or{" "}
            <Link href="/billing" className="text-accent-ink underline underline-offset-2">
              move to a bigger plan
            </Link>
            .
          </p>
        </Card>
      )}

      {needsMigration && (
        <Card className="mb-5 border-[#FACC15]/35">
          <p className="text-sm text-white/70 leading-relaxed">
            One more setup step is needed before this works. Ask whoever set up your
            workspace to finish it.
          </p>
          <details className="mt-3">
            <summary className="text-[12px] text-white/30 hover:text-white/60 cursor-pointer transition-colors list-none">
              Setup details
            </summary>
            <p className="text-[12px] text-white/40 mt-2 leading-relaxed">
              Run supabase/updates/run-me-latest.sql in the Supabase SQL editor, then reload.
            </p>
          </details>
        </Card>
      )}

      {/* --- what it has done -------------------------------------------- */}
      {rules.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3 mb-5">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="rounded-2xl p-4 border border-white/8 bg-white/4 min-w-0"
            >
              <div
                className="w-8 h-8 rounded-xl grid place-items-center mb-2.5"
                style={{ background: `${stat.tint}22`, color: stat.tint }}
              >
                <stat.icon className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold tabular-nums leading-none">{stat.value}</div>
              <div className="text-[12px] text-white/40 mt-1.5">{stat.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* --- the automations ---------------------------------------------- */}
      <Card className="mb-5">
        <Automations rules={rules} accountId={live?.id ?? accounts[0]?.id ?? null} />
      </Card>

      {/* --- what actually happened --------------------------------------- */}
      {events.length > 0 && (
        <Card className="mb-5">
          <h2 className="text-lg font-semibold mb-4">Recent activity</h2>
          <div className="space-y-3">
            {events.map((event) => {
              const outcome = OUTCOMES[event.outcome] ?? {
                label: event.outcome,
                tone: "text-white/40",
              };
              return (
                <div key={event.id} className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-full bg-white/6 grid place-items-center flex-shrink-0 text-[11px] font-semibold text-white/50">
                    {(event.from_username ?? "?").slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] truncate">
                      <span className="text-white/80">
                        {event.from_username ? `@${event.from_username}` : "Someone"}
                      </span>
                      {event.comment_text && (
                        <span className="text-white/40"> — {event.comment_text}</span>
                      )}
                    </div>
                    <LocalTime
                      iso={event.created_at}
                      className="block text-[11.5px] text-white/30 mt-0.5"
                    />
                    {event.error && (
                      <div className="text-[11.5px] text-[#F87171] mt-1 leading-relaxed">
                        {event.error}
                      </div>
                    )}
                  </div>
                  <span className={`text-[12px] flex-shrink-0 ${outcome.tone}`}>
                    {outcome.label}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* --- the setup values, for whoever runs the platform ---------------
          Shown to platform staff alone, and deliberately so. These are
          configured once, on this deployment, against our own Meta app —
          and every client who read them reasonably concluded they had to
          go and do the same in a Meta account they have never opened.
          Connecting is one button; this is the machinery behind it. */}
      {isPlatformAdmin && (
      <details className="group rounded-2xl border border-white/8 bg-white/[0.02] overflow-hidden">
        <summary className="px-5 py-4 cursor-pointer text-sm font-medium text-white/55 hover:text-white transition-colors list-none flex items-center justify-between">
          <span>Setup details for Meta</span>
          <span className="text-white/30 text-xs group-open:hidden">show</span>
          <span className="text-white/30 text-xs hidden group-open:inline">hide</span>
        </summary>

        <div className="px-5 pb-5 space-y-5 border-t border-white/6 pt-5">
          <p className="text-[13px] text-white/45 leading-relaxed">
            You only need these once, in your Meta app, under{" "}
            <span className="text-white/70">Instagram → API setup with Instagram business
            login</span>.
          </p>

          <Value label="Webhook callback URL" value={`${appUrl.replace(/\/+$/, "")}/api/webhooks/instagram`} />
          <Value label="OAuth redirect URI" value={redirectUri(appUrl)} />

          <div>
            <div className="text-[12px] font-medium text-white/55 mb-1.5">Verify token</div>
            <p className="text-[12.5px] text-white/40 leading-relaxed">
              {verifyTokenSet
                ? "Already set on this deployment. Paste the same value into Meta — they have to match exactly."
                : "Set INSTAGRAM_WEBHOOK_VERIFY_TOKEN in Vercel, redeploy, then paste the same value into Meta."}
            </p>
          </div>

          <div>
            <div className="text-[12px] font-medium text-white/55 mb-2">
              Subscribe to all three
            </div>
            <div className="flex flex-wrap gap-1.5">
              {WEBHOOK_FIELDS.map((field) => (
                <code
                  key={field.name}
                  className="px-2.5 py-1 rounded-lg border border-white/10 bg-white/5 text-[11.5px] text-white/60"
                  title={field.why}
                >
                  {field.name}
                </code>
              ))}
            </div>
            <ul className="mt-2.5 space-y-1">
              {WEBHOOK_FIELDS.map((field) => (
                <li key={field.name} className="text-[12px] text-white/35 leading-relaxed">
                  <span className="text-white/55">{field.name}</span> — {field.why}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className="text-[12px] font-medium text-white/55 mb-2">Permissions to request</div>
            <div className="flex flex-wrap gap-1.5">
              {SCOPES.map((scope) => (
                <code
                  key={scope}
                  className="px-2.5 py-1 rounded-lg border border-white/10 bg-white/5 text-[11.5px] text-white/60"
                >
                  {scope}
                </code>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[12px] font-medium text-white/55 mb-1.5">
              In the Instagram app, once
            </div>
            <p className="text-[12.5px] text-white/40 leading-relaxed">
              Instagram app → Settings and privacy → Messages and story replies → Connected tools →{" "}
              <span className="text-white/60">Allow access to messages</span>. Comments arrive
              without it; direct messages and button taps do not. On older versions it is under
              Settings → Privacy → Messages → Connected Tools.
            </p>
          </div>

          <p className="text-[12px] text-white/30 leading-relaxed">
            Meta only delivers webhooks when the app mode is Live. In Development mode the
            handshake succeeds and nothing ever arrives, which looks exactly like a broken endpoint.
          </p>

          {!configured && (
            <p className="text-[12.5px] text-[#FACC15] leading-relaxed">
              {"error" in env ? env.error : ""}
            </p>
          )}
        </div>
      </details>
      )}
    </div>
  );
}

function Value({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[12px] font-medium text-white/55 mb-1.5">{label}</div>
      <code className="block px-3 py-2.5 rounded-xl bg-[var(--surface-2)] border border-white/8 text-[12px] text-accent-ink break-all">
        {value}
      </code>
    </div>
  );
}


/**
 * Fills in the app-scoped id for connections that predate it.
 *
 * Failures are ignored on purpose: this is a repair running on the way
 * to rendering a page, and a page that will not load because a repair
 * did not work is worse than the thing being repaired.
 */
/**
 * Makes sure every connected account is actually receiving webhooks.
 *
 * Accounts connected before the OAuth callback learned to subscribe are
 * authorised, stored, and completely inert: Meta sends nothing for them
 * and there is no sign of it anywhere — the account looks connected,
 * the automations look live, and no comment ever arrives.
 *
 * Subscribing is idempotent, so this runs on the way to rendering and
 * repairs them the first time anybody opens the screen. Failures stay in
 * the log: a repair that cannot run is not a reason to refuse the page.
 */
async function ensureSubscribed(
  accounts: { id: string; status: string; ig_user_id: string; access_token_encrypted: string; last_error: string | null }[]
): Promise<void> {
  const live = accounts.filter((account) => account.status === "active");
  if (live.length === 0) return;

  const admin = createAdminClient();

  await Promise.all(
    live.map(async (account) => {
      try {
        const outcome = await subscribeToWebhooks(
          account.ig_user_id,
          decryptToken(account.access_token_encrypted)
        );
        if (!outcome.ok) {
          console.error("Could not subscribe an Instagram account", outcome.error);
          return;
        }
        // It is subscribed now, so a complaint about it no longer being
        // subscribed is a stale complaint on the screen.
        if (account.last_error?.includes("has not started sending us anything")) {
          await admin
            .from("instagram_connections")
            .update({ last_error: null, last_error_at: null })
            .eq("id", account.id);
        }
      } catch (error) {
        console.error("Could not subscribe an Instagram account", error);
      }
    })
  );
}

async function backfillScopedIds(
  accounts: { id: string; status: string; ig_scoped_id: string | null; access_token_encrypted: string }[]
): Promise<void> {
  const missing = accounts.filter(
    (account) => account.status === "active" && !account.ig_scoped_id
  );
  if (missing.length === 0) return;

  const admin = createAdminClient();
  await Promise.all(
    missing.map(async (account) => {
      try {
        const scoped = await scopedIdFor(decryptToken(account.access_token_encrypted));
        if (!scoped) return;
        await admin
          .from("instagram_connections")
          .update({ ig_scoped_id: scoped })
          .eq("id", account.id);
      } catch (error) {
        console.error("Could not backfill an Instagram scoped id", error);
      }
    })
  );
}
