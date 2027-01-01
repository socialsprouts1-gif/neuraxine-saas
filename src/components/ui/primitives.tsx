import Link from "next/link";
import { describeLoadFailure } from "@/lib/data-error";
import type { ReactNode } from "react";
import { AlertTriangle, type LucideIcon } from "lucide-react";
import { Banner, type SceneName } from "./Dimension";

export { Banner, Scene, Tile, Spark, Grain } from "./Dimension";
export type { SceneName } from "./Dimension";

// Shared shells so every page in the app lands on the same grid, spacing and
// glass treatment rather than each screen inventing its own.

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  // A card rather than a bare title row.
  //
  // In the design every screen opens with the title and its actions on a
  // sheet of their own, and the page tint shows above and around it. As
  // loose text on the background it reads as the top of a document; on a
  // card it reads as the header of an application, which is what it is.
  return (
    <div className="glass-card px-5 py-4 sm:px-6 sm:py-5 mb-5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-3 sm:gap-4">
      <div className="min-w-0">
        {/* The breadcrumb line the designs carry above every title. */}
        {subtitle && (
          <p className="text-[12px] uppercase tracking-widest text-white/40 mb-1">{subtitle}</p>
        )}
        <h1 className="text-[26px] sm:text-[30px] font-bold tracking-tight leading-none">
          {title}
        </h1>
      </div>
      {/* Below sm the action drops under the title and fills the width
          rather than being squeezed onto the same line as a long heading. */}
      {action && <div className="flex-shrink-0 [&>*]:w-full sm:[&>*]:w-auto">{action}</div>}
    </div>
  );
}

/**
 * The wide banner that opens a section screen. Distinct from PageHeader,
 * which is a plain title row for screens that lead with data.
 *
 * This is now a thin wrapper over <Banner>, which is where the light,
 * the grain and the isometric artwork live. Sixteen screens call this,
 * so rewriting it was the cheapest way to lift all sixteen at once —
 * and keeping the old signature means none of them had to change.
 *
 * `scene` is opt-in rather than defaulted on purpose. One illustration
 * repeated on sixteen screens is wallpaper: it stops carrying meaning by
 * the third time somebody sees it, and then it is just weight. A screen
 * gets a drawing when there is a drawing that is about that screen.
 */
export function HeroHeader({
  title,
  subtitle,
  action,
  scene,
  eyebrow,
  stats,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  scene?: SceneName;
  eyebrow?: ReactNode;
  stats?: { label: string; value: string | number }[];
}) {
  return (
    <Banner
      title={title}
      subtitle={subtitle}
      eyebrow={eyebrow}
      stats={stats}
      scene={scene}
      actions={action}
    />
  );
}

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`glass-card p-4 sm:p-6 ${className}`}>{children}</div>;
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="glass-card p-8 sm:p-12 text-center">
      <h3 className="font-semibold mb-1.5">{title}</h3>
      <p className="text-sm text-white/50 max-w-sm mx-auto">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/**
 * A feature whose tables are not in the database yet.
 *
 * Six screens said "The invoice tables are missing. Run
 * supabase/updates/2026-09.sql in the Supabase SQL editor" — to whoever
 * happened to open Invoices, which on a reseller's workspace is their
 * client. It reads as a half-installed product, and the person reading it
 * has no Supabase login and nothing to do about it.
 *
 * The plain sentence is what the screen says. The file to run is still
 * here, one press away, for the one person who can run it.
 */
export function SetupNeeded({
  what,
  migration,
  detail,
}: {
  /** "Invoices", "Appointments" — the feature, as the nav calls it. */
  what: string;
  /** The SQL file that creates the tables, for whoever installs this. */
  migration?: string;
  /** Whatever the failed query said, if the caller has it. */
  detail?: string | null;
}) {
  return (
    <div className="glass-card p-6 flex items-start gap-4 border-[#FACC15]/30">
      <span className="w-11 h-11 rounded-full bg-[#FACC15]/15 text-[#FACC15] grid place-items-center flex-shrink-0">
        <AlertTriangle className="w-5 h-5" />
      </span>
      <div className="min-w-0">
        <h3 className="font-semibold mb-1">{what} isn&apos;t switched on yet</h3>
        <p className="text-sm text-white/55 leading-relaxed">
          This part of your workspace still needs to be set up. Nothing else is affected, and
          nothing you have saved is lost.
        </p>

        {(migration || detail) && (
          <details className="mt-4">
            <summary className="text-[12px] text-white/30 hover:text-white/60 cursor-pointer transition-colors list-none">
              Setup details
            </summary>
            {migration && (
              <p className="text-[12px] text-white/45 mt-2 leading-relaxed">
                Run <span className="font-mono text-white/70">{migration}</span> in the Supabase SQL
                editor, then reload. Platform staff can see exactly what is missing under Admin →
                Database.
              </p>
            )}
            {detail && (
              <p className="text-[12px] text-white/35 mt-2 leading-relaxed break-words font-mono">
                {detail}
              </p>
            )}
          </details>
        )}
      </div>
    </div>
  );
}

