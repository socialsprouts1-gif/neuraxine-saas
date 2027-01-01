import Link from "next/link";
import { Building2, CheckCircle2, Circle, CreditCard, IndianRupee, PauseCircle, Sparkles } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { agencyClients, clientState, plansFor, requireAgency } from "@/lib/agency";
import { billableClients } from "@/lib/agency-bill";
import { PageHeader, Card, Badge, Table, Td, EmptyState, StatCard } from "@/components/ui/primitives";
import LocalTime from "@/components/ui/LocalTime";
import AgencyBillSummary from "@/components/AgencyBill";
import { formatMoney } from "@/types/admin";
import { domainStatus } from "@/lib/vercel-domains";

// The agency's dashboard: how its reselling business is doing.
//
// Deliberately not its clients' data. A workspace's contacts, messages and
// inbox belong to the business that owns it, and an agency reselling the
// product is not that business.

export const dynamic = "force-dynamic";

export default async function AgencyDashboard() {
  const { brand, rates } = await requireAgency();
  const admin = createAdminClient();

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const [clients, plans, { data: paidOrders }, { count: openTickets }] = await Promise.all([
    agencyClients(admin, brand.id),
    plansFor(admin, brand.id, { activeOnly: false }),
    admin
      .from("orders")
      .select("amount_cents, paid_at, organizations!inner(brand_id)")
      .eq("organizations.brand_id", brand.id)
      .eq("status", "paid")
      .gte("paid_at", monthStart.toISOString()),
    admin
      .from("support_tickets")
      .select("id, organizations!inner(brand_id)", { count: "exact", head: true })
      .eq("organizations.brand_id", brand.id)
      .in("status", ["open", "pending"]),
  ]);

  const paying = clients.filter((client) => !client.suspendedAt && client.status === "active").length;
  const trial = clients.filter((client) => !client.suspendedAt && client.status === "trialing").length;
  const paused = clients.filter((client) => client.suspendedAt).length;
  const revenue = (paidOrders ?? []).reduce((sum, order) => sum + order.amount_cents, 0);

  const domainLive = brand.domain ? (await domainStatus(brand.domain)).state === "live" : false;

  // What is left to do before clients can sign up and pay on their own.
  const steps = [
    { done: Boolean(brand.logoUrl || brand.accentHex), label: "Add your logo and colour", href: "/agency/brand" },
    { done: domainLive, label: "Connect your own web address", href: "/agency/brand" },
    { done: plans.some((plan) => plan.is_active), label: "Create your plans and prices", href: "/agency/plans" },
    { done: Boolean(brand.paymentOrgId && brand.paymentProvider), label: "Connect your payment gateway", href: "/agency/payments" },
  ];
  const left = steps.filter((step) => !step.done).length;

  return (
    <div className="p-6 md:p-8 space-y-6">
      <PageHeader
        title={`${brand.name}${brand.nameAccent}`}
        subtitle="Your clients, your prices and your payments, in one place."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Clients" value={clients.length} icon={Building2} tone="accent" />
        <StatCard label="Paying" value={paying} icon={CreditCard} hint={`${trial} on trial`} />
        <StatCard label="Paused" value={paused} icon={PauseCircle} />
        <StatCard label="Collected this month" value={formatMoney(revenue)} icon={IndianRupee} hint="Paid online by your clients" />
      </div>

      <div className="grid lg:grid-cols-[1fr_380px] gap-6 items-start">
        <div className="space-y-6 min-w-0">
          {left > 0 && (
            <Card>
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-4 h-4 text-accent-ink" />
                <h2 className="font-semibold">Get set up</h2>
                <Badge tone="amber">{left} left</Badge>
              </div>
              <ul className="space-y-2">
                {steps.map((step) => (
                  <li key={step.label}>
                    <Link href={step.href} className="flex items-center gap-2.5 text-sm hover:text-white">
                      {step.done ? (
                        <CheckCircle2 className="w-4 h-4 text-accent-ink flex-shrink-0" />
                      ) : (
                        <Circle className="w-4 h-4 text-white/30 flex-shrink-0" />
                      )}
                      <span className={step.done ? "text-white/45 line-through" : "text-white/80"}>{step.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold">Newest clients</h2>
              <Link href="/agency/clients" className="text-xs text-accent-ink hover:underline">
                See all →
              </Link>
            </div>
            {clients.length === 0 ? (
              <EmptyState
                title="Nobody yet"
                description="Anyone who signs up at your address appears here, with your name on the product from the first screen."
              />
            ) : (
              <Table head={["Business", "Joined", "Plan", "State"]}>
                {clients.slice(0, 8).map((client) => {
                  const state = clientState(client);
                  return (
                    <tr key={client.id} className="hover:bg-white/3 transition-colors">
                      <Td className="font-medium">
                        <Link href={`/agency/clients/${client.id}`} className="hover:text-accent-ink">
                          {client.name}
                        </Link>
                      </Td>
                      <Td className="text-white/45 text-xs whitespace-nowrap">
                        <LocalTime iso={client.createdAt} />
                      </Td>
                      <Td className="text-white/60 text-xs">{client.planName ?? "—"}</Td>
                      <Td>
                        <Badge tone={state.tone}>{state.label}</Badge>
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </div>
        </div>

        <div className="space-y-4">
          <Card>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold">Your bill</h2>
              <Link href="/agency/bill" className="text-xs text-accent-ink hover:underline">
                Details →
              </Link>
            </div>
            <AgencyBillSummary rates={rates} clients={billableClients(clients.map((c) => ({ suspended_at: c.suspendedAt })))} today={new Date()} compact />
          </Card>
          <Card>
            <p className="text-xs text-white/45">Open support tickets</p>
            <p className="text-2xl font-semibold tabular-nums">{openTickets ?? 0}</p>
            <Link href="/agency/tickets" className="inline-block text-xs text-accent-ink hover:underline mt-1.5">
              Answer them →
            </Link>
          </Card>
        </div>
      </div>
    </div>
  );
}
