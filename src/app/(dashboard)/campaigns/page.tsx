import Link from "next/link";
import { BarChart3, FileCheck, Megaphone, MessageSquare, Send } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listActiveConnections, optionLabel } from "@/lib/connections";
import {
  Badge,
  EmptyState,
  LoadFailed,
  PageHeader,
  StatCard,
  statusTone,
} from "@/components/ui/primitives";
import { formatDate } from "@/types/admin";
import { resolveTemplateShape } from "@/lib/template-unpack";
import { describeReadiness, templateReadiness } from "@/lib/template-readiness";
import {
  summariseByKind,
  describeOutcome,
  type FailedRecipient,
} from "@/lib/campaign-failures";
import { describeAudience } from "@/lib/campaign-report";
import {
  NewCampaignButton,
  CampaignRowActions,
  SendQueuedButton,
  BackfillInboxButton,
} from "./CampaignToolbar";
import type { TemplateOption } from "./CampaignBuilder";

export default async function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; template?: string }>;
}) {
  const { orgId } = await requireFeature("campaigns");
  // Arriving from a group's page, where the honest advice for contacts
  // outside the 24-hour window is "send a template instead". Following
  // that advice should not mean re-finding the group on another screen.
  // ?template= arrives from a template's "Use in campaign" button.
  const { group: fromGroup, template: fromTemplate } = await searchParams;
  const supabase = await createClient();

  const numbers = (await listActiveConnections(supabase, orgId)).map((connection) => ({
    id: connection.id,
    label: optionLabel(connection),
    wabaId: connection.wabaId,
  }));

  const [{ data: campaigns, error }, { data: templates }, { data: contacts }, { data: groups }] =
    await Promise.all([
      supabase
        .from("campaigns")
        .select(
          "id, name, status, scheduled_at, created_at, completed_at, is_drip, audience, last_error, message_templates(name, status)"
        )
        .eq("org_id", orgId)
        .order("created_at", { ascending: false })
        .limit(50),
      // Not just the approved ones. Meta's review takes minutes to a day,
      // and a builder that lists nothing during it reads as the feature
      // being missing — which is exactly how someone concludes campaigns
      // do not work. A campaign built against a template under review is
      // queued and sends itself on approval, so offering it is honest.
      // Rejected and disabled templates stay out: those never become
      // sendable on their own.
      supabase
        .from("message_templates")
        .select(
          "id, name, language, category, status, body_text, header_text, footer_text, components_json"
        )
        .eq("org_id", orgId)
        .order("name"),
      // Tags live on the contact rows, so the list of them is derived here
      // rather than kept as a second table that can fall out of step.
      supabase.from("contacts").select("tags").eq("org_id", orgId).limit(2000),
      supabase.from("contact_groups").select("id, name").eq("org_id", orgId).order("name"),
    ]);

  const rows = campaigns ?? [];

  const { data: progress } = rows.length
    ? await supabase
        .from("campaign_progress")
        .select("campaign_id, total, sent, failed, pending, delivered, read_count, replied")
        .in(
          "campaign_id",
          rows.map((row) => row.id)
        )
    : { data: [] };

  const byCampaign = new Map((progress ?? []).map((entry) => [entry.campaign_id, entry]));

  // Why the failures failed. Every send already recorded its reason on the
  // recipient row and none of it was ever shown, so a campaign read
  // "0 / 5 · 5 failed" and stopped — enough to know something is wrong,
  // not enough to do anything about it. Read here rather than rolled up at
  // send time so campaigns that already failed explain themselves without
  // being run again.
  const { data: failures } = rows.length
    ? await supabase
        .from("campaign_recipients")
        .select("campaign_id, error, failure_kind")
        .eq("status", "failed")
        .in(
          "campaign_id",
          rows.map((row) => row.id)
        )
        .limit(2000)
    : { data: [] };

  const failuresByCampaign = new Map<string, FailedRecipient[]>();
  for (const row of failures ?? []) {
    const list = failuresByCampaign.get(row.campaign_id) ?? [];
    list.push({ error: row.error, failure_kind: row.failure_kind });
    failuresByCampaign.set(row.campaign_id, list);
  }

  const tags = [
    ...new Set((contacts ?? []).flatMap((contact) => contact.tags ?? []).filter(Boolean)),
  ].sort();

  // Resolved against Meta's own copy before it reaches the builder.
  //
  // The builder counts the body's {{1}}s to decide which value boxes to
  // show. Reading our column alone counted none on a template synced
  // from WhatsApp Manager — so it asked for nothing, the campaign went
  // out with no parameters, and Meta refused every recipient. Doing it
  // here means the preview is right too.
  const usable = ((templates ?? []) as Array<TemplateOption & { components_json?: unknown }>)
    .filter((template) => templateReadiness(template.status) !== "blocked")
    .map((template) => {
      const shape = resolveTemplateShape(template);
      return {
        ...template,
        body_text: shape.bodyText,
        header_text: shape.headerText,
      } as TemplateOption;
    });
  // Approved first: the ones that send today should not be buried under
  // the ones that send tomorrow.
  const options: TemplateOption[] = [
    ...usable.filter((template) => templateReadiness(template.status) === "ready"),
    ...usable.filter((template) => templateReadiness(template.status) !== "ready"),
  ];
  const approved = usable.filter(
    (template) => templateReadiness(template.status) === "ready"
  ).length;

  const live = rows.filter((row) => row.status === "running" || row.status === "scheduled").length;
  const totalSent = (progress ?? []).reduce((sum, entry) => sum + Number(entry.sent), 0);

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Campaigns"
        subtitle="Send an approved template to a list of people, once or as a drip."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <BackfillInboxButton />
            <SendQueuedButton />
            <NewCampaignButton
              templates={options}
              tags={tags}
              groups={groups ?? []}
              numbers={numbers}
              initialGroup={fromGroup}
              initialTemplate={fromTemplate}
            />
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Campaigns" value={rows.length} icon={Megaphone} />
        <StatCard label="Live now" value={live} hint="Running or scheduled" icon={Send} tone="ink" />
        <StatCard label="Messages sent" value={totalSent.toLocaleString()} icon={MessageSquare} />
        <StatCard
          label="Approved templates"
          tone="accent"
          icon={FileCheck}
          value={approved}
          hint={
            options.length > approved
              ? `${options.length - approved} in review`
              : undefined
          }
        />
      </div>

      {error ? (
        <LoadFailed error={error.message} />
      ) : rows.length > 0 ? (
        /* Cards, because a broadcast is not one row of facts.
           It carries a progress bar, a template that may not be approved
           yet, and a plain-language breakdown of what went wrong — and
           all of that was crammed into the first two cells of a
           seven-column table, which is why it had to be read sideways. */
        <div className="grid gap-4 xl:grid-cols-2">
          {rows.map((campaign) => {
            const template = campaign.message_templates as {
              name: string;
              status: string;
            } | null;
            const counts = byCampaign.get(campaign.id);
            const total = Number(counts?.total ?? 0);
            const sent = Number(counts?.sent ?? 0);
            const failed = Number(counts?.failed ?? 0);
            const delivered = Number(counts?.delivered ?? 0);
            const readCount = Number(counts?.read_count ?? 0);
            const replied = Number(counts?.replied ?? 0);
            const groups = summariseByKind(failuresByCampaign.get(campaign.id) ?? []);
            const outcome = describeOutcome(
              sent,
              groups.map((group) => ({ reason: group.heading, count: group.count }))
            );
            const running = campaign.status === "running" || campaign.status === "scheduled";

            return (
              <div
                key={campaign.id}
                // A live broadcast is tinted. On a screen of twenty, the
                // one still sending is the only one anybody is looking
                // for, and a status word in the sixth column is not how
                // it gets found.
                className={`rounded-[1.5rem] border p-5 flex flex-col ${
                  running
                    ? "border-[color-mix(in_oklab,var(--accent)_40%,transparent)] bg-[color-mix(in_oklab,var(--accent)_7%,var(--card-bg))]"
                    : "glass-card"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-bold leading-snug break-words">
                      <Link href={`/campaigns/${campaign.id}`} className="hover:underline">
                        {campaign.name ?? "Untitled"}
                      </Link>
                      {campaign.is_drip && (
                        <span className="ml-2 align-middle text-[11px] font-bold uppercase tracking-widest text-white/35">
                          drip
                        </span>
                      )}
                    </h3>
                    <p className="text-[12px] text-white/40 mt-1">
                      {formatDate(campaign.scheduled_at ?? campaign.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={statusTone(campaign.status)}>{campaign.status}</Badge>
                    <CampaignRowActions id={campaign.id} status={campaign.status} />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-3.5">
                  {template ? (
                    <span className="px-2.5 py-1 rounded-full bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)] text-[11.5px] font-semibold text-white/65">
                      {template.name}
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)] text-[11.5px] font-semibold text-white/30">
                      No template
                    </span>
                  )}
                  <span className="text-[12.5px] text-white/50">
                    {describeAudience(campaign.audience)}
                  </span>
                </div>

                {/* A campaign sitting at nought sent with nothing on
                    screen explaining why reads as broken. */}
                {template && templateReadiness(template.status) !== "ready" && (
                  <p className="text-[12.5px] text-[#FACC15] mt-2.5 leading-relaxed">
                    {describeReadiness(template.status)}
                  </p>
                )}

                <div className="mt-4">
                  <ProgressBar
                    sent={sent}
                    failed={failed}
                    total={total}
                    delivered={delivered}
                    readCount={readCount}
                    replied={replied}
                    campaignId={campaign.id}
                  />
                </div>

                {campaign.last_error && (
                  <p className="text-[12.5px] text-[#F87171] mt-3 leading-relaxed">
                    {campaign.last_error}
                  </p>
                )}

                {/* Grouped by cause, in plain words. This used to print
                    Meta's own sentence per reason — error codes, the word
                    "Meta", and twelve identical paragraphs — which reads
                    as a fault in the product rather than twelve numbers
                    that are not on WhatsApp. */}
                {groups.length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {outcome && (
                      <p className="text-[12.5px] text-white/55 leading-relaxed">{outcome}</p>
                    )}
                    {groups.map((group) => (
                      <p key={group.kind} className="text-[12.5px] leading-relaxed">
                        <span className="text-[#F87171] font-semibold">
                          <span className="tabular-nums">{group.count.toLocaleString()}</span>
                          {" · "}
                          {group.heading}
                        </span>
                        {group.advice && <span className="text-white/45"> {group.advice}</span>}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title="No campaigns yet"
          description="Pick an approved template, choose who gets it, and send now or on a schedule."
        />
      )}

      <p className="text-xs text-white/35 mt-4 max-w-2xl leading-relaxed">
        Messages go out in batches, so a large campaign keeps sending even after you close this
        tab. Press <span className="text-white/60">Send queued now</span> to send the next batch
        straight away.
      </p>
    </div>
  );
}

/**
 * How far the campaign got, in WhatsApp's own terms.
 *
 * One tick, two ticks, blue ticks — said as the words people already use
 * for them, because "delivered" and "read" are what the ticks mean and
 * everybody with a phone already knows the ticks.
 *
 * Read is deliberately not called "seen". Anybody with read receipts
 * switched off is read and never reported, so a number presented as
 * "how many saw it" would be wrong and low, and a business would draw
 * the wrong conclusion about its own message.
 */
function ProgressBar({
  sent,
  failed,
  total,
  delivered,
  readCount,
  replied,
  campaignId,
}: {
  sent: number;
  failed: number;
  total: number;
  delivered: number;
  readCount: number;
  replied: number;
  campaignId: string;
}) {
  if (total === 0) return <span className="text-white/30 text-xs">—</span>;

  const percent = (value: number) => `${(value / total) * 100}%`;

  return (
    <div className="min-w-[11rem]">
      <div className="flex h-1.5 rounded-full overflow-hidden bg-white/8">
        <div className="bg-accent" style={{ width: percent(sent) }} />
        <div className="bg-[#F87171]" style={{ width: percent(failed) }} />
      </div>

      <div className="text-[12px] text-white/45 mt-1.5 tabular-nums">
        {sent.toLocaleString()} / {total.toLocaleString()} sent
        {failed > 0 && (
          <span className="text-[#F87171]"> · {failed.toLocaleString()} not delivered</span>
        )}
      </div>

      {sent > 0 && (
        <div className="text-[12px] text-white/45 mt-0.5 tabular-nums space-y-0.5">
          <div title="Two ticks — it reached the phone">
            <span className="text-white/30">✓✓</span> {delivered.toLocaleString()} delivered
          </div>
          <div title="Blue ticks — opened. Not counted for anyone with read receipts switched off">
            <span className="text-[#60A5FA]">✓✓</span> {readCount.toLocaleString()} read
          </div>
          {replied > 0 && (
            <div className="text-accent-ink">↩ {replied.toLocaleString()} replied</div>
          )}
        </div>
      )}

      {total > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2.5">
          <Link
            href={`/campaigns/${campaignId}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] text-accent-ink px-3 py-1.5 text-[12.5px] font-semibold hover:brightness-95"
          >
            <BarChart3 className="w-3.5 h-3.5" /> View report
          </Link>
          {/* A plain link, not a button: the browser downloads it, so
              there is no pending state to manage and it works on a phone. */}
          <a
            href={`/api/campaigns/${campaignId}/report`}
            className="text-[12px] text-accent-ink hover:underline"
          >
            Download report
          </a>
        </div>
      )}
    </div>
  );
}
