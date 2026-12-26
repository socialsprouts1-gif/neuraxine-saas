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
import { assistantProblem } from "@/lib/ai-failure";
import { currentModel } from "@/lib/ai-providers";

/** The start of the last seven days. Outside the component: the clock is not a render input. */
function weekAgo(): string {
  return new Date(Date.now() - 7 * 86_400_000).toISOString();
}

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
  const [credits, { data: ownKeys }, { data: recentRuns }] = await Promise.all([
    loadAiCredits(supabase, orgId),
    supabase
      .from("org_integrations")
      .select("provider")
      .eq("org_id", orgId)
      .eq("status", "connected")
      .in("provider", ["openai", "anthropic", "google-gemini"]),
    // Each assistant's latest attempt to reply, to say on its card when it
    // is switched on and failing. "Live" on a card that has not answered
    // anyone in days was how a refused key went unnoticed.
    supabase
      .from("bot_runs")
      .select("matched_id, outcome, error, created_at")
      .eq("org_id", orgId)
      .eq("matched_kind", "assistant")
      .in("outcome", ["replied", "failed"])
      .gte("created_at", weekAgo())
      .order("created_at", { ascending: false })
      .limit(300),
  ]);

  // Newest first, so the first row seen for an assistant is its latest.
  const lastAttempt = new Map<
    string,
    { outcome: string; error: string | null; createdAt: string }
  >();
  for (const run of recentRuns ?? []) {
    if (run.matched_id && !lastAttempt.has(run.matched_id)) {
      lastAttempt.set(run.matched_id, {
        outcome: run.outcome,
        error: run.error,
        createdAt: run.created_at,
      });
    }
  }

  const allowance = describeAllowance(credits, (ownKeys ?? []).length > 0);
  const allowanceSpent = credits.granted > 0 && creditsLeft(credits) === 0;

  const assistants: AssistantRow[] = ((data ?? []) as AiAssistant[]).map((assistant) => ({
    id: assistant.id,
    name: assistant.name,
    role: assistant.role,
    provider: assistant.provider,
    model: currentModel(assistant.provider, assistant.model),
    is_active: assistant.is_active,
    connection_id: assistant.connection_id,
    problem: (() => {
      const last = assistant.is_active ? lastAttempt.get(assistant.id) : undefined;
      // A failure from before the last save says nothing about the key or
      // model saved since — the note stayed red after a new key went in.
      // It comes back only if a message after the save fails too.
      const sinceSave = last && Date.parse(last.createdAt) > Date.parse(assistant.updated_at);
      return sinceSave && last.outcome === "failed" ? assistantProblem(last.error) : null;
    })(),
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
        fixable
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
