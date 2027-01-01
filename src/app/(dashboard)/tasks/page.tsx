import { createClient } from "@/lib/supabase/server";
import { requireFeature } from "@/lib/org";
import { listConnections } from "@/lib/connections";
import { normaliseWaNumber } from "@/lib/whatsapp-link";
import { clockText, hoursText, isAdminRole, localDate } from "@/lib/team-assistant";
import { loadTeam, timeZoneOf } from "@/lib/team-assistant-server";
import { Card, LoadFailed, PageHeader, StatCard } from "@/components/ui/primitives";
import { AlertTriangle, CheckCircle2, ClipboardList, MessageCircle } from "lucide-react";
import ConnectWhatsApp from "./ConnectWhatsApp";
import TaskBoard, { type BoardTask } from "./TaskBoard";
import TeamList from "./TeamList";

const EXAMPLES: Array<[string, string]> = [
  [
    "1) Call Sharma ji\n2) Post 2 reels\n3) Meeting with CA 4pm",
    "Paste the whole day's list: every line becomes its own task, in its box",
  ],
  ["task Call Sharma ji tomorrow 5pm @Priya", "Give one task, with a reminder at 5"],
  ["Priya ko kal 11 baje quotation bhejne ka task do", "Hinglish works too"],
  ["start", "Go through your tasks one by one, with Done / Later / Need help buttons"],
  ["ask Rahul", "Rahul gets his tasks one by one (owners and admins)"],
  ["tasks", "Your open tasks, in boxes"],
  ["done 12 · delete 12 · assign 12 to Rahul", "Finish, delete or move a task"],
  ["in · out", "Attendance: arriving and leaving"],
  ["report · report Rahul week", "Team numbers, or one person's"],
  ["customer mode", "Chat with your own chatbot from this phone for an hour"],
];

