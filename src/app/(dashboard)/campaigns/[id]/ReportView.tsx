import Link from "next/link";
import { ArrowLeft, Clock, Download, Reply, RotateCw, X } from "lucide-react";
import SendAgainButton from "./SendAgainButton";
import { Badge, PageHeader, statusTone } from "@/components/ui/primitives";
import { formatDateTime } from "@/types/admin";
import type { FailureGroup } from "@/lib/campaign-failures";
import {
  RECIPIENT_FILTERS,
  reportTiles,
  reportVerdict,
  type CampaignCounts,
  type RecipientFilter,
  type Tick,
} from "@/lib/campaign-report";

// What the campaign report looks like, given the numbers. Kept apart from
// the page that fetches them so it can be drawn and checked with any
// figures, including a 5,000-person campaign on a 360px phone.

const FILTER_LABELS: Record<RecipientFilter, string> = {
  all: "All",
  read: "Read",
  delivered: "Delivered",
  sent: "Sent",
  replied: "Replied",
  failed: "Failed",
  pending: "Waiting",
};

/** One person in the list, already in words. */
export interface ReportRow {
  id: string;
  name: string | null;
  waId: string | null;
  tick: Tick | "clock";
  label: string;
  /** Why it did not arrive, for a failed message. */
  reason: string | null;
  /** When it last moved: replied, read, delivered or sent. */
  at: string | null;
}

