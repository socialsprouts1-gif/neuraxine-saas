import { AlertTriangle, Check, Clock, X } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireOrg } from "@/lib/org";
import { listConnections } from "@/lib/connections";
import { optionLabel } from "@/lib/number-identity";
import { scheduleMessage, cancelScheduledMessage } from "../portal-actions";
import ActionForm from "@/components/ui/ActionForm";
import ScheduleForm from "./ScheduleForm";
import {
  Badge,
  Card,
  EmptyState,
  LoadFailed,
  PageHeader,
  StatCard,
} from "@/components/ui/primitives";
import { describeWhen, dueForSend } from "@/lib/scheduled-message";
import DueRunner from "./DueRunner";

/**
 * Messages written now and delivered later.
 *
 * Its own section rather than a corner of the inbox, because the thing
 * being managed is a queue: what is waiting, what went, what failed and
 * why. An inbox is organised by conversation, which is the wrong axis for
 * "what have I committed to sending on Thursday".
 */
export default async function ScheduledPage() {
  const { orgId } = await requireOrg();
  const supabase = await createClient();

  const [{ data: rows, error }, { data: contacts }, connections] = await Promise.all([
    supabase
      .from("scheduled_messages")
      .select("*")
      .eq("org_id", orgId)
      .order("send_at", { ascending: false })
      .limit(100),
    supabase.from("contacts").select("id, name, wa_id").eq("org_id", orgId).order("name").limit(300),
    listConnections(supabase, orgId),
  ]);

  // Only templates Meta has actually approved. A pending or rejected one
  // offered here would be chosen, scheduled, and refused days later at
  // the moment it mattered.
  const { data: templates } = await supabase
    .from("message_templates")
    .select("name, language, body_text")
    .eq("org_id", orgId)
    .eq("status", "approved")
    .order("name");

  const all = rows ?? [];

  // Contact names fetched separately rather than embedded: an embed
  // depends on PostgREST spotting the foreign key, and a queue that fails
  // to load because of a relationship hint is a queue nobody can manage.
  const namedIds = [...new Set(all.map((row) => row.contact_id).filter(Boolean))] as string[];
  const nameById = new Map(
    ((contacts ?? []) as Array<{ id: string; name: string | null }>)
      .filter((contact) => namedIds.includes(contact.id))
      .map((contact) => [contact.id, contact.name])
  );
  const pending = all.filter((row) => row.status === "pending");
  const active = connections.filter((connection) => connection.status === "active");

  // Server Component: the clock is read once per request and is stable for
  // this render, unlike in a client component that can re-render at will.
  const now = new Date();

  // Anything already past its time. The runner below only polls when this
  // is non-zero, so an empty queue costs nothing.
  const dueNow = dueForSend(all, now).length;

  const failedCount = all.filter((row) => row.status === "failed").length;

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Scheduled messages"
        subtitle="Write it now, have it arrive when it should."
      />

      {/* Said plainly, because the alternative is somebody watching a
          message sit at "pending" past its time and concluding the feature
          is broken. It is not — it is waiting for something to run. */}
      <Card className="mb-6">
        <h2 className="font-semibold mb-1">How these get sent</h2>
        <p className="text-sm text-white/50 leading-relaxed mb-4">
          Messages go out when the scheduler runs. It runs by itself every minute while you
          have Neura Chat open in a browser tab — any page, not just this one — and once a day
          from the server as a backstop. So keeping a tab open is the surest way to have
          something land on the minute. The button below sends anything already due, right now.
        </p>
        <DueRunner dueNow={dueNow} />
      </Card>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard
          label="Waiting to send"
          value={pending.length}
          hint={dueNow > 0 ? `${dueNow} due now` : undefined}
          icon={Clock}
        />
        <StatCard
          label="Sent"
          value={all.filter((r) => r.status === "sent").length}
          icon={Check}
          tone="accent"
        />
        <StatCard
          label="Failed"
          value={failedCount}
          icon={AlertTriangle}
          tone={failedCount > 0 ? "alert" : "plain"}
          hint={failedCount > 0 ? "Open one to see why" : undefined}
        />
        <StatCard
          label="Cancelled"
          value={all.filter((r) => r.status === "cancelled").length}
          icon={X}
        />
      </div>

      <div className="grid lg:grid-cols-[1fr_380px] gap-6 items-start">
        <div className="order-2 lg:order-1">
          {error ? (
            <LoadFailed error={error.message} />
          ) : all.length > 0 ? (
            /* One card per message, in a single column.
               The old table put the message body in a third column
               clamped to three lines, next to a recipient column and a
               time column — so the one thing worth reading was the
               narrowest thing on screen. */
            <div className="space-y-3">
              {all.map((row) => {
                const name = row.contact_id ? nameById.get(row.contact_id) : null;
                const waiting = row.status === "pending";

                return (
                  <div
                    key={row.id}
                    className={`rounded-[1.5rem] border p-4 ${
                      waiting
                        ? "border-[color-mix(in_oklab,var(--accent)_38%,transparent)] bg-[color-mix(in_oklab,var(--accent)_6%,var(--card-bg))]"
                        : "glass-card"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[15px] font-bold tabular-nums">
                          {new Date(row.send_at).toLocaleString("en-IN", {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                        {waiting && (
                          <div className="text-[12px] text-white/45 mt-0.5">
                            {describeWhen(row.send_at, now)}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Badge
                          tone={
                            row.status === "sent"
                              ? "green"
                              : row.status === "failed"
                                ? "red"
                                : row.status === "cancelled"
                                  ? "grey"
                                  : "amber"
                          }
                        >
                          {row.status}
                        </Badge>
                        {waiting && (
                          <ActionForm
                            action={cancelScheduledMessage}
                            submitLabel="Cancel"
                            compact
                          >
                            <input type="hidden" name="id" value={row.id} />
                          </ActionForm>
                        )}
                      </div>
                    </div>

                    <p className="text-[12.5px] mt-2.5">
                      <span className="text-white/40">To </span>
                      <span className="text-white/75">{name ?? "—"}</span>
                      <span className="text-white/35 tabular-nums"> · {row.wa_id}</span>
                    </p>

                    {/* The message as it will arrive. */}
                    <div className="rounded-[1.1rem] rounded-tl-md bg-[var(--accent-soft)] text-[var(--accent-ink)] px-4 py-3 text-[13px] leading-relaxed mt-2.5 whitespace-pre-wrap break-words">
                      {row.body}
                    </div>

                    {row.error && (
                      <p className="text-[12.5px] text-[#F87171] mt-2.5 leading-relaxed">
                        {row.error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState
              title="Nothing scheduled"
              description="Write a follow-up now and it will go out at the time you pick — useful when the right moment to send is one you will not be at a keyboard for."
            />
          )}
        </div>

        <Card className="order-1 lg:order-2">
          <h2 className="font-semibold mb-1">Schedule a message</h2>

          <ScheduleForm
            action={scheduleMessage}
            contacts={(contacts ?? []).map((contact) => ({
              id: contact.id,
              label: contact.name ? `${contact.name} · ${contact.wa_id}` : contact.wa_id,
            }))}
            connections={active.map((connection) => ({
              id: connection.id,
              label: optionLabel(connection),
            }))}
            templates={(templates ?? []).map((template) => ({
              name: template.name,
              language: template.language,
              bodyText: template.body_text ?? "",
            }))}
          />
        </Card>
      </div>
    </div>
  );
}
