import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attendanceText,
  checkinOrder,
  checkinText,
  checkinWord,
  digestDue,
  digestText,
  dueLabel,
  guessCategory,
  guessPriority,
  guessRepeat,
  localDate,
  mergeListIntent,
  nextDue,
  punchOutText,
  readButton,
  buttonId,
  START_BUTTON,
  splitTaskList,
  tasksCreatedText,
  fallbackCommand,
  helpText,
  intentPrompt,
  isResume,
  linkMessage,
  localToUtc,
  matchMember,
  memberReportText,
  quickCommand,
  readIntent,
  readLinkCode,
  startOfPeriod,
  taskCreatedText,
  tasksText,
  teamReportText,
  withinWindow,
  type TeamMember,
} from "../src/lib/team-assistant.ts";

const IST = "Asia/Kolkata";
// Friday 1 January 2027, 14:30 in India.
const NOW = Date.parse("2027-01-01T09:00:00Z");

const team: TeamMember[] = [
  { userId: "u1", name: "Vivek Patil", role: "owner" },
  { userId: "u2", name: "Priya Shah", role: "agent" },
  { userId: "u3", name: "Priya Patel", role: "agent" },
  { userId: "u4", name: "Rahul", role: "admin" },
];

test("the link code round-trips through the prefilled message", () => {
  assert.equal(readLinkCode(linkMessage("482913")), "482913");
  assert.equal(readLinkCode("link 123456"), "123456");
  assert.equal(readLinkCode("please connect code: 654321 thanks"), "654321");
  assert.equal(readLinkCode("my order 123456"), null);
  assert.equal(readLinkCode("connect code 12345"), null);
});

test("fixed words need no AI", () => {
  assert.deepEqual(quickCommand("Hi"), { kind: "help" });
  assert.deepEqual(quickCommand("help"), { kind: "help" });
  assert.deepEqual(quickCommand("done 12"), { kind: "complete", number: 12 });
  assert.deepEqual(quickCommand("Done #7"), { kind: "complete", number: 7 });
  assert.deepEqual(quickCommand("12 ho gaya"), { kind: "complete", number: 12 });
  assert.deepEqual(quickCommand("1 is done"), { kind: "complete", number: 1 });
  assert.deepEqual(quickCommand("Task 4 has been completed."), { kind: "complete", number: 4 });
  assert.deepEqual(quickCommand("3 ho gya"), { kind: "complete", number: 3 });
  assert.deepEqual(quickCommand("tasks"), { kind: "tasks", who: "me" });
  assert.deepEqual(quickCommand("all tasks"), { kind: "tasks", who: "all" });
  assert.deepEqual(quickCommand("customer mode"), { kind: "pause" });
  assert.deepEqual(quickCommand("report"), { kind: "report", member: null, days: 1 });
  assert.deepEqual(quickCommand("report Rahul week"), { kind: "report", member: "rahul", days: 7 });
  assert.deepEqual(quickCommand("report of priya shah month"), {
    kind: "report",
    member: "priya shah",
    days: 30,
  });
});

test("a task without a time is read directly; one with a time goes to the AI", () => {
  assert.deepEqual(quickCommand("task Send the quotation @Priya"), {
    kind: "create",
    tasks: [
      {
        title: "Send the quotation",
        assignee: "Priya",
        due: null,
        category: "sales",
        priority: "normal",
        repeat: null,
      },
    ],
  });
  assert.equal(quickCommand("task Call Sharma ji tomorrow 5pm @Priya"), null);
  assert.equal(quickCommand("Rahul ka aaj ka report bhejo"), null);
  // Without the AI, the time stays in the title and the task still exists.
  const fallback = fallbackCommand("task Call Sharma ji kal 5 baje");
  assert.equal(fallback.kind, "create");
  assert.equal(fallback.kind === "create" && fallback.tasks[0].title, "Call Sharma ji kal 5 baje");
  assert.deepEqual(fallbackCommand("kya haal hai"), { kind: "help" });
});

// What was actually sent: a heading, a date, then a numbered list.
const PASTED = [
  "Vivek task",
  "",
  "1st January ",
  "",
  "1) Chaudhary IVR Calling ",
  "2) Raj mobile ",
  "3) Post 2 reels on Instagram",
  "4) Meeting with CA at 4pm",
  "5) Run Meta ads for new offer",
].join("\n");

