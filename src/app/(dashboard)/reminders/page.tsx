import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { saveReminder, cancelReminder } from "../portal-actions";
import ActionForm, { Field, SelectField, TextareaField } from "@/components/ui/ActionForm";
import { AlertTriangle, Bell, Check, Clock } from "lucide-react";
import { Badge, Card, EmptyState, LoadFailed, PageHeader, StatCard, statusTone } from "@/components/ui/primitives";

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default async function RemindersPage() {
  const { orgId } = await requireFeature("reminders");
  const supabase = await createClient();

  const [{ data: reminders, error }, { data: contacts }] = await Promise.all([
    supabase
      .from("reminders")
      .select("*, contacts(name, wa_id)")
      .eq("org_id", orgId)
      .order("remind_at")
      .limit(100),
    supabase.from("contacts").select("id, name, wa_id").eq("org_id", orgId).limit(200),
  ]);

  const all = reminders ?? [];
  // This is an async Server Component: it runs once per request on the
  // server, so reading the clock here is stable for the whole render. The
  // purity rule targets client components that can re-render at any time.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const pending = all.filter((r) => r.status === "pending");
  const overdue = pending.filter((r) => new Date(r.remind_at).getTime() < now);

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Reminders"
        subtitle="Schedule a nudge so a promising conversation doesn't go cold."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Pending" value={pending.length} icon={Clock} />
        <StatCard
          label="Overdue"
          value={overdue.length}
          hint={overdue.length ? "Past their time" : undefined}
          icon={AlertTriangle}
          // Only an alarm when there is one to raise.
          tone={overdue.length > 0 ? "alert" : "plain"}
        />
        <StatCard
          label="Sent"
          value={all.filter((r) => r.status === "sent").length}
          icon={Check}
          tone="ink"
        />
        <StatCard label="All reminders" value={all.length} icon={Bell} tone="accent" />
      </div>

      <div className="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div className="order-2 lg:order-1">
          {error ? (
            <LoadFailed error={error.message} />
          ) : all.length > 0 ? (
            /* Cards in one column. The old table's widest column was
               the title and its narrowest was the note underneath it,
               clamped to two lines — which is backwards: the note is
               what the reminder is actually for. */
            <div className="space-y-3">
              {all.map((r) => {
                const contact = r.contacts as { name: string | null; wa_id: string } | null;
                const isOverdue = r.status === "pending" && new Date(r.remind_at).getTime() < now;

                return (
                  <div
                    key={r.id}
                    // Overdue is the only state that needs the eye. A
                    // pending reminder in the future is just a plan.
                    className={`rounded-[1.5rem] border p-4 ${
                      isOverdue
                        ? "border-[#FACC15]/40 bg-[#FACC15]/8"
                        : "glass-card"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-[14.5px] font-bold leading-snug break-words">
                          {r.title}
                        </h3>
                        <p
                          className={`text-[12.5px] mt-1 font-semibold ${
                            isOverdue ? "text-[#FACC15]" : "text-white/50"
                          }`}
                        >
                          {formatWhen(r.remind_at)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Badge tone={isOverdue ? "amber" : statusTone(r.status)}>
                          {isOverdue ? "overdue" : r.status}
                        </Badge>
                        {r.status === "pending" && (
                          <ActionForm action={cancelReminder} submitLabel="Cancel" compact>
                            <input type="hidden" name="id" value={r.id} />
                          </ActionForm>
                        )}
                      </div>
                    </div>

                    {r.body && (
                      <p className="text-[13px] text-white/60 leading-relaxed mt-2.5 whitespace-pre-wrap break-words">
                        {r.body}
                      </p>
                    )}

                    {contact && (
                      <p className="text-[12px] text-white/40 mt-2.5">
                        About{" "}
                        <span className="text-white/70">{contact.name || contact.wa_id}</span>
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState
              title="No reminders yet"
              description="Schedule one against a contact so you remember to follow up."
            />
          )}

          <p className="text-xs text-white/35 mt-4">
            A reminder raises itself on screen with a sound the moment it comes due, anywhere in
            the app — not only on this page. Marking one done, or snoozing it, is on the popup.
            Anything already overdue will appear the next time you open the app.
          </p>
        </div>

        <Card className="order-1 lg:order-2">
          <h2 className="font-semibold mb-1">New reminder</h2>
          <p className="text-sm text-white/50 mb-5">Attach it to a contact, or leave it general.</p>
          <ActionForm action={saveReminder} submitLabel="Schedule reminder" resetOnSuccess>
            <div className="space-y-4">
              <Field label="Title" name="title" required placeholder="Follow up on quote" />
              <SelectField
                label="Contact"
                name="contact_id"
                options={[
                  { value: "", label: "No contact" },
                  ...(contacts ?? []).map((c) => ({
                    value: c.id,
                    label: c.name || c.wa_id,
                  })),
                ]}
              />
              <Field label="Remind me at" name="remind_at" type="datetime-local" required />
              <TextareaField
                label="Note"
                name="body"
                rows={3}
                placeholder="They asked for the enterprise pricing sheet."
              />
            </div>
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}
