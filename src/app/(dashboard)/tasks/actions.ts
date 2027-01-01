"use server";

import { randomInt } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireFeature } from "@/lib/org";
import {
  checkinButtons,
  guessCategory,
  guessPriority,
  guessRepeat,
  isAdminRole,
  isCategory,
  LINK_CODE_MINUTES,
  LIST_MAX,
  localToUtc,
  specFromText,
  splitTaskList,
  TITLE_MAX,
  type Category,
  type NotifyOutcome,
  type Priority,
  type Repeat,
} from "@/lib/team-assistant";
import {
  completeTeamTask,
  createTeamTask,
  createTeamTasks,
  loadTeam,
  notifyMember,
  timeZoneOf,
} from "@/lib/team-assistant-server";
import type { ActionResult } from "../actions";

const NOT_READY =
  "Team & Tasks is still being switched on for your account. Please try again in a few minutes.";

/**
 * A six-digit code the member sends from their own WhatsApp. Sending it
 * is what proves the number is theirs; typing a number in a box would
 * not, and a wrong number would hand team reports to a stranger.
 */
export async function startWhatsappLink(): Promise<
  ActionResult & { code?: string; expiresAt?: string }
> {
  const { orgId, user } = await requireFeature("tasks");
  const admin = createAdminClient();
  const expiresAt = new Date(Date.now() + LINK_CODE_MINUTES * 60_000).toISOString();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const { error } = await admin
      .from("team_whatsapp")
      .upsert(
        { org_id: orgId, user_id: user.id, link_code: code, link_code_expires_at: expiresAt },
        { onConflict: "org_id,user_id" },
      );
    if (!error) return { ok: true, code, expiresAt };
    // Someone else in the workspace holds this code right now: pick another.
    if (error.code === "23505") continue;
    console.error("Could not start a WhatsApp link", error);
    return { ok: false, error: NOT_READY };
  }
  return { ok: false, error: "Please try again." };
}

/** Whether this person's number is connected yet; the page asks while it waits. */
export async function whatsappLinkStatus(): Promise<{ linked: boolean }> {
  const { orgId, user } = await requireFeature("tasks");
  const supabase = await createClient();
  const { data } = await supabase
    .from("team_whatsapp")
    .select("wa_id")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle();
  return { linked: Boolean(data?.wa_id) };
}

export async function unlinkWhatsapp(userId?: string): Promise<ActionResult> {
  const { orgId, user, role } = await requireFeature("tasks");
  const target = userId || user.id;
  if (target !== user.id && !isAdminRole(role)) {
    return { ok: false, error: "Only owners and admins can disconnect someone else." };
  }
  const { error } = await createAdminClient()
    .from("team_whatsapp")
    .delete()
    .eq("org_id", orgId)
    .eq("user_id", target);
  if (error) return { ok: false, error: NOT_READY };
  revalidatePath("/tasks");
  return { ok: true, message: "Disconnected. Messages from that number now go to your chatbot." };
}

const readRepeat = (value: unknown): Repeat | null =>
  value === "daily" || value === "weekly" || value === "monthly" ? value : null;

function toldText(number: string, name: string, notified: NotifyOutcome): string {
  switch (notified) {
    case "sent":
      return `${number} added. ${name} was told on WhatsApp.`;
    case "window_closed":
      return `${number} added. ${name} will see it when they next message the assistant. WhatsApp only allows messages to people who wrote in the last 24 hours.`;
    case "not_linked":
      return `${number} added. ${name} hasn't connected WhatsApp, so they'll see it here.`;
    default:
      return `${number} added.`;
  }
}

