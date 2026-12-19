import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { RunnerClient } from "@/lib/whatsapp-send";
import { answerRun, continueRun, timeOutRun } from "./runner";
import type { WorkflowRunRow } from "./rows";

// Coming back to flows that were told to wait.
//
// Called every minute by the heartbeat and once a day by the cron as the
// backstop. Each due run is claimed before it is touched — status moves
// from waiting to running only if it was still waiting — so two sweeps
// that overlap cannot both send the next message.

const BATCH = 25;

export interface ResumeWorkflowsResult {
  due: number;
  resumed: number;
  error?: string;
}

export async function resumeWaitingRuns(orgId?: string): Promise<ResumeWorkflowsResult> {
  const admin = createAdminClient();
  const now = new Date().toISOString();

  let pending = admin
    .from("workflow_runs")
    .select("id")
    .eq("status", "waiting")
    .lte("resume_at", now)
    .order("resume_at", { ascending: true })
    .limit(BATCH);
  if (orgId) pending = pending.eq("org_id", orgId);

  const { data: due, error } = await pending;
  if (error) {
    // Before the update is run the table does not exist, which is not news.
    if (error.code === "42P01" || error.code === "PGRST205") return { due: 0, resumed: 0 };
    return { due: 0, resumed: 0, error: error.message };
  }

  let resumed = 0;
  for (const { id } of due ?? []) {
    const { data: claimed } = await admin
      .from("workflow_runs")
      .update({ status: "running", updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "waiting")
      .select("*")
      .maybeSingle();
    if (!claimed) continue;

    const { data: flow } = await admin
      .from("workflows")
      .select("id, name, graph, is_active")
      .eq("id", claimed.workflow_id)
      .maybeSingle();

    // A flow switched off while somebody was waiting in it: they stay
    // where they are, and are not messaged by a flow its owner stopped.
    if (!flow || !flow.is_active) {
      await admin
        .from("workflow_runs")
        .update({
          status: "stopped",
          error: flow ? "The flow was switched off while this run was waiting." : "The flow was deleted.",
          finished_at: new Date().toISOString(),
        })
        .eq("id", id);
      continue;
    }

    // A question nobody answered goes down "No reply"; a Wait carries on.
    if ((claimed as WorkflowRunRow).context?.awaiting) {
      await timeOutRun(admin, claimed as WorkflowRunRow, flow);
    } else {
      await continueRun(admin, claimed as WorkflowRunRow, flow);
    }
    resumed += 1;
  }

  return { due: due?.length ?? 0, resumed };
}


/**
 * A customer's message, offered to a flow waiting for their answer.
 *
 * Returns true when a run took it — the webhook then leaves the chatbot
 * quiet, because the message was an answer and has been answered. The
 * run is claimed before it is touched, so the same message delivered
 * twice cannot move it on twice.
 */
export async function answerWaitingQuestion(
  admin: RunnerClient,
  input: { orgId: string; contactId: string; text: string; buttonId: string | null }
): Promise<boolean> {
  try {
    const { data: waiting, error } = await admin
      .from("workflow_runs")
      .select("id")
      .eq("org_id", input.orgId)
      .eq("contact_id", input.contactId)
      .eq("status", "waiting")
      // ->> so a cleared marker (JSON null) reads as SQL null and is skipped.
      .not("context->awaiting->>node", "is", null)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error || !waiting || waiting.length === 0) return false;

    const { data: claimed } = await admin
      .from("workflow_runs")
      .update({ status: "running", updated_at: new Date().toISOString() })
      .eq("id", waiting[0].id)
      .eq("status", "waiting")
      .select("*")
      .maybeSingle();
    if (!claimed) return false;

    const { data: flow } = await admin
      .from("workflows")
      .select("id, name, graph, is_active")
      .eq("id", claimed.workflow_id)
      .maybeSingle();

    if (!flow || !flow.is_active) {
      await admin
        .from("workflow_runs")
        .update({
          status: "stopped",
          error: flow ? "The flow was switched off while waiting for an answer." : "The flow was deleted.",
          finished_at: new Date().toISOString(),
        })
        .eq("id", claimed.id);
      // Not taken: with the flow off, the chatbot should answer as normal.
      return false;
    }

    await answerRun(admin, claimed as WorkflowRunRow, flow, { text: input.text, buttonId: input.buttonId });
    return true;
  } catch (error) {
    console.error("A flow could not take an answer", error);
    return false;
  }
}
