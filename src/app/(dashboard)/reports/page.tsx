import Link from "next/link";
import { AlertTriangle, Clock, MessageSquare, Timer } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { Card, LoadFailed, PageHeader, StatCard } from "@/components/ui/primitives";
import { InstagramGlyph, WhatsAppGlyph } from "@/components/landing/BrandGlyphs";
import {
  BUCKETS,
  PERIODS,
  formatWait,
  headline,
  percent,
  pickPeriod,
  readReplyReport,
  replyWindow,
  waitedFor,
  waitingName,
  type Period,
  type ReplyReport,
} from "@/lib/reply-report";

// Reports: how fast customers get an answer, who is still waiting, and
// who on the team is answering. Everything here is read from one
// database function (part 53), with the access of the person looking.

const NOT_SET_UP = new Set(["PGRST202", "42883"]);

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const { orgId } = await requireOrg();
  const { days: wanted } = await searchParams;
  const days = pickPeriod(wanted);
  const supabase = await createClient();

  const { data: settings } = await supabase
    .from("appointment_settings")
    .select("timezone")
    .eq("org_id", orgId)
    .maybeSingle();
  const timeZone = settings?.timezone?.trim() || "Asia/Kolkata";

  const [{ data: raw, error }, { data: members }] = await Promise.all([
    supabase.rpc("reply_report", { p_org: orgId, p_days: days, p_tz: timeZone }),
    supabase.from("org_members").select("user_id").eq("org_id", orgId),
  ]);

  const ids = (members ?? []).map((member) => member.user_id);
  const { data: profiles } = ids.length
    ? await supabase.from("profiles").select("user_id, full_name, email").in("user_id", ids)
    : { data: [] };
  const nameOf = (userId: string | null) => {
    if (!userId) return null;
    const profile = (profiles ?? []).find((row) => row.user_id === userId);
    return profile?.full_name || profile?.email || "Former teammate";
  };

  const report = readReplyReport(raw);

  return (
    <div className="p-6 md:p-8 space-y-6">
      <PageHeader
        title="Reports"
        subtitle="How fast your customers get an answer, and who is still waiting."
        action={<PeriodTabs days={days} />}
      />

      {error && NOT_SET_UP.has(error.code ?? "") ? (
        <Card>
          <h2 className="font-semibold mb-1">Reports need a one-time update</h2>
          <p className="text-sm text-white/50">
            Run database part 53 once, then open this page again.
          </p>
        </Card>
      ) : error || !report ? (
        <LoadFailed
          error={error?.message ?? "No report came back."}
          code={error?.code}
          what="report"
        />
      ) : (
        <ReportBody report={report} days={days} timeZone={timeZone} nameOf={nameOf} />
      )}
    </div>
  );
}

