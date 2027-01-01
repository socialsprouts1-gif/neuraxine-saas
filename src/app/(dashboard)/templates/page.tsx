import Link from "next/link";
import { CheckCircle2, Clock, FileText, Send, XCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listActiveConnections, optionLabel } from "@/lib/connections";
import {
  Badge,
  Card,
  EmptyState,
  LoadFailed,
  PageHeader,
  StatCard,
  statusTone,
} from "@/components/ui/primitives";
// Named or positional — a template made in WhatsApp Manager usually uses
// {{customer_name}}, and counting only digits showed it as having none.
import { variableCount } from "@/lib/template-variables";
import { resolveTemplateShape } from "@/lib/template-unpack";
import { TemplateToolbar, DeleteTemplateButton, EditTemplateButton } from "./TemplateToolbar";
import { templateManagerUrl } from "@/lib/meta-links";
import { wabaOwners } from "@/lib/waba-owner";

export default async function TemplatesPage() {
  const { orgId } = await requireFeature("campaigns");
  const supabase = await createClient();

  const [{ data: templates, error }, connections] = await Promise.all([
    supabase
      .from("message_templates")
      .select("*")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false }),
    listActiveConnections(supabase, orgId),
  ]);

  const all = templates ?? [];

  // The WABA id travels with the option: a template lands on an account, and
  // when Meta refuses one at account level the id is the first thing worth
  // checking against Meta's own dashboard.
  // Templates from every account land in one list, so each row has to say
  // which account it is on — two accounts can each hold a "marketing_".
  const accountLabels = new Map<string, string>();
  for (const connection of connections) {
    if (!accountLabels.has(connection.wabaId)) {
      accountLabels.set(connection.wabaId, optionLabel(connection));
    }
  }

  // Each account's page in WhatsApp Manager, inside the portfolio that
  // owns it — someone in two portfolios otherwise lands in the wrong one
  // and sees no templates at all. The default number's account first.
  const owners = await wabaOwners(supabase, orgId, connections);
  const managerUrl = (wabaId: string | null | undefined) =>
    templateManagerUrl(wabaId, wabaId ? owners.get(wabaId)?.owner?.id : null);
  const accounts = [...connections]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    .filter((connection, index, all) => all.findIndex((other) => other.wabaId === connection.wabaId) === index)
    .map((connection) => ({
      wabaId: connection.wabaId,
      label: accountLabels.get(connection.wabaId) ?? connection.wabaId,
      url: managerUrl(connection.wabaId),
    }));

  // Every active number, so the builder can say which account a template
  // lands on, and the text already on each account, so a copy is caught
  // before Meta refuses it.
  const numbers = connections.map((connection) => ({
    id: connection.id,
    label: optionLabel(connection),
    wabaId: connection.wabaId,
    isDefault: connection.isDefault,
  }));
  const existing = all
    .filter((template) => template.body_text?.trim())
    .map((template) => ({
      wabaId: template.waba_id,
      language: template.language,
      body: template.body_text,
    }));

  const approvedCount = all.filter((template) => template.status === "approved").length;
  const rejectedCount = all.filter((template) => template.status === "rejected").length;

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="WhatsApp templates"
        subtitle="Pre-approved messages you can send outside the 24-hour window."
        action={<TemplateToolbar accounts={accounts} numbers={numbers} existing={existing} />}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Templates" value={all.length} icon={FileText} />
        <StatCard
          label="Approved"
          value={`${approvedCount}/${all.length}`}
          icon={CheckCircle2}
          tone="accent"
          hint="Only these can be sent"
        />
        <StatCard
          label="In review"
          value={all.filter((t) => t.status === "pending").length}
          icon={Clock}
        />
        <StatCard
          label="Rejected"
          value={rejectedCount}
          icon={XCircle}
          tone={rejectedCount > 0 ? "alert" : "plain"}
        />
      </div>

      {/* Without a connected number there is no WhatsApp account to submit
          to, so say that rather than letting the builder fail at the end. */}
      {connections.length === 0 && (
        <Card className="mb-6 border-[#FACC15]/25">
          <h2 className="font-semibold mb-1">Connect a WhatsApp number first</h2>
          <p className="text-sm text-white/50 leading-relaxed">
            Templates live on your WhatsApp Business account. Connect a number under
            Integrations, then create templates in Meta&apos;s WhatsApp Manager and sync them here.
          </p>
        </Card>
      )}

      {error ? (
        <LoadFailed error={error.message} />
      ) : all.length > 0 ? (
        /* Cards rather than a table.
           A template is a message, and the question asked of this screen
           is "what does it say" — which a 2-line clamp in a Preview
           column answers badly. Shown as the bubble it will arrive as,
           the answer is the card. */
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {all.map((template) => {
            // Meta's own copy first. A template written in WhatsApp
            // Manager syncs with components_json full and body_text
            // empty, so reading the column showed the row as blank.
            const shape = resolveTemplateShape(template);
            const body = shape.bodyText;
            const cards = shape.cards;
            const variables = variableCount(body);
            const account = accountLabels.get(template.waba_id ?? "");
            const approved = template.status === "approved";

            return (
              <div key={template.id} className="glass-card p-5 flex flex-col">
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="min-w-0">
                    <EditTemplateButton
                      name={template.name}
                      url={managerUrl(template.waba_id)}
                      variant="title"
                    />
                    <p className="text-[12px] text-white/40 mt-1 truncate">
                      {account ?? template.waba_id ?? "Account unknown"}
                    </p>
                  </div>
                  <Badge tone={statusTone(template.status)}>{template.status}</Badge>
                </div>

                {/* The message as it arrives: one bubble, tail on the
                    left, the width a phone gives it. Nothing else on this
                    screen tells somebody what they are about to send to
                    two thousand people. */}
                <div
                  className={`rounded-[1.1rem] rounded-tl-md px-4 py-3 text-[13px] leading-relaxed whitespace-pre-wrap break-words ${
                    body
                      ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                      : "bg-white/4 text-white/30 italic"
                  }`}
                >
                  {body || "Created in WhatsApp Manager — open it to see the text."}
                </div>

                {/* The cards, as a strip under the bubble. A catalog
                    shown as its message alone looks like a one-line
                    template, which is the one thing it is not. */}
                {cards.length > 0 && (
                  <div className="flex gap-1.5 mt-2 overflow-hidden">
                    {cards.slice(0, 4).map((card, index) => (
                      <div
                        key={index}
                        className="w-16 h-16 rounded-lg bg-white/6 overflow-hidden flex-shrink-0"
                      >
                        {/* Plain img: these links point at any host, and
                            next/image needs each one in next.config. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={card.imageUrl}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ))}
                    {cards.length > 4 && (
                      <div className="w-16 h-16 rounded-lg bg-white/6 grid place-items-center text-[12px] font-semibold text-white/45 flex-shrink-0">
                        +{cards.length - 4}
                      </div>
                    )}
                  </div>
                )}

                <div className="mb-4" />

                <div className="flex flex-wrap items-center gap-1.5 mb-4">
                  {cards.length > 0 && (
                    <Badge tone="green">
                      Catalog · {cards.length} card{cards.length === 1 ? "" : "s"}
                    </Badge>
                  )}
                  <Badge tone="purple">{template.category}</Badge>
                  <Badge>{template.language}</Badge>
                  {variables > 0 && (
                    <Badge>
                      {variables} variable{variables === 1 ? "" : "s"}
                    </Badge>
                  )}
                </div>

                {template.rejected_reason && (
                  <p className="text-[12px] text-[#F87171] leading-relaxed mb-4">
                    {template.rejected_reason}
                  </p>
                )}

                {/* Pushed to the bottom so every card in a row lines its
                    buttons up, whatever length the message is. */}
                <div className="flex items-center gap-2 mt-auto">
                  {approved ? (
                    <Link
                      href={`/campaigns?template=${encodeURIComponent(template.id)}`}
                      className="btn-primary !bg-[#0D110D] !text-[#FFFFFF] flex-1 justify-center text-[13px] font-semibold"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Use in campaign
                    </Link>
                  ) : (
                    <span className="flex-1 text-[12px] text-white/35 leading-relaxed">
                      {template.status === "pending"
                        ? "Waiting on Meta. Press Sync to check."
                        : "Only approved templates can be sent."}
                    </span>
                  )}
                  <EditTemplateButton
                    name={template.name}
                    url={managerUrl(template.waba_id)}
                    variant="icon"
                  />
                  <DeleteTemplateButton id={template.id} name={template.name} />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title="No templates yet"
          description="Press Create template to make one in Meta's WhatsApp Manager, then Sync with Meta to bring it here. Approval usually takes a few minutes; marketing templates can take a day."
        />
      )}

      <p className="text-xs text-white/35 mt-4 max-w-2xl leading-relaxed">
        Templates are made and edited in Meta&apos;s WhatsApp Manager — click a name to open it
        there. Meta does not tell us when it approves one, so press Sync with Meta to bring in new
        templates and their current status.
      </p>
    </div>
  );
}
