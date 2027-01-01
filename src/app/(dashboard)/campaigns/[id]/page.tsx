import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listActiveConnections, optionLabel } from "@/lib/connections";
import { formatDateTime } from "@/types/admin";
import { summariseByKind } from "@/lib/campaign-failures";
import {
  describeFailure,
  failureHeading,
  plainFailure,
  type FailureKind,
} from "@/lib/delivery-outcome";
import { summariseRetries } from "@/lib/campaign-retry";
import {
  RECIPIENT_FILTERS,
  describeAudience,
  inFilter,
  readCounts,
  readFilter,
  tickFor,
  triggerLabel,
  type RecipientFilter,
} from "@/lib/campaign-report";
import ReportView, { type ReportRow } from "./ReportView";

// One campaign, opened up: how many it went to, how many got it, how many
// opened it, how many answered — said in WhatsApp's own ticks — and the
// list of people behind each number.

export const dynamic = "force-dynamic";

/** How many recipients the list shows before pointing at the download. */
const SHOWN = 200;

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * The recipients under one tab, asked of the database rather than sifted
 * from the first page of rows — otherwise "Failed" on a 5,000-person
 * campaign would only ever find the failures among the first two hundred.
 *
 * Mirrors stageOf in campaign-report: the furthest a message got,
 * whatever order the receipts came in.
 */
function recipientsFor(
  supabase: Supabase,
  campaignId: string,
  orgId: string,
  filter: RecipientFilter,
  headOnly: boolean
) {
  let query = supabase
    .from("campaign_recipients")
    .select(
      "id, contact_id, wa_id, status, sent_at, created_at, delivered_at, read_at, replied_at, error, failure_kind",
      headOnly ? { count: "exact", head: true } : { count: "exact" }
    )
    .eq("campaign_id", campaignId)
    .eq("org_id", orgId);

  const settled = "(failed,pending)";
  switch (filter) {
    case "failed":
    case "pending":
      query = query.eq("status", filter);
      break;
    case "replied":
      query = query.not("replied_at", "is", null);
      break;
    case "read":
      query = query.not("status", "in", settled).or("read_at.not.is.null,status.eq.read");
      break;
    case "delivered":
      query = query
        .not("status", "in", settled)
        .is("read_at", null)
        .neq("status", "read")
        .or("delivered_at.not.is.null,status.eq.delivered,replied_at.not.is.null");
      break;
    case "sent":
      query = query
        .not("status", "in", "(failed,pending,read,delivered)")
        .is("read_at", null)
        .is("delivered_at", null)
        .is("replied_at", null);
      break;
    case "all":
      break;
  }
  return query;
}

export default async function CampaignReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ show?: string | string[] }>;
}) {
  const [{ id }, { show }] = await Promise.all([params, searchParams]);
  const filter = readFilter(show);
  const { orgId } = await requireFeature("campaigns");
  const supabase = await createClient();

  const { data: campaign } = await supabase
    .from("campaigns")
    .select(
      "id, name, status, connection_id, scheduled_at, created_at, started_at, completed_at, is_drip, audience, last_error, message_templates(name, status)"
    )
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!campaign) notFound();

  const audience = campaign.audience as { kind?: string; value?: string } | null;

  const [progress, failures, listed, tabCounts, numbers, group, retryQueue] = await Promise.all([
    supabase
      .from("campaign_progress")
      .select("total, sent, failed, pending, delivered, read_count, replied")
      .eq("campaign_id", id)
      .maybeSingle(),
    supabase
      .from("campaign_recipients")
      .select("status, error, failure_kind, delivered_at, read_at")
      .eq("campaign_id", id)
      .eq("org_id", orgId)
      .eq("status", "failed")
      .limit(5000),
    recipientsFor(supabase, id, orgId, filter, false)
      .order("sent_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(SHOWN),
    // Each tab says how many it holds, counted the same way its list is
    // fetched, so a tab reading "12" never opens on eleven people.
    Promise.all(
      RECIPIENT_FILTERS.map(async (tab) => {
        const { count } = await recipientsFor(supabase, id, orgId, tab, true);
        return [tab, count ?? 0] as const;
      })
    ),
    listActiveConnections(supabase, orgId),
    audience?.kind === "group" && audience.value
      ? supabase
          .from("contact_groups")
          .select("name")
          .eq("id", audience.value)
          .eq("org_id", orgId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    // Waiting for an automatic retry: queued again, with the reason the
    // last try was refused still on the row.
    supabase
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", id)
      .eq("org_id", orgId)
      .eq("status", "pending")
      .not("error", "is", null),
  ]);

  const counts = readCounts(progress.data as Record<string, unknown> | null);
  const reasons = summariseByKind(failures.data ?? []);
  const retries = summariseRetries(failures.data ?? []);
  const rows = (listed.data ?? []).filter((row) => inFilter(row, filter));
  const inTab = listed.count ?? rows.length;
  const perTab = new Map<RecipientFilter, number>(tabCounts);

  const contactIds = [...new Set(rows.map((row) => row.contact_id).filter(Boolean))] as string[];
  const { data: contacts } = contactIds.length
    ? await supabase.from("contacts").select("id, name").eq("org_id", orgId).in("id", contactIds)
    : { data: [] };
  const names = new Map((contacts ?? []).map((contact) => [contact.id, contact.name]));

  const template = campaign.message_templates as { name: string; status: string } | null;
  const connection = numbers.find((entry) => entry.id === campaign.connection_id);
  const processedAt = campaign.completed_at ?? campaign.started_at;

  const overview: Array<[string, string]> = [
    ["Template", template?.name ?? "No template"],
    ["Trigger", triggerLabel(campaign)],
    ["Audience", describeAudience(campaign.audience, group.data?.name)],
    ["Audience size", counts.total.toLocaleString("en-IN")],
    ["Created", formatDateTime(campaign.created_at)],
    [
      campaign.completed_at ? "Finished" : "Started",
      processedAt ? formatDateTime(processedAt) : "Not started yet",
    ],
  ];
  if (campaign.scheduled_at && triggerLabel(campaign) === "Scheduled") {
    overview.splice(2, 0, ["Scheduled for", formatDateTime(campaign.scheduled_at)]);
  }
  if (connection) overview.splice(1, 0, ["Sent from", optionLabel(connection)]);

  const shown: ReportRow[] = rows.map((row) => {
    const mark = tickFor(row);
    return {
      id: row.id,
      name: row.contact_id ? (names.get(row.contact_id) ?? null) : null,
      waId: row.wa_id,
      tick: mark.tick,
      label: mark.label,
      reason:
        row.status === "failed"
          ? row.failure_kind
            ? plainFailure(row.failure_kind as FailureKind)
            : describeFailure(row.error).message
          : null,
      at: row.replied_at ?? row.read_at ?? row.delivered_at ?? row.sent_at,
    };
  });

  return (
    <ReportView
      campaign={{
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        isDrip: Boolean(campaign.is_drip),
        lastError: campaign.last_error,
      }}
      counts={counts}
      overview={overview}
      reasons={reasons}
      filter={filter}
      perTab={Object.fromEntries(perTab) as Record<RecipientFilter, number>}
      inTab={inTab}
      rows={shown}
      retry={{
        canRetry: campaign.status === "cancelled" ? 0 : retries.canRetry,
        cannot: retries.cannot,
        cannotReason: retries.topCannot ? failureHeading(retries.topCannot) : null,
        waiting: retryQueue.count ?? 0,
      }}
    />
  );
}
