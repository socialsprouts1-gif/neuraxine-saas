import { createAdminClient } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/lib/org";
import {
  Badge,
  EmptyState,
  PageHeader,
  SetupNeeded,
  StatCard,
  Table,
  Td,
} from "@/components/ui/primitives";
import {
  accountChecklist,
  readStoredFacts,
  summarise,
  type ChecklistSummary,
} from "@/lib/account-health";

// Every client's WhatsApp account health on one screen: who is blocked,
// on what, and since when. The same checklist each client sees on their
// Numbers page, so support can say "open Numbers, the red line" instead
// of reading Meta's errors back to them.

export const dynamic = "force-dynamic";

const RANK: Record<ChecklistSummary["tone"] | "none", number> = {
  red: 0,
  amber: 1,
  grey: 2,
  none: 3,
  green: 4,
};

function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function AdminHealthPage() {
  await requirePlatformAdmin();
  // The service role: this reads every workspace's numbers, which no
  // tenant's own login may do.
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("waba_connections")
    .select("id, org_id, display_phone_number, verified_name, status, health")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error && /health/.test(error.message)) {
    return (
      <div className="p-6 md:p-8">
        <PageHeader
          title="Account health"
          subtitle="Every client's WhatsApp account, checked with Meta."
        />
        <SetupNeeded
          what="Account health checklists"
          migration="supabase/updates/parts/54-account-health.sql"
          detail="Adds the column the daily check saves each number's checklist in. Safe to run more than once."
        />
      </div>
    );
  }

  const orgIds = [...new Set((data ?? []).map((row) => row.org_id))];
  const { data: orgs } = orgIds.length
    ? await admin.from("organizations").select("id, name").in("id", orgIds)
    : { data: [] };
  const orgName = new Map((orgs ?? []).map((org) => [org.id, org.name]));

  const rows = (data ?? []).map((row) => {
    const facts = readStoredFacts(row.health);
    const summary = facts ? summarise(accountChecklist(facts)) : null;
    return {
      id: row.id,
      workspace: orgName.get(row.org_id) ?? "Unknown workspace",
      number: row.display_phone_number ?? "Number not read yet",
      name: row.verified_name,
      status: row.status,
      checkedAt: facts?.checkedAt ?? null,
      summary,
    };
  });
  rows.sort(
    (a, b) =>
      RANK[a.summary?.tone ?? "none"] - RANK[b.summary?.tone ?? "none"] ||
      a.workspace.localeCompare(b.workspace),
  );

  const blocked = rows.filter((row) => row.summary?.tone === "red").length;
  const todo = rows.filter((row) => row.summary?.tone === "amber").length;
  const healthy = rows.filter((row) => row.summary?.tone === "green").length;
  const unchecked = rows.filter((row) => !row.summary).length;

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Account health"
        subtitle="Every client's WhatsApp account, checked with Meta every morning. Clients see the same checklist on their Numbers page."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Stopping messages" value={blocked} hint="Something must be fixed" />
        <StatCard label="Things to do" value={todo} hint="Sending works, could be better" />
        <StatCard label="Healthy" value={healthy} tone="accent" />
        <StatCard label="Not checked yet" value={unchecked} hint="Filled in by the morning check" />
      </div>

      {error ? (
        <EmptyState title="Couldn't load numbers" description={error.message} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No numbers connected yet"
          description="Numbers appear here once clients connect them."
        />
      ) : (
        <Table head={["Workspace", "Number", "Health", "What to fix", "Checked"]}>
          {rows.map((row) => (
            <tr key={row.id} className="hover:bg-white/3 transition-colors align-top">
              <Td className="whitespace-nowrap font-medium">{row.workspace}</Td>
              <Td>
                <div className="tabular-nums whitespace-nowrap">{row.number}</div>
                {row.name && <div className="text-[12px] text-white/40">{row.name}</div>}
                {row.status !== "active" && (
                  <div className="text-[12px] text-white/40">connection {row.status}</div>
                )}
              </Td>
              <Td>
                {row.summary ? (
                  <div className="space-y-1">
                    <Badge tone={row.summary.tone}>
                      {row.summary.done}/{row.summary.total} done
                    </Badge>
                    <div className="text-[12px] text-white/50 max-w-[16rem]">
                      {row.summary.headline}
                    </div>
                  </div>
                ) : (
                  <span className="text-white/30 text-xs">not checked yet</span>
                )}
              </Td>
              <Td className="text-[12.5px] max-w-md">
                {row.summary && row.summary.toFix.length > 0 ? (
                  <ul className="space-y-1.5">
                    {row.summary.toFix.slice(0, 3).map((item) => (
                      <li key={item.key}>
                        <span
                          className={
                            item.state === "blocked"
                              ? "text-[#F87171] font-medium"
                              : "text-[#FACC15] font-medium"
                          }
                        >
                          {item.label}:
                        </span>{" "}
                        <span className="text-white/55">{item.says}</span>
                      </li>
                    ))}
                    {row.summary.toFix.length > 3 && (
                      <li className="text-white/35">and {row.summary.toFix.length - 3} more</li>
                    )}
                  </ul>
                ) : (
                  <span className="text-white/30">—</span>
                )}
              </Td>
              <Td className="text-xs text-white/45 whitespace-nowrap">{when(row.checkedAt)}</Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
