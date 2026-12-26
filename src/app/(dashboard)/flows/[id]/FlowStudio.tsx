"use client";

import { createContext, useCallback, useContext, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useTheme } from "@/components/ThemeToggle";
import {
  STEP_GROUPS,
  TRIGGERS,
  TRIGGER_GROUPS,
  stepDef,
  stepsFor,
  triggerDef,
  type StepDef,
  type StepField,
  type StepKind,
  type TriggerType,
} from "@/lib/workflows/catalog";
import {
  TRIGGER_NODE_ID,
  branchesOf,
  checkWorkflow,
  outletsOf,
  type WorkflowGraph,
} from "@/lib/workflows/engine";
import type { StepLog, WorkflowRunStatus } from "@/lib/workflows/rows";
import { deleteFlow, duplicateFlow, renewHookAddress, saveFlow, setFlowActive, stopRun } from "../actions";
import { Glyph, STEP_COLOURS, STEP_ICONS, TRIGGER_COLOURS, TRIGGER_ICONS } from "../flow-look";

// --- what the page hands in ---------------------------------------------------------

export interface RunView {
  id: string;
  status: WorkflowRunStatus;
  createdAt: string;
  finishedAt: string | null;
  resumeAt: string | null;
  error: string | null;
  who: string;
  steps: StepLog[];
}

interface Choices {
  templates: Array<{ id: string; name: string; language: string; status: string; body: string }>;
  forms: Array<{ id: string; name: string; ready: boolean }>;
  sequences: Array<{ id: string; name: string }>;
  numbers: Array<{ id: string; label: string }>;
  posts: Array<{ id: string; caption: string; thumbnail: string | null }>;
  assistants: Array<{ id: string; name: string }>;
}

interface StudioProps extends Choices {
  flow: {
    id: string;
    name: string;
    triggerType: string;
    triggerConfig: Record<string, unknown>;
    graph: WorkflowGraph;
    isActive: boolean;
    hookToken: string | null;
  };
  runs: RunView[];
}

const ChoicesContext = createContext<Choices>({ templates: [], forms: [], sequences: [], numbers: [], posts: [], assistants: [] });

// --- canvas nodes ----------------------------------------------------------------------

type StepData = { kind: "trigger" | StepKind; values: Record<string, unknown>; triggerType: string };
type StepNode = Node<StepData, "step">;

const EDGE = {
  type: "smoothstep" as const,
  style: { stroke: "color-mix(in oklab, var(--color-white) 35%, transparent)", strokeWidth: 1.6 },
};

let counter = 0;
function newNodeId(kind: string): string {
  counter += 1;
  return `${kind}_${Date.now().toString(36)}${counter}`;
}

const OPERATOR_WORDS: Record<string, string> = {
  equals: "=",
  not_equals: "≠",
  contains: "contains",
  not_contains: "doesn't contain",
  starts_with: "starts with",
  greater_than: ">",
  less_than: "<",
  is_set: "is filled in",
  is_empty: "is empty",
};

function hostOf(url: unknown): string {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return "No address yet";
  }
}

function clip(value: unknown, length = 42): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/** One line under a step's name saying what it will do. */
function summary(kind: StepData["kind"], values: Record<string, unknown>, choices: Choices, triggerType: string): string {
  const v = (key: string) => String(values[key] ?? "").trim();
  switch (kind) {
    case "trigger": {
      const trigger = triggerDef(triggerType);
      if (!trigger) return "Choose a trigger";
      if (triggerType === "wa_form_submitted" && v("form_id")) {
        return choices.forms.find((form) => form.id === v("form_id"))?.name ?? "A form";
      }
      if (triggerType === "ig_comment") {
        return [v("media_id") ? "One post" : "Every post", v("keywords") ? `“${clip(v("keywords"), 24)}”` : ""]
          .filter(Boolean)
          .join(" · ");
      }
      if (triggerType === "api_event") return v("event_name") || "Name the event";
      if (triggerType === "order_status_changed") return v("status") ? `Becomes ${v("status")}` : "Any status change";
      if (triggerType === "appointment") {
        const words: Record<string, string> = { booked: "Booked", completed: "Finished", no_show: "Missed", cancelled: "Cancelled" };
        return words[v("event")] ?? "Choose when";
      }
      if (triggerType === "wa_ad_click") return v("ad_id") ? `Ad ${v("ad_id")}` : "Any ad";
      return trigger.description;
    }
    case "wa_template":
      return choices.templates.find((template) => template.id === v("template_id"))?.name ?? "Choose a template";
    case "wa_form":
      return choices.forms.find((form) => form.id === v("form_id"))?.name ?? "Choose a form";
    case "start_sequence":
      return choices.sequences.find((sequence) => sequence.id === v("sequence_id"))?.name ?? "Choose a sequence";
    case "wa_text":
    case "ig_dm":
    case "ig_private_reply":
    case "ig_comment_reply":
      return clip(v("body")) || "Write the message";
    case "add_tag":
    case "remove_tag":
      return v("tag") || "Name the tag";
    case "update_contact":
      return `${v("field") === "custom" ? v("custom_key") || "custom" : v("field").replace("_", " ")} = ${clip(v("value"), 24) || "…"}`;
    case "set_variable":
      return v("name") ? `{{${v("name")}}} = ${clip(v("value"), 24)}` : "Name the value";
    case "condition":
      return v("left") ? `${clip(v("left"), 20)} ${OPERATOR_WORDS[v("operator")] ?? v("operator")} ${clip(v("right"), 16)}` : "Set the condition";
    case "splitter":
      return branchesOf(values).map((branch) => `${branch.label} ${branch.percent}%`).join(" · ");
    case "counter":
      return v("name") ? `${v("name")}${v("every") ? ` · every ${v("every")}th` : ""}` : "Name the counter";
    case "delay":
      return `Wait ${v("amount") || "?"} ${v("unit") || "hours"}`;
    case "working_hours":
      return `${v("start") || "09:00"}–${v("end") || "18:00"} · ${(Array.isArray(values.days) ? values.days.length : 0)} days`;
    case "webhook":
    case "http_request":
    case "chat_alert":
      return hostOf(values.url);
    case "wa_ask": {
      const buttons = Array.isArray(values.buttons) ? values.buttons.length : 0;
      return `${clip(v("question"), 30) || "Write the question"}${buttons ? ` · ${buttons} button${buttons === 1 ? "" : "s"}` : ""}`;
    }
    case "wa_media":
      return `${v("media_type") || "image"} · ${hostOf(values.url)}`;
    case "ai_reply":
      return `{{${v("save_as") || "ai.reply"}}} ← ${choices.assistants.find((a) => a.id === v("assistant_id"))?.name ?? "your assistant"}`;
    case "format_value":
      return v("save_as") ? `{{${v("save_as")}}} = ${v("operation").replace(/_/g, " ")}` : "Name the result";
    case "email_alert":
      return clip(v("to"), 34) || "Who to email";
    case "handoff":
      return "Your team takes over the chat";
    case "stop":
      return "The flow ends here";
    default:
      return "";
  }
}