export default function ReportView({
  campaign,
  counts,
  overview,
  reasons,
  filter,
  perTab,
  inTab,
  rows,
  retry,
}: {
  campaign: { id: string; name: string | null; status: string; isDrip: boolean; lastError: string | null };
  counts: CampaignCounts;
  overview: Array<[string, string]>;
  reasons: FailureGroup[];
  filter: RecipientFilter;
  perTab: Record<RecipientFilter, number>;
  inTab: number;
  rows: ReportRow[];
  /** Who can be sent again, who can't, and who is already being retried. */
  retry: { canRetry: number; cannot: number; cannotReason: string | null; waiting: number };
}) {
  const tiles = reportTiles(counts);

  return (
    <div className="p-6 md:p-8">
      <Link
        href="/campaigns"
        className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-white/50 hover:text-[var(--color-white)] mb-3"
      >
        <ArrowLeft className="w-4 h-4" /> Campaigns
      </Link>

      <PageHeader
        title={campaign.name ?? "Untitled campaign"}
        subtitle="Campaign report"
        action={
          counts.total > 0 ? (
            // A plain link: the browser downloads it, which works the same
            // on a phone and needs no loading state.
            <a
              href={`/api/campaigns/${campaign.id}/report`}
              className="btn-primary justify-center text-[13.5px]"
            >
              <Download className="w-4 h-4" /> Download report
            </a>
          ) : undefined
        }
      />

      {/* The headline: how it went, in one sentence. */}
      <div className="glass-card p-5 sm:p-6 mb-5 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-5">
        <div className="flex items-center gap-2 shrink-0">
          <Badge tone={statusTone(campaign.status)}>{campaign.status}</Badge>
          {campaign.isDrip && <Badge tone="grey">drip</Badge>}
        </div>
        <p className="text-[15px] sm:text-[16px] font-semibold leading-snug">
          {reportVerdict(counts)}
        </p>
      </div>

      {/* The rate tiles, in the order a message travels. */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4 mb-5">
        {tiles.map((tile) => {
          const headline = tile.key === "read";
          const alarm = tile.key === "failed" && tile.count > 0;
          return (
            <div
              key={tile.key}
              className={`rounded-[1.5rem] p-4 sm:p-5 min-w-0 ${
                headline ? "text-[#0D110D]" : alarm ? "bg-[var(--card-bg)] border border-[#F87171]/45" : "glass-card"
              }`}
              style={headline ? { background: "linear-gradient(150deg, #5FD05E, #41AC40)" } : undefined}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-[12px] font-bold uppercase tracking-widest ${
                    headline ? "text-[#0D110D]/70" : "text-white/45"
                  }`}
                >
                  {tile.label}
                </span>
                <TickMark tick={tile.tick} onAccent={headline} />
              </div>
              <div className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none mt-3 tabular-nums">
                {tile.percent}%
              </div>
              <div
                className={`text-[12.5px] mt-1.5 tabular-nums ${
                  headline ? "text-[#0D110D]/70" : "text-white/45"
                }`}
              >
                {tile.count.toLocaleString("en-IN")}
                {tile.key !== "all" && counts.total > 0 && (
                  <> of {counts.total.toLocaleString("en-IN")}</>
                )}
              </div>
              <div
                className={`h-1.5 rounded-full overflow-hidden mt-3 ${
                  headline ? "bg-[#0D110D]/15" : "bg-white/8"
                }`}
              >
                <div
                  className={headline ? "h-full bg-[#0D110D]" : alarm ? "h-full bg-[#F87171]" : "h-full bg-accent"}
                  style={{ width: `${tile.percent}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] mb-5">
        {/* Overview */}
        <section className="glass-card p-5 sm:p-6">
          <h2 className="text-[15px] font-bold mb-3">Overview</h2>
          <dl className="divide-y divide-[color-mix(in_oklab,var(--color-white)_8%,transparent)]">
            {overview.map(([label, value]) => (
              <div key={label} className="flex items-start justify-between gap-4 py-2.5">
                <dt className="text-[13px] text-white/50 shrink-0">{label}</dt>
                <dd className="text-[13.5px] font-semibold text-right break-words min-w-0">{value}</dd>
              </div>
            ))}
          </dl>
          {campaign.lastError && (
            <p className="text-[12.5px] text-[#F87171] mt-3 leading-relaxed">{campaign.lastError}</p>
          )}
        </section>

        {/* What the ticks mean */}
        <section className="glass-card p-5 sm:p-6">
          <h2 className="text-[15px] font-bold mb-3">What the ticks mean</h2>
          <ul className="space-y-3">
            {tiles
              .filter((tile) => tile.tick !== "none")
              .map((tile) => (
                <li key={tile.key} className="flex items-start gap-3">
                  <span className="w-9 h-9 rounded-full bg-[color-mix(in_oklab,var(--color-white)_6%,transparent)] grid place-items-center shrink-0">
                    <TickMark tick={tile.tick} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-semibold">{tile.label}</p>
                    <p className="text-[12.5px] text-white/50 leading-relaxed">{tile.meaning}</p>
                  </div>
                </li>
              ))}
          </ul>
        </section>
      </div>

      {(retry.canRetry > 0 || retry.waiting > 0) && (
        <section className="glass-card p-5 sm:p-6 mb-5 border border-accent/25">
          <h2 className="text-[15px] font-bold mb-1 flex items-center gap-2">
            <RotateCw className="w-4 h-4 text-accent-ink" />
            Send to the ones who didn&apos;t get it
          </h2>
          {retry.waiting > 0 && (
            <p className="text-[13px] text-white/60 leading-relaxed mb-1">
              <span className="text-accent-ink font-semibold tabular-nums">
                {retry.waiting.toLocaleString("en-IN")}
              </span>{" "}
              {retry.waiting === 1 ? "message is" : "messages are"} being tried again automatically.
              WhatsApp was busy or held them back for the day, so they go out again on their own,
              up to three tries each.
            </p>
          )}
          {retry.canRetry > 0 && (
            <>
              <p className="text-[13px] text-white/60 leading-relaxed mb-3">
                {retry.canRetry.toLocaleString("en-IN")}{" "}
                {retry.canRetry === 1 ? "message" : "messages"} failed for a reason a second try can
                fix. Fix anything the reasons below ask for first, then send again. People who got
                it, or whose message is still on its way, are never sent a second copy.
              </p>
              <SendAgainButton campaignId={campaign.id} count={retry.canRetry} />
            </>
          )}
          {retry.cannot > 0 && (
            <p className="text-[12.5px] text-white/40 leading-relaxed mt-3">
              {retry.cannot.toLocaleString("en-IN")} can&apos;t be sent again
              {retry.cannotReason ? ` (mostly: ${retry.cannotReason.toLowerCase()})` : ""}. Another
              try would fail the same way, and repeating it lowers your number&apos;s quality rating.
            </p>
          )}
        </section>
      )}

      {reasons.length > 0 && (
        <section className="glass-card p-5 sm:p-6 mb-5">
          <h2 className="text-[15px] font-bold mb-3">Why some did not arrive</h2>
          <ul className="space-y-2.5">
            {reasons.map((reason) => (
              <li key={reason.kind} className="text-[13px] leading-relaxed">
                <span className="text-[#F87171] font-semibold">
                  <span className="tabular-nums">{reason.count.toLocaleString("en-IN")}</span>
                  {" · "}
                  {reason.heading}
                </span>
                {reason.advice && <span className="text-white/50"> {reason.advice}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* The people behind the numbers */}
      <section className="glass-card p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
          <h2 className="text-[15px] font-bold">Recipients</h2>
          {inTab > rows.length && (
            <p className="text-[12.5px] text-white/45">
              Showing the latest {rows.length.toLocaleString("en-IN")} of{" "}
              {inTab.toLocaleString("en-IN")} — download the report for everyone.
            </p>
          )}
        </div>

        <nav aria-label="Filter recipients" className="flex gap-1.5 overflow-x-auto pb-1 mb-3 -mx-1 px-1">
          {RECIPIENT_FILTERS.map((tab) => {
            const here = tab === filter;
            const href = tab === "all" ? `/campaigns/${campaign.id}` : `/campaigns/${campaign.id}?show=${tab}`;
            return (
              <Link
                key={tab}
                href={href}
                scroll={false}
                aria-current={here ? "page" : undefined}
                className={`px-3.5 py-2 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors ${
                  here
                    ? "bg-[var(--accent)] text-[#0D110D]"
                    : "bg-[color-mix(in_oklab,var(--color-white)_6%,transparent)] text-white/60 hover:text-[var(--color-white)]"
                }`}
              >
                {FILTER_LABELS[tab]}
                <span className={`ml-1.5 tabular-nums ${here ? "text-[#0D110D]/65" : "text-white/40"}`}>
                  {(perTab[tab] ?? 0).toLocaleString("en-IN")}
                </span>
              </Link>
            );
          })}
        </nav>

        {rows.length === 0 ? (
          <p className="text-[13px] text-white/45 py-6 text-center">
            {counts.total === 0 ? "Nobody has been added to this campaign yet." : "Nobody here."}
          </p>
        ) : (
          <ul className="divide-y divide-[color-mix(in_oklab,var(--color-white)_8%,transparent)]">
            {rows.map((row) => {
              return (
                <li key={row.id} className="flex items-center gap-3 py-3">
                  <span className="w-9 h-9 rounded-full bg-[color-mix(in_oklab,var(--color-white)_6%,transparent)] grid place-items-center shrink-0">
                    <TickMark tick={row.tick} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold truncate">
                      {row.name || (row.waId ? `+${row.waId}` : "Unknown")}
                    </p>
                    <p
                      className={`text-[12px] text-white/45 ${row.reason ? "break-words leading-snug" : "truncate"}`}
                    >
                      {/* The number under the name, or why it failed — the
                          status itself is already on the right. */}
                      {[row.name && row.waId ? `+${row.waId}` : null, row.reason]
                        .filter(Boolean)
                        .join(" · ") || (row.name ? "" : "No name saved")}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`text-[12.5px] font-semibold ${
                        row.tick === "cross"
                          ? "text-[#F87171]"
                          : row.tick === "blue"
                            ? "text-[#3B82F6]"
                            : row.tick === "reply"
                              ? "text-accent-ink"
                              : "text-white/60"
                      }`}
                    >
                      {row.label}
                    </p>
                    <p className="text-[11.5px] text-white/40 tabular-nums">
                      {row.at ? formatDateTime(row.at) : ""}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/**
 * The marks a phone shows next to a sent message, drawn rather than typed
 * so they look like WhatsApp's and not like a font's check characters.
 */
function TickMark({ tick, onAccent = false }: { tick: Tick | "clock"; onAccent?: boolean }) {
  if (tick === "none") return null;
  if (tick === "cross") return <X className="w-4 h-4 text-[#F87171]" aria-label="Failed" />;
  if (tick === "clock")
    return <Clock className="w-4 h-4 text-white/45" aria-label="Waiting to send" />;
  if (tick === "reply")
    return (
      <Reply
        className={`w-4 h-4 ${onAccent ? "text-[#0D110D]" : "text-accent-ink"}`}
        aria-label="Replied"
      />
    );

  const colour =
    tick === "blue" ? (onAccent ? "#0D110D" : "#3B82F6") : onAccent ? "#0D110D" : "currentColor";
  const label = tick === "single" ? "One tick" : tick === "double" ? "Two ticks" : "Two blue ticks";
  return (
    <svg
      viewBox="0 0 22 14"
      width="20"
      height="13"
      role="img"
      aria-label={label}
      className={tick === "blue" || onAccent ? "" : "text-white/45"}
      fill="none"
      stroke={colour}
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {tick === "single" ? (
        <path d="M5 7.5l3.2 3.2L15 3.5" />
      ) : (
        <>
          <path d="M1.5 7.5l3.2 3.2L11.5 3.5" />
          <path d="M8.6 10.2l.5.5L16 3.5" />
        </>
      )}
    </svg>
  );
}