test("a pasted list becomes one task per line, in order, in its box", () => {
  const list = splitTaskList(PASTED);
  assert.ok(list);
  assert.equal(list.heading, "Vivek task 1st January");
  assert.deepEqual(
    list.items.map((item) => item.text),
    [
      "Chaudhary IVR Calling",
      "Raj mobile",
      "Post 2 reels on Instagram",
      "Meeting with CA at 4pm",
      "Run Meta ads for new offer",
    ],
  );
  // A list is never a one-line command, even when it starts like one.
  assert.equal(quickCommand(PASTED), null);
  assert.equal(quickCommand(`task\n1. Call\n2. Visit`), null);

  const fallback = fallbackCommand(PASTED);
  assert.equal(fallback.kind, "create");
  if (fallback.kind !== "create") return;
  assert.equal(fallback.tasks.length, 5);
  assert.deepEqual(
    fallback.tasks.map((task) => task.category),
    ["sales", "other", "content", "meeting", "marketing"],
  );

  // Section lines put what is under them in a box; other lines carry on.
  const sections = splitTaskList(
    "Marketing:\n1. Poster for Diwali\n2. Boost last post\nSALES\n3. Sharma ji\n   about the 2 cars\n4. Patil quotation",
  );
  assert.deepEqual(
    sections?.items.map((item) => [item.text, item.category]),
    [
      ["Poster for Diwali", "marketing"],
      ["Boost last post", "marketing"],
      ["Sharma ji – about the 2 cars", "sales"],
      ["Patil quotation", "sales"],
    ],
  );
  // Times and amounts at the start of a line are not numbers of a list.
  assert.equal(splitTaskList("10:30 standup\n1.5 kg sweets"), null);
  assert.equal(splitTaskList("just one line"), null);
});

test("the AI's reading of a list is kept only when no task is missing", () => {
  const list = splitTaskList(PASTED);
  assert.ok(list);
  const spec = (title: string) => ({
    title,
    assignee: "Vivek",
    due: "2027-01-01T18:00",
    category: "other" as const,
    priority: "normal" as const,
    repeat: null,
  });
  const full = mergeListIntent(
    { kind: "create", tasks: list.items.map((item) => spec(item.text)) },
    list,
    PASTED,
  );
  assert.equal(full.kind === "create" && full.tasks[0].due, "2027-01-01T18:00");
  // One short: read line by line instead, so all five are still there.
  const short = mergeListIntent(
    { kind: "create", tasks: list.items.slice(1).map((item) => spec(item.text)) },
    list,
    PASTED,
  );
  assert.equal(short.kind === "create" && short.tasks.length, 5);
  assert.equal(short.kind === "create" && short.tasks[0].due, null);
  assert.equal(mergeListIntent(null, list, PASTED).kind, "create");
});

test("boxes, urgency and repeats are read from the words", () => {
  assert.equal(guessCategory("Call Sharma ji about the quotation"), "sales");
  assert.equal(guessCategory("Edit the Diwali reel"), "content");
  assert.equal(guessCategory("Instagram ads for the sale"), "marketing");
  assert.equal(guessCategory("Zoom meeting with the CA"), "meeting");
  assert.equal(guessCategory("Pay the GST"), "accounts");
  assert.equal(guessCategory("Customer complaint about delivery"), "support");
  assert.equal(guessCategory("Order new stock"), "sales");
  assert.equal(guessCategory("Dispatch the parcel"), "operations");
  assert.equal(guessCategory("Water the plants"), "other");
  assert.equal(guessCategory("Water the plants #content"), "content");
  assert.equal(guessPriority("Call him asap"), "urgent");
  assert.equal(guessPriority("jaldi bhejo"), "urgent");
  assert.equal(guessPriority("Call him"), "normal");
  assert.equal(guessRepeat("Post a story every day"), "daily");
  assert.equal(guessRepeat("har Monday meeting"), null);
  assert.equal(guessRepeat("weekly report"), "weekly");
  assert.equal(guessRepeat("Pay rent every month"), "monthly");
});

