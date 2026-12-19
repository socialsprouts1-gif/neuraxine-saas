import "server-only";
import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { normaliseWaNumber } from "@/lib/whatsapp-link";
import type { RunnerClient } from "@/lib/whatsapp-send";
import { triggerDef } from "./catalog";
import {
  TRIGGER_NODE_ID,
  flatten,
  nextNodeId,
  readGraph,
  triggerMatches,
  type TriggerEvent,
  type Variables,
} from "./engine";
import { continueRun, emptyContext } from "./runner";
import type { RunContext, WorkflowRow, WorkflowRunRow } from "./rows";

// Starting the flows that listen for something that just happened.
//
// One indexed query finds the switched-on flows for this kind of event in
// this workspace; most events in most workspaces find none, and that is
// the whole cost. Each match gets a run row first — the row is the claim,
// and a webhook delivered twice finds its event already claimed — and
// then the run is carried out straight away.

type Admin = RunnerClient;

export interface FireInput {
  orgId: string;
  event: TriggerEvent;
  /**
   * The event's own id, so a redelivered webhook cannot start the same
   * flow twice for one thing that happened.
   */
  dedupeKey?: string | null;
  contact?: {
    id?: string | null;
    /** Any spelling; normalised here. */
    phone?: string | null;
    igUserId?: string | null;
    name?: string | null;
    email?: string | null;
    username?: string | null;
  };
  connectionId?: string | null;
  igConnectionId?: string | null;
  conversationId?: string | null;
  commentId?: string | null;
  /** What the event carried, readable as {{trigger.*}}. */
  payload?: Record<string, unknown>;
  /** Extra names, already flat — {{answers.city}} for a form. */
  extra?: Variables;
  /** Only this flow: the inbound webhook addresses one flow by its URL. */
  workflowId?: string;
}

export interface FireResult {
  /** How many flows started. Zero means nothing was listening. */
  started: number;
  runIds: string[];
}

const NONE: FireResult = { started: 0, runIds: [] };

/** Codes for a table that does not exist yet: the update has not been run. */
const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

/**
 * Starts every flow listening for this event and runs each as far as it
 * goes. Never throws and never rejects — every caller is a webhook.
 */
export async function fireWorkflows(input: FireInput, admin: Admin = createAdminClient()): Promise<FireResult> {
  try {
    let query = admin
      .from("workflows")
      .select("id, org_id, name, trigger_type, trigger_config, graph, is_active")
      .eq("org_id", input.orgId)
      .eq("trigger_type", input.event.type)
      .eq("is_active", true);
    if (input.workflowId) query = query.eq("id", input.workflowId);

    const { data: flows, error } = await query;
    if (error) {
      if (!MISSING_TABLE.has(error.code ?? "")) console.error("Could not look for flows", error);
      return NONE;
    }

    const listening = (flows ?? []).filter((flow) =>
      triggerMatches(flow.trigger_type, (flow.trigger_config ?? {}) as Record<string, unknown>, input.event)
    );
    if (listening.length === 0) return NONE;

    const who = await resolveContact(admin, input);
    const runIds: string[] = [];

    for (const flow of listening) {
      const runId = await startOne(admin, flow as WorkflowRow, input, who);
      if (runId) runIds.push(runId);
    }

    return { started: runIds.length, runIds };
  } catch (error) {
    console.error("Starting flows failed", error);
    return NONE;
  }
}

interface ResolvedContact {
  context: RunContext;
  variables: Variables;
}

