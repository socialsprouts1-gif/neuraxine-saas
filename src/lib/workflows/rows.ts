// The flow tables as the app reads them. Kept apart from the database
// types file so the engine and its tests can name them without pulling
// in the whole schema.

export type WorkflowRunStatus = "running" | "waiting" | "completed" | "failed" | "stopped";

export type WorkflowRow = {
  id: string;
  org_id: string;
  name: string;
  description: string;
  trigger_type: string;
  trigger_config: Record<string, unknown>;
  graph: unknown;
  is_active: boolean;
  hook_token: string | null;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
};

/** One line in a run's log. */
export interface StepLog {
  node: string;
  kind: string;
  label: string;
  ok: boolean;
  /** What happened, in words: "Sent “order_update” to +91…". */
  note: string;
  at: string;
}

/** Who a run talks to and on which account. */
export interface RunContext {
  contactId: string | null;
  /** Digits, no plus. Null for an Instagram-only contact. */
  waId: string | null;
  igUserId: string | null;
  /** waba_connections.id the event arrived on, when it arrived on one. */
  connectionId: string | null;
  /** instagram_connections.id. */
  igConnectionId: string | null;
  conversationId: string | null;
  /** The comment a reply goes under, for a flow started by a comment. */
  commentId: string | null;
  /**
   * Set while the run waits for the customer to answer a question: the
   * step that asked. Their next message goes to this run, not the chatbot.
   */
  awaiting?: { node: string } | null;
}

export type WorkflowRunRow = {
  id: string;
  org_id: string;
  workflow_id: string;
  trigger_type: string;
  dedupe_key: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  status: WorkflowRunStatus;
  current_node: string | null;
  resume_at: string | null;
  variables: Record<string, string>;
  context: RunContext;
  steps: StepLog[];
  error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

export type WorkflowCounterRow = {
  workflow_id: string;
  org_id: string;
  name: string;
  value: number;
  updated_at: string;
};