test("moving, deleting and the one-by-one round need no AI", () => {
  assert.deepEqual(quickCommand("start"), { kind: "checkin", who: null });
  assert.deepEqual(quickCommand("ek ek karke"), { kind: "checkin", who: null });
  assert.deepEqual(quickCommand("ask Rahul"), { kind: "checkin", who: "Rahul" });
  assert.equal(quickCommand("ask Rahul to call Sharma ji"), null);
  assert.deepEqual(quickCommand("delete 12"), { kind: "delete", number: 12 });
  assert.deepEqual(quickCommand("12 hatao"), { kind: "delete", number: 12 });
  assert.deepEqual(quickCommand("assign 12 to Priya Shah"), {
    kind: "update",
    number: 12,
    assignee: "priya shah",
    due: null,
    category: null,
    priority: null,
  });
  assert.deepEqual(quickCommand("move 5 to content"), {
    kind: "update",
    number: 5,
    assignee: null,
    due: null,
    category: "content",
    priority: null,
  });
  assert.deepEqual(quickCommand("in"), { kind: "punch", direction: "in" });
  assert.deepEqual(quickCommand("ghar ja raha"), { kind: "punch", direction: "out" });
  assert.deepEqual(quickCommand("attendance"), { kind: "attendance" });
  assert.deepEqual(quickCommand("digest off"), { kind: "digest", on: false });

  assert.equal(checkinWord("Done"), "done");
  assert.equal(checkinWord("ho gaya"), "done");
  assert.equal(checkinWord("⏰ Later"), "later");
  assert.equal(checkinWord("need help"), "help");
  assert.equal(checkinWord("help"), null);
  assert.equal(checkinWord("done 12"), null);

  const id = "0b7a6f7e-9a64-4a5e-8f0e-2e1f9b2f4c11";
  assert.deepEqual(readButton(buttonId("done", id)), { action: "done", taskId: id });
  assert.deepEqual(readButton(START_BUTTON), { action: "start" });
  assert.equal(readButton("menu:1"), null);
  assert.equal(readButton(null), null);
  assert.ok(buttonId("help", id).length <= 256);
});

test("the round asks the urgent and the soonest first", () => {
  const order = checkinOrder([
    { number: 1, dueAt: null, priority: "normal" as const },
    { number: 2, dueAt: "2027-01-01T12:00:00Z", priority: "normal" as const },
    { number: 3, dueAt: null, priority: "urgent" as const },
    { number: 4, dueAt: "2027-01-01T10:00:00Z", priority: "normal" as const },
  ]);
  assert.deepEqual(
    order.map((task) => task.number),
    [3, 4, 2, 1],
  );
  const text = checkinText(
    {
      number: 7,
      title: "Post reel",
      dueAt: "2027-01-01T08:00:00Z",
      assigneeName: null,
      category: "content",
      priority: "urgent",
    },
    { position: 2, total: 5, now: NOW, timeZone: IST },
  );
  assert.match(text, /Task 2 of 5/);
  assert.match(text, /🔴 Urgent · 🎬 Content/);
  assert.match(text, /⚠️ Was due today 1:30 pm/);
  assert.ok(text.length < 1024);
});

test("repeats, attendance and the evening wrap-up", () => {
  const due = Date.parse("2027-01-31T04:30:00Z");
  assert.equal(nextDue(due, "daily", IST), due + 86400_000);
  assert.equal(nextDue(due, "weekly", IST), due + 7 * 86400_000);
  // 31 January + a month is the last day of February, same time.
  assert.equal(nextDue(due, "monthly", IST), Date.parse("2027-02-28T04:30:00Z"));

  assert.equal(localDate(NOW, IST), "2027-01-01");
  assert.equal(localDate(Date.parse("2027-01-01T19:00:00Z"), IST), "2027-01-02");
  const evening = Date.parse("2027-01-01T14:45:00Z");
  assert.equal(digestDue(NOW, IST, null), false);
  assert.equal(digestDue(evening, IST, null), true);
  assert.equal(digestDue(evening, IST, "2027-01-01"), false);

  const rows = attendanceText(
    [
      { name: "Priya Shah", inAt: "2027-01-01T04:00:00Z", outAt: null },
      { name: "Rahul", inAt: "2027-01-01T03:30:00Z", outAt: "2027-01-01T08:30:00Z" },
      { name: "Amit", inAt: null, outAt: null },
    ],
    IST,
    NOW,
  );
  assert.match(rows, /2 of 3 in/);
  assert.match(rows, /🟢 Priya Shah – in since 9:30 am \(5 h\)/);
  assert.match(rows, /🔴 Rahul – 9:00 am to 2:00 pm \(5 h\)/);
  assert.match(rows, /⚪ Amit – not in yet/);
  assert.match(
    punchOutText({
      name: "Rahul",
      inAt: Date.parse("2027-01-01T03:30:00Z"),
      outAt: Date.parse("2027-01-01T12:15:00Z"),
      doneToday: 4,
      openTasks: 1,
      timeZone: IST,
    }),
    /worked 8 h 45 min/,
  );
  const wrap = digestText({
    rows: [
      {
        userId: "u4",
        name: "Rahul",
        replies: 3,
        answered: 2,
        medianSeconds: null,
        tasksDone: 5,
        tasksOpen: 2,
        tasksOverdue: 1,
      },
    ],
    totals: { answered: 9, medianSeconds: 120, waiting: 1, newContacts: 3 },
    present: 1,
    teamSize: 2,
  });
  assert.match(wrap, /Tasks done: 5/);
  assert.match(wrap, /Still open: 2 \(1 overdue\)/);
  assert.match(wrap, /Most tasks done: Rahul/);
});

