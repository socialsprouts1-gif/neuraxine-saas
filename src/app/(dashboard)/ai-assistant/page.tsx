import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listActiveConnections, optionLabel } from "@/lib/connections";
import { LoadFailed, PageHeader, StatCard } from "@/components/ui/primitives";
import { Power, Smartphone, Sparkles, Target } from "lucide-react";
import AssistantTable, { type AssistantRow } from "./AssistantTable";
import NumberConflicts from "../_components/NumberConflicts";
import type { AiAssistant } from "@/types/portal";
import Link from "next/link";
import { creditsLeft, describeAllowance, runningLow } from "@/lib/ai-credits";
import { loadAiCredits } from "@/lib/ai-credits-server";

export default async function AiAssistantPage() {
  const { orgId, orgName } = await requireFeature("ai_assistant");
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

  // The allowance, and whether this workspace is spending it. A workspace
  // that has connected its own AI key is on its own money and is told
  // nothing — an allowance that is not going down only raises questions.
  const [credits, { data: ownKeys }] = await Promise.all([
    loadAiCredits(supabase, orgId),
    supabase
      .from("org_integrations")
      .select("provider")
      .eq("org_id", orgId)
      .eq("status", "connected")
      .in("provider", ["openai", "anthropic", "google-gemini"]),
  ]);

  const allowance = describeAllowance(credits, (ownKeys ?? []).length > 0);
  const allowanceSpent = credits.granted > 0 && creditsLeft(credits) === 0;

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
      <PageHeader title="AI assistants" subtitle={`${orgName} · Automate`} />

      {allowance && (
        <div
          className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 mb-5 rounded-xl border px-4 py-3 text-sm ${
            allowanceSpent || runningLow(credits)
              ? "border-[#FACC15]/25 bg-[#FACC15]/8"
              : "border-white/10 bg-white/4"
          }`}
        >
          <Sparkles
            className={`w-4 h-4 shrink-0 ${
              allowanceSpent || runningLow(credits) ? "text-[#FACC15]" : "text-accent-ink"
            }`}
          />
          <span className="text-white/65 min-w-0">{allowance}</span>
          <Link
            href="/integrations"
            className="ml-auto shrink-0 text-xs font-semibold text-accent-ink hover:underline"
          >
            Use your own API key
          </Link>
        </div>
      )}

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
