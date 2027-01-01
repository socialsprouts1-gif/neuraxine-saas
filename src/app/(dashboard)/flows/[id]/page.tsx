import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listActiveConnections, optionLabel } from "@/lib/connections";
import { resolveTemplateShape } from "@/lib/template-unpack";
import { listMedia } from "@/lib/instagram-api";
import { decryptToken } from "@/lib/crypto";
import { readGraph } from "@/lib/workflows/engine";
import type { StepLog } from "@/lib/workflows/rows";
import FlowStudio, { type RunView } from "./FlowStudio";

export const dynamic = "force-dynamic";

export default async function FlowPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { orgId } = await requireFeature("automations");
  const supabase = await createClient();

  const { data: flow } = await supabase
    .from("workflows")
    .select("*")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!flow) notFound();

  const [templates, forms, sequences, numbers, runs, instagram, assistants] = await Promise.all([
    supabase
      .from("message_templates")
      .select("id, name, language, status, body_text, header_text, components_json")
      .eq("org_id", orgId)
      .order("name"),
    supabase.from("whatsapp_flows").select("id, name, status, meta_flow_id").eq("org_id", orgId).order("name"),
    supabase.from("drip_campaigns").select("id, name, status").eq("org_id", orgId).neq("status", "archived").order("name"),
    listActiveConnections(supabase, orgId),
    supabase
      .from("workflow_runs")
      .select("id, status, created_at, finished_at, resume_at, steps, error, contact_id, variables")
      .eq("workflow_id", id)
      .order("created_at", { ascending: false })
      .limit(40),
    supabase
      .from("instagram_connections")
      .select("id, ig_user_id, access_token_encrypted")
      .eq("org_id", orgId)
      .eq("status", "active")
      .order("is_default", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("ai_assistants").select("id, name").eq("org_id", orgId).eq("is_active", true).order("created_at"),
  ]);

  // Recent posts, so a comment flow is pointed at a post by sight rather
  // than by a seventeen-digit id. Best effort: no posts is still a
  // working builder, with "every post" as the choice.
  let posts: Array<{ id: string; caption: string; thumbnail: string | null }> = [];
  if (flow.trigger_type === "ig_comment" && instagram.data) {
    try {
      const listed = await listMedia({
        igUserId: instagram.data.ig_user_id,
        token: decryptToken(instagram.data.access_token_encrypted),
        limit: 24,
      });
      if (listed.ok) {
        posts = listed.media.map((item) => ({
          id: item.id,
          caption: (item.caption ?? "").replace(/\s+/g, " ").slice(0, 60) || "Untitled post",
          thumbnail: item.thumbnailUrl,
        }));
      }
    } catch {
      posts = [];
    }
  }

  const contactIds = [...new Set((runs.data ?? []).map((run) => run.contact_id).filter(Boolean))] as string[];
  const { data: contacts } = contactIds.length
    ? await supabase.from("contacts").select("id, name, wa_id, ig_username").in("id", contactIds)
    : { data: [] };
  const who = new Map(
    (contacts ?? []).map((contact) => [
      contact.id,
      contact.name ||
        (contact.ig_username ? `@${contact.ig_username}` : null) ||
        (contact.wa_id && !contact.wa_id.startsWith("ig:") ? `+${contact.wa_id}` : "Instagram user"),
    ])
  );

  const runViews: RunView[] = (runs.data ?? []).map((run) => ({
    id: run.id,
    status: run.status,
    createdAt: run.created_at,
    finishedAt: run.finished_at,
    resumeAt: run.resume_at,
    error: run.error,
    who: (run.contact_id && who.get(run.contact_id)) || (run.variables as Record<string, string>)?.["contact.name"] || "Unknown contact",
    steps: (Array.isArray(run.steps) ? run.steps : []) as StepLog[],
  }));

  return (
    <FlowStudio
      flow={{
        id: flow.id,
        name: flow.name,
        triggerType: flow.trigger_type,
        triggerConfig: (flow.trigger_config ?? {}) as Record<string, unknown>,
        graph: readGraph(flow.graph),
        isActive: flow.is_active,
        hookToken: flow.hook_token,
      }}
      templates={(templates.data ?? [])
        .filter((template) => !["REJECTED", "DISABLED", "DELETED"].includes(String(template.status).toUpperCase()))
        .map((template) => ({
          id: template.id,
          name: template.name,
          language: template.language,
          status: template.status,
          body: resolveTemplateShape(template).bodyText ?? "",
        }))}
      forms={(forms.data ?? []).map((form) => ({
        id: form.id,
        name: form.name,
        ready: Boolean(form.meta_flow_id),
      }))}
      sequences={(sequences.data ?? []).map((sequence) => ({ id: sequence.id, name: sequence.name }))}
      numbers={numbers.map((connection) => ({ id: connection.id, label: optionLabel(connection) }))}
      posts={posts}
      assistants={(assistants.data ?? []).map((assistant) => ({ id: assistant.id, name: assistant.name }))}
      runs={runViews}
    />
  );
}