test("the AI's answer is checked before it is used", () => {
  assert.deepEqual(
    readIntent(
      '```json\n{"action":"create_tasks","tasks":[{"title":"Call Sharma ji","assignee":"Priya","due":"2027-01-02T17:00","category":"sales","priority":"urgent","repeat":"weekly"},{"title":"Reel","category":"nonsense"}]}\n```',
    ),
    {
      kind: "create",
      tasks: [
        {
          title: "Call Sharma ji",
          assignee: "Priya",
          due: "2027-01-02T17:00",
          category: "sales",
          priority: "urgent",
          repeat: "weekly",
        },
        {
          title: "Reel",
          assignee: null,
          due: null,
          category: "content",
          priority: "normal",
          repeat: null,
        },
      ],
    },
  );
  // The older one-task shape still reads.
  assert.deepEqual(readIntent('{"action":"create_task","title":"X","due":"tomorrow"}'), {
    kind: "create",
    tasks: [
      {
        title: "X",
        assignee: null,
        due: null,
        category: "other",
        priority: "normal",
        repeat: null,
      },
    ],
  });
  assert.equal(readIntent('{"action":"create_tasks","tasks":[]}'), null);
  assert.deepEqual(readIntent('{"action":"update_task","number":3,"category":"meeting"}'), {
    kind: "update",
    number: 3,
    assignee: null,
    due: null,
    category: "meeting",
    priority: null,
  });
  assert.deepEqual(readIntent('{"action":"report","member":"Rahul","days":5}'), {
    kind: "report",
    member: "Rahul",
    days: 1,
  });
  assert.deepEqual(readIntent('{"action":"complete_task","number":"4"}'), {
    kind: "complete",
    number: 4,
  });
  assert.equal(readIntent('{"action":"complete_task","number":-1}'), null);
  assert.equal(readIntent('{"action":"delete_everything"}'), null);
  assert.equal(readIntent("not json"), null);
  assert.deepEqual(readIntent('{"action":"reply"}'), { kind: "help" });
});

test("names are matched loosely, and two matches ask which one", () => {
  const me = team[0];
  assert.deepEqual(matchMember(null, team, me), { member: me });
  assert.deepEqual(matchMember("mera", team, me), { member: me });
  assert.deepEqual(matchMember("rahul", team, me), { member: team[3] });
  assert.deepEqual(matchMember("@Priya_Shah", team, me), { member: team[1] });
  assert.deepEqual(matchMember("priya", team, me), { choices: [team[1], team[2]] });
  assert.deepEqual(matchMember("Amit", team, me), { missing: "Amit" });
});

test("times are read and shown in the business's own time zone", () => {
  assert.equal(localToUtc("2027-01-02T17:00", IST), Date.parse("2027-01-02T11:30:00Z"));
  assert.equal(localToUtc("2027-13-02T17:00", IST), null);
  assert.equal(startOfPeriod(NOW, 1, IST), Date.parse("2026-12-31T18:30:00Z"));
  assert.equal(startOfPeriod(NOW, 7, IST), Date.parse("2026-12-25T18:30:00Z"));
  assert.equal(dueLabel("2027-01-01T11:30:00Z", NOW, IST), "today 5:00 pm");
  assert.equal(dueLabel("2027-01-02T04:30:00Z", NOW, IST), "tomorrow 10:00 am");
  assert.equal(dueLabel("2027-01-04T11:30:00Z", NOW, IST), "Mon 4 Jan, 5:00 pm");
  assert.match(
    intentPrompt({ now: NOW, timeZone: IST, members: team, requester: team[0] }),
    /Fri 2027-01-01 14:30/,
  );
});

test("WhatsApp's 24-hour rule is respected with a margin", () => {
  assert.equal(withinWindow(new Date(NOW - 60 * 60 * 1000).toISOString(), NOW), true);
  assert.equal(withinWindow(new Date(NOW - 23.95 * 60 * 60 * 1000).toISOString(), NOW), false);
  assert.equal(withinWindow(null, NOW), false);
  assert.equal(isResume("Team"), true);
  assert.equal(isResume("team report"), false);
});

