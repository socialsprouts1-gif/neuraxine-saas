import ActionForm, { Field } from "@/components/ui/ActionForm";
import AgencyBillSummary from "@/components/AgencyBill";
import { saveAgencyRates } from "../brand-actions";
import type { AgencyRates } from "@/lib/agency-bill";

/** What this agency pays you, and how far it has paid. */
export default function AgencyRatesBox({
  brandId,
  rates,
  clients,
  today,
}: {
  brandId: string;
  rates: AgencyRates;
  clients: number;
  today: Date;
}) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/3 p-3.5 mb-3">
      <p className="text-xs font-medium text-white/70 mb-2.5">What this agency pays you</p>
      <AgencyBillSummary rates={rates} clients={clients} today={today} compact />
      <details className="mt-3">
        <summary className="text-xs text-accent-ink cursor-pointer select-none">
          Change rates or mark as paid
        </summary>
        <div className="mt-3">
          <ActionForm action={saveAgencyRates} submitLabel="Save rates" compact>
            <input type="hidden" name="brand_id" value={brandId} />
            <div className="grid sm:grid-cols-2 gap-3">
              <Field
                label="Fee per client, per month (₹)"
                name="per_client_fee"
                defaultValue={String(rates.perClientCents / 100)}
              />
              <Field
                label="Yearly fee (₹)"
                name="yearly_fee"
                defaultValue={String(rates.yearlyCents / 100)}
              />
              <Field
                label="Yearly fee paid up to"
                name="paid_until"
                type="date"
                defaultValue={rates.paidUntil ?? ""}
                hint="When they pay for a year, set this a year ahead."
              />
              <Field
                label="Client fees paid up to"
                name="clients_paid_until"
                type="date"
                defaultValue={rates.clientsPaidUntil ?? ""}
                hint="When they pay this month's client fees, move it a month ahead."
              />
            </div>
            <div className="mt-3">
              <Field
                label="Note they can see"
                name="billing_note"
                defaultValue={rates.note}
                placeholder="Pay by UPI to … and send the screenshot on WhatsApp."
              />
            </div>
          </ActionForm>
        </div>
      </details>
    </div>
  );
}