/**
 * A screen whose data would not load.
 *
 * Every one of these used to print the database's own sentence and then
 * name a SQL file to run — written for whoever installed the product and
 * read by whoever is paying for it. The plain cause is what the screen
 * says now; the original is still on the page, inside a disclosure that
 * nobody has to open and no client ever will.
 *
 * `what` names the screen, so the heading can be about the thing somebody
 * came for rather than about a query.
 */
export function LoadFailed({
  error,
  code,
  what,
}: {
  /** Whatever the query handed back. */
  error: string | null | undefined;
  /** Postgres's SQLSTATE, when the caller has it. More reliable than text. */
  code?: string | null;
  /** "templates", "reminders" — lower case, plural, as a person would say it. */
  what?: string;
}) {
  const fault = describeLoadFailure(error, code);

  return (
    <div className="glass-card p-8 sm:p-12 text-center">
      <h3 className="font-semibold mb-1.5">
        {what && fault.fault === "unknown" ? `Couldn't load your ${what}` : fault.heading}
      </h3>
      <p className="text-sm text-white/50 max-w-sm mx-auto leading-relaxed">{fault.message}</p>

      {/* Native <details>, so this works in a server component with no
          JavaScript at all — and so it is shut until somebody opens it. */}
      {error && (
        <details className="mt-5 text-left max-w-sm mx-auto">
          <summary className="text-[12px] text-white/30 hover:text-white/60 cursor-pointer transition-colors list-none">
            Technical details
          </summary>
          <p className="text-[12px] text-white/35 mt-2 leading-relaxed break-words font-mono">
            {error}
          </p>
        </details>
      )}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  meter,
  tone = "plain",
}: {
  label: string;
  value: string | number;
  hint?: string;
  /**
   * How loudly this one speaks.
   *
   * A row of identical white tiles gives every number the same weight,
   * and they never have the same weight — one of them is the headline
   * and the rest are context. "accent" is the headline, "ink" is the one
   * that has to be noticed without being the headline, "plain" is the
   * rest. At most one accent per row, or the row is shouting.
   */
  tone?: "plain" | "accent" | "ink" | "alert";
  /** A glyph for the thing being counted. Anchors a row of these. */
  icon?: LucideIcon;
  /**
   * A part-of-whole bar under the number, when the number is a share of
   * something — "1 of 2 products sendable" says more than "1" does.
   * Left off when the stat is a plain total, where a bar would be
   * decoration pretending to be data.
   */
  meter?: { value: number; of: number; tone?: "accent" | "warn" };
}) {
  const share =
    meter && meter.of > 0 ? Math.max(0, Math.min(1, meter.value / meter.of)) : null;

  const accent = tone === "accent";
  const ink = tone === "ink";
  // Outlined rather than filled. A solid red card in a row of four is an
  // alarm whether or not anything is wrong, and most of the time nothing
  // is — a page that shouts by default is a page people stop reading.
  const alert = tone === "alert";

  return (
    <div
      className={`p-5 sm:p-6 min-w-0 rounded-[1.5rem] ${
        accent
          ? "text-[#0D110D]"
          : ink
            ? "on-ink"
            : alert
              ? "bg-[var(--card-bg)] border border-[#F87171]/45"
              : "glass-card"
      }`}
      style={accent ? { background: "linear-gradient(150deg, #5FD05E, #41AC40)" } : undefined}
    >
      <div className="flex items-start justify-between gap-3">
        {Icon && (
          <span
            className={`w-10 h-10 rounded-full grid place-items-center flex-shrink-0 order-2 ${
              accent
                ? "bg-[#0D110D]/15"
                : ink
                  ? "bg-[var(--accent)]"
                  : alert
                    ? "bg-[#F87171]/15"
                    : "bg-[var(--accent-soft)]"
            }`}
          >
            <Icon
              className={`w-[18px] h-[18px] ${
                accent || ink
                  ? "text-[#0D110D]"
                  : alert
                    ? "text-[#DC2626]"
                    : "text-[var(--accent-ink)]"
              }`}
            />
          </span>
        )}
        {/* Wraps rather than truncating: two of these sit side by side on a
            phone, and half a word is worse than two lines. */}
        <div
          className={`text-[11px] sm:text-[12px] font-semibold uppercase tracking-wider sm:tracking-widest leading-tight order-1 ${
            accent ? "text-[#0D110D]/70" : "text-white/40"
          }`}
        >
          {label}
        </div>
      </div>

      {/* Proportional figures, not tabular: tabular-nums gives every digit
          the width of a zero, which makes a standalone number like 121
          look loose at this size. Tabular is for columns that must line
          up vertically. */}
      {/* Big enough to read across a desk. The number is the reason the
          card exists; the label is how you know what it counts. */}
      <div className="text-[34px] sm:text-[40px] font-extrabold mt-2 leading-none truncate tracking-tight">
        {value}
      </div>

      {share !== null && (
        <div
          className="mt-3 h-1.5 rounded-full overflow-hidden"
          // The unfilled track is a lighter step of the fill's own ramp,
          // so the state reads across the whole bar rather than the fill
          // floating on a neutral grey.
          style={{
            // A neutral groove, not a tint of the fill's own hue.
            //
            // The usual advice — track as a lighter step of the fill's
            // ramp — assumes a light surface, where a pale tint reads as
            // empty. On near-black, any tint of a bright hue reads as
            // ink: a meter at zero looked exactly like a meter at full,
            // which is the one thing a meter must never do. Checked by
            // rendering the zero case and looking at it.
            background: "color-mix(in oklab, var(--color-white) 10%, transparent)",
          }}
          role="img"
          aria-label={`${meter!.value} of ${meter!.of}`}
        >
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{
              width: `${share * 100}%`,
              background: meter?.tone === "warn" ? "#FACC15" : "var(--accent)",
            }}
          />
        </div>
      )}

      {hint && (
        // On the green card white is still ink, so a 40% wash of it lands
        // at about 2:1 — present but not readable. Lifted to 70% there.
        <div
          className={`text-[12.5px] mt-2 ${
            accent ? "text-[#0D110D]/70" : alert ? "text-[#DC2626]" : "text-white/45"
          }`}
        >
          {hint}
        </div>
      )}
    </div>
  );
}

