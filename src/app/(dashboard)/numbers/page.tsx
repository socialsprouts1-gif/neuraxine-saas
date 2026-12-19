import Link from "next/link";
import { CheckCircle2, MessageSquare, ShieldCheck, Smartphone } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { listConnections, hasNumberColumns } from "@/lib/connections";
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
  const migrated = await hasNumberColumns(supabase);

  // How busy each number is, so the list says something beyond "connected".
  const { data: conversations } = await supabase
    .from("conversations")
    .select("connection_id")
    .eq("org_id", orgId)
    .limit(5000);

  const threadsByConnection = new Map<string, number>();
  for (const row of conversations ?? []) {
    if (!row.connection_id) continue;
    threadsByConnection.set(row.connection_id, (threadsByConnection.get(row.connection_id) ?? 0) + 1);
  }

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
                  </div>

                  <div className="text-sm text-white/55 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <NumberLabel id={connection.id} label={connection.label} />
                    {connection.verifiedName && (
                      <span className="text-white/40">
                        shown to customers as &ldquo;{connection.verifiedName}&rdquo;
                      </span>
                    )}
                  </div>

                  <div className="text-[12px] text-white/30 mt-2 font-mono">
                    WABA {connection.wabaId} · Number ID {connection.phoneNumberId}
                  </div>

                  <div className="text-[12px] text-white/35 mt-1">
                    {threadsByConnection.get(connection.id) ?? 0} conversation
                    {(threadsByConnection.get(connection.id) ?? 0) === 1 ? "" : "s"}
                    {connection.lastErrorAt && (
                      <> · last problem {formatDateTime(connection.lastErrorAt)}</>
                    )}
                  </div>

                  {connection.lastError && (
                    <p className="text-xs text-[#F87171] mt-2 max-w-xl">{connection.lastError}</p>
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
