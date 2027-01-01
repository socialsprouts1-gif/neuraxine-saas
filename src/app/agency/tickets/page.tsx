import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAgency } from "@/lib/agency";
import { PageHeader, Badge, Table, Td, EmptyState, StatCard, statusTone } from "@/components/ui/primitives";
import ActionForm from "@/components/ui/ActionForm";
import LocalTime from "@/components/ui/LocalTime";
import { updateClientTicket } from "../actions";

// Help requests your clients raised from their Settings page.

export const dynamic = "force-dynamic";

const PRIORITY: Record<string, "red" | "amber" | "grey" | "blue"> = {
  urgent: "red",
  high: "amber",
  normal: "blue",
  low: "grey",
};

export default async function AgencyTicketsPage() {
  const { brand } = await requireAgency();
  const { data } = await createAdminClient()
    .from("support_tickets")
    .select("*, organizations!inner(name, brand_id)")
    .eq("organizations.brand_id", brand.id)
    .order("created_at", { ascending: false })
    .limit(200);

  const tickets = data ?? [];

  return (
    <div className="p-6 md:p-8 space-y-6">
      <PageHeader title="Support tickets" subtitle="Help requests from your clients." />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Open" value={tickets.filter((t) => t.status === "open").length} tone="accent" />
        <StatCard label="Waiting" value={tickets.filter((t) => t.status === "pending").length} />
        <StatCard label="Urgent" value={tickets.filter((t) => t.priority === "urgent" && t.status !== "closed").length} />
        <StatCard label="All" value={tickets.length} />
      </div>

      {tickets.length === 0 ? (
        <EmptyState title="No tickets" description="When a client asks for help from their Settings page, it shows here." />
      ) : (
        <Table head={["Subject", "Business", "Priority", "Status", "Raised", ""]}>
          {tickets.map((ticket) => {
            const org = ticket.organizations as { name?: string } | null;
            return (
              <tr key={ticket.id} className="hover:bg-white/3 transition-colors align-top">
                <Td>
                  <div className="font-medium">{ticket.subject}</div>
                  <div className="text-xs text-white/50 mt-0.5 max-w-md whitespace-pre-wrap">{ticket.body}</div>
                </Td>
                <Td className="whitespace-nowrap">
                  <Link href={`/agency/clients/${ticket.org_id}`} className="hover:text-accent-ink">
                    {org?.name ?? "—"}
                  </Link>
                </Td>
                <Td>
                  <Badge tone={PRIORITY[ticket.priority] ?? "grey"}>{ticket.priority}</Badge>
                </Td>
                <Td>
                  <Badge tone={statusTone(ticket.status)}>{ticket.status}</Badge>
                </Td>
                <Td className="text-white/45 text-xs whitespace-nowrap">
                  <LocalTime iso={ticket.created_at} />
                </Td>
                <Td>
                  <ActionForm action={updateClientTicket} submitLabel="Update" compact>
                    <input type="hidden" name="id" value={ticket.id} />
                    <select
                      name="status"
                      defaultValue={ticket.status}
                      className="bg-white/5 border border-white/12 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent/50 mb-2 w-full"
                    >
                      {["open", "pending", "resolved", "closed"].map((status) => (
                        <option key={status} value={status} className="bg-[var(--surface-3)]">
                          {status}
                        </option>
                      ))}
                    </select>
                  </ActionForm>
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
    </div>
  );
}
