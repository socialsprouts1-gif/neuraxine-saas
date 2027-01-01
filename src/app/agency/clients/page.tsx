import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { agencyClients, clientState, requireAgency } from "@/lib/agency";
import { PageHeader, Badge, Table, Td, EmptyState, StatCard } from "@/components/ui/primitives";
import LocalTime from "@/components/ui/LocalTime";

export const dynamic = "force-dynamic";

export default async function AgencyClientsPage() {
  const { brand } = await requireAgency();
  const clients = await agencyClients(createAdminClient(), brand.id);

  const count = (label: string) => clients.filter((client) => clientState(client).label === label).length;

  return (
    <div className="p-6 md:p-8 space-y-6">
      <PageHeader
        title="Clients"
        subtitle="Every business that signed up through your address. Open one to change its plan, pause it or switch features."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="All clients" value={clients.length} tone="accent" />
        <StatCard label="Active" value={count("active")} />
        <StatCard label="On trial" value={count("trial")} />
        <StatCard label="Paused" value={count("paused")} />
      </div>

      {clients.length === 0 ? (
        <EmptyState
          title="No clients yet"
          description="Share your address. Everyone who signs up there is listed here."
        />
      ) : (
        <Table head={["Business", "Joined", "Plan", "Renews", "State", ""]}>
          {clients.map((client) => {
            const state = clientState(client);
            return (
              <tr key={client.id} className="hover:bg-white/3 transition-colors">
                <Td className="font-medium">{client.name}</Td>
                <Td className="text-white/45 text-xs whitespace-nowrap">
                  <LocalTime iso={client.createdAt} />
                </Td>
                <Td className="text-white/60 text-xs">{client.planName ?? "—"}</Td>
                <Td className="text-white/45 text-xs whitespace-nowrap">
                  {client.periodEnd ? <LocalTime iso={client.periodEnd} /> : "—"}
                </Td>
                <Td>
                  <Badge tone={state.tone}>{state.label}</Badge>
                </Td>
                <Td>
                  <Link href={`/agency/clients/${client.id}`} className="text-xs text-accent-ink hover:underline whitespace-nowrap">
                    Manage →
                  </Link>
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}
