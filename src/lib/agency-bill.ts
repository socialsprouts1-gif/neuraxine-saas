// What the platform charges a white-label agency, and what it owes.
//
// Two charges, both set per agency by the platform owner:
//   - a yearly fee, for the panel, the brand and the domain
//   - a fee per client each month, for every client workspace that is
//     not suspended (a suspended client is not using anything)
//
// Collected outside the app for now; the platform owner records how far
// each charge is paid, and the agency sees exactly what is due.
//
// Pure, so both panels agree on the numbers and it can be tested.

export const DEFAULT_PER_CLIENT_CENTS = 200_00;
export const DEFAULT_YEARLY_CENTS = 15_000_00;

/** How soon before the yearly fee lapses the agency is reminded. */
const RENEW_SOON_DAYS = 30;

export interface AgencyRates {
  perClientCents: number;
  yearlyCents: number;
  /** The yearly fee is paid up to this day (YYYY-MM-DD). */
  paidUntil: string | null;
  /** Per-client fees are settled up to this day (YYYY-MM-DD). */
  clientsPaidUntil: string | null;
  note: string;
}

function cents(value: unknown, fallback: number): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : fallback;
}

function day(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

/** A brands row, whatever state it is in. Before update 50 it has none of these. */
export function readAgencyRates(row: Record<string, unknown> | null | undefined): AgencyRates {
  return {
    perClientCents: cents(row?.per_client_fee_cents, DEFAULT_PER_CLIENT_CENTS),
    yearlyCents: cents(row?.yearly_fee_cents, DEFAULT_YEARLY_CENTS),
    paidUntil: day(row?.paid_until),
    clientsPaidUntil: day(row?.clients_paid_until),
    note: typeof row?.billing_note === "string" ? row.billing_note : "",
  };
}

/** Clients that count for the per-client fee: everyone not suspended. */
export function billableClients(rows: ReadonlyArray<{ suspended_at?: string | null }>): number {
  return rows.filter((row) => !row.suspended_at).length;
}

export type PaidState = "paid" | "renew_soon" | "due" | "overdue";

function daysBetween(fromDay: string, to: Date): number {
  const from = Date.parse(`${fromDay}T23:59:59Z`);
  return Math.floor((from - to.getTime()) / 86_400_000);
}

function stateOf(paidUntil: string | null, today: Date, soonDays: number): { state: PaidState; daysLeft: number | null } {
  if (!paidUntil) return { state: "due", daysLeft: null };
  const left = daysBetween(paidUntil, today);
  if (left < 0) return { state: "overdue", daysLeft: left };
  if (left <= soonDays) return { state: "renew_soon", daysLeft: left };
  return { state: "paid", daysLeft: left };
}

export interface AgencyBill {
  clients: number;
  monthlyCents: number;
  yearlyCents: number;
  yearly: { state: PaidState; daysLeft: number | null; paidUntil: string | null };
  monthly: { state: PaidState; daysLeft: number | null; paidUntil: string | null };
  /** Everything that is due or overdue right now. */
  dueNowCents: number;
}

export function agencyBill(rates: AgencyRates, clients: number, today: Date): AgencyBill {
  const monthlyCents = Math.max(0, clients) * rates.perClientCents;
  const yearly = { ...stateOf(rates.paidUntil, today, RENEW_SOON_DAYS), paidUntil: rates.paidUntil };
  // The per-client fee runs month to month, so "soon" is the last week.
  const monthly = { ...stateOf(rates.clientsPaidUntil, today, 7), paidUntil: rates.clientsPaidUntil };
  const owing = (state: PaidState) => state === "due" || state === "overdue";
  return {
    clients,
    monthlyCents,
    yearlyCents: rates.yearlyCents,
    yearly,
    monthly,
    dueNowCents: (owing(yearly.state) ? rates.yearlyCents : 0) + (owing(monthly.state) && clients > 0 ? monthlyCents : 0),
  };
}

/** Words for a state, as both panels show it. */
export function paidLabel(state: PaidState, daysLeft: number | null): string {
  switch (state) {
    case "paid":
      return "Paid";
    case "renew_soon":
      return daysLeft === 0 ? "Ends today" : `Ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`;
    case "overdue":
      return `Overdue by ${Math.abs(daysLeft ?? 0)} day${Math.abs(daysLeft ?? 0) === 1 ? "" : "s"}`;
    default:
      return "Not paid yet";
  }
}

/**
 * The slug an agency's plan is stored under. Plans share one table and a
 * slug is unique across it, so an agency's "Pro" must never collide with
 * the platform's "Pro", nor another agency's.
 */
export function agencyPlanSlug(brandSlug: string, name: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${brandSlug}--${base || "plan"}`;
}
