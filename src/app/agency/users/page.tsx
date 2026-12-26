import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAgency } from "@/lib/agency";
import { PageHeader, Table, Td, EmptyState, StatCard } from "@/components/ui/primitives";
import LocalTime from "@/components/ui/LocalTime";

// Everybody who logs in to one of this agency's clients.

export const dynamic = "force-dynamic";

const MAX_PEOPLE = 300;

/** How many of these logged in within the last week. */
function seenThisWeek(people: Array<{ lastSeen: string | null }>): number {
  const weekAgo = Date.now() - 7 * 86_400_000;
  return people.filter((person) => person.lastSeen && Date.parse(person.lastSeen) > weekAgo).length;
}

export default async function AgencyUsersPage() {
  const { brand } = await requireAgency();
  const admin = createAdminClient();

  const { data: rows } = await admin
    .from("org_members")
    .select("user_id, role, created_at, org_id, organizations!inner(name, brand_id)")
    .eq("organizations.brand_id", brand.id)
    .order("created_at", { ascending: false })
    .limit(MAX_PEOPLE);

  const people = await Promise.all(
    (rows ?? []).map(async (row) => {
      const { data } = await admin.auth.admin.getUserById(row.user_id);
      const org = row.organizations as { name?: string } | null;
      return {
        key: `${row.org_id}:${row.user_id}`,
        orgId: row.org_id,
        business: org?.name ?? "—",
        role: row.role,
        joined: row.created_at,
        email: data.user?.email ?? "—",
        lastSeen: data.user?.last_sign_in_at ?? null,
      };
    })
  );

  const activeThisWeek = seenThisWeek(people);

  return (
    <div className="p-6 md:p-8 space-y-6">
      <PageHeader title="Users" subtitle="Everyone who logs in to one of your clients' accounts." />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="People" value={people.length} tone="accent" />
        <StatCard label="Logged in this week" value={activeThisWeek} />
      </div>

      {people.length === 0 ? (
        <EmptyState title="Nobody yet" description="People appear here as soon as they sign up at your address." />
      ) : (
        <Table head={["Email", "Business", "Role", "Joined", "Last seen"]}>
          {people.map((person) => (
            <tr key={person.key} className="hover:bg-white/3 transition-colors">
              <Td className="text-sm break-all">{person.email}</Td>
              <Td className="text-sm">
                <Link href={`/agency/clients/${person.orgId}`} className="hover:text-accent-ink">
                  {person.business}
                </Link>
              </Td>
              <Td className="text-xs text-white/60">{person.role}</Td>
              <Td className="text-xs text-white/45 whitespace-nowrap">
                <LocalTime iso={person.joined} />
              </Td>
              <Td className="text-xs text-white/45 whitespace-nowrap">
                {person.lastSeen ? <LocalTime iso={person.lastSeen} /> : "never"}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