function StepCard({ data, selected }: NodeProps<StepNode>) {
  const choices = useContext(ChoicesContext);
  const isTrigger = data.kind === "trigger";
  const trigger = triggerDef(data.triggerType);
  const def = isTrigger ? null : stepDef(data.kind);
  const Icon = isTrigger
    ? (TRIGGER_ICONS[data.triggerType as TriggerType] ?? TRIGGER_ICONS.inbound_webhook)
    : STEP_ICONS[data.kind as StepKind];
  const colour = isTrigger
    ? trigger
      ? TRIGGER_COLOURS[trigger.group]
      : "#3B82F6"
    : def
      ? STEP_COLOURS[def.group]
      : "#888888";
  const outlets = outletsOf({ kind: data.kind, data: data.values });

  return (
    <div
      // Wider when there are many ways out, so each label stays readable.
      style={{ width: Math.max(248, outlets.length * 96), background: "var(--surface-1, var(--card-bg))" }}
      className={`rounded-2xl border bg-[var(--card-bg)] shadow-lg transition-shadow ${
        selected ? "border-[var(--accent)] ring-2 ring-[color-mix(in_oklab,var(--accent)_35%,transparent)]" : "border-[var(--card-border)]"
      }`}
    >
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Top}
          className="!w-3 !h-3 !bg-[var(--surface-1,#fff)] !border-2"
          style={{ borderColor: colour }}
        />
      )}
      <div className="flex items-start gap-2.5 p-3">
        {Icon && <Glyph icon={Icon} colour={colour} />}
        <div className="min-w-0 flex-1">
          <p className="text-[10.5px] font-bold uppercase tracking-widest" style={{ color: colour }}>
            {isTrigger ? "When" : def?.group}
          </p>
          <p className="text-[13.5px] font-bold leading-snug truncate">
            {isTrigger ? (trigger?.label ?? "Choose a trigger") : (def?.label ?? data.kind)}
          </p>
          <p className="text-[11.5px] text-white/50 leading-snug line-clamp-2 break-words">
            {summary(data.kind, data.values, choices, data.triggerType)}
          </p>
        </div>
      </div>
      {outlets.length > 0 && (
        // Ways out along the bottom, each with its own dot, so a branch
        // reads left to right the way the lines leave it.
        <div className="flex border-t border-[var(--card-border)]">
          {outlets.map((outlet) => (
            <div key={outlet.id} className="relative flex-1 min-w-0 text-center px-1 pt-1.5 pb-2.5">
              <span
                className={`block truncate text-[11px] font-semibold ${
                  outlet.id === "failed" ? "text-[#F87171]" : "text-white/55"
                }`}
              >
                {outlet.label}
              </span>
              <Handle
                id={outlet.id}
                type="source"
                position={Position.Bottom}
                className="!w-3 !h-3 !border-2"
                style={{
                  background: outlet.id === "failed" ? "#F87171" : colour,
                  borderColor: "var(--surface-1, #fff)",
                }}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const nodeTypes = { step: StepCard };

// --- graph <-> canvas -------------------------------------------------------------------

function toCanvas(graph: WorkflowGraph, triggerType: string, triggerConfig: Record<string, unknown>) {
  const hasTrigger = graph.nodes.some((node) => node.id === TRIGGER_NODE_ID);
  const nodes: StepNode[] = [
    ...(hasTrigger ? [] : [{ id: TRIGGER_NODE_ID, kind: "trigger" as const, position: { x: 0, y: 0 }, data: {} }]),
    ...graph.nodes,
  ].map((node) => ({
    id: node.id,
    type: "step" as const,
    position: node.position ?? { x: 0, y: 0 },
    deletable: node.id !== TRIGGER_NODE_ID,
    data: {
      kind: node.id === TRIGGER_NODE_ID ? "trigger" : node.kind,
      values: node.id === TRIGGER_NODE_ID ? triggerConfig : node.data,
      triggerType,
    },
  }));
  const edges: Edge[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: edge.sourceHandle ?? "next",
    ...EDGE,
  }));
  return { nodes, edges };
}

function toGraph(nodes: StepNode[], edges: Edge[], triggerType: string): WorkflowGraph {
  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      kind: node.data.kind,
      position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
      data: node.data.kind === "trigger" ? { type: triggerType } : node.data.values,
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? "next",
    })),
  };
}

// --- the studio ----------------------------------------------------------------------------

export default function FlowStudio(props: StudioProps) {
  const choices = useMemo<Choices>(
    () => ({
      templates: props.templates,
      forms: props.forms,
      sequences: props.sequences,
      numbers: props.numbers,
      posts: props.posts,
      assistants: props.assistants,
    }),
    [props.templates, props.forms, props.sequences, props.numbers, props.posts, props.assistants]
  );
  return (
    <ChoicesContext.Provider value={choices}>
      <ReactFlowProvider>
        <Studio {...props} />
      </ReactFlowProvider>
    </ChoicesContext.Provider>
  );
}