function PeriodTabs({ days }: { days: Period }) {
  return (
    <div className="flex gap-1 p-1 rounded-full bg-white/6 border border-white/10">
      {PERIODS.map((period) => (
        <Link
          key={period}
          href={period === 7 ? "/reports" : `/reports?days=${period}`}
          className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium transition-colors ${
            period === days ? "bg-[var(--accent)] text-[#0D110D]" : "text-white/55 hover:text-white"
          }`}
        >
          {period} days
        </Link>
      ))}
    </div>
  );
}

function ReportBody({
  report,
  days,
  timeZone,
  nameOf,
}: {
  report: ReplyReport;
  days: Period;
  timeZone: string;
  nameOf: (userId: string | null) => string | null;
}) {
  const unanswered = report.buckets.none;

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Typical wait for an answer"
          value={formatWait(report.medianSeconds)}
          hint="Half of customers waited less than this"
          icon={Timer}
          tone="accent"
        />
        <StatCard
          label="Answered within 5 minutes"
          value={`${percent(report.within5m, report.turns)}%`}
          hint={`${report.within5m} of ${report.turns}`}
          icon={Clock}
          meter={{ value: report.within5m, of: Math.max(1, report.turns) }}
        />
        <StatCard
          label="Customer messages"
          value={report.turns}
          hint={`That needed an answer, last ${days} days`}
          icon={MessageSquare}
        />
        <StatCard
          label="Got no answer"
          value={unanswered}
          hint={unanswered > 0 ? "See who is waiting below" : "Nobody was left without a reply"}
          icon={AlertTriangle}
          tone={unanswered > 0 ? "alert" : "plain"}
        />
      </div>

      <p className="text-[15px] text-white/75">{headline(report)}</p>

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <WaitBars report={report} />
        <Waiting report={report} nameOf={nameOf} />
      </div>

      <PerDay report={report} timeZone={timeZone} />

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <WhoAnswered report={report} />
        <Team report={report} nameOf={nameOf} />
      </div>
    </>
  );
}

function WaitBars({ report }: { report: ReplyReport }) {
  const tallest = Math.max(1, ...BUCKETS.map(({ key }) => report.buckets[key]));
  return (
    <Card>
      <h2 className="font-semibold mb-1">How long customers waited</h2>
      <p className="text-xs text-white/40 mb-5">
        From their message to the first reply, by a bot or a person
      </p>
      {report.turns === 0 ? (
        <p className="text-sm text-white/35">No customer messages in this period yet.</p>
      ) : (
        <ul className="space-y-2.5">
          {BUCKETS.map(({ key, label }) => {
            const value = report.buckets[key];
            const bad = key === "none" || key === "over";
            return (
              <li
                key={key}
                className="grid grid-cols-[9.5rem_1fr_3.5rem] items-center gap-3 text-[13px]"
              >
                <span className="text-white/60">{label}</span>
                <span className="h-2.5 rounded-full bg-white/6 overflow-hidden">
                  <span
                    className="block h-full rounded-full"
                    style={{
                      width: `${value === 0 ? 0 : Math.max(3, (value / tallest) * 100)}%`,
                      background: bad ? "var(--chart-bad)" : "var(--chart-good)",
                    }}
                  />
                </span>
                <span className="text-right tabular-nums text-white/70">
                  {value}
                  <span className="text-white/35 text-[11.5px]">
                    {" "}
                    · {percent(value, report.turns)}%
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Waiting({
  report,
  nameOf,
}: {
  report: ReplyReport;
  nameOf: (userId: string | null) => string | null;
}) {
  // The database's clock, not the page's: the waits match the list.
  const now = report.generatedAt ?? Number.NaN;
  return (
    <Card>
      <div className="flex items-baseline justify-between mb-1">
        <h2 className="font-semibold">Waiting for a reply now</h2>
        {report.waitingTotal > 0 && (
          <span className="text-[12.5px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-accent-ink">
            {report.waitingTotal}
          </span>
        )}
      </div>
      <p className="text-xs text-white/40 mb-4">
        Open chats from the last 7 days where the customer spoke last
      </p>

      {report.waiting.length === 0 ? (
        <p className="text-sm text-white/45">Nobody is waiting. Every open chat has had a reply.</p>
      ) : (
        <ul className="divide-y divide-white/8">
          {report.waiting.map((chat) => {
            const replyIn = replyWindow(chat.lastInboundAt, now);
            const urgent = replyIn.open && Date.parse(chat.lastInboundAt) + 21 * 3600 * 1000 < now;
            const owner = nameOf(chat.assignedTo);
            return (
              <li key={chat.conversationId} className="py-2.5 flex items-center gap-3">
                <span className="w-8 h-8 rounded-full bg-white/6 grid place-items-center shrink-0">
                  {chat.channel === "instagram" ? (
                    <InstagramGlyph className="w-4 h-4 text-[#E4405F]" />
                  ) : (
                    <WhatsAppGlyph className="w-4 h-4 text-[#25D366]" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{waitingName(chat)}</div>
                  <div className="text-[12px] text-white/45 truncate">
                    Waiting {waitedFor(chat.lastInboundAt, now)}
                    {owner ? ` · ${owner}` : " · Not assigned"}
                  </div>
                  {chat.channel === "whatsapp" && (
                    <div
                      className={`text-[11.5px] mt-0.5 ${
                        !replyIn.open
                          ? "text-white/35"
                          : urgent
                            ? "text-[#E0A030]"
                            : "text-white/45"
                      }`}
                    >
                      {replyIn.label}
                    </div>
                  )}
                </div>
                <Link
                  href={`/inbox?c=${chat.conversationId}`}
                  className="text-[12.5px] font-semibold text-accent-ink hover:underline shrink-0"
                >
                  Reply
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {report.waitingTotal > report.waiting.length && (
        <p className="text-[12px] text-white/40 mt-3">
          Showing {report.waiting.length} of {report.waitingTotal}.{" "}
          <Link href="/inbox" className="text-accent-ink hover:underline">
            Open the inbox
          </Link>
        </p>
      )}
    </Card>
  );
}

function PerDay({ report, timeZone }: { report: ReplyReport; timeZone: string }) {
  const tallest = Math.max(1, ...report.days.map((day) => Math.max(day.inbound, day.outbound)));
  const total = report.days.reduce((sum, day) => sum + day.inbound, 0);
  const label = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const first = report.days[0]?.day;
  const last = report.days[report.days.length - 1]?.day;

  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
        <h2 className="font-semibold">Messages per day</h2>
        <div className="flex items-center gap-4 text-[12px] text-white/50">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: "var(--chart-good)" }} />
            From customers
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: "var(--chart-info)" }} />
            Sent by you
          </span>
        </div>
      </div>
      <p className="text-xs text-white/40 mb-5">{total} messages from customers in this period</p>

      {total === 0 && report.days.every((day) => day.outbound === 0) ? (
        <p className="text-sm text-white/35">No messages in this period yet.</p>
      ) : (
        <>
          <div className="flex items-end gap-[3px] h-32" role="img" aria-label="Messages per day">
            {report.days.map((day) => (
              <div
                key={day.day}
                className="flex-1 flex items-end gap-[1px] h-full"
                title={`${label(day.day)}: ${day.inbound} from customers, ${day.outbound} sent`}
              >
                <span
                  className="flex-1 rounded-t-[3px]"
                  style={{
                    height: `${day.inbound === 0 ? 1 : Math.max(3, (day.inbound / tallest) * 100)}%`,
                    background: "var(--chart-good)",
                    opacity: day.inbound === 0 ? 0.15 : 1,
                  }}
                />
                <span
                  className="flex-1 rounded-t-[3px]"
                  style={{
                    height: `${day.outbound === 0 ? 1 : Math.max(3, (day.outbound / tallest) * 100)}%`,
                    background: "var(--chart-info)",
                    opacity: day.outbound === 0 ? 0.15 : 0.85,
                  }}
                />
              </div>
            ))}
          </div>
          {first && last && (
            <div className="flex justify-between text-[11px] text-white/35 mt-2">
              <span>{label(first)}</span>
              <span>{label(last)}</span>
            </div>
          )}
        </>
      )}
      <p className="text-[11.5px] text-white/30 mt-3">Days counted in {timeZone}.</p>
    </Card>
  );
}

function WhoAnswered({ report }: { report: ReplyReport }) {
  const { team, automatic, broadcast, trackingSince } = report.sources;
  const all = team + automatic + broadcast;
  const parts = [
    { label: "Your team", value: team, color: "var(--chart-good)" },
    { label: "Bots and AI", value: automatic, color: "var(--chart-info)" },
    { label: "Broadcasts", value: broadcast, color: "rgba(160,160,160,0.6)" },
  ];

  return (
    <Card>
      <h2 className="font-semibold mb-1">Who sent your messages</h2>
      <p className="text-xs text-white/40 mb-5">
        Replies from your team, from bots and AI, and broadcasts
      </p>
      {!trackingSince ? (
        <p className="text-sm text-white/50 leading-relaxed">
          Starts with the next reply your team sends from the inbox. From then on, every reply is
          counted for the person who sent it, apart from bots, AI and broadcasts.
        </p>
      ) : all === 0 ? (
        <p className="text-sm text-white/35">Nothing sent in this period yet.</p>
      ) : (
        <>
          <div className="flex h-3 rounded-full overflow-hidden bg-white/6">
            {parts
              .filter((part) => part.value > 0)
              .map((part) => (
                <span
                  key={part.label}
                  style={{ width: `${(part.value / all) * 100}%`, background: part.color }}
                />
              ))}
          </div>
          <ul className="mt-4 space-y-2">
            {parts.map((part) => (
              <li key={part.label} className="flex items-center gap-2.5 text-[13.5px]">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: part.color }} />
                <span className="flex-1 text-white/70">{part.label}</span>
                <span className="tabular-nums">{part.value}</span>
                <span className="w-10 text-right text-white/40 tabular-nums">
                  {percent(part.value, all)}%
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11.5px] text-white/30 mt-3">
            Counted since{" "}
            {new Date(trackingSince).toLocaleDateString("en-IN", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
            .
          </p>
        </>
      )}
    </Card>
  );
}

function Team({
  report,
  nameOf,
}: {
  report: ReplyReport;
  nameOf: (userId: string | null) => string | null;
}) {
  return (
    <Card>
      <h2 className="font-semibold mb-1">Your team</h2>
      <p className="text-xs text-white/40 mb-4">Replies sent from the inbox, per person</p>
      {report.team.length === 0 ? (
        <p className="text-sm text-white/50 leading-relaxed">
          Fills in as your team replies from the inbox.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="text-left text-[12px] text-white/40">
                <th className="font-medium pb-2">Teammate</th>
                <th className="font-medium pb-2 text-right">Replies</th>
                <th className="font-medium pb-2 text-right">Answered first</th>
                <th className="font-medium pb-2 text-right">Typical wait</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/8">
              {report.team.map((row) => (
                <tr key={row.userId}>
                  <td className="py-2.5 pr-3 truncate max-w-[12rem]">{nameOf(row.userId)}</td>
                  <td className="py-2.5 text-right tabular-nums">{row.replies}</td>
                  <td className="py-2.5 text-right tabular-nums">{row.answered}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {formatWait(row.medianSeconds)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11.5px] text-white/30 mt-3">
            &ldquo;Answered first&rdquo; counts the customer messages where this person sent the
            first reply.
          </p>
        </div>
      )}
    </Card>
  );
}
