import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveConnection } from "@/lib/connections";
import { sendInteractiveButtons, sendTextMessage, type MetaReplyButton } from "@/lib/meta-whatsapp";
import { callProvider, type AiCallConfig, type AiTurn } from "@/lib/ai-call";
import { PLATFORM_FLOW_MODEL } from "@/lib/flow-generator";
import { readReplyReport } from "@/lib/reply-report";
import {
  assignNotAllowedText,
  attendanceNotAllowedText,
  attendanceText,
  categoryInfo,
  checkinButtons,
  checkinFinishedText,
  checkinOrder,
  checkinText,
  checkinWord,
  completeNotAllowedText,
  digestDue,
  digestText,
  fallbackCommand,
  helpRequestText,
  helpText,
  intentPrompt,
  isAdminRole,
  isResume,
  linkedText,
  localDate,
  localToUtc,
  matchMember,
  MEETING_LEAD_MINUTES,
  memberReportText,
  mergeListIntent,
  newTasksText,
  nextDue,
  nextRepeatText,
  noOpenTasksText,
  notFoundText,
  orList,
  PAUSE_MINUTES,
  pausedText,
  punchInText,
  punchOutText,
  quickCommand,
  RATE_LIMIT_PER_MINUTE,
  readButton,
  readIntent,
  readLinkCode,
  reminderText,
  remindersText,
  repeatLabel,
  reportNotAllowedText,
  resumedText,
  safeZone,
  slowDownText,
  splitTaskList,
  startButton,
  startOfPeriod,
  taskDoneText,
  taskFinishedNotice,
  taskMissingText,
  tasksCreatedText,
  tasksNotAllowedText,
  tasksText,
  teamReportText,
  TITLE_MAX,
  typedOnlyText,
  unknownAssigneeText,
  withinWindow,
  dueLabel,
  type AttendanceRow,
  type Category,
  type MemberStats,
  type NotifyOutcome,
  type Priority,
  type Repeat,
  type TaskView,
  type TeamCommand,
  type TeamMember,
  type TeamTotals,
} from "@/lib/team-assistant";

// The server half of running the team from WhatsApp: who is writing,
// what the numbers are, and sending the answer. The wording and the
// rules live in team-assistant, where they are tested.

type Client = SupabaseClient<Database>;
type TaskRow = Database["public"]["Tables"]["team_tasks"]["Row"];

const AI_TIMEOUT_MS = 25_000;
const REPLY_MAX = 4000;
/** WhatsApp refuses a button message whose text is longer than this. */
const BUTTON_BODY_MAX = 1024;
/** A reminder for a task that fell due this long ago is stale: skipped. */
const REMINDER_LATE_MS = 12 * 60 * 60 * 1000;
/** Earlier messages the AI sees, so "add them one by one" knows what "them" is. */
const HISTORY_MESSAGES = 6;
const HISTORY_MS = 30 * 60 * 1000;

const TASK_COLUMNS =
  "id, org_id, number, title, due_at, assigned_to, created_by, status, category, priority, repeat, reminded_at";

interface Reply {
  text: string;
  buttons?: MetaReplyButton[];
}

const say = (text: string, buttons?: MetaReplyButton[]): Reply[] => [{ text, buttons }];

// ---------------------------------------------------------------------------
// The team
// ---------------------------------------------------------------------------

export async function loadTeam(supabase: Client, orgId: string): Promise<TeamMember[]> {
  const { data: members } = await supabase
    .from("org_members")
    .select("user_id, role")
    .eq("org_id", orgId);
  const ids = (members ?? []).map((member) => member.user_id);
  if (ids.length === 0) return [];
  const { data: profiles } = await supabase
    .from("profiles")
    .select("user_id, full_name, email")
    .in("user_id", ids);
  return (members ?? []).map((member) => {
    const profile = (profiles ?? []).find((row) => row.user_id === member.user_id);
    const name =
      profile?.full_name?.trim() || profile?.email?.split("@")[0]?.trim() || "Team member";
    return { userId: member.user_id, name, role: member.role };
  });
}

