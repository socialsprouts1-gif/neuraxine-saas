import Link from "next/link";
import { ArrowRight, MessageCircle, Send, Sparkles, Reply } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { Card, EmptyState, LoadFailed, PageHeader, StatCard } from "@/components/ui/primitives";
import {
  CHART_DAYS,
  WINDOW_DAYS,
  answerRate,
  dailySeries,
  ratePercent,
  sendTotals,
  spanLabel,
  stalls,
  totals,
  verdict,
  windowStart,
  type CommentEvent,
  type SendEvent,
} from "@/lib/instagram-results";
import InstagramTabs from "../InstagramTabs";
import DayStrip from "../DayStrip";

// Is the Instagram automation earning its keep, and where is it stopping.
//
// The Comments screen already answers "what happened to this one". Nobody
// reads two hundred lines to work out whether the thing is working, so
// this screen answers the other question: how much came in over the last
// month, how much of it got an answer, and — when the answer is "not
// much" — the reasons, in words somebody can act on.

export const dynamic = "force-dynamic";

export default async function InstagramResultsPage() {
  const { orgId } = await requireFeature("instagram");
  const supabase = await createClient();

  const since = windowStart();

  const [
    { data: eventRows, error: eventError },
    { data: sendRows },
    { data: ruleRows },
    { data: bookingSettings },
  ] = await Promise.all([
    supabase
      .from("instagram_comment_events")
      .select("outcome, created_at")
      .eq("org_id", orgId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5000),
    supabase
      .from("instagram_sends")
      .select("kind, created_at")
      .eq("org_id", orgId)
      .gte("created_at", since)
      .limit(5000),
    supabase
      .from("instagram_comment_rules")
      .select("id, name, sent_count, is_active")
      .eq("org_id", orgId)
      .order("sent_count", { ascending: false })
      .limit(6),
    // The days are cut on the business's own clock, which lives with the
    // booking settings. Cut on UTC, every evening in India lands on the
    // wrong day.
    supabase.from("appointment_settings").select("timezone").eq("org_id", orgId).maybeSingle(),
  ]);

  const zone = bookingSettings?.timezone?.trim() || undefined;
  const events = (eventRows ?? []) as CommentEvent[];
  const sends = (sendRows ?? []) as SendEvent[];
  const rules = ruleRows ?? [];

  const count = totals(events);
  const rate = answerRate(count);
  const out = sendTotals(sends);
  const days = dailySeries(events, CHART_DAYS, new Date(), zone);
  const reasons = stalls(events);
  const working = rules.filter((rule) => (rule.sent_count ?? 0) > 0);

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto">
      <PageHeader
        title="Instagram results"
        subtitle={`What the automations did over the last ${WINDOW_DAYS} days.`}
      />

      <InstagramTabs />

      {eventError ? (
        <LoadFailed what="results" error={eventError.message} code={eventError.code} />
      ) : count.seen === 0 && out.messages === 0 && out.publicReplies === 0 ? (
        <EmptyState
          title="Nothing to show yet"
          description={`Once somebody comments on a post or writes in, the last ${WINDOW_DAYS} days are summed up here: how much came in, how much got an answer, and what stopped the rest.`}
          action={
            <Link href="/instagram" className="btn-primary">
              Set up an automation
              <ArrowRight className="w-4 h-4" />
            </Link>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <StatCard
              label="Answered"
              value={ratePercent(rate)}
              hint={verdict(count)}
              icon={Sparkles}
              tone="accent"
              meter={
                count.seen > 0
                  ? { value: count.answered, of: count.seen - count.waiting }
                  : undefined
              }
            />
            <StatCard
              label="Came in"
              value={count.seen}
              hint="Comments, mentions and button taps"
              icon={MessageCircle}
              tone="ink"
            />
            <StatCard
              label="Messages sent"
              value={out.messages}
              hint="Direct messages and follow-ups"
              icon={Send}
            />
            <StatCard
              label="Public replies"
              value={out.publicReplies}
              hint="Written under the comment itself"
              icon={Reply}
            />
          </div>

          <Card className="mt-4 sm:mt-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-5">
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">
                Day by day{" "}
                <span className="font-normal text-white/35">{spanLabel(days)}</span>
              </h2>
              <div className="flex items-center gap-3 text-[12px] text-white/40">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-accent" />
                  Answered
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-[3px] bg-white/15" />
                  Came in
                </span>
              </div>
            </div>

            <DayStrip days={days} />
          </Card>

          <div className="grid lg:grid-cols-2 gap-4 sm:gap-5 mt-4 sm:mt-5">
            <Card>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] mb-1">
                Where it stopped
              </h2>
              <p className="text-[13px] text-white/45 leading-relaxed mb-4">
                The ones that came in and got no answer, and why.
              </p>

              {reasons.length === 0 ? (
                <p className="text-sm text-white/55 leading-relaxed">
                  Nothing stopped. Everything that finished got an answer.
                </p>
              ) : (
                <div className="divide-y divide-white/6">
                  {reasons.map((reason) => (
                    <div
                      key={reason.outcome}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-baseline gap-3"
                    >
                      <span className="text-sm text-white/70 leading-relaxed flex-1 min-w-0">
                        {reason.label}
                      </span>
                      <span className="text-sm font-semibold tabular-nums">{reason.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em] mb-1">
                Which automations are working
              </h2>
              <p className="text-[13px] text-white/45 leading-relaxed mb-4">
                Counted since the automation was made, not just this month.
              </p>

              {rules.length === 0 ? (
                <p className="text-sm text-white/55 leading-relaxed">
                  No automations yet.{" "}
                  <Link href="/instagram" className="text-accent-ink hover:underline">
                    Make one
                  </Link>
                  .
                </p>
              ) : (
                <div className="divide-y divide-white/6">
                  {rules.map((rule) => (
                    <div
                      key={rule.id}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-baseline gap-3"
                    >
                      <span className="text-sm text-white/70 leading-relaxed flex-1 min-w-0 truncate">
                        {rule.name}
                      </span>
                      {!rule.is_active && (
                        <span className="text-[11px] text-white/35 shrink-0">off</span>
                      )}
                      <span className="text-sm font-semibold tabular-nums">
                        {rule.sent_count ?? 0}
                      </span>
                    </div>
                  ))}
                  {working.length === 0 && (
                    <p className="text-[12.5px] text-white/40 leading-relaxed pt-3">
                      None of them have fired yet. Check the keywords match what people actually
                      write.
                    </p>
                  )}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
