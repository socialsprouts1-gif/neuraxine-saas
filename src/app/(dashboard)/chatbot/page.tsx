import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listActiveConnections, optionLabel } from "@/lib/connections";
import { claimedNumbers } from "@/lib/number-claims";
import BotToolbar from "./BotToolbar";
import ChatbotTable, { type BotRow } from "./ChatbotTable";
import { EmptyState, LoadFailed, PageHeader, StatCard } from "@/components/ui/primitives";
import { Bot, Power, Smartphone, Workflow } from "lucide-react";
import type { FlowNode } from "@/types/flow";

// Build with AI is a Server Action invoked from this page, and a Server
// Action inherits its time limit from the page it is called on. The default
// is ten seconds, which is not long enough to write a whole bot — the
// function was being killed mid-generation, which is why pressing the
// button two or three times in a row produced nothing each time.
export const maxDuration = 120;

export default async function ChatbotPage() {
  const { orgId, orgName } = await requireFeature("chatbot");
  const supabase = await createClient();

  // Which numbers are spoken for, so the picker can say who has each one
  // instead of accepting a choice the action will then refuse.
  const claims = await claimedNumbers(supabase, orgId);

  const numbers = (await listActiveConnections(supabase, orgId)).map((connection) => ({
    id: connection.id,
    label: optionLabel(connection),
    takenBy: claims[connection.id] ?? null,
  }));

  const { data: flows, error } = await supabase
    .from("chatbot_flows")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  const rows: BotRow[] = (flows ?? []).map((flow) => ({
    id: flow.id,
    name: flow.name,
    is_active: flow.is_active,
    trigger_type: flow.trigger_type,
    trigger_value: flow.trigger_value,
    nodes: (Array.isArray(flow.nodes) ? flow.nodes : []) as FlowNode[],
    edges: Array.isArray(flow.edges) ? flow.edges : [],
    version: flow.version,
    connection_id: flow.connection_id,
  }));

  return (
    <div className="p-6 md:p-8">
      {/* The counts belong up here rather than being arrived at by
          scanning the table: "six bots" and "six bots, one of them
          switched on" are different situations, and the second one is
          the reason somebody says the automation is not replying. */}
      <PageHeader
        title="Chatbots"
        subtitle={`${orgName} · Automation`}
        action={<BotToolbar />}
      />

      {/* What the bots are doing, not what the screen is called.
          The headline is the count of flows built; the two beside it are
          the ones that decide whether any of them answer — how many are
          switched on, and how many numbers they cover. A workspace with
          twenty-seven bots and none switched on looks identical to a
          healthy one until those two numbers are on screen. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Flows built"
          value={rows.length}
          icon={Bot}
          tone="accent"
          hint="Your bots answer while you sleep"
        />
        <StatCard
          label="Switched on"
          value={rows.filter((row) => row.is_active).length}
          icon={Power}
          tone="ink"
        />
        <StatCard label="Numbers covered" value={numbers.length} icon={Smartphone} />
        <StatCard
          label="Steps across all bots"
          value={rows.reduce((total, row) => total + row.nodes.length, 0)}
          icon={Workflow}
        />
      </div>

      {error ? (
        <LoadFailed error={error.message} />
      ) : rows.length > 0 ? (
        <ChatbotTable bots={rows} numbers={numbers} />
      ) : (
        <EmptyState
          title="No chatbots yet"
          description="Describe one in plain language and have it built, start from the example, or create an empty one and drag components onto the canvas."
        />
      )}
    </div>
  );
}
