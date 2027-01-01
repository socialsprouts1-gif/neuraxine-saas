import Link from "next/link";
import { Building2, CheckCircle2, ExternalLink, MessageSquare, ShieldCheck, Smartphone } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { listConnections, hasNumberColumns } from "@/lib/connections";
import { marketingStatuses, wabaOwners } from "@/lib/waba-owner";
import { portfolioUrl, type WabaOwner } from "@/lib/meta-links";
import {
  Badge,
  Card,
  EmptyState,
  PageHeader,
  SetupNeeded,
  StatCard,
  type Tone,
} from "@/components/ui/primitives";
import { formatDateTime } from "@/types/admin";
import { readStoredFacts, type HealthFacts } from "@/lib/account-health";
import AccountHealthPanel from "./AccountHealthPanel";
import ConversationStarters from "./ConversationStarters";
import {
  RefreshAllButton,
  MakeDefaultButton,
  CheckNumberButton,
  NumberLabel,
  RegisterNumberButton,
  AccountCheckButton,
} from "./NumberControls";

export default async function NumbersPage() {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const connections = await listConnections(supabase, orgId);
  const [migrated, owners, marketing] = await Promise.all([
    hasNumberColumns(supabase),
    // Which business portfolio each number's account belongs to, asked
    // of Meta now: a number can sit in a portfolio its owner has
    // forgotten, and Business Suite only shows the one you are in.
    wabaOwners(supabase, orgId, connections),
    // Whether each account takes Meta's Marketing Messages route, which
    // delivers offers better. Asked live, like the portfolio: it changes
    // the moment somebody accepts Meta's terms.
    marketingStatuses(supabase, orgId, connections),
  ]);

  // Each number's last account health snapshot, from the daily check or
  // the last Check now. Asked on its own so the page still loads before
  // SQL part 54 adds the column.
  const { data: healthRows } = await supabase
    .from("waba_connections")
    .select("id, health")
    .eq("org_id", orgId);
  const healthById = new Map<string, HealthFacts | null>(
    (healthRows ?? []).map((row) => [row.id, readStoredFacts(row.health)])
  );

  // How busy each number is, so the list says something beyond "connected".
  const { data: conversations } = await supabase
    .from("conversations")
    .select("connection_id, last_inbound_at")
    .eq("org_id", orgId)
    .limit(5000);

  const threadsByConnection = new Map<string, number>();
  // When a customer last wrote in on each number. The one fact that shows,
  // without asking Meta anything, whether customers' messages still arrive:
  // a number that sends fine but stopped receiving weeks ago looks healthy
  // in every other line on this card.
  const lastInboundByConnection = new Map<string, string>();
  for (const row of conversations ?? []) {
    if (!row.connection_id) continue;
    threadsByConnection.set(row.connection_id, (threadsByConnection.get(row.connection_id) ?? 0) + 1);
    const seen = lastInboundByConnection.get(row.connection_id);
    if (row.last_inbound_at && (!seen || row.last_inbound_at > seen)) {
      lastInboundByConnection.set(row.connection_id, row.last_inbound_at);
    }
  }

  // Two different portfolios with the same name — Meta's sign-up creates
  // a fresh one easily — is how a number "goes missing": the owner looks
  // in the "Neura studio" they know and it is in the other one. Only the
  // portfolio ID tells them apart, so say so where it happens.
  const idsByName = new Map<string, Set<string>>();
  for (const owner of owners.values()) {
    if (!owner?.owner?.name) continue;
    const key = owner.owner.name.toLowerCase();
    idsByName.set(key, (idsByName.get(key) ?? new Set()).add(owner.owner.id));
  }
  const sharesName = (owner: WabaOwner | null) =>
    Boolean(owner?.owner?.name && (idsByName.get(owner.owner.name.toLowerCase())?.size ?? 0) > 1);

  const active = connections.filter((connection) => connection.status === "active");

  const needsAttention = connections.filter((connection) => connection.lastError).length;

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="WhatsApp numbers"
        subtitle="Every number in this workspace, and which one is used by default."
        action={<RefreshAllButton />}
      />

      {/* Ordered by what somebody opening this screen is asking.
          Conversations leads because it is the number that says whether
          any of this is working; "needs attention" is the one that has to
          be noticed, so it is ink when there is something in it and plain
          when there is not — a red-adjacent card showing zero trains
          people to ignore it. */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Conversations across all numbers"
          value={conversations?.length ?? 0}
          icon={MessageSquare}
          tone="accent"
        />
        <StatCard label="Numbers connected" value={connections.length} icon={Smartphone} />
        <StatCard
          label="Active and sending"
          value={`${active.length}/${connections.length}`}
          icon={CheckCircle2}
          tone="ink"
        />
        <StatCard
          label="Need attention"
          value={needsAttention}
          icon={ShieldCheck}
          hint={needsAttention === 0 ? "All healthy" : "Open Diagnose on the card below"}
        />
      </div>

      {/* Without the migration the page still lists numbers, but naming,
          defaults and quality ratings have nowhere to be stored — so say
          that plainly rather than letting the controls fail silently. */}
      {!migrated && (
        <div className="mb-6">
          <SetupNeeded
            what="Naming and pinning numbers"
            migration="supabase/setup.sql"
            detail="Needs the 20260905090000_multi_number migration. Until it runs, this screen is read-only and the number pickers stay hidden. setup.sql is safe to re-run and ends by reloading the schema cache."
          />
        </div>
      )}

      {connections.length === 0 ? (
        <EmptyState
          title="No numbers connected"
          description="Connect a WhatsApp number and it will appear here, ready to use across the inbox, chatbots and campaigns."
          action={
            <Link href="/integrations" className="btn-primary text-sm">
              Connect a number
            </Link>
          }
        />
      ) : (
        <div className="space-y-3">
          {connections.map((connection) => (
            <Card key={connection.id}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5 mb-1">
                    <span className="text-lg font-semibold tabular-nums">
                      {connection.displayPhoneNumber ?? (
                        <span className="text-white/40 text-base">
                          Number not read from Meta yet
                        </span>
                      )}
                    </span>
                    <Badge tone={statusTone(connection.status)}>{connection.status}</Badge>
                    {connection.qualityRating && (
                      <Badge tone={qualityTone(connection.qualityRating)}>
                        quality {connection.qualityRating.toLowerCase()}
                      </Badge>
                    )}
                    {marketing.get(connection.wabaId)?.on === true && (
                      <Badge tone="green">better offer delivery on</Badge>
                    )}
                  </div>

                  <div className="text-sm text-white/55 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <NumberLabel id={connection.id} label={connection.label} />
                    {connection.verifiedName && (
                      <span className="text-white/40">
                        shown to customers as &ldquo;{connection.verifiedName}&rdquo;
                      </span>
                    )}
                  </div>

                  <PortfolioLine
                    owner={owners.get(connection.wabaId) ?? null}
                    wabaId={connection.wabaId}
                    sharedName={sharesName(owners.get(connection.wabaId) ?? null)}
                  />

                  <div className="text-[12px] text-white/30 mt-2 font-mono">
                    WABA {connection.wabaId} · Number ID {connection.phoneNumberId}
                  </div>

                  <div className="text-[12px] text-white/35 mt-1">
                    {threadsByConnection.get(connection.id) ?? 0} conversation
                    {(threadsByConnection.get(connection.id) ?? 0) === 1 ? "" : "s"}
                    {" · "}
                    {lastInboundByConnection.get(connection.id)
                      ? `last customer message ${formatDateTime(lastInboundByConnection.get(connection.id)!)}`
                      : "no customer messages received yet"}
                    {connection.lastErrorAt && (
                      <> · last problem {formatDateTime(connection.lastErrorAt)}</>
                    )}
                  </div>

                  {connection.lastError && (
                    <p className="text-xs text-[#F87171] mt-2 max-w-xl">{connection.lastError}</p>
                  )}

                  {marketing.get(connection.wabaId)?.on === false && (
                    <p className="text-xs text-white/55 mt-2 max-w-xl leading-relaxed">
                      <span className="text-white/80 font-medium">Better offer delivery is off.</span>{" "}
                      Meta delivers offer messages better, and counts link clicks, once the
                      business accepts its Marketing Messages terms. An admin of the business
                      portfolio can accept them in WhatsApp Manager, under Overview. Offers still
                      send today either way.{" "}
                      <a
                        href="https://business.facebook.com/wa/manage/home/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent-ink hover:underline"
                      >
                        Open WhatsApp Manager
                      </a>
                    </p>
                  )}

                  {/* Asks about the account, not the number. Every gate
                      that stops a campaign or a Flow publish lives up
                      there, and Business Suite shows one account at a time
                      — so a portfolio with three accounts of the same name
                      is how somebody reads a verified one while the app
                      sends from another. */}
                  <div className="mt-3">
                    <AccountCheckButton id={connection.id} />
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {/* Only when Meta has actually told us it cannot send —
                      offering it on a healthy number invites people to burn
                      one of ten registration attempts per 72 hours. */}
                  {connection.lastError && <RegisterNumberButton id={connection.id} />}
                  <MakeDefaultButton id={connection.id} isDefault={connection.isDefault} />
                  <CheckNumberButton id={connection.id} />
                </div>
              </div>

              <AccountHealthPanel
                id={connection.id}
                facts={healthById.get(connection.id) ?? null}
              />

              {connection.status === "active" && <ConversationStarters id={connection.id} />}
            </Card>
          ))}
        </div>
      )}

      <Card className="mt-6">
        <h2 className="font-semibold mb-1">How the default is used</h2>
        <p className="text-sm text-white/50 leading-relaxed">
          A reply in the inbox always goes out on the number the customer messaged, whatever the
          default is — so nobody ever sees an answer arrive from a number they have never written
          to. The default covers everything else: a campaign or a chatbot that doesn&apos;t name a
          number of its own, and a new template or form, which is created on the default
          number&apos;s WhatsApp Business Account.
        </p>
        <Link href="/integrations" className="btn-secondary text-sm mt-4">
          Connect another number
        </Link>
      </Card>
    </div>
  );
}

