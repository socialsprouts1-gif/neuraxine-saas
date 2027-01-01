import Link from "next/link";
import {
  broadcastFunnel,
  hourLabel,
  hourlyLoad,
  moneySplit,
  pipeline,
} from "@/lib/dashboard-analytics";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Bot,
  CalendarCheck,
  Inbox as InboxIcon,
  Lock,
  Play,
  Send,
  Users,
} from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { featureDef } from "@/lib/features";
import { currentBrand } from "@/lib/brand-server";
import {
  failingAssistants,
  type AssistantHealthInput,
  type AssistantRunInput,
} from "@/lib/ai-failure";
import { Card, Badge, Banner, Tile } from "@/components/ui/primitives";
import AreaChart from "@/components/ui/Chart";
import { formatDateTime } from "@/types/admin";
import { upcoming, whenDue, answerRate, topAnswers } from "@/lib/dashboard-insights";
import { ClaudeGlyph } from "@/components/landing/BrandGlyphs";
import { accountChecklist, readStoredFacts, summarise } from "@/lib/account-health";

const DAYS = 14;

/** How each kind of upcoming thing is drawn. */
const UPCOMING_LOOK = {
  reminder: { icon: Bell, accent: "#FACC15", label: "Reminder" },
  scheduled: { icon: Send, accent: "#4F9E80", label: "Scheduled message" },
  appointment: { icon: CalendarCheck, accent: "#6E93C4", label: "Appointment" },
} as const;

