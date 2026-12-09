import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listActiveConnections, optionLabel } from "@/lib/connections";
import { LoadFailed, PageHeader, StatCard } from "@/components/ui/primitives";
import { Power, Smartphone, Sparkles, Target } from "lucide-react";
import AssistantTable, { type AssistantRow } from "./AssistantTable";
import NumberConflicts from "../_components/NumberConflicts";
import type { AiAssistant } from "@/types/portal";

export default async function AiAssistantPage() {
  const { orgId } = await requireFeature("ai_assistant");
  const supabase = await createClient();

  const numbers = (await listActiveConnections(supabase, orgId)).map((connection) => ({
    id: connection.id,
    label: optionLabel(connection),
  }));

  const { data, error } = await supabase
    .from("ai_assistants")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  const assistants: AssistantRow[] = ((data ?? []) as AiAssistant[]).map((assistant) => ({
    id: assistant.id,
    name: assistant.name,
    role: assistant.role,
    provider: assistant.provider,
    model: assistant.model,
    is_active: assistant.is_active,
    connection_id: assistant.connection_id,
  }));

  return (
    <div className="p-6 md:p-8">
      <PageHeader title="AI assistants" subtitle="Umm Clothing · Automate" />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Assistants"
          value={assistants.length}
          icon={Sparkles}
          tone="accent"
          hint="They read what was written and answer in the customer's language"
        />
        <StatCard
          label="Switched on"
          value={assistants.filter((row) => row.is_active).length}
          icon={Power}
          tone="ink"
        />
        <StatCard label="Numbers covered" value={numbers.length} icon={Smartphone} />
        <StatCard
          label="With their own number"
          value={assistants.filter((row) => row.connection_id).length}
          icon={Target}
          hint={
            assistants.filter((row) => row.is_active && !row.connection_id).length > 1
              ? "The rest share Any number"
              : undefined
          }
        />
      </div>

      <NumberConflicts
        noun="assistant"
        numbers={numbers}
        rows={((data ?? []) as AiAssistant[]).map((row) => ({
          id: row.id,
          name: row.name,
          connectionId: row.connection_id,
          createdAt: row.created_at,
          isActive: row.is_active,
        }))}
      />

      {error ? (
        <LoadFailed error={error.message} />
      ) : (
        <AssistantTable assistants={assistants} numbers={numbers} />
      )}
    </div>
  );
}