/** The contact the event is about, found or created, and their {{contact.*}} values. */
async function resolveContact(admin: Admin, input: FireInput): Promise<ResolvedContact> {
  const context: RunContext = {
    ...emptyContext(),
    connectionId: input.connectionId ?? null,
    igConnectionId: input.igConnectionId ?? null,
    conversationId: input.conversationId ?? null,
    commentId: input.commentId ?? null,
    igUserId: input.contact?.igUserId ?? null,
  };

  const phone = input.contact?.phone ? normaliseWaNumber(input.contact.phone) : null;
  let row: {
    id: string;
    name: string | null;
    email: string | null;
    wa_id: string;
    ig_user_id: string | null;
    ig_username: string | null;
  } | null = null;

  const columns = "id, name, email, wa_id, ig_user_id, ig_username";

  if (input.contact?.id) {
    const { data } = await admin.from("contacts").select(columns).eq("id", input.contact.id).maybeSingle();
    row = data;
  } else if (phone) {
    const { data } = await admin
      .from("contacts")
      .select(columns)
      .eq("org_id", input.orgId)
      .eq("wa_id", phone)
      .maybeSingle();
    row = data;
    if (!row) {
      const { data: created } = await admin
        .from("contacts")
        .insert({
          org_id: input.orgId,
          wa_id: phone,
          name: input.contact?.name || null,
          email: input.contact?.email || null,
          source: "flow",
        })
        .select(columns)
        .maybeSingle();
      row = created;
    }
  } else if (input.contact?.igUserId) {
    const igUserId = input.contact.igUserId;
    const { data } = await admin
      .from("contacts")
      .select(columns)
      .eq("org_id", input.orgId)
      .eq("ig_user_id", igUserId)
      .maybeSingle();
    row = data;
    if (!row) {
      const { data: created } = await admin
        .from("contacts")
        .insert({
          org_id: input.orgId,
          wa_id: `ig:${igUserId}`,
          ig_user_id: igUserId,
          ig_username: input.contact.username || null,
          name: input.contact.name || null,
        })
        .select(columns)
        .maybeSingle();
      // Two deliveries at once: the other one's row is the answer.
      row =
        created ??
        (
          await admin
            .from("contacts")
            .select(columns)
            .eq("org_id", input.orgId)
            .eq("ig_user_id", igUserId)
            .maybeSingle()
        ).data;
    }
  }

  if (row) {
    context.contactId = row.id;
    context.waId = row.wa_id && !row.wa_id.startsWith("ig:") ? row.wa_id : null;
    context.igUserId = row.ig_user_id ?? context.igUserId;
  } else if (phone) {
    context.waId = phone;
  }

  const variables: Variables = {
    "contact.name": row?.name ?? input.contact?.name ?? "",
    "contact.phone": context.waId ? `+${context.waId}` : "",
    "contact.email": row?.email ?? input.contact?.email ?? "",
    "contact.username": row?.ig_username ?? input.contact?.username ?? "",
  };
  return { context, variables };
}

async function startOne(
  admin: Admin,
  flow: WorkflowRow,
  input: FireInput,
  who: ResolvedContact
): Promise<string | null> {
  const graph = readGraph(flow.graph);
  const first = nextNodeId(graph, TRIGGER_NODE_ID, "next");
  if (!first) return null;

  const variables: Variables = {
    ...who.variables,
    ...flatten("trigger", input.payload ?? {}),
    ...(input.extra ?? {}),
    "trigger.type": triggerDef(input.event.type)?.label ?? input.event.type,
    "flow.name": flow.name,
  };

  const { data: run, error } = await admin
    .from("workflow_runs")
    .insert({
      org_id: input.orgId,
      workflow_id: flow.id,
      trigger_type: input.event.type,
      dedupe_key: input.dedupeKey ?? null,
      contact_id: who.context.contactId,
      conversation_id: who.context.conversationId,
      status: "running",
      current_node: first,
      variables,
      context: who.context,
      steps: [],
    })
    .select("*")
    .single();

  if (error || !run) {
    // 23505: this event already started this flow. Webhooks redeliver.
    if (error?.code !== "23505") console.error("Could not start a flow run", error);
    return null;
  }

  await admin.from("workflows").update({ last_run_at: new Date().toISOString() }).eq("id", flow.id);
  await continueRun(admin, run as WorkflowRunRow, flow);
  return run.id;
}

/** A fresh secret for a flow's own web address. */
export function newHookToken(): string {
  return randomBytes(18).toString("base64url");
}