test("task lists show numbers, due times and what is overdue", () => {
  const text = tasksText(
    [
      {
        number: 12,
        title: "Call Sharma ji",
        dueAt: "2027-01-01T11:30:00Z",
        assigneeName: "Priya Shah",
        category: "sales",
      },
      { number: 9, title: "Send quotation", dueAt: "2026-12-31T05:30:00Z", assigneeName: "Rahul" },
      { number: 14, title: "Follow up", dueAt: null, assigneeName: null },
    ],
    { now: NOW, timeZone: IST, heading: "Everyone's open tasks", showAssignee: true },
  );
  assert.match(text, /💰 \*Sales\*/);
  assert.match(text, /#12 Call Sharma ji – today 5:00 pm \(Priya Shah\)/);
  assert.match(text, /#9 Send quotation – ⚠️ was due yesterday 11:00 am \(Rahul\)/);
  assert.match(text, /#14 Follow up$/m);
  assert.match(text, /done 12/);
  assert.match(text, /\*start\*/);
  assert.match(
    tasksText([], { now: NOW, timeZone: IST, heading: "Your open tasks", showAssignee: false }),
    /nothing open/,
  );
});

test("adding a task says whether the person was told", () => {
  const task = { number: 3, title: "Call back", dueAt: null, assigneeName: "Priya" };
  assert.match(taskCreatedText(task, { now: NOW, timeZone: IST, notified: "sent" }), /told Priya/);
  assert.match(
    taskCreatedText(task, { now: NOW, timeZone: IST, notified: "window_closed" }),
    /24 hours/,
  );
  assert.match(
    taskCreatedText(task, { now: NOW, timeZone: IST, notified: "not_linked" }),
    /hasn't connected/,
  );
  assert.doesNotMatch(
    taskCreatedText(task, { now: NOW, timeZone: IST, notified: "self" }),
    /for Priya/,
  );

  const batch = tasksCreatedText(
    [
      { number: 5, title: "Call", dueAt: null, assigneeName: "Rahul", category: "sales" },
      { number: 6, title: "Reel", dueAt: null, assigneeName: "Rahul", category: "content" },
      { number: 7, title: "Ads", dueAt: null, assigneeName: "Priya Shah", category: "marketing" },
    ],
    {
      now: NOW,
      timeZone: IST,
      notices: [
        { name: "Rahul", count: 2, outcome: "sent" },
        { name: "Priya Shah", count: 1, outcome: "not_linked" },
      ],
    },
  );
  assert.match(batch, /Added 3 tasks\* \(#5–#7\)/);
  assert.ok(batch.indexOf("Sales") < batch.indexOf("Marketing"));
  assert.match(batch, /Told on WhatsApp: Rahul \(2\)/);
  assert.match(batch, /Not connected to WhatsApp yet: Priya Shah/);
});

test("reports read like a shop owner would say them", () => {
  const rahul = {
    userId: "u4",
    name: "Rahul",
    replies: 42,
    answered: 18,
    medianSeconds: 240,
    tasksDone: 3,
    tasksOpen: 2,
    tasksOverdue: 1,
  };
  const one = memberReportText(rahul, 1);
  assert.match(one, /Rahul · Today/);
  assert.match(one, /Usual first reply: 4 min/);
  assert.match(one, /Open tasks: 2 \(1 overdue\)/);

  const quiet = memberReportText({ ...rahul, replies: 0, answered: 0, medianSeconds: null }, 7);
  assert.match(quiet, /Last 7 days/);
  assert.match(quiet, /No customer replies from Rahul in this period/);

  const all = teamReportText(
    [{ ...rahul, name: "Priya Shah", replies: 5 }, rahul],
    { answered: 30, medianSeconds: 300, waiting: 4, newContacts: 12 },
    1,
  );
  assert.ok(all.indexOf("*Rahul*") < all.indexOf("*Priya Shah*"));
  assert.match(all, /Waiting for a reply now: 4/);
  assert.match(all, /Type \*report Rahul\*/);
});

test("help shows admins the team commands and others their own", () => {
  assert.match(helpText({ name: "Vivek Patil", isAdmin: true }), /Hi Vivek!/);
  assert.match(helpText({ name: "Vivek", isAdmin: true }), /ask Rahul/);
  assert.doesNotMatch(helpText({ name: "Priya", isAdmin: false }), /ask Rahul/);
  assert.match(helpText({ name: "Priya", isAdmin: false }), /numbered list/);
});
