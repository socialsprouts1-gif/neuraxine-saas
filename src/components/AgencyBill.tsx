import { formatMoney } from "@/types/admin";
import { agencyBill, paidLabel, type AgencyRates, type PaidState } from "@/lib/agency-bill";

// The agency's bill as both panels show it: the platform owner on the
// brands page, the agency on its Your bill page. One component so the two
// never disagree about what is owed.

const TONE: Record<PaidState, string> = {
  paid: "text-accent-ink",
  renew_soon: "text-[#FACC15]",
  due: "text-[#FACC15]",
  overdue: "text-[#F87171]",
};

function day(iso: string | null): string {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default function AgencyBillSummary({
  rates,
  clients,
  today,
  compact = false,
}: {
  rates: AgencyRates;
  clients: number;
  today: Date;
  compact?: boolean;
}) {
  const bill = agencyBill(rates, clients, today);

  const rows = [
    {
      label: "Yearly fee",
      detail: `${formatMoney(rates.yearlyCents)} a year`,
      state: bill.yearly.state,
      left: bill.yearly.daysLeft,
      until: bill.yearly.paidUntil,
    },
    {
      label: "Client fee",
      detail: `${clients} active client${clients === 1 ? "" : "s"} × ${formatMoney(rates.perClientCents)} = ${formatMoney(bill.monthlyCents)} a month`,
      state: bill.monthly.state,
      left: bill.monthly.daysLeft,
      until: bill.monthly.paidUntil,
    },
  ];

  return (
    <div className={compact ? "space-y-2" : "space-y-3"}>
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-white/10 bg-white/3 px-3.5 py-2.5"
        >
          <div className="min-w-0">
            <p className="text-sm font-medium">{row.label}</p>
            <p className="text-xs text-white/50">{row.detail}</p>
          </div>
          <div className="text-right">
            <p className={`text-sm font-medium ${TONE[row.state]}`}>{paidLabel(row.state, row.left)}</p>
            <p className="text-[11px] text-white/40">Paid up to {day(row.until)}</p>
          </div>
        </div>
      ))}
      <div className="flex items-center justify-between rounded-xl bg-accent/10 border border-accent/25 px-3.5 py-2.5">
        <p className="text-sm font-medium">Due now</p>
        <p className="text-lg font-semibold tabular-nums">{formatMoney(bill.dueNowCents)}</p>
      </div>
      {rates.note && <p className="text-xs text-white/50 leading-relaxed">{rates.note}</p>}
    </div>
  );
}
