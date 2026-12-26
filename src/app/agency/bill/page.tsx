import { createAdminClient } from "@/lib/supabase/admin";
import { agencyClients, requireAgency } from "@/lib/agency";
import { billableClients } from "@/lib/agency-bill";
import { PageHeader, Card } from "@/components/ui/primitives";
import AgencyBillSummary from "@/components/AgencyBill";
import { formatMoney } from "@/types/admin";

// What the agency pays for the platform: a yearly fee, and a small fee
// each month for every client that is not paused.

export const dynamic = "force-dynamic";

export default async function AgencyBillPage() {
  const { brand, rates } = await requireAgency();
  const clients = await agencyClients(createAdminClient(), brand.id);
  const active = billableClients(clients.map((client) => ({ suspended_at: client.suspendedAt })));

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-3xl">
      <PageHeader title="Your bill" subtitle="What you pay for your white-label panel." />

      <Card>
        <AgencyBillSummary rates={rates} clients={active} today={new Date()} />
      </Card>

      <Card>
        <h2 className="font-semibold mb-3">How it works</h2>
        <ul className="space-y-2 text-sm text-white/65 list-disc pl-5">
          <li>
            A yearly fee of {formatMoney(rates.yearlyCents)} for your brand, your domain and this panel.
          </li>
          <li>
            {formatMoney(rates.perClientCents)} a month for each client account. Paused accounts are not
            counted, so pause anyone who stops paying you.
          </li>
          <li>You set your own prices for your clients, and they pay you directly.</li>
        </ul>
      </Card>
    </div>
  );
}