export async function timeZoneOf(supabase: Client, orgId: string): Promise<string> {
  const { data } = await supabase
    .from("appointment_settings")
    .select("timezone")
    .eq("org_id", orgId)
    .maybeSingle();
  return safeZone(data?.timezone);
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

async function sendTo(
  supabase: Client,
  orgId: string,
  connectionId: string | null,
  waId: string,
  message: Reply,
): Promise<boolean> {
  const connection = await resolveConnection(supabase, orgId, { connectionId });
  if ("error" in connection) return false;
  try {
    if (message.buttons?.length && message.text.length <= BUTTON_BODY_MAX) {
      await sendInteractiveButtons(
        connection.phoneNumberId,
        waId,
        message.text,
        message.buttons,
        connection.accessToken,
      );
    } else {
      await sendTextMessage(
        connection.phoneNumberId,
        waId,
        message.text.slice(0, REPLY_MAX),
        connection.accessToken,
      );
    }
    return true;
  } catch (error) {
    console.error("Team assistant could not send", error);
    return false;
  }
}

/**
 * Tells a team member something on WhatsApp, when WhatsApp allows it: they
 * must have connected their number, and written to it in the last 24 hours.
 */
export async function notifyMember(
  supabase: Client,
  orgId: string,
  userId: string,
  text: string,
  now: number = Date.now(),
  buttons?: MetaReplyButton[],
): Promise<NotifyOutcome> {
  const { data: link } = await supabase
    .from("team_whatsapp")
    .select("wa_id, connection_id, last_inbound_at")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!link?.wa_id) return "not_linked";
  if (!withinWindow(link.last_inbound_at, now)) return "window_closed";
  const sent = await sendTo(supabase, orgId, link.connection_id, link.wa_id, { text, buttons });
  if (sent) {
    await supabase
      .from("team_assistant_log")
      .insert({ org_id: orgId, user_id: userId, direction: "out", body: text.slice(0, 4000) });
  }
  return sent ? "sent" : "failed";
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

const viewOf = (
  row: Pick<
    TaskRow,
    "id" | "number" | "title" | "due_at" | "assigned_to" | "category" | "priority" | "repeat"
  >,
  members: TeamMember[],
): TaskView => ({
  id: row.id,
  number: row.number,
  title: row.title,
  dueAt: row.due_at,
  assigneeName: members.find((member) => member.userId === row.assigned_to)?.name ?? null,
  category: row.category ?? "other",
  priority: row.priority ?? "normal",
  repeat: row.repeat ?? null,
});

export interface NewTask {
  title: string;
  assignee: TeamMember;
  dueAt: number | null;
  category: Category;
  priority: Priority;
  repeat: Repeat | null;
}

/**
 * Adds tasks, numbered in the order given, and tells each person who got
 * some, once, with a Start button to go through them. Used by WhatsApp and
 * the Tasks page.
 */
export async function createTeamTasks(
  supabase: Client,
  input: {
    orgId: string;
    requester: TeamMember;
    members: TeamMember[];
    tasks: NewTask[];
    source: "web" | "whatsapp";
    timeZone: string;
    now?: number;
  },
): Promise<
  | {
      ok: true;
      tasks: TaskView[];
      notices: Array<{ name: string; count: number; outcome: NotifyOutcome }>;
    }
  | { ok: false; error: string }
> {
  const now = input.now ?? Date.now();
  const rows = input.tasks
    .map((task) => ({ ...task, title: task.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) }))
    .filter((task) => task.title);
  if (rows.length === 0) return { ok: false, error: "Write what the task is." };

  // One insert, so a list of 25 is all saved or none is; the numbering
  // trigger hands out numbers row by row, in this order.
  const { data, error } = await supabase
    .from("team_tasks")
    .insert(
      rows.map((task) => ({
        org_id: input.orgId,
        title: task.title,
        assigned_to: task.assignee.userId,
        created_by: input.requester.userId,
        due_at: task.dueAt === null ? null : new Date(task.dueAt).toISOString(),
        source: input.source,
        category: task.category,
        priority: task.priority,
        repeat: task.repeat,
      })),
    )
    .select(TASK_COLUMNS);
  if (error || !data?.length) {
    console.error("Could not add tasks", error);
    return { ok: false, error: "The tasks could not be saved. Please try again in a minute." };
  }

  const saved = [...data].sort((a, b) => a.number - b.number);
  const views = saved.map((row) => viewOf(row, input.members));

  const notices: Array<{ name: string; count: number; outcome: NotifyOutcome }> = [];
  const byAssignee = new Map<string, TaskView[]>();
  saved.forEach((row, index) => {
    if (!row.assigned_to) return;
    byAssignee.set(row.assigned_to, [...(byAssignee.get(row.assigned_to) ?? []), views[index]]);
  });
  for (const [userId, theirs] of byAssignee) {
    const person = input.members.find((member) => member.userId === userId);
    const name = person?.name ?? "Team member";
    if (userId === input.requester.userId) {
      notices.push({ name, count: theirs.length, outcome: "self" });
      continue;
    }
    const outcome = await notifyMember(
      supabase,
      input.orgId,
      userId,
      newTasksText(theirs, { byName: input.requester.name, now, timeZone: input.timeZone }),
      now,
      startButton(),
    );
    notices.push({ name, count: theirs.length, outcome });
  }
  return { ok: true, tasks: views, notices };
}

/** One task. Kept for the Tasks page's single-task form. */
export async function createTeamTask(
  supabase: Client,
  input: {
    orgId: string;
    requester: TeamMember;
    assignee: TeamMember;
    members: TeamMember[];
    title: string;
    dueAt: number | null;
    category?: Category;
    priority?: Priority;
    repeat?: Repeat | null;
    source: "web" | "whatsapp";
    timeZone: string;
    now?: number;
  },
): Promise<{ ok: true; task: TaskView; notified: NotifyOutcome } | { ok: false; error: string }> {
  const created = await createTeamTasks(supabase, {
    orgId: input.orgId,
    requester: input.requester,
    members: input.members,
    source: input.source,
    timeZone: input.timeZone,
    now: input.now,
    tasks: [
      {
        title: input.title,
        assignee: input.assignee,
        dueAt: input.dueAt,
        category: input.category ?? "other",
        priority: input.priority ?? "normal",
        repeat: input.repeat ?? null,
      },
    ],
  });
  if (!created.ok) return created;
  return { ok: true, task: created.tasks[0], notified: created.notices[0]?.outcome ?? "self" };
}

/** A repeating task, done: the next one, due one period later. */
async function addNextRepeat(
  supabase: Client,
  task: TaskRow,
  timeZone: string,
  now: number,
): Promise<TaskRow | null> {
  if (!task.repeat) return null;
  let due = task.due_at ? Date.parse(task.due_at) : null;
  if (due !== null) {
    // Done late, or several periods behind: the next one is still ahead.
    do due = nextDue(due, task.repeat, timeZone);
    while (due <= now);
  }
  const { data } = await supabase
    .from("team_tasks")
    .insert({
      org_id: task.org_id,
      title: task.title,
      assigned_to: task.assigned_to,
      created_by: task.created_by,
      due_at: due === null ? null : new Date(due).toISOString(),
      source: "web",
      category: task.category,
      priority: task.priority,
      repeat: task.repeat,
    })
    .select(TASK_COLUMNS)
    .single();
  return (data as TaskRow | null) ?? null;
}

async function findTask(
  supabase: Client,
  orgId: string,
  by: { number: number } | { id: string },
): Promise<TaskRow | null> {
  let query = supabase.from("team_tasks").select(TASK_COLUMNS).eq("org_id", orgId);
  query = "id" in by ? query.eq("id", by.id) : query.eq("number", by.number);
  const { data } = await query.maybeSingle();
  return (data as TaskRow | null) ?? null;
}

const mayChange = (task: TaskRow, requester: TeamMember): boolean =>
  isAdminRole(requester.role) ||
  task.assigned_to === requester.userId ||
  task.created_by === requester.userId;

/**
 * Closes a task, tells whoever gave it when that was someone else, and adds
 * the next one when it repeats. The answer starts with ✅ when it worked.
 */
export async function completeTeamTask(
  supabase: Client,
  input: {
    orgId: string;
    requester: TeamMember;
    members: TeamMember[];
    number?: number;
    id?: string;
    timeZone?: string;
  },
): Promise<string> {
  const task = await findTask(
    supabase,
    input.orgId,
    input.id ? { id: input.id } : { number: input.number ?? 0 },
  );
  const number = task?.number ?? input.number ?? 0;
  if (!task || task.status !== "open") return taskMissingText(number);
  if (!mayChange(task, input.requester)) return completeNotAllowedText(number);

  const now = Date.now();
  const me = input.requester.userId;
  const { error } = await supabase
    .from("team_tasks")
    .update({ status: "done", done_at: new Date(now).toISOString(), done_by: me })
    .eq("id", task.id)
    .eq("status", "open");
  if (error) return "I couldn't close that task just now. Please try again in a minute.";

  const view = viewOf(task, input.members);
  if (task.created_by && task.created_by !== me) {
    await notifyMember(
      supabase,
      input.orgId,
      task.created_by,
      taskFinishedNotice(view, input.requester.name),
    );
  }
  const timeZone = input.timeZone ?? (await timeZoneOf(supabase, input.orgId));
  const next = await addNextRepeat(supabase, task, timeZone, now);
  const text = taskDoneText(view);
  return next ? `${text}\n${nextRepeatText(viewOf(next, input.members), now, timeZone)}` : text;
}

