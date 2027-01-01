"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { isTriggerType, triggerDef, type TriggerType } from "@/lib/workflows/catalog";
import { checkWorkflow, emptyGraph, readGraph, type WorkflowGraph } from "@/lib/workflows/engine";
import { recipe, recipeGraph } from "@/lib/workflows/recipes";
import { newHookToken } from "@/lib/workflows/fire";

// Saving and switching flows. Every action checks the workspace first, and
// switching a flow on runs the same checks the builder shows — a flow that
// would fail on its first run is refused with the reasons, not saved live.

type Result = { ok: true; message?: string } | { ok: false; error: string; problems?: string[] };

/** What a missing table looks like before the update is run. */
function setupMessage(error: { code?: string; message?: string } | null): string | null {
  if (!error) return null;
  if (error.code === "42P01" || error.code === "PGRST205") {
    return "Flows need the latest database update. Run supabase/updates/run-me-latest.sql in the Supabase SQL editor, then try again.";
  }
  return error.message ?? "Something went wrong.";
}

/**
 * Makes a new flow — from a ready-made one or from a trigger — and
 * returns its id. The page then opens it, showing a loading screen at
 * once rather than holding the button until the builder has rendered.
 */
export async function createFlow(input: {
  recipe?: string;
  trigger?: string;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();

  const fromRecipe = recipe(String(input.recipe ?? ""));
  const triggerRaw = String(input.trigger ?? "");
  const trigger: TriggerType = fromRecipe?.trigger ?? (isTriggerType(triggerRaw) ? triggerRaw : "inbound_webhook");
  const graph = fromRecipe ? recipeGraph(fromRecipe) : emptyGraph(trigger);

  const { data, error } = await supabase
    .from("workflows")
    .insert({
      org_id: orgId,
      name: fromRecipe?.name ?? `New ${triggerDefLabel(trigger)} flow`,
      description: fromRecipe?.description ?? "",
      trigger_type: trigger,
      trigger_config: {},
      graph,
      is_active: false,
      hook_token: trigger === "inbound_webhook" ? newHookToken() : null,
    })
    .select("id")
    .single();

  if (error || !data) return { ok: false, error: setupMessage(error) ?? "The flow could not be created." };
  revalidatePath("/flows");
  return { ok: true, id: data.id };
}

function triggerDefLabel(trigger: TriggerType): string {
  return (triggerDef(trigger)?.label ?? "").toLowerCase() || "untitled";
}

export async function saveFlow(input: {
  id: string;
  name: string;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  graph: WorkflowGraph;
}): Promise<Result & { problems?: string[]; active?: boolean }> {
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();

  if (!isTriggerType(input.triggerType)) return { ok: false, error: "Choose what starts this flow." };
  const graph = readGraph(input.graph);
  const name = input.name.trim().slice(0, 120) || "Untitled flow";

  const { data: current } = await supabase
    .from("workflows")
    .select("is_active, hook_token")
    .eq("id", input.id)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!current) return { ok: false, error: "This flow no longer exists." };

  // A live flow stays live only while it still passes. Otherwise it is
  // saved switched off, and the reasons go back to the screen.
  const check = checkWorkflow(input.triggerType, input.triggerConfig, graph);
  const stayLive = current.is_active && check.errors.length === 0;

  const { error } = await supabase
    .from("workflows")
    .update({
      name,
      trigger_type: input.triggerType,
      trigger_config: input.triggerConfig ?? {},
      graph,
      is_active: stayLive,
      hook_token:
        input.triggerType === "inbound_webhook" ? (current.hook_token ?? newHookToken()) : current.hook_token,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.id)
    .eq("org_id", orgId);

  if (error) return { ok: false, error: setupMessage(error) ?? "Could not save." };
  revalidatePath("/flows");
  revalidatePath(`/flows/${input.id}`);

  if (current.is_active && !stayLive) {
    return {
      ok: true,
      active: false,
      message: "Saved, and switched off until these are fixed.",
      problems: check.errors,
    };
  }
  return { ok: true, active: stayLive, message: "Saved." };
}

export async function setFlowActive(id: string, active: boolean): Promise<Result & { active?: boolean }> {
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();

  const { data: flow } = await supabase
    .from("workflows")
    .select("trigger_type, trigger_config, graph")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!flow) return { ok: false, error: "This flow no longer exists." };

  if (active) {
    const check = checkWorkflow(
      flow.trigger_type,
      (flow.trigger_config ?? {}) as Record<string, unknown>,
      readGraph(flow.graph)
    );
    if (check.errors.length > 0) {
      return { ok: false, error: "Fix these first, then switch it on:", problems: check.errors };
    }
  }

  const { error } = await supabase
    .from("workflows")
    .update({ is_active: active, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId);
  if (error) return { ok: false, error: setupMessage(error) ?? "Could not switch it." };

  revalidatePath("/flows");
  revalidatePath(`/flows/${id}`);
  return { ok: true, active, message: active ? "The flow is on." : "The flow is off." };
}

export async function deleteFlow(id: string): Promise<Result> {
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();
  const { error } = await supabase.from("workflows").delete().eq("id", id).eq("org_id", orgId);
  if (error) return { ok: false, error: setupMessage(error) ?? "Could not delete." };
  revalidatePath("/flows");
  return { ok: true };
}

export async function duplicateFlow(id: string): Promise<Result & { id?: string }> {
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();
  const { data: flow } = await supabase
    .from("workflows")
    .select("name, description, trigger_type, trigger_config, graph")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!flow) return { ok: false, error: "This flow no longer exists." };

  const { data, error } = await supabase
    .from("workflows")
    .insert({
      org_id: orgId,
      name: `${flow.name} (copy)`.slice(0, 120),
      description: flow.description,
      trigger_type: flow.trigger_type,
      trigger_config: flow.trigger_config,
      graph: flow.graph,
      is_active: false,
      hook_token: flow.trigger_type === "inbound_webhook" ? newHookToken() : null,
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: setupMessage(error) ?? "Could not copy." };
  revalidatePath("/flows");
  return { ok: true, id: data.id };
}

/** A new web address, for when the old one has leaked. The old one stops working. */
export async function renewHookAddress(id: string): Promise<Result & { token?: string }> {
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();
  const token = newHookToken();
  const { error } = await supabase
    .from("workflows")
    .update({ hook_token: token })
    .eq("id", id)
    .eq("org_id", orgId);
  if (error) return { ok: false, error: setupMessage(error) ?? "Could not change the address." };
  revalidatePath(`/flows/${id}`);
  return { ok: true, token, message: "New address made. The old one no longer works." };
}

/** Stops one run where it stands — somebody waiting in a Wait is not messaged again. */
export async function stopRun(runId: string, flowId: string): Promise<Result> {
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();
  const { error } = await supabase
    .from("workflow_runs")
    .update({
      status: "stopped",
      error: "Stopped by hand.",
      resume_at: null,
      finished_at: new Date().toISOString(),
    })
    .eq("id", runId)
    .eq("org_id", orgId)
    .in("status", ["waiting", "running"]);
  if (error) return { ok: false, error: setupMessage(error) ?? "Could not stop it." };
  revalidatePath(`/flows/${flowId}`);
  return { ok: true };
}