export async function addTask(input: {
  title: string;
  assigneeId: string;
  due: string;
  /** A box, or "" to pick one from the words. */
  category?: string;
  urgent?: boolean;
  repeat?: string;
}): Promise<ActionResult> {
  const { orgId, user, role } = await requireFeature("tasks");
  const supabase = await createClient();

  const title = String(input.title ?? "").trim();
  if (!title) return { ok: false, error: "Write what the task is." };
  if (title.length > TITLE_MAX) {
    return { ok: false, error: `Keep the task under ${TITLE_MAX} characters.` };
  }

  const [members, timeZone] = await Promise.all([
    loadTeam(supabase, orgId),
    timeZoneOf(supabase, orgId),
  ]);
  const requester = members.find((member) => member.userId === user.id);
  if (!requester) return { ok: false, error: "You are not on this team." };
  const assignee = members.find((member) => member.userId === (input.assigneeId || user.id));
  if (!assignee) return { ok: false, error: "Pick someone on the team." };
  if (assignee.userId !== user.id && !isAdminRole(role)) {
    return { ok: false, error: "Only owners and admins can give tasks to other people." };
  }

  let dueAt: number | null = null;
  if (input.due) {
    dueAt = localToUtc(String(input.due), timeZone);
    if (dueAt === null) return { ok: false, error: "That date doesn't look right." };
  }

  const created = await createTeamTask(supabase, {
    orgId,
    requester,
    assignee,
    members,
    title,
    dueAt,
    category: isCategory(input.category) ? input.category : guessCategory(title),
    priority: input.urgent ? "urgent" : guessPriority(title),
    repeat: readRepeat(input.repeat) ?? guessRepeat(title),
    source: "web",
    timeZone,
  });
  if (!created.ok) return { ok: false, error: NOT_READY };

  revalidatePath("/tasks");
  return {
    ok: true,
    message: toldText(
      `Task #${created.task.number}`,
      assignee.name.split(" ")[0],
      created.notified,
    ),
  };
}

/** A pasted list: one task per line, numbered in order, each in its box. */
export async function addTaskList(input: {
  text: string;
  assigneeId: string;
  category?: string;
}): Promise<ActionResult> {
  const { orgId, user, role } = await requireFeature("tasks");
  const supabase = await createClient();

  const text = String(input.text ?? "");
  const list = splitTaskList(text);
  // Without numbers or a heading, every non-empty line is still a task here:
  // the box says it is a list.
  const items = list
    ? list.items
    : text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({ text: line, category: null as Category | null }));
  if (items.length === 0) return { ok: false, error: "Paste at least one task, one per line." };
  if (items.length > LIST_MAX) {
    return { ok: false, error: `Up to ${LIST_MAX} tasks at a time, please.` };
  }

  const members = await loadTeam(supabase, orgId);
  const requester = members.find((member) => member.userId === user.id);
  if (!requester) return { ok: false, error: "You are not on this team." };
  const assignee = members.find((member) => member.userId === (input.assigneeId || user.id));
  if (!assignee) return { ok: false, error: "Pick someone on the team." };
  if (assignee.userId !== user.id && !isAdminRole(role)) {
    return { ok: false, error: "Only owners and admins can give tasks to other people." };
  }

  const chosen = isCategory(input.category) ? input.category : null;
  const created = await createTeamTasks(supabase, {
    orgId,
    requester,
    members,
    source: "web",
    timeZone: await timeZoneOf(supabase, orgId),
    tasks: items
      .map((item) => ({ item, spec: specFromText(item.text) }))
      .filter(({ spec }) => spec.title)
      .map(({ item, spec }) => ({
        title: spec.title,
        assignee,
        dueAt: null,
        category: chosen ?? item.category ?? spec.category,
        priority: spec.priority,
        repeat: spec.repeat,
      })),
  });
  if (!created.ok) return { ok: false, error: NOT_READY };

  revalidatePath("/tasks");
  const first = created.tasks[0].number;
  const last = created.tasks[created.tasks.length - 1].number;
  const range =
    created.tasks.length === 1
      ? `Task #${first}`
      : `${created.tasks.length} tasks (#${first}–#${last})`;
  return {
    ok: true,
    message: toldText(range, assignee.name.split(" ")[0], created.notices[0]?.outcome ?? "self"),
  };
}

