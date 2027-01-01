"use client";

import { useState, useTransition } from "react";
import { BellRing, Check, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Badge, Card } from "@/components/ui/primitives";
import {
  CATEGORIES,
  categoryInfo,
  dueLabel,
  LIST_MAX,
  repeatLabel,
  TITLE_MAX,
  type Category,
  type Priority,
  type Repeat,
  type TeamMember,
} from "@/lib/team-assistant";
import {
  addTask,
  addTaskList,
  changeTask,
  finishTask,
  nudgeTask,
  removeTask,
  reopenTask,
} from "./actions";

export interface BoardTask {
  id: string;
  number: number;
  title: string;
  dueAt: string | null;
  status: "open" | "done";
  doneAt: string | null;
  source: "web" | "whatsapp";
  assignedTo: string | null;
  assigneeName: string | null;
  createdBy: string | null;
  creatorName: string | null;
  category: Category;
  priority: Priority;
  repeat: Repeat | null;
  needsHelp: boolean;
}

type Tab = "mine" | "everyone" | "done";
type Mode = "one" | "list";

const INPUT =
  "w-full bg-white/5 border border-white/12 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-white/30 focus:outline-none focus:border-accent/50 transition-all";
const SMALL_SELECT =
  "bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-[12px] text-white/70 focus:outline-none focus:border-accent/50";

const LIST_PLACEHOLDER = `Paste your list, one task per line:
1) Call Sharma ji about the order
2) Post 2 reels on Instagram
3) Meeting with CA at 4pm
4) Run Meta ads for the new offer`;

