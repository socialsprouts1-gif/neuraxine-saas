import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAgency } from "@/lib/agency";
import { PageHeader, Badge, Table, Td, EmptyState, StatCard, statusTone } from "@/components/ui/primitives";
import LocalTime from "@/components/ui/LocalTime";
import { formatMoney } from "@/types/admin";

// Every payment your clients have made, or started and not finished.

export const dynamic = "force-dynamic";

export default async function AgencyOrdersPage() {
  const { brand } = await requireAgency();
  const { data } = await createAdminClient()
    .from("orders")
    .select("id, org_id, description, amount_cents, discount_cents, currency, status, provider, created_at, paid_at, organizations!inner(name, brand_id)")
    .eq("organizations.brand_id", brand.id)
    .order("created_at", { ascending: false })
    .limit(300);

  const orders = data ?? [];
  const paid = orders.filter((order) => order.status === "paid");
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const thisMonth = paid
    .filter((order) => order.paid_at && Date.parse(order.paid_at) >= monthStart.getTime())
    .reduce((sum, order) => sum + order.amount_cents, 0);

  return (
    <div className="p-6 md:p-8 space-y-6">
      <PageHeader title="Orders" subtitle="Plans your clients bought, paid online to you." />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Collected this month" value={formatMoney(thisMonth)} tone="accent" />
        <StatCard label="Collected in total" value={formatMoney(paid.reduce((sum, order) => sum + order.amount_cents, 0))} />
        <StatCard label="Paid orders" value={paid.length} />
        <StatCard label="Not finished" value={orders.filter((order) => order.status === "pending").length} />
      </div>

      {orders.length === 0 ? (
        <EmptyState
          title="No orders yet"
          description="When a client buys one of your plans from their Billing page, it shows here."
        />
      ) : (
        <Table head={["Business", "What", "Amount", "Status", "Date"]}>
          {orders.map((order) => {
            const org = order.organizations as { name?: string } | null;
            return (
              <tr key={order.id} className="hover:bg-white/3 transition-colors">
                <Td className="font-medium">
                  <Link href={`/agency/clients/${order.org_id}`} className="hover:text-accent-ink">
                    {org?.name ?? "—"}
                  </Link>
                </Td>
                <Td className="text-xs text-white/60">{order.description ?? "—"}</Td>
                <Td className="tabular-nums whitespace-nowrap">
                  {formatMoney(order.amount_cents, order.currency)}
                  {order.discount_cents > 0 && (
                    <span className="block text-[11px] text-white/40">
                      {formatMoney(order.discount_cents, order.currency)} off
                    </span>
                  )}
                </Td>
                <Td>
                  <Badge tone={statusTone(order.status)}>{order.status}</Badge>
                </Td>
                <Td className="text-xs text-white/45 whitespace-nowrap">
                  <LocalTime iso={order.paid_at ?? order.created_at} />
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}
