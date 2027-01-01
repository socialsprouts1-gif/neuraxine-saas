// The Missed-Enquiry Report, laid out for Satori (next/og). 1080×1350.
// Every figure comes from the lead's Google Places data or plain arithmetic
// on its listed hours. Category-level "peak hours" are deliberately absent
// until there's a real, citable data source for them.
// Satori rules: any element with more than one child needs display:flex.

import { BRAND } from "./config.ts";
import { leadFacts, type LeadForMessages } from "./messages.ts";
import type { PlacesOpeningHours } from "./hours.ts";

export const REPORT_SIZE = { width: 1080, height: 1350 } as const;

function clean(text: string): string {
  // Google uses narrow/thin no-break spaces in hours; the default font lacks them.
  return text.replace(/[   ]/g, " ");
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        backgroundColor: BRAND.graphiteRaised,
        borderRadius: 28,
        padding: "32px 36px",
      }}
    >
      <div style={{ display: "flex", fontSize: 64, fontWeight: 700, color: BRAND.light }}>{value}</div>
      <div style={{ display: "flex", fontSize: 28, color: BRAND.muted, marginTop: 8 }}>{label}</div>
    </div>
  );
}

export function ReportCard({ lead, generatedOn }: { lead: LeadForMessages; generatedOn: string }) {
  const f = leadFacts(lead);
  const hours = (lead.hours ?? null) as PlacesOpeningHours | null;
  const weekdays = (hours?.weekdayDescriptions ?? []).map(clean);
  const subtitle = [f.category, f.city].filter(Boolean).join(" · ");

  const stats: Array<{ value: string; label: string }> = [];
  if (f.rating !== null) stats.push({ value: `${f.rating.toFixed(1)} / 5`, label: "Google rating" });
  if (f.reviewCount !== null) {
    stats.push({ value: f.reviewCount.toLocaleString("en-IN"), label: "Google reviews" });
  }

  let gapValue: string;
  let gapLabel: string;
  if (f.alwaysOpen) {
    gapValue = "24 x 7";
    gapLabel = "Google lists you as always open. Is WhatsApp answered at 3 am too?";
  } else if (f.closedHoursPerWeek !== null) {
    gapValue = `${f.closedHoursPerWeek} hrs`;
    gapLabel = "a week your listed hours leave closed. WhatsApp enquiries in that time wait for a reply.";
  } else {
    gapValue = "Not listed";
    gapLabel = "Your opening hours aren't on Google, so customers can't tell when you'll reply.";
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        backgroundColor: BRAND.graphite,
        color: BRAND.light,
        padding: 72,
        fontFamily: "sans-serif",
      }}
    >
      {/* header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <div
            style={{ display: "flex", width: 22, height: 22, borderRadius: 11, backgroundColor: BRAND.lime }}
          />
          <div style={{ display: "flex", fontSize: 34, fontWeight: 700, marginLeft: 14 }}>NeuraChat</div>
        </div>
        <div style={{ display: "flex", fontSize: 24, color: BRAND.muted }}>Missed-Enquiry Report</div>
      </div>

      {/* business */}
      <div style={{ display: "flex", flexDirection: "column", marginTop: 64 }}>
        <div style={{ display: "flex", fontSize: 72, fontWeight: 700, lineHeight: 1.1 }}>{f.name}</div>
        {subtitle ? (
          <div style={{ display: "flex", fontSize: 32, color: BRAND.muted, marginTop: 14 }}>{subtitle}</div>
        ) : null}
      </div>

      {/* rating + reviews */}
      {stats.length ? (
        <div style={{ display: "flex", gap: 24, marginTop: 48 }}>
          {stats.map((s) => (
            <Stat key={s.label} value={s.value} label={s.label} />
          ))}
        </div>
      ) : null}

      {/* the gap */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          marginTop: 24,
          backgroundColor: BRAND.lime,
          color: BRAND.graphite,
          borderRadius: 28,
          padding: "36px 40px",
        }}
      >
        <div style={{ display: "flex", fontSize: 96, fontWeight: 800, lineHeight: 1 }}>{gapValue}</div>
        <div style={{ display: "flex", fontSize: 30, marginTop: 14, lineHeight: 1.3 }}>{gapLabel}</div>
      </div>

      {/* listed hours */}
      {weekdays.length ? (
        <div style={{ display: "flex", flexDirection: "column", marginTop: 36 }}>
          <div style={{ display: "flex", fontSize: 26, color: BRAND.muted, marginBottom: 12 }}>
            Hours listed on Google
          </div>
          {weekdays.slice(0, 7).map((line) => (
            <div key={line} style={{ display: "flex", fontSize: 26, lineHeight: 1.45 }}>
              {line}
            </div>
          ))}
        </div>
      ) : null}

      {/* footer */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          marginTop: "auto",
          fontSize: 20,
          color: BRAND.muted,
          lineHeight: 1.4,
        }}
      >
        <div style={{ display: "flex" }}>
          {`Source: Google Maps listing, ${generatedOn}. Closed hours = 168 minus listed opening hours.`}
        </div>
        <div style={{ display: "flex", color: BRAND.lime, marginTop: 6 }}>neurachat.in</div>
      </div>
    </div>
  );
}