export default function TaskBoard({
  tasks,
  members,
  meId,
  isAdmin,
  timeZone,
  now,
}: {
  tasks: BoardTask[];
  members: TeamMember[];
  meId: string;
  isAdmin: boolean;
  timeZone: string;
  now: number;
}) {
  const [tab, setTab] = useState<Tab>("mine");
  const [mode, setMode] = useState<Mode>("one");
  const [box, setBox] = useState<Category | "all">("all");
  const [title, setTitle] = useState("");
  const [listText, setListText] = useState("");
  const [assignee, setAssignee] = useState(meId);
  const [due, setDue] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [urgent, setUrgent] = useState(false);
  const [repeat, setRepeat] = useState<Repeat | "">("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, startAdding] = useTransition();
  const [, startAction] = useTransition();

  const inTab = tasks.filter((task) =>
    tab === "done"
      ? task.status === "done" && (isAdmin || task.assignedTo === meId || task.createdBy === meId)
      : task.status === "open" && (tab === "everyone" ? true : task.assignedTo === meId),
  );
  const shown = box === "all" ? inTab : inTab.filter((task) => task.category === box);
  const ordered =
    tab === "done"
      ? shown
      : [...shown].sort((a, b) => {
          const urgency = Number(b.priority === "urgent") - Number(a.priority === "urgent");
          const left = a.dueAt ? Date.parse(a.dueAt) : Infinity;
          const right = b.dueAt ? Date.parse(b.dueAt) : Infinity;
          return urgency || left - right || a.number - b.number;
        });
  const boxes = CATEGORIES.map((info) => ({
    ...info,
    tasks: ordered.filter((task) => task.category === info.key),
  })).filter((group) => group.tasks.length > 0);
  const countIn = (key: Category) => inTab.filter((task) => task.category === key).length;
  const listLines = listText.split(/\r?\n/).filter((line) => line.trim()).length;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setNote(null);
    startAdding(async () => {
      const result =
        mode === "one"
          ? await addTask({ title, assigneeId: assignee, due, category, urgent, repeat })
          : await addTaskList({ text: listText, assigneeId: assignee, category });
      setNote({ ok: result.ok, text: (result.ok ? result.message : result.error) ?? "" });
      if (result.ok) {
        setTitle("");
        setListText("");
        setDue("");
        setUrgent(false);
        setRepeat("");
      }
    });
  };

  const run = (
    id: string,
    action: () => Promise<{ ok: boolean; error?: string; message?: string }>,
  ) => {
    setBusyId(id);
    setNote(null);
    startAction(async () => {
      const result = await action();
      setBusyId(null);
      setNote({ ok: result.ok, text: (result.ok ? result.message : result.error) ?? "" });
    });
  };

  const tabs: Array<[Tab, string]> = [
    ["mine", "My tasks"],
    ...(isAdmin ? ([["everyone", "Everyone"]] as Array<[Tab, string]>) : []),
    ["done", "Done"],
  ];

  const row = (task: BoardTask) => {
    const overdue = task.status === "open" && task.dueAt && Date.parse(task.dueAt) < now;
    const canChange = isAdmin || task.assignedTo === meId || task.createdBy === meId;
    const canDelete = isAdmin || task.createdBy === meId;
    const busy = busyId === task.id;
    return (
      <li key={task.id} className="flex items-start gap-3 py-3">
        {task.status === "open" ? (
          <button
            type="button"
            disabled={!canChange || busy}
            onClick={() => run(task.id, () => finishTask(task.number))}
            aria-label={`Mark task ${task.number} done`}
            className="mt-0.5 w-5 h-5 shrink-0 rounded-md border border-white/25 hover:border-accent flex items-center justify-center disabled:opacity-40"
          >
            {busy && <Loader2 className="w-3 h-3 animate-spin" />}
          </button>
        ) : (
          <span className="mt-0.5 w-5 h-5 shrink-0 rounded-md bg-accent/20 border border-accent/40 flex items-center justify-center">
            <Check className="w-3.5 h-3.5 text-accent-ink" />
          </span>
        )}
        <div className="flex-1 min-w-0">
          <p
            className={`text-[13.5px] break-words ${
              task.status === "done" ? "text-white/45 line-through" : "text-white"
            }`}
          >
            <span className="text-white/40 tabular-nums">#{task.number}</span> {task.title}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-white/45">
            {task.priority === "urgent" && task.status === "open" && (
              <Badge tone="red">Urgent</Badge>
            )}
            {task.needsHelp && task.status === "open" && <Badge tone="amber">Needs help</Badge>}
            {task.dueAt && (
              <span className={overdue ? "text-[#F87171]" : ""}>
                {overdue ? "Was due " : "Due "}
                {dueLabel(task.dueAt, now, timeZone)}
              </span>
            )}
            {task.repeat && <span>🔁 {repeatLabel(task.repeat)}</span>}
            {tab !== "mine" && task.assigneeName && <span>For {task.assigneeName}</span>}
            {task.creatorName && task.createdBy !== task.assignedTo && (
              <span>From {task.createdBy === meId ? "you" : task.creatorName}</span>
            )}
            {task.source === "whatsapp" && <Badge tone="green">WhatsApp</Badge>}
            {tab === "done" && (
              <span>
                {categoryInfo(task.category).emoji} {categoryInfo(task.category).label}
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {task.status === "open" && canChange && (
            <select
              value={task.category}
              disabled={busy}
              onChange={(event) =>
                run(task.id, () => changeTask(task.id, { category: event.target.value }))
              }
              aria-label={`Box for task ${task.number}`}
              title="Move to another box"
              className={`${SMALL_SELECT} hidden sm:block`}
            >
              {CATEGORIES.map((info) => (
                <option key={info.key} value={info.key} className="bg-[#0b1511]">
                  {info.emoji} {info.label}
                </option>
              ))}
            </select>
          )}
          {task.status === "open" && task.assignedTo && task.assignedTo !== meId && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(task.id, () => nudgeTask(task.id))}
              title="Ask them on WhatsApp"
              aria-label={`Remind about task ${task.number}`}
              className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/8"
            >
              <BellRing className="w-4 h-4" />
            </button>
          )}
          {task.status === "done" && canChange && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(task.id, () => reopenTask(task.id))}
              title="Open again"
              aria-label={`Reopen task ${task.number}`}
              className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/8"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Delete task #${task.number}?`)) {
                  run(task.id, () => removeTask(task.id));
                }
              }}
              title="Delete"
              aria-label={`Delete task ${task.number}`}
              className="p-1.5 rounded-lg text-white/40 hover:text-[#F87171] hover:bg-white/8"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </li>
    );
  };

  const chip = (active: boolean) =>
    `px-2.5 py-1 rounded-full text-[12px] font-semibold border transition-colors ${
      active
        ? "bg-accent/15 border-accent/30 text-accent-ink"
        : "border-white/10 text-white/50 hover:text-white/80"
    }`;

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold">Tasks</h2>
        <div className="inline-flex rounded-xl border border-white/10 bg-white/[0.03] p-0.5">
          {(
            [
              ["one", "One task"],
              ["list", "Paste a list"],
            ] as Array<[Mode, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold transition-colors ${
                mode === key ? "bg-accent/15 text-accent-ink" : "text-white/50 hover:text-white/80"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
        {mode === "one" ? (
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={TITLE_MAX}
            placeholder="e.g. Call Sharma ji about the order"
            className={`${INPUT} sm:col-span-2`}
            aria-label="Task"
          />
        ) : (
          <textarea
            value={listText}
            onChange={(event) => setListText(event.target.value)}
            rows={6}
            placeholder={LIST_PLACEHOLDER}
            className={`${INPUT} sm:col-span-2 resize-y leading-relaxed`}
            aria-label="Task list"
          />
        )}
        <select
          value={assignee}
          onChange={(event) => setAssignee(event.target.value)}
          disabled={!isAdmin}
          className={INPUT}
          aria-label="For"
        >
          {members
            .filter((member) => isAdmin || member.userId === meId)
            .map((member) => (
              <option key={member.userId} value={member.userId} className="bg-[#0b1511]">
                {member.userId === meId ? `Me (${member.name})` : member.name}
              </option>
            ))}
        </select>
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value as Category | "")}
          className={INPUT}
          aria-label="Box"
        >
          <option value="" className="bg-[#0b1511]">
            Box: pick from the words
          </option>
          {CATEGORIES.map((info) => (
            <option key={info.key} value={info.key} className="bg-[#0b1511]">
              {info.emoji} {info.label}
            </option>
          ))}
        </select>
        {mode === "one" && (
          <>
            <input
              type="datetime-local"
              value={due}
              onChange={(event) => setDue(event.target.value)}
              className={INPUT}
              aria-label="Due"
            />
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
              <select
                value={repeat}
                onChange={(event) => setRepeat(event.target.value as Repeat | "")}
                className={INPUT}
                aria-label="Repeat"
              >
                <option value="" className="bg-[#0b1511]">
                  Doesn&apos;t repeat
                </option>
                <option value="daily" className="bg-[#0b1511]">
                  🔁 Every day
                </option>
                <option value="weekly" className="bg-[#0b1511]">
                  🔁 Every week
                </option>
                <option value="monthly" className="bg-[#0b1511]">
                  🔁 Every month
                </option>
              </select>
              <label className="flex items-center gap-2 rounded-xl border border-white/12 bg-white/5 px-3 text-[13px] text-white/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={urgent}
                  onChange={(event) => setUrgent(event.target.checked)}
                  className="accent-[#F87171]"
                />
                Urgent
              </label>
            </div>
          </>
        )}
        <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={
              adding || (mode === "one" ? !title.trim() : listLines === 0 || listLines > LIST_MAX)
            }
            className="btn-primary text-sm"
          >
            {adding && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === "one"
              ? "Add task"
              : listLines > 0
                ? `Add ${listLines} task${listLines === 1 ? "" : "s"}`
                : "Add tasks"}
          </button>
          <span className="text-[12px] text-white/40">
            {mode === "one"
              ? "With a due time, a reminder goes out on WhatsApp when it's due."
              : `Each line becomes its own task, numbered in order. Up to ${LIST_MAX} at once.`}
          </span>
        </div>
      </form>

      {note?.text && (
        <p
          role="status"
          className={`mt-3 text-[12.5px] ${note.ok ? "text-accent-ink" : "text-[#F87171]"}`}
        >
          {note.text}
        </p>
      )}

      <div className="mt-5 flex gap-1.5 border-b border-white/8">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-2 text-[13px] font-semibold border-b-2 -mb-px transition-colors ${
              tab === key
                ? "border-accent text-white"
                : "border-transparent text-white/45 hover:text-white/75"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {inTab.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setBox("all")} className={chip(box === "all")}>
            All boxes · {inTab.length}
          </button>
          {CATEGORIES.filter((info) => countIn(info.key) > 0).map((info) => (
            <button
              key={info.key}
              type="button"
              onClick={() => setBox(info.key)}
              className={chip(box === info.key)}
            >
              {info.emoji} {info.label} · {countIn(info.key)}
            </button>
          ))}
        </div>
      )}

      {ordered.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-white/40">
          {tab === "done" ? "Nothing finished in the last 30 days." : "No open tasks here."}
        </p>
      ) : tab === "done" ? (
        <ul className="divide-y divide-white/8">{ordered.map(row)}</ul>
      ) : (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {boxes.map((group) => (
            <section
              key={group.key}
              className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 pt-3 pb-1 min-w-0"
            >
              <h3 className="flex items-center justify-between text-[13px] font-semibold">
                <span>
                  {group.emoji} {group.label}
                </span>
                <span className="text-white/40 tabular-nums">{group.tasks.length}</span>
              </h3>
              <ul className="divide-y divide-white/8">{group.tasks.map(row)}</ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