/**
 * The business portfolio the number lives in, with a link straight to it.
 * The answer to "where is this number connected?" — which Business Suite
 * cannot give, because it only shows the portfolio you are already in.
 */
function PortfolioLine({
  owner,
  wabaId,
  sharedName,
}: {
  owner: WabaOwner | null;
  wabaId: string;
  /** Another number here is in a different portfolio with the same name. */
  sharedName: boolean;
}) {
  if (!owner?.owner) {
    return (
      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-[12.5px] text-white/45 max-w-xl">
        <span className="inline-flex items-center gap-1.5 font-semibold text-white/60">
          <Building2 className="w-3.5 h-3.5" />
          Business portfolio: not shown by Meta
        </span>
        <p className="mt-1 leading-relaxed">
          Meta would not say which portfolio owns this number&apos;s account — usually because
          this connection can no longer open it. Press Diagnose account below.
        </p>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-xl border border-accent/20 bg-accent/[0.05] px-3.5 py-2.5 max-w-xl">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold">
          <Building2 className="w-3.5 h-3.5 text-accent-ink" />
          Business portfolio: {owner.owner.name ?? "Unnamed portfolio"}
        </span>
        <a
          href={portfolioUrl(owner.owner.id, wabaId)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent-ink hover:underline"
        >
          Open in Meta
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>
      <p className="text-[12px] text-white/45 mt-1 leading-relaxed">
        Portfolio ID <span className="font-semibold text-white/70 tabular-nums">{owner.owner.id}</span>
        {" · "}WhatsApp account ID <span className="tabular-nums">{wabaId}</span>
        {owner.wabaName ? <> (&ldquo;{owner.wabaName}&rdquo;)</> : null}
        {owner.onBehalfOf ? (
          <> · run on behalf of {owner.onBehalfOf.name ?? owner.onBehalfOf.id}</>
        ) : null}
      </p>
      {sharedName && (
        <p className="text-[12px] text-[#FACC15] mt-1.5 leading-relaxed">
          Another number here is in a different portfolio with this same name. In Meta, check the
          portfolio ID in the page address (business_id=…) matches the one above — if not, switch
          portfolio from the name at the top left.
        </p>
      )}
      <p className="text-[12px] text-white/35 mt-1.5 leading-relaxed">
        Not in Meta&apos;s list? Search the WhatsApp account ID there, and check the portfolio ID in
        the address matches.
      </p>
    </div>
  );
}

function statusTone(status: string): Tone {
  if (status === "active") return "green";
  if (status === "pending") return "amber";
  return "red";
}

function qualityTone(rating: string): Tone {
  const value = rating.toUpperCase();
  if (value === "GREEN" || value === "HIGH") return "green";
  if (value === "YELLOW" || value === "MEDIUM") return "amber";
  if (value === "RED" || value === "LOW") return "red";
  return "grey";
}