function Studio({ flow, runs }: StudioProps) {
  const router = useRouter();
  const theme = useTheme();
  const choices = useContext(ChoicesContext);

  const initial = useMemo(
    () => toCanvas(flow.graph, flow.triggerType, flow.triggerConfig),
    [flow.graph, flow.triggerType, flow.triggerConfig]
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const [name, setName] = useState(flow.name);
  const [triggerType, setTriggerType] = useState(flow.triggerType);
  const [active, setActive] = useState(flow.isActive);
  const [hookToken, setHookToken] = useState(flow.hookToken);
  const [selectedId, setSelectedId] = useState<string | null>(TRIGGER_NODE_ID);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [tab, setTab] = useState<"build" | "runs">("build");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "bad"; text: string; problems?: string[] } | null>(null);
  const [saving, startSaving] = useTransition();

  const triggerConfig = useMemo(
    () => nodes.find((node) => node.id === TRIGGER_NODE_ID)?.data.values ?? {},
    [nodes]
  );
  const graph = useMemo(() => toGraph(nodes, edges, triggerType), [nodes, edges, triggerType]);
  const check = useMemo(() => checkWorkflow(triggerType, triggerConfig, graph), [triggerType, triggerConfig, graph]);

  const savedShape = useMemo(
    () => JSON.stringify({ name: flow.name, triggerType: flow.triggerType, graph: toGraph(initial.nodes, initial.edges, flow.triggerType), config: flow.triggerConfig }),
    [flow.name, flow.triggerType, flow.triggerConfig, initial]
  );
  const [lastSaved, setLastSaved] = useState(savedShape);
  const currentShape = JSON.stringify({ name, triggerType, graph, config: triggerConfig });
  const dirty = currentShape !== lastSaved;

  const selected = nodes.find((node) => node.id === selectedId) ?? null;

  // --- editing -----------------------------------------------------------------------

  const patchValues = useCallback(
    (id: string, patch: Record<string, unknown>) =>
      setNodes((current) =>
        current.map((node) => (node.id === id ? { ...node, data: { ...node.data, values: { ...node.data.values, ...patch } } } : node))
      ),
    [setNodes]
  );

  const changeTrigger = (type: string) => {
    setTriggerType(type);
    setNodes((current) =>
      current.map((node) => ({
        ...node,
        data: { ...node.data, triggerType: type, values: node.id === TRIGGER_NODE_ID ? {} : node.data.values },
      }))
    );
  };

  /**
   * Adds a step after the selected one.
   *
   * Joined from its first free way out. When every way out is already
   * taken, the step goes in between — the line that was there now runs
   * through the new step, and everything below moves down to make room —
   * because "add a step after this one" means exactly that.
   */
  const addStep = (kind: StepKind) => {
    const def = stepDef(kind);
    if (!def) return;
    const id = newNodeId(kind);
    const source = nodes.find((node) => node.id === selectedId) ?? nodes[nodes.length - 1];
    const outlets = source
      ? outletsOf({ kind: source.data.kind, data: source.data.values }).filter((outlet) => outlet.id !== "failed")
      : [];
    const lineFrom = (outletId: string) =>
      edges.find((edge) => edge.source === source?.id && (edge.sourceHandle ?? "next") === outletId);
    const free = outlets.find((outlet) => !lineFrom(outlet.id));
    const newOutlets = outletsOf({ kind, data: def.defaults }).filter((outlet) => outlet.id !== "failed");
    // In between only when the new step has a way out to carry the line on.
    const via = free ?? (newOutlets.length > 0 ? outlets[0] : undefined);
    const displaced = via && !free ? lineFrom(via.id) : undefined;

    const GAP_Y = 190;
    const index = via ? outlets.findIndex((outlet) => outlet.id === via.id) : 0;
    let x = (source?.position.x ?? 0) + (outlets.length > 1 ? (index - (outlets.length - 1) / 2) * 290 : 0);
    const y = (source?.position.y ?? 0) + GAP_Y;

    // Everything downstream of the line being split moves down a row.
    const below = new Set<string>();
    if (displaced) {
      const queue = [displaced.target];
      while (queue.length > 0) {
        const at = queue.shift()!;
        if (below.has(at) || at === source?.id) continue;
        below.add(at);
        edges.filter((edge) => edge.source === at).forEach((edge) => queue.push(edge.target));
      }
    } else {
      // Not on top of a step already standing there.
      while (nodes.some((node) => Math.abs(node.position.x - x) < 200 && Math.abs(node.position.y - y) < 120)) {
        x += 290;
      }
    }

    setNodes((current) => [
      ...current.map((node) => ({
        ...node,
        selected: false,
        position: below.has(node.id) ? { x: node.position.x, y: node.position.y + GAP_Y } : node.position,
      })),
      {
        id,
        type: "step" as const,
        position: { x, y },
        selected: true,
        data: { kind, values: structuredClone(def.defaults), triggerType },
      },
    ]);
    if (source && via) {
      setEdges((current) => [
        ...current.filter((edge) => edge.id !== displaced?.id),
        { id: `e_${source.id}_${via.id}_${id}`, source: source.id, sourceHandle: via.id, target: id, ...EDGE },
        ...(displaced
          ? [
              {
                id: `e_${id}_${newOutlets[0].id}_${displaced.target}`,
                source: id,
                sourceHandle: newOutlets[0].id,
                target: displaced.target,
                ...EDGE,
              },
            ]
          : []),
      ]);
    }
    setSelectedId(id);
    setPaletteOpen(false);
  };

  const removeStep = (id: string) => {
    if (id === TRIGGER_NODE_ID) return;
    setNodes((current) => current.filter((node) => node.id !== id));
    setEdges((current) => current.filter((edge) => edge.source !== id && edge.target !== id));
    setSelectedId(TRIGGER_NODE_ID);
  };

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      if (connection.target === TRIGGER_NODE_ID || connection.source === connection.target) return;
      const handle = connection.sourceHandle ?? "next";
      // One line per way out: drawing a new one replaces the old.
      setEdges((current) => [
        ...current.filter((edge) => !(edge.source === connection.source && (edge.sourceHandle ?? "next") === handle)),
        {
          id: `e_${connection.source}_${handle}_${connection.target}`,
          source: connection.source,
          sourceHandle: handle,
          target: connection.target,
          ...EDGE,
        },
      ]);
    },
    [setEdges]
  );

  // --- saving -------------------------------------------------------------------------

  const save = (then?: () => Promise<void>) =>
    startSaving(async () => {
      const result = await saveFlow({ id: flow.id, name, triggerType, triggerConfig, graph });
      if (!result.ok) {
        setNote({ tone: "bad", text: result.error, problems: result.problems });
        return;
      }
      setLastSaved(currentShape);
      if (typeof result.active === "boolean") setActive(result.active);
      setNote({ tone: result.problems?.length ? "bad" : "ok", text: result.message ?? "Saved.", problems: result.problems });
      if (then) await then();
      router.refresh();
    });

  const toggleActive = () =>
    save(async () => {
      const result = await setFlowActive(flow.id, !active);
      if (!result.ok) {
        setNote({ tone: "bad", text: result.error, problems: result.problems });
        return;
      }
      setActive(Boolean(result.active));
      setNote({ tone: "ok", text: result.message ?? "" });
    });

  const trigger = triggerDef(triggerType);

  return (
    <div className="p-4 md:p-6 lg:p-8">
      {/* Top bar */}
      <div className="glass-card px-4 py-3 sm:px-5 mb-4 flex flex-wrap items-center gap-3">
        <Link href="/flows" className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-white/50 hover:text-[var(--color-white)]">
          <ArrowLeft className="w-4 h-4" /> Flows
        </Link>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label="Flow name"
          className="flex-1 min-w-[10rem] bg-transparent text-[18px] sm:text-[20px] font-bold tracking-tight focus:outline-none border-b border-transparent focus:border-[var(--card-border)]"
        />
        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={toggleActive}
            disabled={saving}
            className={`inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-[13px] font-bold transition-colors ${
              active ? "bg-[var(--accent)] text-[#0D110D]" : "bg-[color-mix(in_oklab,var(--color-white)_8%,transparent)] text-white/60"
            }`}
            title={active ? "Switch the flow off" : "Switch the flow on"}
          >
            <span className={`w-8 h-4.5 rounded-full relative transition-colors ${active ? "bg-[#0D110D]/25" : "bg-[color-mix(in_oklab,var(--color-white)_15%,transparent)]"}`} style={{ height: 18 }}>
              <span className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-[#FFFFFF] shadow transition-all ${active ? "left-[18px]" : "left-0.5"}`} />
            </span>
            {active ? "On" : "Off"}
          </button>
          <button type="button" onClick={() => save()} disabled={saving} className="btn-primary text-[13px] !py-2">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {dirty ? "Save" : "Saved"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              startSaving(async () => {
                const result = await duplicateFlow(flow.id);
                if (result.ok && result.id) router.push(`/flows/${result.id}`);
                else if (!result.ok) setNote({ tone: "bad", text: result.error });
              })
            }
            title="Make a copy of this flow"
            aria-label="Duplicate flow"
            className="grid place-items-center w-9 h-9 rounded-full text-white/50 hover:text-[var(--color-white)] hover:bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)]"
          >
            <Copy className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              if (!window.confirm(`Delete “${name}”? Its run history goes with it. This can't be undone.`)) return;
              startSaving(async () => {
                const result = await deleteFlow(flow.id);
                if (result.ok) router.push("/flows");
                else setNote({ tone: "bad", text: result.error });
              });
            }}
            title="Delete this flow"
            aria-label="Delete flow"
            className="grid place-items-center w-9 h-9 rounded-full text-white/50 hover:text-[#F87171] hover:bg-[#F87171]/10"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {note && (
        <div
          className={`mb-4 rounded-2xl border p-3.5 text-[13px] ${
            note.tone === "ok" ? "border-[var(--accent)]/30 bg-[var(--accent-soft)] text-accent-ink" : "border-[#F87171]/30 bg-[#F87171]/8 text-[#F87171]"
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <span>{note.text}</span>
            <button type="button" onClick={() => setNote(null)} aria-label="Dismiss" className="shrink-0 opacity-60 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
          {note.problems && note.problems.length > 0 && (
            <ul className="mt-1.5 list-disc list-inside space-y-0.5">
              {note.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="glass-card p-1.5 mb-4 inline-flex gap-1">
        {(["build", "runs"] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            onClick={() => setTab(entry)}
            className={`px-4 py-2 rounded-full text-[13.5px] font-semibold transition-colors ${
              tab === entry ? "bg-[var(--accent)] text-[#0D110D]" : "text-white/55 hover:text-[var(--color-white)]"
            }`}
          >
            {entry === "build" ? "Build" : `Runs (${runs.length})`}
          </button>
        ))}
      </div>

      {tab === "runs" ? (
        <RunsPanel runs={runs} flowId={flow.id} onRefresh={() => router.refresh()} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_340px] items-start">
          {/* Palette */}
          <aside className="glass-card p-3 lg:max-h-[calc(100vh-14rem)] lg:overflow-y-auto">
            <button
              type="button"
              onClick={() => setPaletteOpen((open) => !open)}
              className="lg:hidden w-full flex items-center justify-between text-[13.5px] font-bold px-1 py-1"
            >
              <span className="inline-flex items-center gap-2">
                <Plus className="w-4 h-4" /> Add a step
              </span>
              <ChevronDown className={`w-4 h-4 transition-transform ${paletteOpen ? "rotate-180" : ""}`} />
            </button>
            <div className={`${paletteOpen ? "block" : "hidden"} lg:block`}>
              <p className="hidden lg:block text-[12px] text-white/45 px-1 mb-2 leading-snug">
                Tap a step to add it after the selected one.
              </p>
              {STEP_GROUPS.map((group) => {
                const available = stepsFor((trigger?.type ?? "inbound_webhook") as TriggerType).filter((step) => step.group === group);
                if (available.length === 0) return null;
                return (
                  <div key={group} className="mb-3">
                    <p className="text-[10.5px] font-bold uppercase tracking-widest text-white/35 px-1 mb-1.5">{group}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1.5">
                      {available.map((step) => (
                        <button
                          key={step.kind}
                          type="button"
                          onClick={() => addStep(step.kind)}
                          title={step.description}
                          className="flex items-center gap-2 rounded-xl border border-[var(--card-border)] bg-[color-mix(in_oklab,var(--color-white)_3%,transparent)] hover:border-[color-mix(in_oklab,var(--accent)_45%,transparent)] px-2 py-1.5 text-left text-[12.5px] font-semibold min-w-0"
                        >
                          <Glyph icon={STEP_ICONS[step.kind]} colour={STEP_COLOURS[step.group]} size="sm" />
                          <span className="truncate">{step.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Canvas */}
          <div className="glass-card overflow-hidden h-[62vh] min-h-[420px] lg:h-[calc(100vh-14rem)]">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              nodeTypes={nodeTypes}
              onNodeClick={(_event, node) => {
                setSelectedId(node.id);
                setSelectedEdge(null);
              }}
              onEdgeClick={(_event, edge) => setSelectedEdge(edge.id)}
              onPaneClick={() => setSelectedEdge(null)}
              onNodesDelete={(deleted) => {
                if (deleted.some((node) => node.id === selectedId)) setSelectedId(TRIGGER_NODE_ID);
              }}
              fitView
              fitViewOptions={{ padding: 0.2, maxZoom: 1, minZoom: 0.55 }}
              minZoom={0.3}
              colorMode={theme}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="color-mix(in oklab, var(--color-white) 16%, transparent)" />
              <Controls
                showInteractive={false}
                className="!bg-[var(--card-bg)] !border !border-[var(--card-border)] !rounded-2xl !overflow-hidden !shadow-lg [&_button]:!bg-transparent [&_button]:!border-[var(--card-border)] [&_button]:!fill-white/55"
              />
            </ReactFlow>
          </div>

          {/* Settings */}
          <aside className="space-y-4 lg:max-h-[calc(100vh-14rem)] lg:overflow-y-auto">
            {selectedEdge && (
              <div className="glass-card p-4 flex items-center justify-between gap-3">
                <span className="text-[13px] text-white/60">Line selected</span>
                <button
                  type="button"
                  onClick={() => {
                    setEdges((current) => current.filter((edge) => edge.id !== selectedEdge));
                    setSelectedEdge(null);
                  }}
                  className="btn-secondary text-[12.5px] !py-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove line
                </button>
              </div>
            )}

            {selected && (
              <div className="glass-card p-4 sm:p-5">
                {selected.id === TRIGGER_NODE_ID ? (
                  <TriggerSettings
                    triggerType={triggerType}
                    values={selected.data.values}
                    onType={changeTrigger}
                    onChange={(patch) => patchValues(TRIGGER_NODE_ID, patch)}
                    hookToken={hookToken}
                    onRenew={async () => {
                      const result = await renewHookAddress(flow.id);
                      if (result.ok && result.token) setHookToken(result.token);
                      setNote(result.ok ? { tone: "ok", text: result.message ?? "" } : { tone: "bad", text: result.error });
                    }}
                    saved={!dirty}
                  />
                ) : (
                  <StepSettings
                    node={selected}
                    graph={graph}
                    triggerType={triggerType}
                    onChange={(patch) => patchValues(selected.id, patch)}
                    onRemove={() => removeStep(selected.id)}
                  />
                )}
              </div>
            )}

            <ChecksCard errors={check.errors} warnings={check.warnings} active={active} />
            {choices.numbers.length === 0 && trigger?.channel === "whatsapp" && (
              <p className="text-[12px] text-white/45 px-1">
                No WhatsApp number is connected yet. Connect one under Numbers before switching this on.
              </p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

// --- settings panels --------------------------------------------------------------------

const input =
  "w-full rounded-xl border border-[var(--card-border)] bg-[color-mix(in_oklab,var(--color-white)_4%,transparent)] px-3 py-2 text-[13.5px] focus:outline-none focus:border-[color-mix(in_oklab,var(--accent)_55%,transparent)]";

function Label({ field, children }: { field: StepField; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[12.5px] font-semibold text-white/70 mb-1">
        {field.label}
        {field.required && <span className="text-[#F87171]"> *</span>}
      </span>
      {children}
      {field.hint && <span className="block text-[11.5px] text-white/40 mt-1 leading-snug">{field.hint}</span>}
    </label>
  );
}

/** Every {{ }} name a step can use at this point in the flow. */
function valuesAvailable(triggerType: string, graph: WorkflowGraph): Array<{ name: string; label: string }> {
  const out = [...(triggerDef(triggerType)?.provides ?? [])].filter((value) => !value.name.includes("<"));
  for (const node of graph.nodes) {
    if (node.kind === "set_variable" && String(node.data.name ?? "").trim()) {
      out.push({ name: String(node.data.name).trim(), label: "Saved value" });
    }
    if (node.kind === "counter" && String(node.data.name ?? "").trim()) {
      out.push({ name: `counter.${String(node.data.name).trim()}`, label: "Counter" });
    }
    if (node.kind === "http_request") {
      out.push({ name: "response.status", label: "API answer code" });
      out.push({ name: "response.body", label: "API answer" });
    }
    if (node.kind === "wa_ask") {
      out.push({ name: String(node.data.save_as ?? "").trim() || "answer", label: "Their answer" });
    }
    if (node.kind === "ai_reply") {
      out.push({ name: String(node.data.save_as ?? "").trim() || "ai.reply", label: "What the AI wrote" });
    }
    if (node.kind === "format_value" && String(node.data.save_as ?? "").trim()) {
      out.push({ name: String(node.data.save_as).trim(), label: "Formatted value" });
    }
  }
  out.push({ name: "flow.name", label: "This flow's name" });
  const seen = new Set<string>();
  return out.filter((value) => (seen.has(value.name) ? false : (seen.add(value.name), true)));
}

function FieldInput({
  field,
  value,
  onChange,
  values,
}: {
  field: StepField;
  value: unknown;
  onChange: (next: unknown) => void;
  values: Array<{ name: string; label: string }>;
}) {
  const choices = useContext(ChoicesContext);
  const text = value === undefined || value === null ? "" : String(value);

  const insert = (name: string) => onChange(`${text}${text && !text.endsWith(" ") ? " " : ""}{{${name}}}`);
  const picker =
    (field.kind === "text" || field.kind === "textarea") && values.length > 0 ? (
      <select
        value=""
        onChange={(event) => event.target.value && insert(event.target.value)}
        className="mt-1 w-full rounded-lg border border-dashed border-[var(--card-border)] bg-transparent px-2 py-1 text-[11.5px] text-white/50"
        aria-label={`Insert a value into ${field.label}`}
      >
        <option value="">+ Insert a value…</option>
        {values.map((entry) => (
          <option key={entry.name} value={entry.name} className="bg-[var(--surface-3)]">
            {entry.label} — {`{{${entry.name}}}`}
          </option>
        ))}
      </select>
    ) : null;

  switch (field.kind) {
    case "textarea":
      return (
        <>
          <textarea value={text} onChange={(event) => onChange(event.target.value)} rows={4} maxLength={field.maxLength} placeholder={field.placeholder} className={input} />
          {picker}
        </>
      );
    case "number":
      return <input type="number" value={text} onChange={(event) => onChange(event.target.value)} placeholder={field.placeholder} className={input} min={0} />;
    case "select":
      return (
        <select value={text || field.options?.[0]?.value} onChange={(event) => onChange(event.target.value)} className={input}>
          {field.options?.map((option) => (
            <option key={option.value} value={option.value} className="bg-[var(--surface-3)]">
              {option.label}
            </option>
          ))}
        </select>
      );
    case "template": {
      const chosen = choices.templates.find((template) => template.id === text);
      const blanks = chosen ? new Set(chosen.body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).size : 0;
      return (
        <>
          <select value={text} onChange={(event) => onChange(event.target.value)} className={input}>
            <option value="" className="bg-[var(--surface-3)]">
              {choices.templates.length ? "Choose a template" : "No templates yet — create one under Templates"}
            </option>
            {choices.templates.map((template) => (
              <option key={template.id} value={template.id} className="bg-[var(--surface-3)]">
                {template.name} ({template.language}){String(template.status).toUpperCase() === "APPROVED" ? "" : " · in review"}
              </option>
            ))}
          </select>
          {chosen && (
            <p className="mt-1.5 rounded-xl bg-[color-mix(in_oklab,var(--color-white)_4%,transparent)] p-2.5 text-[12px] text-white/60 whitespace-pre-wrap leading-relaxed">
              {clip(chosen.body, 240)}
              {blanks > 0 && <span className="block mt-1 text-accent-ink font-semibold">Needs {blanks} value{blanks === 1 ? "" : "s"} below.</span>}
            </p>
          )}
        </>
      );
    }
    case "form":
      return (
        <select value={text} onChange={(event) => onChange(event.target.value)} className={input}>
          <option value="" className="bg-[var(--surface-3)]">
            {field.name === "form_id" && field.required ? "Choose a form" : "Any form"}
          </option>
          {choices.forms.map((form) => (
            <option key={form.id} value={form.id} className="bg-[var(--surface-3)]">
              {form.name}
              {form.ready ? "" : " · not on WhatsApp yet"}
            </option>
          ))}
        </select>
      );
    case "sequence":
      return (
        <select value={text} onChange={(event) => onChange(event.target.value)} className={input}>
          <option value="" className="bg-[var(--surface-3)]">
            {choices.sequences.length ? "Choose a sequence" : "No drip sequences yet"}
          </option>
          {choices.sequences.map((sequence) => (
            <option key={sequence.id} value={sequence.id} className="bg-[var(--surface-3)]">
              {sequence.name}
            </option>
          ))}
        </select>
      );
    case "phone_number":
      return <NumberInput value={value} onChange={onChange} />;
    case "post":
      return (
        <>
          <select value={text} onChange={(event) => onChange(event.target.value)} className={input}>
            <option value="" className="bg-[var(--surface-3)]">
              Every post
            </option>
            {choices.posts.map((post) => (
              <option key={post.id} value={post.id} className="bg-[var(--surface-3)]">
                {post.caption}
              </option>
            ))}
            {text && !choices.posts.some((post) => post.id === text) && (
              <option value={text} className="bg-[var(--surface-3)]">
                Post {text}
              </option>
            )}
          </select>
          {choices.posts.length === 0 && (
            <span className="block text-[11.5px] text-white/40 mt-1">
              Save once with Instagram connected to pick a post here.
            </span>
          )}
        </>
      );
    case "branches":
      return <BranchesInput value={value} onChange={onChange} />;
    case "buttons":
      return <AskButtonsInput value={value} onChange={onChange} />;
    case "assistant":
      return (
        <select value={text} onChange={(event) => onChange(event.target.value)} className={input}>
          <option value="" className="bg-[var(--surface-3)]">
            {choices.assistants.length ? "Your first switched-on assistant" : "No AI assistant yet — set one up under AI Assistant"}
          </option>
          {choices.assistants.map((assistant) => (
            <option key={assistant.id} value={assistant.id} className="bg-[var(--surface-3)]">
              {assistant.name}
            </option>
          ))}
        </select>
      );
    case "days":
      return <DaysInput value={value} onChange={onChange} />;
    case "toggle":
      return (
        <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} className="accent-[#22C55E]" />
      );
    default:
      return (
        <>
          <input value={text} onChange={(event) => onChange(event.target.value)} maxLength={field.maxLength} placeholder={field.placeholder} className={input} />
          {picker}
        </>
      );
  }
}

/** The "Send from" choice: one of the workspace's numbers, or the one they wrote to. */
function NumberInput({ value, onChange }: { value: unknown; onChange: (next: unknown) => void }) {
  const choices = useContext(ChoicesContext);
  return (
    <select value={String(value ?? "")} onChange={(event) => onChange(event.target.value)} className={input}>
      <option value="" className="bg-[var(--surface-3)]">
        The number they messaged (or your default)
      </option>
      {choices.numbers.map((number) => (
        <option key={number.id} value={number.id} className="bg-[var(--surface-3)]">
          {number.label}
        </option>
      ))}
    </select>
  );
}

function BranchesInput({ value, onChange }: { value: unknown; onChange: (next: unknown) => void }) {
  const branches = branchesOf({ branches: value });
  const total = branches.reduce((sum, branch) => sum + branch.percent, 0);
  const set = (next: typeof branches) => onChange(next);
  return (
    <div className="space-y-2">
      {branches.map((branch, index) => (
        <div key={branch.id} className="flex items-center gap-2">
          <input
            value={branch.label}
            onChange={(event) => set(branches.map((entry, at) => (at === index ? { ...entry, label: event.target.value } : entry)))}
            className={`${input} !w-24`}
            aria-label="Path name"
          />
          <input
            type="number"
            value={branch.percent}
            min={0}
            max={100}
            onChange={(event) => set(branches.map((entry, at) => (at === index ? { ...entry, percent: Number(event.target.value) } : entry)))}
            className={`${input} !w-20`}
            aria-label="Share in percent"
          />
          <span className="text-[12px] text-white/45">%</span>
          {branches.length > 2 && (
            <button type="button" onClick={() => set(branches.filter((_, at) => at !== index))} aria-label="Remove path" className="p-1.5 text-white/35 hover:text-[#F87171]">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between">
        {branches.length < 5 ? (
          <button
            type="button"
            onClick={() => {
              const letter = String.fromCharCode(65 + branches.length);
              set([...branches, { id: newNodeId(letter.toLowerCase()), label: letter, percent: 0 }]);
            }}
            className="btn-secondary text-[12px] !py-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add path
          </button>
        ) : (
          <span />
        )}
        <span className={`text-[12px] font-semibold ${Math.round(total) === 100 ? "text-accent-ink" : "text-[#F87171]"}`}>Total {total}%</span>
      </div>
    </div>
  );
}

/** Up to three reply buttons, each with its own path out of the question. */
function AskButtonsInput({ value, onChange }: { value: unknown; onChange: (next: unknown) => void }) {
  const buttons = (Array.isArray(value) ? value : []).map((entry) => entry as { id: string; title: string });
  return (
    <div className="space-y-2">
      {buttons.map((button, index) => (
        <div key={button.id} className="flex items-center gap-2">
          <input
            value={button.title}
            maxLength={20}
            placeholder={`Button ${index + 1}`}
            onChange={(event) =>
              onChange(buttons.map((entry, at) => (at === index ? { ...entry, title: event.target.value } : entry)))
            }
            className={input}
            aria-label={`Button ${index + 1}`}
          />
          <button
            type="button"
            onClick={() => onChange(buttons.filter((_, at) => at !== index))}
            aria-label="Remove button"
            className="p-1.5 text-white/35 hover:text-[#F87171]"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      {buttons.length < 3 && (
        <button
          type="button"
          onClick={() => onChange([...buttons, { id: newNodeId("btn"), title: "" }])}
          className="btn-secondary text-[12px] !py-1"
        >
          <Plus className="w-3.5 h-3.5" /> Add button
        </button>
      )}
    </div>
  );
}

const WEEK = [
  ["mon", "Mon"],
  ["tue", "Tue"],
  ["wed", "Wed"],
  ["thu", "Thu"],
  ["fri", "Fri"],
  ["sat", "Sat"],
  ["sun", "Sun"],
] as const;

function DaysInput({ value, onChange }: { value: unknown; onChange: (next: unknown) => void }) {
  const days = new Set(Array.isArray(value) ? value.map(String) : []);
  return (
    <div className="flex flex-wrap gap-1.5">
      {WEEK.map(([key, label]) => {
        const on = days.has(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => {
              const next = new Set(days);
              if (on) next.delete(key);
              else next.add(key);
              onChange(WEEK.map(([day]) => day).filter((day) => next.has(day)));
            }}
            className={`rounded-full px-3 py-1 text-[12px] font-semibold ${
              on ? "bg-[var(--accent)] text-[#0D110D]" : "bg-[color-mix(in_oklab,var(--color-white)_7%,transparent)] text-white/55"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function TriggerSettings({
  triggerType,
  values,
  onType,
  onChange,
  hookToken,
  onRenew,
  saved,
}: {
  triggerType: string;
  values: Record<string, unknown>;
  onType: (type: string) => void;
  onChange: (patch: Record<string, unknown>) => void;
  hookToken: string | null;
  onRenew: () => Promise<void>;
  saved: boolean;
}) {
  const trigger = triggerDef(triggerType);
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const address = hookToken ? `${origin}/api/flows/hook/${hookToken}` : null;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[10.5px] font-bold uppercase tracking-widest text-white/40 mb-1">When this happens</p>
        <select value={triggerType} onChange={(event) => onType(event.target.value)} className={input} aria-label="Trigger">
          {TRIGGER_GROUPS.map((group) => (
            <optgroup key={group} label={group}>
              {TRIGGERS.filter((entry) => entry.group === group).map((entry) => (
                <option key={entry.type} value={entry.type} className="bg-[var(--surface-3)]">
                  {entry.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {trigger && <p className="text-[12.5px] text-white/50 mt-1.5 leading-relaxed">{trigger.description}</p>}
      </div>

      {trigger?.fields.map((field) => (
        <Label key={field.name} field={field}>
          <FieldInput field={field} value={values[field.name]} onChange={(next) => onChange({ [field.name]: next })} values={[]} />
        </Label>
      ))}

      {triggerType === "inbound_webhook" && (
        <div className="rounded-2xl border border-[var(--card-border)] p-3.5 space-y-2">
          <p className="text-[12.5px] font-semibold">This flow&apos;s web address</p>
          {address && saved ? (
            <>
              <code className="block text-[11.5px] break-all rounded-lg bg-[color-mix(in_oklab,var(--color-white)_5%,transparent)] p-2">{address}</code>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(address).catch(() => undefined);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="btn-secondary text-[12px] !py-1.5"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? "Copied" : "Copy"}
                </button>
                <button type="button" onClick={() => void onRenew()} className="btn-secondary text-[12px] !py-1.5">
                  <RefreshCw className="w-3.5 h-3.5" /> New address
                </button>
              </div>
              <p className="text-[11.5px] text-white/45 leading-relaxed">
                Send a POST with JSON from your website, Shopify, Zapier or n8n. Include a{" "}
                <code>phone</code> field (and <code>name</code>, <code>email</code> if you have them); every
                other field can be used as {"{{trigger.field}}"}.
              </p>
            </>
          ) : (
            <p className="text-[12px] text-white/45">Save the flow to get its address.</p>
          )}
        </div>
      )}

      {triggerType === "api_event" && (
        <p className="text-[12px] text-white/45 leading-relaxed">
          Send this event name through the events API — set up under{" "}
          <Link href="/connections" className="text-accent-ink hover:underline">Connections</Link>.
        </p>
      )}

      {trigger && (
        <div>
          <p className="text-[12.5px] font-semibold text-white/70 mb-1">Values the steps can use</p>
          <ul className="space-y-1">
            {trigger.provides.map((value) => (
              <li key={value.name} className="flex items-baseline justify-between gap-2 text-[12px]">
                <span className="text-white/55">{value.label}</span>
                <code className="text-accent-ink text-[11.5px]">{`{{${value.name}}}`}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function StepSettings({
  node,
  graph,
  triggerType,
  onChange,
  onRemove,
}: {
  node: StepNode;
  graph: WorkflowGraph;
  triggerType: string;
  onChange: (patch: Record<string, unknown>) => void;
  onRemove: () => void;
}) {
  const def: StepDef | undefined = stepDef(node.data.kind);
  if (!def) return <p className="text-[13px] text-white/50">Unknown step.</p>;
  const values = valuesAvailable(triggerType, graph);
  const Icon = STEP_ICONS[def.kind];
  const v = node.data.values;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <Glyph icon={Icon} colour={STEP_COLOURS[def.group]} />
        <div className="min-w-0">
          <p className="text-[15px] font-bold leading-snug">{def.label}</p>
          <p className="text-[12.5px] text-white/50 leading-relaxed">{def.description}</p>
        </div>
      </div>

      {def.fields
        .filter((field) => !(def.kind === "update_contact" && field.name === "custom_key" && v.field !== "custom"))
        .filter((field) => !(def.kind === "condition" && field.name === "right" && ["is_set", "is_empty"].includes(String(v.operator))))
        .filter((field) => !(def.kind === "format_value" && field.name === "replace_with" && v.operation !== "replace"))
        .filter(
          (field) =>
            !(
              def.kind === "format_value" &&
              field.name === "argument" &&
              ["first_word", "capitalize", "upper", "lower", "trim", "digits", "round"].includes(String(v.operation ?? "first_word"))
            )
        )
        .map((field) => (
          <Label key={field.name} field={field}>
            <FieldInput field={field} value={v[field.name]} onChange={(next) => onChange({ [field.name]: next })} values={values} />
          </Label>
        ))}

      {def.kind === "wa_ask" && (
        <p className="text-[11.5px] text-white/45 leading-relaxed">
          While the flow waits, their next message goes to this flow — the chatbot stays quiet for it. Each button has
          its own path; anything else they type takes &ldquo;Typed something else&rdquo;.
        </p>
      )}
      {def.kind === "ai_reply" && (
        <p className="text-[11.5px] text-white/45 leading-relaxed">
          Uses one AI credit per reply on the platform&apos;s AI, or your own key if the assistant has one. Follow it with
          &ldquo;Send message&rdquo; and put {"{{"}
          {String(v.save_as || "ai.reply")}
          {"}}"} in it.
        </p>
      )}

      {def.outlets?.some((outlet) => outlet.id === "failed") && (
        <p className="text-[11.5px] text-white/45 leading-relaxed">
          If this step fails — the customer is outside WhatsApp&apos;s 24 hours, the app is down — the flow takes the
          red <span className="text-[#F87171] font-semibold">If it fails</span> line, or stops there if you haven&apos;t drawn one.
        </p>
      )}

      <button type="button" onClick={onRemove} className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-white/45 hover:text-[#F87171]">
        <Trash2 className="w-3.5 h-3.5" /> Delete this step
      </button>
    </div>
  );
}

function ChecksCard({ errors, warnings, active }: { errors: string[]; warnings: string[]; active: boolean }) {
  if (errors.length === 0 && warnings.length === 0) {
    return (
      <div className="glass-card p-4 flex items-center gap-2.5 text-[13px]">
        <CheckCircle2 className="w-4 h-4 text-accent-ink shrink-0" />
        <span className="text-white/65">{active ? "Live and ready." : "Ready to switch on."}</span>
      </div>
    );
  }
  return (
    <div className="glass-card p-4 space-y-2">
      {errors.length > 0 && (
        <div>
          <p className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#F87171] mb-1">
            <XCircle className="w-4 h-4" /> Fix before switching on
          </p>
          <ul className="text-[12.5px] text-white/60 space-y-1 list-disc list-inside leading-snug">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div>
          <p className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#FACC15] mb-1">
            <AlertTriangle className="w-4 h-4" /> Worth a look
          </p>
          <ul className="text-[12.5px] text-white/55 space-y-1 list-disc list-inside leading-snug">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// --- runs ---------------------------------------------------------------------------------

const STATUS_LOOK: Record<WorkflowRunStatus, { label: string; className: string }> = {
  running: { label: "Running", className: "bg-[#3B82F6]/15 text-[#3B82F6]" },
  waiting: { label: "Waiting", className: "bg-[#FACC15]/15 text-[#CA8A04]" },
  completed: { label: "Done", className: "bg-[var(--accent-soft)] text-accent-ink" },
  failed: { label: "Failed", className: "bg-[#F87171]/15 text-[#F87171]" },
  stopped: { label: "Stopped", className: "bg-[color-mix(in_oklab,var(--color-white)_8%,transparent)] text-white/50" },
};

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function RunsPanel({ runs, flowId, onRefresh }: { runs: RunView[]; flowId: string; onRefresh: () => void }) {
  const [open, setOpen] = useState<string | null>(runs[0]?.id ?? null);
  const [busy, startBusy] = useTransition();

  return (
    <div className="glass-card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-3">
        <div>
          <h2 className="text-[15px] font-bold">Recent runs</h2>
          <p className="text-[12.5px] text-white/45">Every time this flow started, and each step it took.</p>
        </div>
        <button type="button" onClick={onRefresh} className="btn-secondary text-[12.5px] !py-1.5">
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {runs.length === 0 ? (
        <p className="text-[13px] text-white/45 py-8 text-center">
          No runs yet. Switch the flow on — the next time its trigger happens, the run shows up here.
        </p>
      ) : (
        <ul className="divide-y divide-[var(--card-border)]">
          {runs.map((run) => {
            const look = STATUS_LOOK[run.status] ?? STATUS_LOOK.completed;
            const expanded = open === run.id;
            return (
              <li key={run.id} className="py-2.5">
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : run.id)}
                  className="w-full flex items-center gap-3 text-left"
                >
                  <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold shrink-0 ${look.className}`}>{look.label}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-semibold truncate">{run.who}</span>
                    <span className="block text-[11.5px] text-white/45">
                      {when(run.createdAt)} · {run.steps.length} step{run.steps.length === 1 ? "" : "s"}
                      {run.status === "waiting" && run.resumeAt ? ` · continues ${when(run.resumeAt)}` : ""}
                    </span>
                  </span>
                  <ChevronDown className={`w-4 h-4 text-white/40 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
                </button>

                {expanded && (
                  <div className="mt-2.5 ml-1 pl-3 border-l-2 border-[var(--card-border)] space-y-2">
                    {run.steps.map((step, index) => (
                      <div key={`${step.node}-${index}`} className="flex items-start gap-2">
                        {step.ok ? (
                          <CheckCircle2 className="w-4 h-4 text-accent-ink shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="text-[12.5px] font-semibold">{step.label}</p>
                          <p className="text-[12px] text-white/55 break-words">{step.note}</p>
                        </div>
                      </div>
                    ))}
                    {run.error && <p className="text-[12.5px] text-[#F87171]">{run.error}</p>}
                    {(run.status === "waiting" || run.status === "running") && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          startBusy(async () => {
                            await stopRun(run.id, flowId);
                            onRefresh();
                          })
                        }
                        className="btn-secondary text-[12px] !py-1.5"
                      >
                        <X className="w-3.5 h-3.5" /> Stop this run
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