async function openTasks(
  supabase: Client,
  orgId: string,
  assignedTo: string | null,
  members: TeamMember[],
): Promise<TaskView[]> {
  let query = supabase
    .from("team_tasks")
    .select(TASK_COLUMNS)
    .eq("org_id", orgId)
    .eq("status", "open");
  if (assignedTo) query = query.eq("assigned_to", assignedTo);
  const { data } = await query
    .order("due_at", { ascending: true, nullsFirst: false })
    .order("number")
    .limit(200);
  return ((data ?? []) as TaskRow[]).map((row) => viewOf(row, members));
}

async function doneSince(
  supabase: Client,
  orgId: string,
  doneBy: string | null,
  since: number,
  members: TeamMember[],
): Promise<TaskView[]> {
  let query = supabase
    .from("team_tasks")
    .select(TASK_COLUMNS)
    .eq("org_id", orgId)
    .eq("status", "done")
    .gte("done_at", new Date(since).toISOString());
  if (doneBy) query = query.eq("done_by", doneBy);
  const { data } = await query.order("number").limit(200);
  return ((data ?? []) as TaskRow[]).map((row) => viewOf(row, members));
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

async function teamStats(
  supabase: Client,
  orgId: string,
  members: TeamMember[],
  days: number,
  timeZone: string,
  now: number,
): Promise<{ rows: MemberStats[]; totals: TeamTotals }> {
  const since = new Date(startOfPeriod(now, days, timeZone)).toISOString();
  const [{ data: raw }, { data: tasks }, { count: newContacts }] = await Promise.all([
    supabase.rpc("reply_report", { p_org: orgId, p_days: days, p_tz: timeZone }),
    supabase
      .from("team_tasks")
      .select("assigned_to, status, due_at, done_at, done_by")
      .eq("org_id", orgId)
      .or(`status.eq.open,done_at.gte."${since}"`)
      .limit(5000),
    supabase
      .from("contacts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .gte("created_at", since),
  ]);
  const report = readReplyReport(raw);
  const list = tasks ?? [];

  const rows = members.map((member): MemberStats => {
    const replies = report?.team.find((row) => row.userId === member.userId);
    const mine = list.filter((task) => task.assigned_to === member.userId);
    const open = mine.filter((task) => task.status === "open");
    return {
      userId: member.userId,
      name: member.name,
      replies: replies?.replies ?? 0,
      answered: replies?.answered ?? 0,
      medianSeconds: replies?.medianSeconds ?? null,
      tasksDone: list.filter(
        (task) => task.status === "done" && (task.done_by ?? task.assigned_to) === member.userId,
      ).length,
      tasksOpen: open.length,
      tasksOverdue: open.filter((task) => task.due_at && Date.parse(task.due_at) < now).length,
    };
  });

  return {
    rows,
    totals: {
      answered: report?.answered ?? 0,
      medianSeconds: report?.medianSeconds ?? null,
      waiting: report?.waitingTotal ?? 0,
      newContacts: newContacts ?? 0,
    },
  };
}

async function attendanceRows(
  supabase: Client,
  orgId: string,
  members: TeamMember[],
  day: string,
): Promise<AttendanceRow[]> {
  const { data } = await supabase
    .from("team_attendance")
    .select("user_id, in_at, out_at")
    .eq("org_id", orgId)
    .eq("day", day);
  return members
    .map((member) => {
      const row = (data ?? []).find((entry) => entry.user_id === member.userId);
      return { name: member.name, inAt: row?.in_at ?? null, outAt: row?.out_at ?? null };
    })
    .sort(
      (a, b) => Number(Boolean(b.inAt)) - Number(Boolean(a.inAt)) || a.name.localeCompare(b.name),
    );
}

// ---------------------------------------------------------------------------
// Understanding
// ---------------------------------------------------------------------------

async function askAi(
  supabase: Client,
  orgId: string,
  system: string,
  turns: AiTurn[],
  maxTokens: number,
): Promise<TeamCommand | null> {
  const { data: assistant } = await supabase
    .from("ai_assistants")
    .select("provider, model, api_key_encrypted, api_base_url")
    .eq("org_id", orgId)
    .not("api_key_encrypted", "is", null)
    .order("created_at")
    .limit(1)
    .maybeSingle();

  const platform: AiCallConfig = {
    ...PLATFORM_FLOW_MODEL,
    temperature: 0,
    max_tokens: maxTokens,
    org_id: orgId,
  };
  const configs: AiCallConfig[] = assistant
    ? [{ ...assistant, temperature: 0, max_tokens: maxTokens, org_id: orgId }, platform]
    : [platform];

  // The workspace's own key first, like every other AI feature; the
  // platform's when that key has expired, so a dead key does not turn
  // the assistant off.
  for (const config of configs) {
    const result = await callProvider(config, system, turns, { timeoutMs: AI_TIMEOUT_MS });
    if (result.ok) return readIntent(result.text);
  }
  return null;
}

/** The last few messages with this person, oldest first, for the AI. */
async function recentTurns(
  supabase: Client,
  orgId: string,
  userId: string,
  now: number,
): Promise<AiTurn[]> {
  const { data } = await supabase
    .from("team_assistant_log")
    .select("direction, body, created_at")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .gte("created_at", new Date(now - HISTORY_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(HISTORY_MESSAGES + 1);
  // The newest inbound row is the message being answered: it is sent on its own.
  const rows = (data ?? []).slice(1).reverse();
  const turns: AiTurn[] = [];
  for (const row of rows) {
    const text = (row.body ?? "").slice(0, 2500);
    if (!text) continue;
    const role = row.direction === "in" ? "user" : "assistant";
    // Providers want turns to alternate; two in a row are joined.
    const last = turns[turns.length - 1];
    if (last?.role === role) last.text = `${last.text}\n\n${text}`;
    else turns.push({ role, text });
  }
  while (turns[0]?.role === "assistant") turns.shift();
  if (turns[turns.length - 1]?.role === "user") turns.push({ role: "assistant", text: "OK." });
  return turns;
}

async function understand(
  supabase: Client,
  input: {
    orgId: string;
    requester: TeamMember;
    members: TeamMember[];
    timeZone: string;
    now: number;
    text: string;
  },
): Promise<TeamCommand> {
  const quick = quickCommand(input.text);
  if (quick) return quick;

  const history = await recentTurns(supabase, input.orgId, input.requester.userId, input.now);
  const system = intentPrompt({
    now: input.now,
    timeZone: input.timeZone,
    members: input.members,
    requester: input.requester,
  });
  const list = splitTaskList(input.text);
  // A list of 25 needs room for 25 tasks in the answer.
  const maxTokens = list ? Math.min(6000, 300 + list.items.length * 120) : 400;
  const command = await askAi(
    supabase,
    input.orgId,
    system,
    [...history, { role: "user", text: input.text }],
    maxTokens,
  );
  if (list) return mergeListIntent(command, list, input.text);

  // "Add all tasks one by one", about a list sent earlier: checked against
  // that list the same way, so none of its tasks is lost.
  if (command?.kind === "create" && command.tasks.length > 1) {
    const earlier = [...history]
      .reverse()
      .find((turn) => turn.role === "user" && splitTaskList(turn.text));
    const earlierList = earlier ? splitTaskList(earlier.text) : null;
    if (earlier && earlierList) return mergeListIntent(command, earlierList, earlier.text);
  }
  return command ?? fallbackCommand(input.text);
}

// ---------------------------------------------------------------------------
// Doing
// ---------------------------------------------------------------------------

interface Context {
  supabase: Client;
  orgId: string;
  requester: TeamMember;
  members: TeamMember[];
  timeZone: string;
  now: number;
}

const which = (members: TeamMember[], example: string): string =>
  `Which one: ${orList(members)}? Type the full name, like *${example}*.`;

/** A time the AI read wrongly (long past, or years away) is dropped. */
function dueFrom(local: string | null, ctx: Context): number | null {
  const due = local ? localToUtc(local, ctx.timeZone) : null;
  if (due === null) return null;
  return due < ctx.now - 24 * 3600_000 || due > ctx.now + 400 * 86400_000 ? null : due;
}

async function createFromCommand(
  ctx: Context,
  command: Extract<TeamCommand, { kind: "create" }>,
): Promise<Reply[]> {
  const { supabase, orgId, requester, members, timeZone, now } = ctx;
  const admin = isAdminRole(requester.role);
  const unknown: string[] = [];
  const tasks: NewTask[] = [];

  for (const spec of command.tasks) {
    let assignee = requester;
    if (spec.assignee) {
      const match = matchMember(spec.assignee, members, requester);
      if ("member" in match) assignee = match.member;
      else if (command.tasks.length === 1) {
        // One task: worth asking again. A list: nobody retypes 25 lines.
        if ("missing" in match) return say(notFoundText(match.missing, members));
        return say(which(match.choices, `@${match.choices[0].name.replace(/\s+/g, "_")}`));
      } else unknown.push(spec.assignee);
    }
    if (assignee.userId !== requester.userId && !admin) return say(assignNotAllowedText());
    tasks.push({
      title: spec.title,
      assignee,
      dueAt: dueFrom(spec.due, ctx),
      category: spec.category,
      priority: spec.priority,
      repeat: spec.repeat,
    });
  }

  const created = await createTeamTasks(supabase, {
    orgId,
    requester,
    members,
    tasks,
    source: "whatsapp",
    timeZone,
    now,
  });
  if (!created.ok) return say(created.error);

  const replies: Reply[] = [
    {
      text: [
        tasksCreatedText(created.tasks, { now, timeZone, notices: created.notices }),
        unknown.length ? unknownAssigneeText(unknown) : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
  ];
  const mine = created.notices.find((notice) => notice.outcome === "self")?.count ?? 0;
  if (mine > 1) {
    replies.push({
      text: `Want to go through your ${mine} new tasks one by one now?`,
      buttons: startButton(),
    });
  }
  return replies;
}

async function updateFromCommand(
  ctx: Context,
  command: Extract<TeamCommand, { kind: "update" }>,
): Promise<Reply[]> {
  const { supabase, orgId, requester, members, timeZone, now } = ctx;
  const task = await findTask(supabase, orgId, { number: command.number });
  if (!task || task.status !== "open") return say(taskMissingText(command.number));
  if (!mayChange(task, requester)) return say(completeNotAllowedText(command.number));

  const patch: Database["public"]["Tables"]["team_tasks"]["Update"] = {};
  const said: string[] = [];
  let newAssignee: TeamMember | null = null;

  if (command.assignee) {
    const match = matchMember(command.assignee, members, requester);
    if ("missing" in match) return say(notFoundText(match.missing, members));
    if ("choices" in match)
      return say(which(match.choices, `assign ${task.number} to ${match.choices[0].name}`));
    if (match.member.userId !== requester.userId && !isAdminRole(requester.role)) {
      return say(assignNotAllowedText());
    }
    if (match.member.userId !== task.assigned_to) {
      patch.assigned_to = match.member.userId;
      newAssignee = match.member;
      said.push(`👤 #${task.number} is now ${match.member.name}'s.`);
    }
  }
  if (command.category && command.category !== task.category) {
    patch.category = command.category;
    const box = categoryInfo(command.category);
    said.push(`${box.emoji} #${task.number} moved to ${box.label}.`);
  }
  if (command.priority && command.priority !== task.priority) {
    patch.priority = command.priority;
    said.push(
      command.priority === "urgent"
        ? `🔴 #${task.number} is marked urgent.`
        : `#${task.number} is no longer urgent.`,
    );
  }
  const due = dueFrom(command.due, ctx);
  if (due !== null) {
    patch.due_at = new Date(due).toISOString();
    patch.reminded_at = null;
    said.push(`⏰ #${task.number} is now due ${dueLabel(patch.due_at, now, timeZone)}.`);
  }
  if (said.length === 0)
    return say(`Nothing to change on #${task.number}. Type *tasks* to see it.`);

  const { error } = await supabase.from("team_tasks").update(patch).eq("id", task.id);
  if (error) return say("I couldn't change that task just now. Please try again in a minute.");

  if (newAssignee && newAssignee.userId !== requester.userId) {
    const view = viewOf({ ...task, ...patch } as TaskRow, members);
    const outcome = await notifyMember(
      supabase,
      orgId,
      newAssignee.userId,
      newTasksText([view], { byName: requester.name, now, timeZone }),
      now,
      startButton(),
    );
    if (outcome === "sent") said.push(`I've told ${newAssignee.name} on WhatsApp.`);
  }
  return say(said.join("\n"));
}

async function deleteFromCommand(ctx: Context, number: number): Promise<Reply[]> {
  const { supabase, orgId, requester } = ctx;
  const task = await findTask(supabase, orgId, { number });
  if (!task) return say(taskMissingText(number));
  if (!isAdminRole(requester.role) && task.created_by !== requester.userId) {
    return say("Only the person who gave a task, or an admin, can delete it.");
  }
  const { error } = await supabase.from("team_tasks").delete().eq("id", task.id);
  if (error) return say("I couldn't delete that task just now. Please try again in a minute.");
  return say(`🗑 Deleted #${task.number} ${task.title}.`);
}

// --- One by one -----------------------------------------------------------

async function checkinState(supabase: Client, orgId: string, userId: string) {
  const { data } = await supabase
    .from("team_whatsapp")
    .select("checkin_queue, checkin_total, checkin_done")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return {
    queue: (data?.checkin_queue ?? []) as string[],
    total: data?.checkin_total ?? 0,
    done: data?.checkin_done ?? 0,
  };
}

async function saveCheckin(
  supabase: Client,
  orgId: string,
  userId: string,
  state: { queue: string[]; total: number; done: number },
) {
  await supabase
    .from("team_whatsapp")
    .update({ checkin_queue: state.queue, checkin_total: state.total, checkin_done: state.done })
    .eq("org_id", orgId)
    .eq("user_id", userId);
}

/** The next question of the round, or the end of it. */
async function nextQuestion(
  ctx: Context,
  person: TeamMember,
  state: { queue: string[]; total: number; done: number },
  prefix: string,
): Promise<Reply> {
  const { supabase, orgId, members, timeZone, now } = ctx;
  // Tasks closed or deleted since the round started are skipped.
  while (state.queue.length) {
    const task = await findTask(supabase, orgId, { id: state.queue[0] });
    if (task && task.status === "open") {
      await saveCheckin(supabase, orgId, person.userId, state);
      const question = checkinText(viewOf(task, members), {
        position: Math.max(1, state.total - state.queue.length + 1),
        total: Math.max(state.total, state.queue.length),
        now,
        timeZone,
      });
      const text = prefix ? `${prefix}\n\n${question}` : question;
      return { text: text.slice(0, BUTTON_BODY_MAX), buttons: checkinButtons(task.id) };
    }
    state.queue.shift();
  }
  await saveCheckin(supabase, orgId, person.userId, { queue: [], total: 0, done: 0 });
  const end = state.total > 0 ? checkinFinishedText(state.done, state.total) : noOpenTasksText();
  return { text: prefix ? `${prefix}\n\n${end}` : end };
}

/** Starts a round for this person: every open task, one question at a time. */
async function startCheckin(ctx: Context, person: TeamMember): Promise<Reply | null> {
  const tasks = checkinOrder(await openTasks(ctx.supabase, ctx.orgId, person.userId, ctx.members));
  if (tasks.length === 0) return null;
  const queue = tasks.map((task) => task.id as string);
  return nextQuestion(ctx, person, { queue, total: queue.length, done: 0 }, "");
}

async function checkinFromCommand(ctx: Context, who: string | null): Promise<Reply[]> {
  const { requester, members, supabase, orgId, now } = ctx;
  if (!who) {
    const first = await startCheckin(ctx, requester);
    return [first ?? { text: noOpenTasksText() }];
  }
  const match = matchMember(who, members, requester);
  if ("missing" in match) return say(notFoundText(match.missing, members));
  if ("choices" in match) return say(which(match.choices, `ask ${match.choices[0].name}`));
  const person = match.member;
  if (person.userId === requester.userId) return checkinFromCommand(ctx, null);
  if (!isAdminRole(requester.role))
    return say("Only owners and admins can start a round for someone else.");

  const open = await openTasks(supabase, orgId, person.userId, members);
  if (open.length === 0) return say(`🎉 ${person.name} has no open tasks.`);
  const outcome = await notifyMember(
    supabase,
    orgId,
    person.userId,
    `👋 ${requester.name} wants an update on your ${open.length} open task${open.length === 1 ? "" : "s"}. Tap *Start* and I'll go through them with you one by one.`,
    now,
    startButton(),
  );
  const first = person.name.split(" ")[0];
  switch (outcome) {
    case "sent":
      return say(
        `✅ I've asked ${first} to go through their ${open.length} open tasks. I'll tell you when they finish one.`,
      );
    case "not_linked":
      return say(
        `${first} hasn't connected WhatsApp yet. Ask them to open the Team & Tasks page and tap *Connect my WhatsApp*.`,
      );
    case "window_closed":
      return say(
        `WhatsApp only lets me message people who wrote to me in the last 24 hours. Ask ${first} to send *hi* to this number, then try again.`,
      );
    default:
      return say(`I couldn't reach ${first} on WhatsApp just now. Please try again in a minute.`);
  }
}

async function answerCheckin(
  ctx: Context,
  action: "done" | "later" | "help",
  taskId: string | null,
): Promise<Reply[]> {
  const { supabase, orgId, requester, members, now } = ctx;
  const state = await checkinState(supabase, orgId, requester.userId);
  const id = taskId ?? state.queue[0] ?? null;
  if (!id) return say(noOpenTasksText());
  const task = await findTask(supabase, orgId, { id });

  let prefix = "";
  if (!task || task.status !== "open") {
    prefix = task ? `#${task.number} was already closed.` : "That task was deleted.";
  } else if (action === "done") {
    prefix = await completeTeamTask(supabase, {
      orgId,
      requester,
      members,
      id,
      timeZone: ctx.timeZone,
    });
    if (prefix.startsWith("✅")) state.done += 1;
  } else if (action === "later") {
    prefix = `⏰ OK, #${task.number} stays open for later.`;
  } else {
    await supabase
      .from("team_tasks")
      .update({ help_requested_at: new Date(now).toISOString() })
      .eq("id", task.id);
    const view = viewOf(task, members);
    // Whoever gave it; for their own tasks, the owners and admins.
    const helpers = (
      task.created_by && task.created_by !== requester.userId
        ? members.filter((member) => member.userId === task.created_by)
        : members.filter((member) => isAdminRole(member.role) && member.userId !== requester.userId)
    ).slice(0, 3);
    const told: string[] = [];
    for (const helper of helpers) {
      const outcome = await notifyMember(
        supabase,
        orgId,
        helper.userId,
        helpRequestText(view, requester.name),
        now,
      );
      if (outcome === "sent") told.push(helper.name.split(" ")[0]);
    }
    prefix = told.length
      ? `🙋 I've told ${told.join(" and ")} you need help with #${task.number}.`
      : `🙋 Noted. #${task.number} is marked as needing help on the Tasks page.`;
  }

  state.queue = state.queue.filter((queued) => queued !== id);
  if (state.queue.length === 0 && state.total === 0) return say(prefix);
  return [await nextQuestion(ctx, requester, state, prefix)];
}

// --- Attendance -------------------------------------------------------------

async function punch(ctx: Context, direction: "in" | "out"): Promise<Reply[]> {
  const { supabase, orgId, requester, members, timeZone, now } = ctx;
  const day = localDate(now, timeZone);
  const nowIso = new Date(now).toISOString();
  const { data: today } = await supabase
    .from("team_attendance")
    .select("in_at, out_at")
    .eq("org_id", orgId)
    .eq("user_id", requester.userId)
    .eq("day", day)
    .maybeSingle();
  const open = await openTasks(supabase, orgId, requester.userId, members);

  if (direction === "in") {
    if (!today) {
      const { error } = await supabase
        .from("team_attendance")
        .insert({ org_id: orgId, user_id: requester.userId, day, in_at: nowIso });
      if (error) return say("I couldn't note that just now. Please try again in a minute.");
    } else if (today.out_at) {
      // Back after leaving: the day carries on.
      await supabase
        .from("team_attendance")
        .update({ out_at: null })
        .eq("org_id", orgId)
        .eq("user_id", requester.userId)
        .eq("day", day);
    }
    const text = punchInText({
      name: requester.name,
      at: today ? Date.parse(today.in_at) : now,
      already: Boolean(today && !today.out_at),
      openTasks: open.length,
      timeZone,
    });
    return say(text, open.length ? startButton() : undefined);
  }

  if (today) {
    await supabase
      .from("team_attendance")
      .update({ out_at: nowIso })
      .eq("org_id", orgId)
      .eq("user_id", requester.userId)
      .eq("day", day);
  } else {
    await supabase
      .from("team_attendance")
      .insert({ org_id: orgId, user_id: requester.userId, day, in_at: nowIso, out_at: nowIso });
  }
  const done = await doneSince(
    supabase,
    orgId,
    requester.userId,
    startOfPeriod(now, 1, timeZone),
    members,
  );
  return say(
    punchOutText({
      name: requester.name,
      inAt: today ? Date.parse(today.in_at) : null,
      outAt: now,
      doneToday: done.length,
      openTasks: open.length,
      timeZone,
    }),
  );
}

// --- Everything else --------------------------------------------------------

async function execute(ctx: Context, command: TeamCommand): Promise<Reply[]> {
  const { supabase, orgId, requester, members, timeZone, now } = ctx;
  const admin = isAdminRole(requester.role);
  const today = startOfPeriod(now, 1, timeZone);

  switch (command.kind) {
    case "help":
      return say(helpText({ name: requester.name, isAdmin: admin }));

    case "reply":
      return say(`${command.text}\n\nType *help* to see what I can do.`);

    case "pause": {
      await supabase
        .from("team_whatsapp")
        .update({ paused_until: new Date(now + PAUSE_MINUTES * 60_000).toISOString() })
        .eq("org_id", orgId)
        .eq("user_id", requester.userId);
      return say(pausedText());
    }

    case "digest": {
      await supabase
        .from("team_whatsapp")
        .update({ digest: command.on })
        .eq("org_id", orgId)
        .eq("user_id", requester.userId);
      return say(
        command.on
          ? "🌙 Evening wrap-up is on. You'll get today's numbers at 8 pm."
          : "🌙 Evening wrap-up is off. Type *digest on* to get it back.",
      );
    }

    case "report": {
      const stats = await teamStats(supabase, orgId, members, command.days, timeZone, now);
      const rowOf = (member: TeamMember) =>
        stats.rows.find((row) => row.userId === member.userId) ?? {
          userId: member.userId,
          name: member.name,
          replies: 0,
          answered: 0,
          medianSeconds: null,
          tasksDone: 0,
          tasksOpen: 0,
          tasksOverdue: 0,
        };
      if (!command.member) {
        return say(
          admin
            ? teamReportText(stats.rows, stats.totals, command.days)
            : memberReportText(rowOf(requester), command.days),
        );
      }
      const match = matchMember(command.member, members, requester);
      if ("missing" in match) return say(notFoundText(match.missing, members));
      if ("choices" in match) return say(which(match.choices, `report ${match.choices[0].name}`));
      if (match.member.userId !== requester.userId && !admin) return say(reportNotAllowedText());
      return say(memberReportText(rowOf(match.member), command.days));
    }

    case "tasks": {
      const who = command.who.trim().toLowerCase();
      const own = async (prefix = ""): Promise<Reply[]> => {
        const [open, done] = await Promise.all([
          openTasks(supabase, orgId, requester.userId, members),
          doneSince(supabase, orgId, requester.userId, today, members),
        ]);
        const text = `${prefix}${tasksText(open, {
          now,
          timeZone,
          heading: "Your open tasks",
          showAssignee: false,
          doneToday: done,
        })}`;
        return say(text, open.length ? startButton() : undefined);
      };
      if (who === "all" || who === "everyone" || who === "team") {
        if (!admin) return own(`${tasksNotAllowedText()}\n\n`);
        const [open, done] = await Promise.all([
          openTasks(supabase, orgId, null, members),
          doneSince(supabase, orgId, null, today, members),
        ]);
        return say(
          tasksText(open, {
            now,
            timeZone,
            heading: "Everyone's open tasks",
            showAssignee: true,
            doneToday: done,
          }),
        );
      }
      const match = matchMember(who === "me" ? null : command.who, members, requester);
      if ("missing" in match) return say(notFoundText(match.missing, members));
      if ("choices" in match) return say(which(match.choices, `tasks ${match.choices[0].name}`));
      if (match.member.userId === requester.userId) return own();
      if (!admin) return own(`${tasksNotAllowedText()}\n\n`);
      const [open, done] = await Promise.all([
        openTasks(supabase, orgId, match.member.userId, members),
        doneSince(supabase, orgId, match.member.userId, today, members),
      ]);
      return say(
        tasksText(open, {
          now,
          timeZone,
          heading: `${match.member.name}'s open tasks`,
          showAssignee: false,
          doneToday: done,
        }),
      );
    }

    case "complete":
      return say(
        await completeTeamTask(supabase, {
          orgId,
          requester,
          members,
          number: command.number,
          timeZone,
        }),
      );

    case "create":
      return createFromCommand(ctx, command);

    case "update":
      return updateFromCommand(ctx, command);

    case "delete":
      return deleteFromCommand(ctx, command.number);

    case "checkin":
      return checkinFromCommand(ctx, command.who);

    case "punch":
      return punch(ctx, command.direction);

    case "attendance": {
      if (!admin) return say(attendanceNotAllowedText());
      const rows = await attendanceRows(supabase, orgId, members, localDate(now, timeZone));
      return say(attendanceText(rows, timeZone, now));
    }
  }
}

// ---------------------------------------------------------------------------
// Two automations must never talk to each other
// ---------------------------------------------------------------------------

const digitsOnly = (value: string | null | undefined): string => (value ?? "").replace(/\D/g, "");

/**
 * Whether a message arriving on a business number here is some workspace's
 * team assistant writing to its team member, whose own WhatsApp happens to
 * be this business number. Answering it with this number's chatbot or AI
 * starts a loop: each side replies to the other, forever.
 */
export async function isTeamAssistantEcho(
  supabase: Client,
  senderWaId: string,
  receivingDisplayNumber: string | null | undefined,
): Promise<boolean> {
  const receiving = digitsOnly(receivingDisplayNumber);
  if (!receiving) return false;
  try {
    const { data: links, error } = await supabase
      .from("team_whatsapp")
      .select("org_id")
      .eq("wa_id", receiving)
      .limit(20);
    if (error || !links?.length) return false;
    const { data: numbers } = await supabase
      .from("waba_connections")
      .select("display_phone_number")
      .in(
        "org_id",
        links.map((link) => link.org_id),
      )
      .eq("status", "active");
    return (numbers ?? []).some((row) => digitsOnly(row.display_phone_number) === senderWaId);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// The webhook's entry point
// ---------------------------------------------------------------------------

/**
 * Handles a message from a team member's own WhatsApp, and returns true
 * when it did: the webhook then skips everything meant for customers (the
 * contact list, the chatbot, campaigns). Never throws: anything going wrong
 * here must not cost a real customer their answer.
 */
export async function routeTeamMessage(
  supabase: Client,
  input: {
    orgId: string;
    connectionId: string;
    waId: string;
    waMessageId: string;
    text: string;
    buttonId?: string | null;
  },
): Promise<boolean> {
  try {
    return await route(supabase, input);
  } catch (error) {
    console.error("Team assistant failed", error);
    return false;
  }
}

async function route(
  supabase: Client,
  input: {
    orgId: string;
    connectionId: string;
    waId: string;
    waMessageId: string;
    text: string;
    buttonId?: string | null;
  },
): Promise<boolean> {
  const { orgId, connectionId, waId } = input;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const text = input.text.trim();
  const button = readButton(input.buttonId);

  const code = text && !button ? readLinkCode(text) : null;
  const pending = code
    ? (
        await supabase
          .from("team_whatsapp")
          .select("user_id, link_code_expires_at")
          .eq("org_id", orgId)
          .eq("link_code", code)
          .maybeSingle()
      ).data
    : null;

  let link: { user_id: string; paused_until: string | null; checkin_queue: string[] } | null = null;
  if (!pending) {
    const { data, error } = await supabase
      .from("team_whatsapp")
      .select("user_id, paused_until, checkin_queue")
      .eq("org_id", orgId)
      .eq("wa_id", waId)
      .maybeSingle();
    // No table yet (the update has not been run) or not a team number.
    if (error || !data) return false;
    link = data;
  }

  // Customer mode: everything goes to the chatbot, except the word that ends it.
  const paused = Boolean(link?.paused_until && Date.parse(link.paused_until) > now);
  if (paused && !isResume(text) && !button) return false;

  const userId = pending?.user_id ?? link?.user_id ?? null;
  const reply = async (message: Reply) => {
    await sendTo(supabase, orgId, connectionId, waId, message);
    await supabase
      .from("team_assistant_log")
      .insert({
        org_id: orgId,
        user_id: userId,
        direction: "out",
        body: message.text.slice(0, 4000),
      });
  };

  // Meta delivers some messages twice. The second copy is recognised here
  // and dropped, so a list never becomes its tasks twice.
  const { error: logError } = await supabase.from("team_assistant_log").insert({
    org_id: orgId,
    user_id: userId,
    wa_message_id: input.waMessageId,
    direction: "in",
    body: text.slice(0, 4000),
  });
  if (logError?.code === "23505") return true;

  // Something answering this number automatically (another bot) would run
  // up messages and AI calls without end. Past the limit, nothing is sent.
  if (userId) {
    const { count } = await supabase
      .from("team_assistant_log")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("user_id", userId)
      .eq("direction", "in")
      .gte("created_at", new Date(now - 60_000).toISOString());
    if ((count ?? 0) > RATE_LIMIT_PER_MINUTE) {
      if (count === RATE_LIMIT_PER_MINUTE + 1) await reply({ text: slowDownText() });
      return true;
    }
  }

  const members = await loadTeam(supabase, orgId);

  if (pending) {
    const person = members.find((member) => member.userId === pending.user_id);
    if (!person) return false;
    if (!pending.link_code_expires_at || Date.parse(pending.link_code_expires_at) < now) {
      await supabase
        .from("team_whatsapp")
        .update({ link_code: null, link_code_expires_at: null })
        .eq("org_id", orgId)
        .eq("user_id", pending.user_id);
      await reply({
        text: "That code has expired. Open the Team & Tasks page and tap *Connect my WhatsApp* for a new one.",
      });
      return true;
    }
    // A number belongs to one person: whoever proved it last.
    await supabase
      .from("team_whatsapp")
      .update({ wa_id: null, linked_at: null })
      .eq("org_id", orgId)
      .eq("wa_id", waId)
      .neq("user_id", pending.user_id);
    await supabase
      .from("team_whatsapp")
      .update({
        wa_id: waId,
        connection_id: connectionId,
        linked_at: nowIso,
        last_inbound_at: nowIso,
        link_code: null,
        link_code_expires_at: null,
        paused_until: null,
      })
      .eq("org_id", orgId)
      .eq("user_id", pending.user_id);
    await reply({ text: linkedText(person.name, isAdminRole(person.role)) });
    return true;
  }

  const requester = members.find((member) => member.userId === link?.user_id);
  if (!requester) {
    // Removed from the team since: their number is a customer's again.
    await supabase.from("team_whatsapp").delete().eq("org_id", orgId).eq("wa_id", waId);
    return false;
  }

  await supabase
    .from("team_whatsapp")
    .update({ last_inbound_at: nowIso, paused_until: null, connection_id: connectionId })
    .eq("org_id", orgId)
    .eq("user_id", requester.userId);

  if (paused && !button) {
    await reply({ text: resumedText() });
    return true;
  }

  const timeZone = await timeZoneOf(supabase, orgId);
  const ctx: Context = { supabase, orgId, requester, members, timeZone, now };

  let answers: Reply[];
  try {
    if (button?.action === "start") {
      answers = await checkinFromCommand(ctx, null);
    } else if (button) {
      answers = await answerCheckin(ctx, button.action, button.taskId);
    } else if (!text) {
      answers = say(typedOnlyText());
    } else {
      // In the middle of a round, "done" and "later" answer the task asked about.
      const word = link?.checkin_queue?.length ? checkinWord(text) : null;
      answers = word
        ? await answerCheckin(ctx, word, null)
        : await execute(
            ctx,
            await understand(supabase, { orgId, requester, members, timeZone, now, text }),
          );
    }
  } catch (error) {
    console.error("Team assistant command failed", error);
    answers = say("Something went wrong on my side. Please try again in a minute.");
  }
  for (const answer of answers) await reply(answer);
  return true;
}

// ---------------------------------------------------------------------------
// Reminders and the evening wrap-up, from the every-minute heartbeat
// ---------------------------------------------------------------------------

export async function dispatchTaskReminders(): Promise<{ sent: number; skipped: number }> {
  const supabase = createAdminClient();
  const now = Date.now();
  // Meetings a little before they start; everything else when it is due.
  const { data: due, error } = await supabase
    .from("team_tasks")
    .select(TASK_COLUMNS)
    .eq("status", "open")
    .is("reminded_at", null)
    .lte("due_at", new Date(now + MEETING_LEAD_MINUTES * 60_000).toISOString())
    .gte("due_at", new Date(now - REMINDER_LATE_MS).toISOString())
    .order("due_at")
    .limit(200);
  // Before the database update is run there is no table, and nothing to do.
  if (error || !due) return { sent: 0, skipped: 0 };

  const ready = (due as TaskRow[]).filter(
    (task) => task.category === "meeting" || Date.parse(task.due_at as string) <= now,
  );
  let sent = 0;
  let skipped = 0;
  if (ready.length === 0) return { sent, skipped };

  // Marked first: a send that fails or is not allowed is not retried
  // every minute for twelve hours.
  await supabase
    .from("team_tasks")
    .update({ reminded_at: new Date(now).toISOString() })
    .in(
      "id",
      ready.map((task) => task.id),
    );

  // One message per person, however many fell due in the same minute.
  const groups = new Map<string, TaskRow[]>();
  for (const task of ready) {
    if (!task.assigned_to) {
      skipped += 1;
      continue;
    }
    const key = `${task.org_id}:${task.assigned_to}`;
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  const zones = new Map<string, string>();
  for (const tasks of groups.values()) {
    const { org_id: orgId, assigned_to: userId } = tasks[0];
    if (!zones.has(orgId)) zones.set(orgId, await timeZoneOf(supabase, orgId));
    const timeZone = zones.get(orgId) as string;
    const views = tasks.map((task) => viewOf(task, []));
    const outcome =
      views.length === 1
        ? await notifyMember(
            supabase,
            orgId,
            userId as string,
            `${reminderText(views[0], now, timeZone)}${views[0].repeat ? ` 🔁 ${repeatLabel(views[0].repeat)}` : ""}`,
            now,
            checkinButtons(tasks[0].id),
          )
        : await notifyMember(
            supabase,
            orgId,
            userId as string,
            remindersText(views, now, timeZone),
            now,
            startButton(),
          );
    if (outcome === "sent") sent += tasks.length;
    else skipped += tasks.length;
  }
  return { sent, skipped };
}

/** 8 pm local: today's numbers to each owner and admin who wants them. */
export async function dispatchTeamDigests(): Promise<{ sent: number }> {
  const supabase = createAdminClient();
  const now = Date.now();
  const { data: links, error } = await supabase
    .from("team_whatsapp")
    .select("org_id, user_id, digest_sent_on")
    .eq("digest", true)
    .not("wa_id", "is", null)
    .gte("last_inbound_at", new Date(now - 24 * 3600_000).toISOString())
    .limit(500);
  if (error || !links?.length) return { sent: 0 };

  let sent = 0;
  const byOrg = new Map<string, typeof links>();
  for (const link of links) byOrg.set(link.org_id, [...(byOrg.get(link.org_id) ?? []), link]);

  for (const [orgId, orgLinks] of byOrg) {
    const timeZone = await timeZoneOf(supabase, orgId);
    const waiting = orgLinks.filter((link) => digestDue(now, timeZone, link.digest_sent_on));
    if (waiting.length === 0) continue;
    const members = await loadTeam(supabase, orgId);
    const admins = waiting.filter((link) =>
      members.some((member) => member.userId === link.user_id && isAdminRole(member.role)),
    );
    const day = localDate(now, timeZone);
    // Marked for everyone due, admin or not, so nobody is looked at again today.
    await supabase
      .from("team_whatsapp")
      .update({ digest_sent_on: day })
      .eq("org_id", orgId)
      .in(
        "user_id",
        waiting.map((link) => link.user_id),
      );
    if (admins.length === 0) continue;

    const [stats, attendance] = await Promise.all([
      teamStats(supabase, orgId, members, 1, timeZone, now),
      attendanceRows(supabase, orgId, members, day),
    ]);
    const text = digestText({
      rows: stats.rows,
      totals: stats.totals,
      present: attendance.filter((row) => row.inAt).length,
      teamSize: members.length,
    });
    for (const link of admins) {
      if ((await notifyMember(supabase, orgId, link.user_id, text, now)) === "sent") sent += 1;
    }
  }
  return { sent };
}
