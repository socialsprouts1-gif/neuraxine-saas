import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listConnections, optionLabel } from "@/lib/connections";
import type { FlowEdge, FlowNode } from "@/types/flow";
import FlowBuilder from "./FlowBuilder";
import BuiltBanner from "./BuiltBanner";
import { ReplyAudienceButton } from "@/components/ReplyAudience";
import { otherBots, workspaceTags } from "@/lib/contact-tags";

export default async function FlowBuilderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  // Set when Build with AI has just landed here, carrying anything the
  // generator had to repair.
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const built = Array.isArray(query.built) ? query.built[0] : query.built;
  const { orgId } = await requireFeature("chatbot");
  const supabase = await createClient();

  const numbers = (await listConnections(supabase, orgId)).map((connection) => ({
    id: connection.id,
    label: optionLabel(connection),
    status: connection.status,
    // The account the number is on. A Send Form node can only open a form
    // built on the same one, so the picker needs this to filter itself.
    wabaId: connection.wabaId,
  }));

  // Only forms that exist at Meta — a Send Form node pointing at one that
  // was never uploaded fails at the customer, which is the worst place.
  const { data: forms } = await supabase
    .from("whatsapp_flows")
    .select("id, name, status, waba_id")
    .eq("org_id", orgId)
    .not("meta_flow_id", "is", null)
    .order("name");

  // Every assistant in the workspace, not only the active ones: a node
  // pointing at one that has been switched off should say so rather than
  // show an empty box.
  const { data: assistants } = await supabase
    .from("ai_assistants")
    .select("id, name, connection_id, is_active")
    .eq("org_id", orgId)
    .eq("is_active", true)
    .order("created_at");

  const { data: flow } = await supabase
    .from("chatbot_flows")
    .select("*")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!flow) notFound();

  // Flows created by the old single-reply form have a node with no position
  // and no edges. Give that node a position so it renders on the canvas
  // instead of stacking at the origin.
  const nodes: FlowNode[] = (Array.isArray(flow.nodes) ? flow.nodes : []).map(
    (node, index) => {
      const n = node as Partial<FlowNode> & { type?: string; body?: string; buttons?: string[] };
      return {
        id: n.id ?? `node_${index}`,
        kind: n.kind ?? "send_text",
        position: n.position ?? { x: 320 + index * 340, y: 160 },
        data:
          n.data ??
          // Legacy shape: body and buttons sat directly on the node.
          ({
            body: n.body ?? "",
            buttons: (n.buttons ?? []).map((title, i) => ({ id: `btn_${i}`, title })),
          } as Record<string, unknown>),
      };
    }
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 pt-4 flex-shrink-0 flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/chatbot"
          className="inline-flex items-center gap-1.5 text-xs text-white/45 hover:text-white/70"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All bots
        </Link>
        {/* Who it answers — friends and family on the business number
            should not get the bot, nor cost a Meta charge. */}
        <ReplyAudienceButton
          kind="chatbot"
          id={flow.id}
          saved={flow.reply_audience}
          tags={await workspaceTags(supabase, orgId)}
          others={await otherBots(supabase, orgId, { kind: "chatbot", id: flow.id })}
        />
      </div>

      {built && (
        <BuiltBanner warnings={built === "1" ? [] : built.split("\n").filter(Boolean)} />
      )}
      <div className="flex-1 min-h-0">
        <FlowBuilder
          flowId={flow.id}
          initialName={flow.name}
          initialActive={flow.is_active}
          initialNodes={nodes}
          initialEdges={(Array.isArray(flow.edges) ? flow.edges : []) as FlowEdge[]}
          numbers={numbers}
          forms={(forms ?? []).map((form) => ({
            id: form.id,
            name: form.name,
            status: form.status,
            wabaId: form.waba_id,
          }))}
          assistants={(assistants ?? []).map((assistant) => ({
            id: assistant.id,
            name: assistant.name,
            connectionId: assistant.connection_id,
          }))}
        />
      </div>
    </div>
  );
}