const TONES = {
  green: "bg-accent/10 text-accent-ink border-accent/20",
  blue: "bg-accent2/10 text-accent2-ink border-accent2/20",
  purple: "bg-[#A855F7]/10 text-[#A855F7] border-[#A855F7]/20",
  amber: "bg-[#FACC15]/10 text-[#FACC15] border-[#FACC15]/20",
  red: "bg-[#F87171]/10 text-[#F87171] border-[#F87171]/20",
  grey: "bg-white/5 text-white/50 border-white/10",
} as const;

export type Tone = keyof typeof TONES;

export function Badge({ children, tone = "grey" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span
      className={`inline-flex items-center px-3 py-1 rounded-full text-[12.5px] font-semibold border ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

// Status vocabularies are shared across screens, so their colour mapping
// lives here rather than being re-picked per page.
export function statusTone(status: string): Tone {
  switch (status) {
    case "active":
    case "paid":
    case "approved":
    case "resolved":
    case "delivered":
    case "read":
      return "green";
    case "trialing":
    case "open":
    case "running":
    case "sent":
      return "blue";
    case "scheduled":
    case "pending":
    case "draft":
      return "amber";
    case "failed":
    case "past_due":
    case "cancelled":
    case "expired":
    case "rejected":
    case "urgent":
      return "red";
    default:
      return "grey";
  }
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="glass-card overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead>
            <tr className="border-b border-white/8">
              {head.map((h) => (
                <th
                  key={h}
                  className="text-left px-4 sm:px-5 py-3 text-[12px] font-semibold uppercase tracking-widest text-white/40 whitespace-nowrap"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">{children}</tbody>
        </table>
      </div>
    </div>
  );
}

export function Td({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <td className={`px-4 sm:px-5 py-3.5 align-middle ${className}`}>{children}</td>;
}

/**
 * The tabs that sit under a section's title.
 *
 * Broadcasts / Drip / Scheduled / Templates are one job split four ways,
 * and until now each was a separate item in the sidebar — so moving
 * between them meant going back out to the rail and reading a list of
 * thirty entries to find the neighbour of the page you were already on.
 * Grouping them here says they belong together and makes the move one
 * press.
 *
 * A link, not a button: these are real pages, so the back button, a
 * middle click and a bookmark all have to keep working.
 */
export function SectionTabs({
  tabs,
  current,
}: {
  tabs: { label: string; href: string }[];
  /** The href of the page being shown. Matched exactly. */
  current: string;
}) {
  if (tabs.length < 2) return null;

  return (
    <div className="glass-card p-1.5 mb-5 flex gap-1 overflow-x-auto">
      {tabs.map((tab) => {
        const here = tab.href === current;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={here ? "page" : undefined}
            className={`px-4 py-2.5 rounded-full text-[14px] font-semibold whitespace-nowrap transition-colors ${
              here
                ? "bg-[#0D110D] text-[#FFFFFF]"
                : "text-white/55 hover:text-[var(--color-white)]"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
