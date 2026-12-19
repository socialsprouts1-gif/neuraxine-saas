import Link from "next/link";
import { Activity, Plus, Workflow, Zap } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { PageHeader, SetupNeeded, StatCard } from "@/components/ui/primitives";
import { formatDateTime } from "@/types/admin";
import { triggerDef, type TriggerType } from "@/lib/workflows/catalog";
import NewFlowPicker from "./NewFlowPicker";
import { Glyph, TRIGGER_COLOURS, TRIGGER_ICONS } from "./flow-look";

// Flows: automations that start from an event rather than a message.
//
// The chatbot answers what people write. A flow starts when something
// happens — an ad tap, a comment, a story reply, a form, a payment, an
// order, another app calling in — and runs a chain of steps from there.

export const dynamic = "force-dynamic";

export default async function FlowsPage({
  searchParams,
}: {
  searchParams: Promise<{ problem?: string }>;
}) {
  const { orgId, orgName } = await requireFeature("automations");
  const { problem } = await searchParams;
  const supabase = await createClient();

  // A Server Component renders once per request, so the clock is stable
  // for the whole render; the purity rule is aimed at client components.
  // eslint-disable-next-line react-hooks/purity
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: flows, error }, { data: runs }] = await Promise.all([
    supabase
      .from("workflows")
      .select("id, name, description, trigger_type, is_active, last_run_at, updated_at")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false }),
    supabase
      .from("workflow_runs")
      .select("workflow_id, status")
      .eq("org_id", orgId)
      .gte("created_at", since)
      .limit(10_000),
  ]);

  const missing = error && (error.code === "42P01" || error.code === "PGRST205");

  const perFlow = new Map<string, { total: number; failed: number }>();
  for (const run of runs ?? []) {
    const entry = perFlow.get(run.workflow_id) ?? { total: 0, failed: 0 };
    entry.total += 1;
    if (run.status === "failed") entry.failed += 1;
    perFlow.set(run.workflow_id, entry);
  }

  const rows = flows ?? [];
  const live = rows.filter((flow) => flow.is_active).length;
  const totalRuns = (runs ?? []).length;
  const failedRuns = (runs ?? []).filter((run) => run.status === "failed").length;

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Flows"
        subtitle={`${orgName} · Automation`}
        action={
          <a href="#new" className="btn-primary text-sm justify-center">
            <Plus className="w-4 h-4" /> New flow
          </a>
        }
      />

      {problem && (
        <div className="mb-5 rounded-2xl border border-[#F87171]/30 bg-[#F87171]/8 p-4 text-[13.5px] text-[#F87171]">
          {problem}
        </div>
      )}

      {missing ? (
        <SetupNeeded what="Flows" migration="supabase/updates/run-me-latest.sql" detail={error?.message} />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
            <StatCard label="Flows" value={rows.length} icon={Workflow} />
            <StatCard label="Switched on" value={live} icon={Zap} tone="accent" />
            <StatCard label="Runs · 30 days" value={totalRuns.toLocaleString("en-IN")} icon={Activity} />
            <StatCard
              label="Runs that failed"
              value={failedRuns.toLocaleString("en-IN")}
              icon={Activity}
              tone={failedRuns > 0 ? "alert" : "plain"}
            />
          </div>

          {/* What this is, in one breath — next to the chatbot it is easy to
              wonder which one to use. */}
          <div className="glass-card p-5 sm:p-6 mb-5 flex flex-col sm:flex-row gap-4 sm:items-center">
            <span className="w-11 h-11 rounded-2xl bg-[var(--accent-soft)] text-accent-ink grid place-items-center shrink-0">
              <Workflow className="w-5 h-5" />
            </span>
            <div className="min-w-0 text-[13.5px] leading-relaxed">
              <p className="font-semibold text-[15px] mb-0.5">A flow starts when something happens.</p>
              <p className="text-white/55">
                An ad tap, a comment, a story reply, a form, a payment, an order, or another app
                sending data. The <Link href="/chatbot" className="text-accent-ink hover:underline">Chatbot</Link>{" "}
                still answers what people type — when a flow answers an event, the chatbot stays quiet
                for that message, so nobody gets two replies.
              </p>
            </div>
          </div>

          {rows.length > 0 && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 mb-8">
              {rows.map((flow) => {
                const trigger = triggerDef(flow.trigger_type);
                const Icon = TRIGGER_ICONS[flow.trigger_type as TriggerType] ?? Zap;
                const colour = trigger ? TRIGGER_COLOURS[trigger.group] : "#3B82F6";
                const stats = perFlow.get(flow.id) ?? { total: 0, failed: 0 };
                return (
                  <Link
                    key={flow.id}
                    href={`/flows/${flow.id}`}
                    className="glass-card p-5 flex flex-col gap-3 hover:border-[color-mix(in_oklab,var(--accent)_45%,transparent)] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <Glyph icon={Icon} colour={colour} size="lg" />
                      <span
                        className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold ${
                          flow.is_active
                            ? "bg-[var(--accent-soft)] text-accent-ink"
                            : "bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)] text-white/45"
                        }`}
                      >
                        {flow.is_active ? "On" : "Off"}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-bold leading-snug break-words">{flow.name}</h3>
                      <p className="text-[12.5px] text-white/50 mt-0.5">
                        When: {trigger?.label ?? "No trigger"}
                      </p>
                    </div>
                    <div className="mt-auto flex items-center justify-between gap-3 text-[12px] text-white/45 tabular-nums">
                      <span>
                        {stats.total.toLocaleString("en-IN")} run{stats.total === 1 ? "" : "s"} · 30 days
                        {stats.failed > 0 && <span className="text-[#F87171]"> · {stats.failed} failed</span>}
                      </span>
                      <span>{flow.last_run_at ? formatDateTime(flow.last_run_at) : "Never run"}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}

          <NewFlowPicker />
        </>
      )}
    </div>
  );
}
