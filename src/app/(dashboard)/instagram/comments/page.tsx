import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { Card, EmptyState, LoadFailed, PageHeader } from "@/components/ui/primitives";
import { formatDateTime } from "@/types/admin";
import InstagramTabs from "../InstagramTabs";

// Every comment the automations saw, and what happened to it.
//
// The Overview screen shows the last handful as a sign of life. This is
// the log: who commented, on what, what we did about it, and — the part
// that was only ever in a server log before — why nothing was sent when
// nothing was sent.

export const dynamic = "force-dynamic";

const OUTCOMES: Record<string, { label: string; tone: string }> = {
  matching: { label: "working on it", tone: "text-white/40" },
  no_rule: { label: "no automation matched", tone: "text-white/40" },
  sent: { label: "answered", tone: "text-accent-ink" },
  sent_with_errors: { label: "partly sent", tone: "text-[#FACC15]" },
  failed: { label: "failed", tone: "text-[#F87171]" },
  not_following_yet: { label: "not following yet", tone: "text-[#FACC15]" },
  tap_unreadable: { label: "tap not understood", tone: "text-[#F87171]" },
  tap_no_automation: { label: "automation deleted", tone: "text-[#F87171]" },
  tap_switched_off: { label: "automation is off", tone: "text-[#FACC15]" },
};

const KINDS: Record<string, string> = {
  comment: "commented",
  tap: "tapped a button",
  mention: "mentioned you",
};

export default async function InstagramCommentsPage() {
  const { orgId } = await requireFeature("instagram");
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("instagram_comment_events")
    .select("id, kind, from_username, comment_text, outcome, error, created_at, media_id")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(200);

  const events = data ?? [];

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto">
      <PageHeader
        title="Instagram comments"
        subtitle="Every comment the automations saw, and what happened to it."
      />

      <InstagramTabs />

      {error ? (
        <LoadFailed what="comments" error={error.message} code={error.code} />
      ) : events.length === 0 ? (
        <EmptyState
          title="No comments yet"
          description="When somebody comments on a post or taps a button, it is recorded here with what the automation did about it."
          action={
            <Link href="/instagram" className="btn-primary">
              Set up an automation
              <ArrowRight className="w-4 h-4" />
            </Link>
          }
        />
      ) : (
        <Card>
          <div className="divide-y divide-white/6">
            {events.map((event) => {
              const outcome = OUTCOMES[event.outcome] ?? {
                label: event.outcome,
                tone: "text-white/40",
              };
              return (
                <div key={event.id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="text-sm font-semibold">
                      @{event.from_username ?? "someone"}
                    </span>
                    <span className="text-[13px] text-white/40">
                      {KINDS[event.kind] ?? event.kind}
                    </span>
                    <span className={`text-[12px] ml-auto ${outcome.tone}`}>{outcome.label}</span>
                  </div>

                  {event.comment_text && (
                    <p className="text-sm text-white/65 leading-relaxed mt-1.5 pl-3 border-l-2 border-white/10">
                      {event.comment_text}
                    </p>
                  )}

                  {event.error && (
                    <p className="text-[12.5px] text-[#F87171] leading-relaxed mt-1.5">
                      {event.error}
                    </p>
                  )}

                  <div className="text-[12px] text-white/30 mt-1.5">
                    {formatDateTime(event.created_at)}
                  </div>
                </div>
              );
            })}
          </div>

          {events.length === 200 && (
            <p className="text-[12px] text-white/30 mt-4">
              The most recent 200. Older ones are kept but not shown here.
            </p>
          )}
        </Card>
      )}
    </div>
  );
}