function startOfDay(offsetDays: number): Date {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - offsetDays);
  return date;
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ off?: string }>;
}) {
  const { orgId, orgName } = await requireOrg();

  // Where requireFeature() sends somebody who opened a page their workspace
  // does not have. Saying which one beats a silent bounce to the dashboard,
  // which reads as the link being broken.
  const { off } = await searchParams;
  const blocked = off ? featureDef(off) : undefined;
  const supabase = await createClient();
  // An agency's client: the tour film and the Claude card both name the
  // platform, so neither is shown on an agency's own domain.
  const whiteLabel = Boolean(await currentBrand());

  const windowStart = startOfDay(DAYS - 1).toISOString();
  const priorStart = startOfDay(DAYS * 2 - 1).toISOString();

  const [
    { data: recentMessages },
    { data: priorMessages },
    { count: contactCount },
    { data: conversations },
    { data: bots },
    { data: runs },
    { data: connections },
    { data: assistants },
    { data: reminderRows },
    { data: scheduledRows },
    { data: meetingRows },
    { data: runWindow },
    { data: invoiceRows },
    { data: leadRows },
    { data: lastCampaign },
    { data: bookingSettings },
  ] = await Promise.all([
    supabase
      .from("messages")
      .select("direction, created_at")
      .eq("org_id", orgId)
      .gte("created_at", windowStart)
      .limit(5000),
    supabase
      .from("messages")
      .select("direction")
      .eq("org_id", orgId)
      .gte("created_at", priorStart)
      .lt("created_at", windowStart)
      .limit(5000),
    supabase.from("contacts").select("id", { count: "exact", head: true }).eq("org_id", orgId),
    supabase.from("conversations").select("status, bot_enabled").eq("org_id", orgId).limit(2000),
    supabase.from("chatbot_flows").select("id, name, is_active").eq("org_id", orgId),
    supabase
      .from("bot_runs")
      .select("id, outcome, matched_kind, matched_label, inbound_text, error, created_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(6),
    supabase.from("waba_connections").select("id, status").eq("org_id", orgId),
    supabase
      .from("ai_assistants")
      .select("id, name, is_active, updated_at")
      .eq("org_id", orgId)
      .eq("is_active", true),
    // What is about to happen. Three tables, one list on screen — the
    // question somebody opening this page has is "what is coming", not
    // which feature happens to own it.
    supabase
      .from("reminders")
      .select("id, title, remind_at")
      .eq("org_id", orgId)
      .eq("status", "pending")
      .gte("remind_at", new Date().toISOString())
      .order("remind_at")
      .limit(8),
    supabase
      .from("scheduled_messages")
      .select("id, body, send_at, wa_id")
      .eq("org_id", orgId)
      .eq("status", "pending")
      .gte("send_at", new Date().toISOString())
      .order("send_at")
      .limit(8),
    supabase
      .from("meetings")
      .select("id, title, starts_at, location")
      .eq("org_id", orgId)
      .eq("status", "scheduled")
      .gte("starts_at", new Date().toISOString())
      .order("starts_at")
      .limit(8),
    // A fortnight of runs, for the answer rate and the answers doing the
    // work. Separate from the six shown in the activity list, which are
    // the newest rather than a sample worth dividing.
    supabase
      .from("bot_runs")
      .select("outcome, matched_kind, matched_label")
      .eq("org_id", orgId)
      .gte("created_at", windowStart)
      .limit(2000),
    // Money, leads, and the last broadcast — the three questions the
    // numbers above cannot answer. In the same parallel block, so they
    // cost one round trip between them rather than three in a row.
    supabase
      .from("invoices")
      .select("status, total_cents, amount_paid_cents, due_on")
      .eq("org_id", orgId)
      .limit(2000),
    supabase.from("contacts").select("lead_stage").eq("org_id", orgId).limit(5000),
    supabase
      .from("campaigns")
      .select("id, name, created_at")
      .eq("org_id", orgId)
      .not("name", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // The hour of the day customers write is only meaningful in the
    // business's own timezone, which lives with the booking settings.
    supabase
      .from("appointment_settings")
      .select("timezone")
      .eq("org_id", orgId)
      .maybeSingle(),
  ]);

  // The last broadcast's figures, from the view that counts them. A
  // second round trip because it needs the campaign id from above —
  // and skipped entirely when there has never been a campaign.
  const { data: lastProgress } = lastCampaign
    ? await supabase
        .from("campaign_progress")
        .select("total, delivered, read_count, replied, failed")
        .eq("campaign_id", lastCampaign.id)
        .maybeSingle()
    : { data: null };

  const timeZone = bookingSettings?.timezone?.trim() || "Asia/Kolkata";
  const money = moneySplit(invoiceRows ?? [], new Date().toISOString().slice(0, 10));
  const leads = pipeline(leadRows ?? []);

  const messages = recentMessages ?? [];
  const sent = messages.filter((m) => m.direction === "outbound").length;
  const received = messages.filter((m) => m.direction === "inbound").length;
  const priorSent = (priorMessages ?? []).filter((m) => m.direction === "outbound").length;
  const priorReceived = (priorMessages ?? []).filter((m) => m.direction === "inbound").length;

  // A percentage against a zero baseline is meaningless, so it is shown only
  // once there is something to compare against.
  const delta = (now: number, before: number): string | undefined =>
    before === 0 ? undefined : `${now >= before ? "+" : ""}${Math.round(((now - before) / before) * 100)}%`;

  const convos = conversations ?? [];
  const open = convos.filter((c) => c.status === "open").length;
  const needsHuman = convos.filter((c) => c.status === "pending" || !c.bot_enabled).length;

  // Merged and sorted here rather than on screen, so the three kinds
  // cannot disagree about what "next" means.
  const soon = upcoming([
    ...(reminderRows ?? []).map((row) => ({
      id: `reminder-${row.id}`,
      kind: "reminder" as const,
      title: row.title,
      at: row.remind_at,
    })),
    ...(scheduledRows ?? []).map((row) => ({
      id: `scheduled-${row.id}`,
      kind: "scheduled" as const,
      title: row.body.slice(0, 70),
      at: row.send_at,
      who: row.wa_id,
    })),
    ...(meetingRows ?? []).map((row) => ({
      id: `meeting-${row.id}`,
      kind: "appointment" as const,
      title: row.title ?? "Appointment",
      at: row.starts_at,
      who: row.location,
    })),
  ]);

  const answers = answerRate(runWindow ?? []);
  const best = topAnswers(runWindow ?? []);

  const activeBots = (bots ?? []).filter((b) => b.is_active).length;
  const connected = (connections ?? []).some((c) => c.status === "active");

  // Still finding their way around: no number connected yet, or a
  // fortnight so quiet that nothing has really started. Either way the
  // three minutes are worth more than another chart.
  const stillLearning = !connected || sent + received < 25;

  // Daily buckets for the activity chart. Built here rather than in SQL so
  // days with no messages still appear — a gap in a bar chart reads as an
  // outage, an empty column reads as a quiet day.
  const buckets = Array.from({ length: DAYS }, (_, i) => {
    const day = startOfDay(DAYS - 1 - i);
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const inRange = messages.filter((m) => {
      const at = new Date(m.created_at);
      return at >= day && at < next;
    });
    return {
      day,
      sent: inRange.filter((m) => m.direction === "outbound").length,
      received: inRange.filter((m) => m.direction === "inbound").length,
    };
  });

  // An assistant that is switched on and failing answers nobody, and the
  // only place that said so was its own card on the AI page. The owner
  // lives on this page, so it is said here too, at the top.
  const { data: assistantRuns } =
    (assistants ?? []).length > 0
      ? await supabase
          .from("bot_runs")
          .select("matched_id, outcome, error, created_at")
          .eq("org_id", orgId)
          .eq("matched_kind", "assistant")
          .in("outcome", ["replied", "failed"])
          .gte("created_at", startOfDay(6).toISOString())
          .order("created_at", { ascending: false })
          .limit(300)
      : { data: [] };
  const brokenAssistants = failingAssistants(
    (assistants ?? []) as AssistantHealthInput[],
    (assistantRuns ?? []) as AssistantRunInput[]
  );

  // A number whose account health checklist has something stopping its
  // messages, from the morning check. Asked on its own so the dashboard
  // still loads before SQL part 54 adds the column.
  const { data: healthRows } = await supabase
    .from("waba_connections")
    .select("id, display_phone_number, health")
    .eq("org_id", orgId)
    .eq("status", "active");
  const stoppedNumbers = (healthRows ?? [])
    .map((row) => {
      const facts = readStoredFacts(row.health);
      const first = facts
        ? summarise(accountChecklist(facts)).toFix.find((item) => item.state === "blocked")
        : undefined;
      return first ? { id: row.id, number: row.display_phone_number, first } : null;
    })
    .filter((row) => row !== null);

  const setup = [
    { done: connected, label: "Connect a WhatsApp number", href: "/integrations" },
    { done: (bots ?? []).length > 0, label: "Build a chatbot flow", href: "/chatbot" },
    { done: activeBots > 0, label: "Activate a bot", href: "/chatbot" },
    { done: (assistants ?? []).length > 0, label: "Add an AI assistant", href: "/ai-assistant" },
    { done: (contactCount ?? 0) > 0, label: "Receive your first message", href: "/inbox" },
  ];
  const remaining = setup.filter((s) => !s.done);

  return (
    <div className="p-6 md:p-8">
      {blocked && (
        <div className="flex items-start gap-2.5 mb-5 rounded-xl border border-white/12 bg-white/4 px-4 py-3">
          <Lock className="w-4 h-4 text-white/40 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-white/60 leading-relaxed">
            <span className="text-white/80 font-medium">{blocked.label}</span> is not part of your
            plan, so that page is off for this workspace. Ask us about it and we can switch it on.
          </p>
        </div>
      )}

      {brokenAssistants.map((assistant) => (
        <Link
          key={assistant.id}
          href={`/ai-assistant/${assistant.id}`}
          className="flex items-start gap-3 mb-4 rounded-2xl border border-[#FACC15]/30 bg-[#FACC15]/8 px-4 py-3 hover:bg-[#FACC15]/12 transition-colors"
        >
          <AlertTriangle className="w-5 h-5 text-[#FACC15] flex-shrink-0 mt-0.5" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-white/90">
              {assistant.name} has stopped replying to customers
            </span>
            <span className="block text-sm text-white/65 leading-relaxed">
              {assistant.problem.replace(/^Not replying: /, "")}
            </span>
            <span className="block text-sm text-[#FACC15] font-medium mt-1">Fix it now →</span>
          </span>
        </Link>
      ))}

      {stoppedNumbers.map((row) => (
        <Link
          key={row.id}
          href="/numbers"
          className="flex items-start gap-3 mb-4 rounded-2xl border border-[#F87171]/30 bg-[#F87171]/8 px-4 py-3 hover:bg-[#F87171]/12 transition-colors"
        >
          <AlertTriangle className="w-5 h-5 text-[#F87171] flex-shrink-0 mt-0.5" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-white/90">
              Something is stopping messages on {row.number ?? "your WhatsApp number"}
            </span>
            <span className="block text-sm text-white/65 leading-relaxed">{row.first.says}</span>
            <span className="block text-sm text-[#F87171] font-medium mt-1">
              Open the account health checklist →
            </span>
          </span>
        </Link>
      ))}

      {/* The top of the screen.
          ------------------------------------------------------------
          The figures are in the banner as well as in the tiles below it
          on purpose. The old banner said "3 bots active, 12 open
          conversations" in a sentence, which is the slowest possible way
          to read two numbers, and the tiles underneath said something
          else again. These are the four that answer "is it working" —
          read before the page, not after it. */}
      <Banner
        eyebrow="Overview"
        title={`Welcome back, ${orgName}`}
        subtitle={
          connected ? (
            <>
              Your WhatsApp number is connected and answering. {activeBots} bot
              {activeBots === 1 ? "" : "s"} running, {needsHuman} conversation
              {needsHuman === 1 ? "" : "s"} waiting on a human.
            </>
          ) : (
            <>
              No WhatsApp number connected yet — that is the one thing standing between this and a
              working inbox.
            </>
          )
        }
        scene="console"
        stats={[
          { label: `Sent · ${DAYS} days`, value: sent },
          { label: "Received", value: received },
          { label: "Open conversations", value: open },
          {
            label: "Answered automatically",
            value: answers.rate === null ? "—" : `${Math.round(answers.rate * 100)}%`,
          },
        ]}
        actions={
          <>
            <Link href={connected ? "/chatbot" : "/integrations"} className="btn-primary text-sm">
              {connected ? "Build a bot" : "Connect WhatsApp"}
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link href="/inbox" className="btn-quiet text-sm">
              Open inbox
            </Link>
          </>
        }
      />

      {/* Headline numbers.
          ------------------------------------------------------------
          Each carries the shape of its own fortnight along the bottom.
          A bare total cannot tell "80 messages, steady" from "80
          messages, all of them last Tuesday", and those are different
          businesses. */}
      {/* The tour, for as long as it is still the most useful thing on
          this screen.
          ------------------------------------------------------------
          A workspace that is sending and receiving every day does not
          need a card explaining what the product is, so this one lets
          itself out: it is gone the moment the numbers above say the
          thing is working. Nobody has to dismiss it, and it is still in
          Guides for anybody who wants it later. */}
      {stillLearning && !whiteLabel && (
        <Link
          href="/guides/watch-the-tour"
          className="group flex items-center gap-3.5 mb-3 rounded-2xl border border-accent/25 bg-accent/8 px-4 py-3.5 hover:border-accent/45 hover:bg-accent/12 transition-colors"
        >
          <span className="w-9 h-9 rounded-xl bg-accent text-[#0D110D] flex items-center justify-center flex-shrink-0">
            <Play className="w-4 h-4 ml-0.5" fill="currentColor" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Watch: Neura Chat in 3 minutes</span>
            <span className="block text-[13px] text-white/50 leading-relaxed">
              The whole product as a short film — in English or Hinglish. Quicker than reading,
              and you can send it to your staff.
            </span>
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-sm font-medium text-accent-ink flex-shrink-0">
            Watch
            <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </span>
        </Link>
      )}

      {/* The one feature nobody finds by looking. It lives in the sidebar
          and in Integrations, and neither is where somebody is when the
          thought "could I just ask for this?" occurs to them. */}
      {!whiteLabel && (
        <Link
          href="/connect-claude"
          className="group flex items-center gap-3.5 mb-6 rounded-2xl border border-white/10 bg-white/4 px-4 py-3.5 hover:border-accent/35 hover:bg-white/6 transition-colors"
        >
          <span className="w-9 h-9 rounded-xl bg-accent/12 text-accent-ink flex items-center justify-center flex-shrink-0">
            <ClaudeGlyph className="w-5 h-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">Run this from Claude</span>
            <span className="block text-[13px] text-white/50 leading-relaxed">
              Ask for the work instead of clicking through screens — look up a customer, send a
              message, build a chatbot.
            </span>
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-sm font-medium text-accent-ink flex-shrink-0">
            Connect
            <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </span>
        </Link>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Tile
          icon={Send}
          label="Messages sent"
          value={sent}
          delta={delta(sent, priorSent)}
          tint="#00B86B"
          spark={buckets.map((bucket) => bucket.sent)}
        />
        <Tile
          icon={InboxIcon}
          label="Messages received"
          value={received}
          delta={delta(received, priorReceived)}
          tint="#00A9CC"
          spark={buckets.map((bucket) => bucket.received)}
        />
        <Tile icon={Users} label="Contacts" value={contactCount ?? 0} tint="#A855F7" />
        <Tile
          icon={Bot}
          label="Active bots"
          value={activeBots}
          hint={(bots ?? []).length > activeBots ? `${(bots ?? []).length - activeBots} switched off` : undefined}
          tint="#E0A106"
        />
      </div>

      <div className="grid lg:grid-cols-[1.6fr_1fr] gap-6 items-start mb-6">
        {/* Activity chart.
            ------------------------------------------------------------
            Was fourteen stacked bars scaled to the busiest day, which on
            real traffic puts every ordinary day at the 2px floor and
            renders a working fortnight as one bar and thirteen stubs.
            An area keeps the shape whatever the spread, and the totals
            are stated in the header so the panel can never appear to
            disagree with the tiles directly above it. */}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="font-semibold">Message activity</h2>
              <p className="text-xs text-white/40 mt-0.5">
                {sent + received === 0
                  ? `Last ${DAYS} days`
                  : `${sent + received} messages over ${DAYS} days`}
              </p>
            </div>
            <div className="flex items-center gap-4 text-[12px]">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: "#00B86B" }} /> Sent
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: "#00A9CC" }} />{" "}
                Received
              </span>
            </div>
          </div>

          <AreaChart
            labels={buckets.map((bucket) => `${bucket.day.getDate()}`)}
            series={[
              { label: "Sent", color: "#00B86B", values: buckets.map((b) => b.sent) },
              { label: "Received", color: "#00A9CC", values: buckets.map((b) => b.received) },
            ]}
            unit="msgs"
            empty="No messages yet. The chart fills in once your number starts receiving."
          />
        </Card>

        {/* Setup checklist — more useful than a placeholder while empty */}
        <Card>
          <h2 className="font-semibold mb-1">
            {remaining.length === 0 ? "You're set up" : "Finish setting up"}
          </h2>
          <p className="text-xs text-white/40 mb-5">
            {remaining.length === 0
              ? "Everything's connected. From here it's building flows."
              : `${setup.length - remaining.length} of ${setup.length} done.`}
          </p>
          <div className="space-y-2">
            {setup.map((step) => (
              <Link
                key={step.label}
                href={step.href}
                className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-white/8 hover:border-white/20 hover:bg-white/3 transition-colors"
              >
                <span
                  className={`w-4 h-4 rounded-full flex items-center justify-center text-[11px] flex-shrink-0 ${
                    step.done ? "bg-accent text-[#050508]" : "border border-white/20"
                  }`}
                >
                  {step.done ? "✓" : ""}
                </span>
                <span className={`text-sm ${step.done ? "text-white/40 line-through" : "text-white/75"}`}>
                  {step.label}
                </span>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      {/* What the headline numbers cannot say.
          ------------------------------------------------------------
          Messages sent and contacts counted are activity. These four
          are outcomes: whether the money arrived, where the leads are
          stuck, when customers actually write, and whether the last
          broadcast landed. All four were already in the database. */}
      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <MoneyCard money={money} />
        <PipelineCard leads={leads} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <BusiestHours load={hourlyLoad(messages, timeZone)} timeZone={timeZone} />
        <LastBroadcast
          name={lastCampaign?.name ?? null}
          progress={lastProgress ?? null}
        />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Conversation split */}
        <Card>
          <h2 className="font-semibold mb-1">Conversations</h2>
          <p className="text-xs text-white/40 mb-5">Where every thread currently sits</p>
          {convos.length === 0 ? (
            <p className="text-sm text-white/35">No conversations yet.</p>
          ) : (
            <div className="space-y-3">
              {(["open", "pending", "resolved", "closed"] as const).map((status) => {
                const count = convos.filter((c) => c.status === status).length;
                const percent = Math.round((count / convos.length) * 100);
                return (
                  <div key={status}>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="text-white/65 capitalize">{status}</span>
                      <span className="text-white/40">
                        {count} · {percent}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/6 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-accent to-accent2"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Coming up.
            ------------------------------------------------------------
            Reminders, scheduled messages and appointments in one list.
            The dashboard showed none of the three, which meant the one
            question somebody opens it with — what is about to happen —
            was the one it could not answer. */}
        <Card>
          <div className="flex items-center justify-between gap-3 mb-1">
            <h2 className="font-semibold">Coming up</h2>
            <Link href="/reminders" className="text-sm text-accent-ink hover:underline">
              Reminders
            </Link>
          </div>
          <p className="text-sm text-white/40 mb-5">
            Reminders, scheduled messages and appointments, soonest first
          </p>

          {soon.length === 0 ? (
            <p className="text-sm text-white/40 leading-relaxed">
              Nothing scheduled. Reminders and scheduled messages both show up here once you
              set one.
            </p>
          ) : (
            <div className="space-y-3">
              {soon.map((entry) => {
                const look = UPCOMING_LOOK[entry.kind];
                const Icon = look.icon;
                return (
                  <div key={entry.id} className="flex items-start gap-3">
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5"
                      style={{ background: `${look.accent}14`, border: `1px solid ${look.accent}2A` }}
                    >
                      <Icon className="w-4 h-4" style={{ color: look.accent }} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm truncate">{entry.title}</div>
                      <div className="text-[12px] text-white/35 mt-0.5">
                        {look.label}
                        {entry.who ? ` · ${entry.who}` : ""}
                      </div>
                    </div>
                    <span className="text-[12px] text-white/45 flex-shrink-0 mt-0.5">
                      {whenDue(entry.at)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      <div className="grid lg:grid-cols-[1fr_1.6fr] gap-6 items-start mb-6">
        {/* How much the automation is carrying.
            ------------------------------------------------------------
            One number worth acting on: a low rate is a list of answers
            that do not exist yet, and failures are counted apart because
            a miss and a break need different fixes. */}
        <Card>
          <h2 className="font-semibold mb-1">Answered automatically</h2>
          <p className="text-sm text-white/40 mb-5">Of everything the automation looked at, {DAYS} days</p>

          {answers.rate === null ? (
            <p className="text-sm text-white/40 leading-relaxed">
              No inbound messages yet, so there is nothing to measure. This fills in as soon as
              customers start writing.
            </p>
          ) : (
            <>
              <div className="text-3xl font-bold">{Math.round(answers.rate * 100)}%</div>
              <div
                className="mt-4 h-2 rounded-full overflow-hidden"
                style={{ background: "color-mix(in oklab, var(--color-white) 10%, transparent)" }}
                role="img"
                aria-label={`${answers.answered} of ${answers.total} answered`}
              >
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${answers.rate * 100}%` }}
                />
              </div>

              <div className="grid grid-cols-3 gap-3 mt-5">
                {[
                  { label: "Answered", value: answers.answered, tint: "var(--accent)" },
                  { label: "Nothing matched", value: answers.unanswered, tint: "rgba(255,255,255,.45)" },
                  { label: "Failed", value: answers.failed, tint: "#F87171" },
                ].map((cell) => (
                  <div key={cell.label}>
                    <div className="text-lg font-bold" style={{ color: cell.tint }}>
                      {cell.value}
                    </div>
                    <div className="text-[12px] text-white/35 leading-tight mt-0.5">
                      {cell.label}
                    </div>
                  </div>
                ))}
              </div>

              {answers.unanswered > 0 && (
                <p className="text-[12px] text-white/35 mt-5 leading-relaxed">
                  Every &ldquo;nothing matched&rdquo; is a question with no answer written yet.{" "}
                  <Link href="/faq-bot" className="text-accent-ink hover:underline">
                    Add one to the FAQ bot
                  </Link>
                  .
                </p>
              )}
            </>
          )}
        </Card>

        {/* Which answers are doing the work */}
        <Card>
          <h2 className="font-semibold mb-1">Answers doing the work</h2>
          <p className="text-sm text-white/40 mb-5">
            Most used over {DAYS} days — the busiest one is the one worth making better
          </p>

          {best.length === 0 ? (
            <p className="text-sm text-white/40 leading-relaxed">
              Nothing has answered yet. Once a bot or an FAQ replies, the ones carrying the most
              traffic show up here.
            </p>
          ) : (
            <div className="space-y-3.5">
              {best.map((entry) => (
                <div key={`${entry.kind}:${entry.label}`}>
                  <div className="flex items-baseline justify-between gap-3 mb-1.5">
                    <span className="text-sm truncate">{entry.label}</span>
                    <span className="text-sm text-white/45 flex-shrink-0 tabular-nums">
                      {entry.count}
                    </span>
                  </div>
                  <div
                    className="h-1.5 rounded-full overflow-hidden"
                    style={{ background: "color-mix(in oklab, var(--color-white) 10%, transparent)" }}
                  >
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${(entry.count / best[0].count) * 100}%` }}
                    />
                  </div>
                  <div className="text-[12px] text-white/30 mt-1">{entry.kind}</div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid lg:grid-cols-[1.6fr_1fr] gap-6 items-start mb-6">
        {/* Recent bot activity */}
        <Card>
          <div className="flex items-center justify-between gap-3 mb-1">
            <h2 className="font-semibold">Recent bot activity</h2>
            <Link href="/automations" className="text-xs text-accent-ink hover:underline">
              View all
            </Link>
          </div>
          <p className="text-xs text-white/40 mb-5">What the automation decided, most recent first</p>

          {(runs ?? []).length === 0 ? (
            <p className="text-sm text-white/35">
              Nothing yet. Activity appears as soon as a message arrives on your number.
            </p>
          ) : (
            <div className="space-y-2.5">
              {(runs ?? []).map((run) => (
                <div key={run.id} className="flex items-start gap-3 text-xs">
                  <Badge
                    tone={
                      run.outcome === "failed"
                        ? "red"
                        : run.outcome === "replied"
                          ? "green"
                          : run.outcome === "handoff"
                            ? "purple"
                            : "grey"
                    }
                  >
                    {run.outcome}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <div className="text-white/70 truncate">{run.inbound_text || "—"}</div>
                    <div className="text-white/35 mt-0.5 truncate">
                      {run.error ?? run.matched_label ?? run.matched_kind} ·{" "}
                      {formatDateTime(run.created_at)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

/**
 * Money received, waiting, and late — as one bar and three figures.
 *
 * A thin segmented bar rather than a donut: the figures are printed
 * beside it, so printing them on the bar too would add nothing, and
 * three slices of a circle compare worse than three lengths on one
 * line. Each row carries its own swatch, which is what lets the colour
 * mean something without a legend — and what keeps it readable for
 * anybody who cannot tell the three hues apart.
 */
function MoneyCard({ money }: { money: ReturnType<typeof moneySplit> }) {
  const parts = [
    { label: "Paid", cents: money.paidCents, color: "var(--chart-good)" },
    { label: "Awaiting", cents: money.awaitingCents, color: "var(--chart-info)" },
    { label: "Overdue", cents: money.overdueCents, color: "var(--chart-bad)" },
  ];

  return (
    <Card>
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="font-semibold">Money</h2>
        <Link href="/invoice/list" className="text-sm text-accent-ink hover:underline">
          Invoices
        </Link>
      </div>
      <p className="text-xs text-white/40 mb-5">Across every invoice you have issued</p>

      {money.billedCents === 0 ? (
        <p className="text-sm text-white/35">
          Nothing invoiced yet. Create one and the split appears here.
        </p>
      ) : (
        <>
          {/* The hero figure: what is still owed, which is the one
              number somebody opens this card to see. */}
          <div className="text-[34px] font-extrabold leading-none tracking-tight tabular-nums">
            {rupees(money.awaitingCents + money.overdueCents)}
          </div>
          <p className="text-[12.5px] text-white/45 mt-1.5 mb-4">
            still owed of {rupees(money.billedCents)} billed
          </p>

          {/* 8px, fully rounded, 2px of the card's own surface between
              the parts. The gap is what separates them — never a
              stroke, which would add ink that is not data. */}
          <div className="flex gap-[2px] h-2 mb-4" aria-hidden>
            {parts
              .filter((part) => part.cents > 0)
              .map((part) => (
                <div
                  key={part.label}
                  className="h-full rounded-full"
                  style={{
                    width: `${(part.cents / money.billedCents) * 100}%`,
                    background: part.color,
                  }}
                />
              ))}
          </div>

          <div className="space-y-2">
            {parts.map((part) => (
              <div key={part.label} className="flex items-center gap-2.5 text-[13px]">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ background: part.color }}
                  aria-hidden
                />
                <span className="text-white/60 flex-1">{part.label}</span>
                <span className="tabular-nums font-semibold">{rupees(part.cents)}</span>
              </div>
            ))}
          </div>

          {money.overdueCount > 0 && (
            <p className="text-[12.5px] text-white/45 mt-3.5">
              {money.overdueCount} invoice{money.overdueCount === 1 ? " is" : "s are"} past the due
              date.
            </p>
          )}
        </>
      )}
    </Card>
  );
}

/**
 * Where the leads are stuck.
 *
 * Horizontal bars in pipeline order, one hue. Not ranked, because the
 * order is the meaning: a stage with nothing in it is the finding, and
 * sorting by size would hide exactly that.
 */
function PipelineCard({ leads }: { leads: ReturnType<typeof pipeline> }) {
  const widest = Math.max(1, ...leads.stages.map((entry) => entry.count));

  return (
    <Card>
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="font-semibold">Pipeline</h2>
        <Link href="/leads/board" className="text-sm text-accent-ink hover:underline">
          Leads
        </Link>
      </div>
      <p className="text-xs text-white/40 mb-5">Everything still in play, by stage</p>

      {leads.open === 0 && leads.won === 0 && leads.lost === 0 ? (
        <p className="text-sm text-white/35">No leads yet.</p>
      ) : (
        <>
          <div className="space-y-2.5">
            {leads.stages.map((entry) => (
              <div key={entry.stage} className="flex items-center gap-3">
                <span className="text-[12.5px] text-white/55 w-20 shrink-0 capitalize">
                  {entry.stage}
                </span>
                {/* A faint track under every bar. Rendered without
                    one, a stage holding nothing was a name, a gap and a
                    zero with no line joining them — the row read as
                    missing rather than as empty, which is the one
                    finding on this chart worth acting on. */}
                <div className="flex-1 min-w-0 h-2.5 rounded-[4px] bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)]">
                  <div
                    className="h-2.5 rounded-[4px]"
                    style={{
                      width: `${Math.max(entry.count > 0 ? 2 : 0, (entry.count / widest) * 100)}%`,
                      background: "var(--chart-good)",
                    }}
                  />
                </div>
                <span className="text-[13px] font-semibold tabular-nums w-8 text-right">
                  {entry.count}
                </span>
              </div>
            ))}
          </div>

          {/* Outcomes, not stages — so they sit apart from the bars
              rather than dwarfing them. */}
          <div className="flex gap-10 mt-5 pt-4 border-t border-white/8">
            <div>
              <div className="text-[20px] font-extrabold tabular-nums">{leads.won}</div>
              <div className="text-[12px] text-white/40">Won</div>
            </div>
            <div>
              <div className="text-[20px] font-extrabold tabular-nums">{leads.lost}</div>
              <div className="text-[12px] text-white/40">Lost</div>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

/**
 * When customers actually write.
 *
 * Twenty-four columns, one hue, darker where it is busier — magnitude,
 * so sequential. Only the peak is labelled: a number over every column is
 * chaos and goes unread, and the peak is the whole point of the chart.
 */
function BusiestHours({
  load,
  timeZone,
}: {
  load: ReturnType<typeof hourlyLoad>;
  timeZone: string;
}) {
  const tallest = Math.max(1, ...load.buckets.map((bucket) => bucket.count));

  return (
    <Card>
      <h2 className="font-semibold mb-1">Busiest hours</h2>
      <p className="text-xs text-white/40 mb-5">
        When your customers message, over the last fortnight
      </p>

      {load.total === 0 ? (
        <p className="text-sm text-white/35">No incoming messages yet.</p>
      ) : (
        <>
          {load.peak && (
            <p className="text-[13px] mb-4">
              <span className="text-[22px] font-extrabold tracking-tight">
                {hourLabel(load.peak.hour)}
              </span>
              <span className="text-white/45"> is your busiest hour</span>
            </p>
          )}

          <div className="flex items-end gap-[2px] h-24" role="img" aria-label={`Messages by hour. Busiest at ${load.peak ? hourLabel(load.peak.hour) : "no hour"}.`}>
            {load.buckets.map((bucket) => (
              <div
                key={bucket.hour}
                className="flex-1 rounded-t-[4px] min-h-[2px]"
                style={{
                  height: `${Math.max(bucket.count > 0 ? 4 : 1, (bucket.count / tallest) * 100)}%`,
                  // One hue, more is darker. The quiet hours stay
                  // visible as a floor rather than disappearing.
                  background: "var(--chart-good)",
                  opacity: bucket.count === 0 ? 0.12 : 0.35 + (bucket.count / tallest) * 0.65,
                }}
                title={`${hourLabel(bucket.hour)} — ${bucket.count}`}
              />
            ))}
          </div>

          <div className="flex justify-between text-[11px] text-white/35 mt-2">
            <span>12am</span>
            <span>6am</span>
            <span>12pm</span>
            <span>6pm</span>
            <span>11pm</span>
          </div>

          <p className="text-[11.5px] text-white/30 mt-3">Times shown in {timeZone}.</p>
        </>
      )}
    </Card>
  );
}

/**
 * Whether the last broadcast landed.
 *
 * Four steps, each a share of the total sent rather than of the step
 * before — "62% delivered and 40% read" is answerable standing at a
 * counter; "62%, then 65% of that" is arithmetic nobody does.
 */
function LastBroadcast({
  name,
  progress,
}: {
  name: string | null;
  progress: {
    total: number;
    delivered: number;
    read_count: number;
    replied: number;
    failed: number;
  } | null;
}) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-3 mb-1">
        <h2 className="font-semibold">Last broadcast</h2>
        <Link href="/campaigns" className="text-sm text-accent-ink hover:underline">
          Broadcasts
        </Link>
      </div>
      <p className="text-xs text-white/40 mb-5 truncate">{name ?? "Nothing sent yet"}</p>

      {!name || !progress || progress.total === 0 ? (
        <p className="text-sm text-white/35">
          Send one and its results appear here — delivered, read and replied.
        </p>
      ) : (
        <div className="space-y-2.5">
          {broadcastFunnel({
            name,
            total: Number(progress.total),
            delivered: Number(progress.delivered),
            read: Number(progress.read_count),
            replied: Number(progress.replied),
            failed: Number(progress.failed),
          }).map((step) => (
            <div key={step.label} className="flex items-center gap-3">
              <span className="text-[12.5px] text-white/55 w-20 shrink-0">{step.label}</span>
              <div className="flex-1 min-w-0 h-2.5 rounded-[4px] bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)]">
                <div
                  className="h-2.5 rounded-[4px]"
                  style={{
                    width: `${Math.max(step.count > 0 ? 2 : 0, step.share * 100)}%`,
                    background: "var(--chart-good)",
                  }}
                />
              </div>
              <span className="text-[13px] font-semibold tabular-nums w-20 text-right">
                {step.count.toLocaleString()}
                <span className="text-white/35 font-normal">
                  {" "}
                  {Math.round(step.share * 100)}%
                </span>
              </span>
            </div>
          ))}

          {Number(progress.failed) > 0 && (
            <p className="text-[12.5px] text-white/45 pt-2">
              {Number(progress.failed).toLocaleString()} did not arrive. Open the broadcast to see
              why.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

/** Whole rupees from paise, with the thousands separators India uses. */
function rupees(cents: number): string {
  return `₹${Math.round(cents / 100).toLocaleString("en-IN")}`;
}