/** Moves a task to another box, or marks it urgent or not. */
export async function changeTask(
  id: string,
  change: { category?: string; priority?: string },
): Promise<ActionResult> {
  const { orgId, user, role } = await requireFeature("tasks");
  const supabase = await createClient();
  const { data: task } = await supabase
    .from("team_tasks")
    .select("id, number, assigned_to, created_by")
    .eq("org_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (!task) return { ok: false, error: "That task is gone." };
  if (!isAdminRole(role) && task.assigned_to !== user.id && task.created_by !== user.id) {
    return {
      ok: false,
      error: "Only the person it's for, who gave it, or an admin can change it.",
    };
  }
  const patch: { category?: Category; priority?: Priority } = {};
  if (isCategory(change.category)) patch.category = change.category;
  if (change.priority === "urgent" || change.priority === "normal")
    patch.priority = change.priority;
  if (!patch.category && !patch.priority) return { ok: false, error: "Nothing to change." };
  const { error } = await supabase.from("team_tasks").update(patch).eq("id", task.id);
  if (error) return { ok: false, error: NOT_READY };
  revalidatePath("/tasks");
  return { ok: true, message: `Task #${task.number} updated.` };
}

export async function finishTask(number: number): Promise<ActionResult> {
  const { orgId, user } = await requireFeature("tasks");
  const supabase = await createClient();
  const members = await loadTeam(supabase, orgId);
  const requester = members.find((member) => member.userId === user.id);
  if (!requester) return { ok: false, error: "You are not on this team." };

  const result = await completeTeamTask(supabase, { orgId, requester, members, number });
  revalidatePath("/tasks");
  // The WhatsApp wording, without WhatsApp's *bold* marks.
  return result.startsWith("✅")
    ? { ok: true, message: `Task #${number} is done.` }
    : { ok: false, error: result.replace(/\*/g, "") };
}

export async function reopenTask(id: string): Promise<ActionResult> {
  const { orgId, user, role } = await requireFeature("tasks");
  const supabase = await createClient();
  const { data: task } = await supabase
    .from("team_tasks")
    .select("id, number, title, due_at, assigned_to, created_by")
    .eq("org_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (!task) return { ok: false, error: "That task is gone." };
  if (!isAdminRole(role) && task.assigned_to !== user.id && task.created_by !== user.id) {
    return {
      ok: false,
      error: "Only the person it's for, who gave it, or an admin can change it.",
    };
  }
  const { error } = await supabase
    .from("team_tasks")
    .update({ status: "open", done_at: null, done_by: null })
    .eq("id", task.id);
  if (error) return { ok: false, error: "Couldn't reopen it. Please try again." };
  revalidatePath("/tasks");
  return { ok: true, message: `Task #${task.number} is open again.` };
}

export async function removeTask(id: string): Promise<ActionResult> {
  const { orgId } = await requireFeature("tasks");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("team_tasks")
    .delete()
    .eq("org_id", orgId)
    .eq("id", id)
    .select("id");
  if (error || !data?.length) {
    return { ok: false, error: "Only the person who gave a task, or an admin, can delete it." };
  }
  revalidatePath("/tasks");
  return { ok: true, message: "Task deleted." };
}

/** Nudges the person a task is for, when WhatsApp allows it. */
export async function nudgeTask(id: string): Promise<ActionResult> {
  const { orgId, user } = await requireFeature("tasks");
  const supabase = await createClient();
  const [{ data: task }, members] = await Promise.all([
    supabase
      .from("team_tasks")
      .select("number, title, assigned_to, status")
      .eq("org_id", orgId)
      .eq("id", id)
      .maybeSingle(),
    loadTeam(supabase, orgId),
  ]);
  if (!task || task.status !== "open" || !task.assigned_to) {
    return { ok: false, error: "That task is not open." };
  }
  const by = members.find((member) => member.userId === user.id)?.name ?? "Your team";
  const outcome = await notifyMember(
    supabase,
    orgId,
    task.assigned_to,
    `👋 ${by} is asking about *#${task.number} ${task.title}*.\nHow is it going?`,
    Date.now(),
    checkinButtons(id),
  );
  if (outcome === "sent") return { ok: true, message: "Reminder sent on WhatsApp." };
  if (outcome === "not_linked") {
    return { ok: false, error: "They haven't connected WhatsApp yet." };
  }
  if (outcome === "window_closed") {
    return {
      ok: false,
      error:
        "WhatsApp only allows a message to people who wrote to the assistant in the last 24 hours. Ask them to send “hi” to the business number.",
    };
  }
  return { ok: false, error: "The message didn't go through. Please try again in a minute." };
}