export default async function TasksPage() {
  const { orgId, user, role } = await requireFeature("tasks");
  const supabase = await createClient();

  // An async Server Component runs once per request, so the clock read
  // here is stable for the whole render.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const monthAgo = new Date(now - 30 * 86400_000).toISOString();
  const [members, timeZone, connections, tasksResult, linksResult, attendanceResult] =
    await Promise.all([
      loadTeam(supabase, orgId),
      timeZoneOf(supabase, orgId),
      listConnections(supabase, orgId),
      supabase
        .from("team_tasks")
        .select(
          "id, number, title, due_at, assigned_to, created_by, status, done_at, source, category, priority, repeat, help_requested_at",
        )
        .eq("org_id", orgId)
        .or(`status.eq.open,done_at.gte."${monthAgo}"`)
        .order("number", { ascending: false })
        .limit(300),
      supabase
        .from("team_whatsapp")
        .select("user_id, wa_id, linked_at, last_inbound_at")
        .eq("org_id", orgId),
      // Seen by everyone for themselves, by owners and admins for the team.
      // Every zone's "today" lies in this range; the business's own day is
      // picked out below, once its time zone has loaded alongside.
      supabase
        .from("team_attendance")
        .select("user_id, day, in_at, out_at")
        .eq("org_id", orgId)
        .gte("day", localDate(now - 14 * 3600_000, "UTC"))
        .lte("day", localDate(now + 14 * 3600_000, "UTC")),
    ]);

  const admin = isAdminRole(role);

  const numbers = connections
    .filter((connection) => connection.status === "active" && connection.displayPhoneNumber)
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    .map((connection) => ({
      digits: normaliseWaNumber(connection.displayPhoneNumber ?? "") ?? "",
      display: connection.displayPhoneNumber ?? "",
      label: connection.label || connection.verifiedName || "",
    }))
    .filter((number) => number.digits);

  const links = linksResult.data ?? [];
  const mine = links.find((link) => link.user_id === user.id && link.wa_id);
  const nameOf = (id: string | null) =>
    members.find((member) => member.userId === id)?.name ?? null;

  const tasks: BoardTask[] = (tasksResult.data ?? []).map((task) => ({
    id: task.id,
    number: task.number,
    title: task.title,
    dueAt: task.due_at,
    status: task.status,
    doneAt: task.done_at,
    source: task.source,
    assignedTo: task.assigned_to,
    assigneeName: nameOf(task.assigned_to),
    createdBy: task.created_by,
    creatorName: nameOf(task.created_by),
    category: task.category ?? "other",
    priority: task.priority ?? "normal",
    repeat: task.repeat ?? null,
    needsHelp: Boolean(task.help_requested_at),
  }));

  const today = localDate(now, timeZone);
  const attendance = members
    .map((member) => {
      const entry = (attendanceResult.data ?? []).find(
        (row) => row.user_id === member.userId && row.day === today,
      );
      return { member, inAt: entry?.in_at ?? null, outAt: entry?.out_at ?? null };
    })
    .filter((entry) => admin || entry.member.userId === user.id);
  const open = tasks.filter((task) => task.status === "open");
  const mineOpen = open.filter((task) => task.assignedTo === user.id);
  const overdue = open.filter((task) => task.dueAt && Date.parse(task.dueAt) < now);
  const doneToday = tasks.filter(
    (task) => task.status === "done" && task.doneAt && now - Date.parse(task.doneAt) < 86400_000,
  );

  return (
    <div className="p-6 md:p-8">
      <PageHeader
        title="Team & Tasks"
        subtitle="Give tasks, get reminders and ask for reports, right from your own WhatsApp."
      />

      {tasksResult.error ? (
        <LoadFailed error={tasksResult.error.message} code={tasksResult.error.code} what="tasks" />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <StatCard label="Your open tasks" value={mineOpen.length} icon={ClipboardList} />
            <StatCard
              label="Overdue"
              value={overdue.length}
              icon={AlertTriangle}
              tone={overdue.length > 0 ? "alert" : "plain"}
            />
            <StatCard
              label="Done in the last day"
              value={doneToday.length}
              icon={CheckCircle2}
              tone="ink"
            />
            <StatCard
              label="Team on WhatsApp"
              value={`${links.filter((link) => link.wa_id).length} of ${members.length}`}
              icon={MessageCircle}
              tone="accent"
            />
          </div>

          <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
            <div className="space-y-6 min-w-0">
              <ConnectWhatsApp
                linked={
                  mine ? { number: mine.wa_id ?? "", lastInboundAt: mine.last_inbound_at } : null
                }
                numbers={numbers}
                now={now}
              />
              <TaskBoard
                tasks={tasks}
                members={members}
                meId={user.id}
                isAdmin={admin}
                timeZone={timeZone}
                now={now}
              />
            </div>

            <div className="space-y-6">
              <Card className="p-5">
                <h2 className="text-[15px] font-semibold">What you can type on WhatsApp</h2>
                <p className="mt-1 text-[12.5px] text-white/50">
                  Send these to your business number from your own connected WhatsApp.
                </p>
                <ul className="mt-4 space-y-3">
                  {EXAMPLES.map(([command, meaning]) => (
                    <li key={command}>
                      <code className="block whitespace-pre-line rounded-lg bg-white/[0.05] border border-white/10 px-2.5 py-1.5 text-[12.5px] text-accent-ink break-words">
                        {command}
                      </code>
                      <span className="mt-1 block text-[12px] text-white/50">{meaning}</span>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card className="p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-[15px] font-semibold">Attendance today</h2>
                  {admin && (
                    <span className="text-[12px] text-white/45">
                      {attendance.filter((entry) => entry.inAt).length} of {attendance.length} in
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[12.5px] text-white/50">
                  Your team types <b className="text-white/70">in</b> when they arrive and{" "}
                  <b className="text-white/70">out</b> when they leave.
                </p>
                <ul className="mt-3 space-y-2">
                  {attendance.map(({ member, inAt, outAt }) => (
                    <li
                      key={member.userId}
                      className="flex items-center justify-between gap-3 text-[13px]"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 shrink-0 rounded-full ${
                            !inAt ? "bg-white/20" : outAt ? "bg-[#F87171]" : "bg-accent"
                          }`}
                        />
                        <span className="truncate">{member.name}</span>
                      </span>
                      <span className="shrink-0 text-[12px] text-white/50 tabular-nums">
                        {!inAt
                          ? "Not in yet"
                          : outAt
                            ? `${clockText(Date.parse(inAt), timeZone)} – ${clockText(Date.parse(outAt), timeZone)} · ${hoursText(Date.parse(outAt) - Date.parse(inAt))}`
                            : `In since ${clockText(Date.parse(inAt), timeZone)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>

              <TeamList
                members={members.map((member) => {
                  const link = links.find((row) => row.user_id === member.userId && row.wa_id);
                  return {
                    userId: member.userId,
                    name: member.name,
                    role: member.role,
                    connected: Boolean(link),
                    lastInboundAt: link?.last_inbound_at ?? null,
                  };
                })}
                meId={user.id}
                isAdmin={admin}
                now={now}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
