import test from "node:test";
import assert from "node:assert/strict";
import {
  STEPS,
  TRIGGERS,
  stepDef,
  stepsFor,
  triggerDef,
} from "../src/lib/workflows/catalog.ts";
import {
  TRIGGER_NODE_ID,
  branchesOf,
  checkWorkflow,
  chooseBranch,
  contactFromPayload,
  delayMs,
  emptyGraph,
  evaluateCondition,
  flatten,
  interpolate,
  isOpen,
  keywordHit,
  nextNodeId,
  outletsOf,
  parseHeaders,
  readGraph,
  reachable,
  toNumber,
  triggerMatches,
  type WorkflowGraph,
  type WorkflowNode,
} from "../src/lib/workflows/engine.ts";
import { parseStoryEvents } from "../src/lib/workflows/instagram-events.ts";

function step(id: string, kind: WorkflowNode["kind"], data: Record<string, unknown> = {}): WorkflowNode {
  return { id, kind, position: { x: 0, y: 0 }, data: { ...(stepDef(kind)?.defaults ?? {}), ...data } };
}

function graph(nodes: WorkflowNode[], edges: Array<[string, string, string?]>): WorkflowGraph {
  return {
    nodes: [{ id: TRIGGER_NODE_ID, kind: "trigger", position: { x: 0, y: 0 }, data: {} }, ...nodes],
    edges: edges.map(([source, target, handle], index) => ({
      id: `e${index}`,
      source,
      target,
      sourceHandle: handle ?? null,
    })),
  };
}

// --- catalog ---------------------------------------------------------------------

test("every trigger and step kind is unique", () => {
  assert.equal(new Set(TRIGGERS.map((t) => t.type)).size, TRIGGERS.length);
  assert.equal(new Set(STEPS.map((s) => s.kind)).size, STEPS.length);
});

test("every step's defaults cover its own settings", () => {
  for (const def of STEPS) {
    for (const field of def.fields) {
      assert.ok(field.name in def.defaults, `${def.kind}.${field.name} has no default`);
    }
  }
});

test("Instagram steps are not offered after a WhatsApp trigger, nor the reverse", () => {
  const afterPayment = stepsFor("payment_received").map((s) => s.kind);
  assert.ok(afterPayment.includes("wa_template"));
  assert.ok(!afterPayment.includes("ig_dm"));

  const afterComment = stepsFor("ig_comment").map((s) => s.kind);
  assert.ok(afterComment.includes("ig_private_reply"));
  assert.ok(afterComment.includes("ig_comment_reply"));
  assert.ok(!afterComment.includes("wa_template"));

  // A comment reply only makes sense where there is a comment.
  assert.ok(!stepsFor("ig_story_reply").map((s) => s.kind).includes("ig_comment_reply"));
  assert.ok(stepsFor("ig_story_reply").map((s) => s.kind).includes("ig_dm"));
});

test("logic and app steps work after any trigger", () => {
  for (const trigger of TRIGGERS) {
    const kinds = stepsFor(trigger.type).map((s) => s.kind);
    for (const kind of ["condition", "splitter", "delay", "webhook", "http_request", "add_tag"] as const) {
      assert.ok(kinds.includes(kind), `${kind} after ${trigger.type}`);
    }
  }
});

// --- the graph --------------------------------------------------------------------

test("an empty flow is just its trigger", () => {
  const empty = emptyGraph("wa_ad_click");
  assert.equal(empty.nodes.length, 1);
  assert.equal(empty.nodes[0].id, TRIGGER_NODE_ID);
});

test("a stored graph is read without trusting it", () => {
  const read = readGraph({ nodes: [{ id: "a", kind: "add_tag" }, null, { kind: "x" }], edges: [{ source: "a" }, { source: "a", target: "b" }] });
  assert.equal(read.nodes.length, 1);
  assert.deepEqual(read.nodes[0].position, { x: 0, y: 0 });
  assert.equal(read.edges.length, 1);
  assert.deepEqual(readGraph(null), { nodes: [], edges: [] });
});

test("the next step follows the named way out", () => {
  const g = graph(
    [step("c", "condition"), step("yes", "add_tag"), step("no", "remove_tag")],
    [
      [TRIGGER_NODE_ID, "c"],
      ["c", "yes", "yes"],
      ["c", "no", "no"],
    ]
  );
  assert.equal(nextNodeId(g, TRIGGER_NODE_ID, "next"), "c");
  assert.equal(nextNodeId(g, "c", "yes"), "yes");
  assert.equal(nextNodeId(g, "c", "no"), "no");
  assert.equal(nextNodeId(g, "yes", "next"), null);
});

test("an unconnected 'If it fails' does not fall through to Next", () => {
  const g = graph([step("w", "webhook"), step("after", "add_tag")], [
    [TRIGGER_NODE_ID, "w"],
    ["w", "after", "next"],
  ]);
  assert.equal(nextNodeId(g, "w", "next"), "after");
  assert.equal(nextNodeId(g, "w", "failed"), null);
});

test("a splitter's ways out are its paths", () => {
  const outlets = outletsOf(step("s", "splitter"));
  assert.deepEqual(outlets.map((o) => o.id), ["a", "b"]);
  assert.equal(outletsOf(step("x", "stop")).length, 0);
  assert.deepEqual(outletsOf(step("t", "add_tag")).map((o) => o.id), ["next"]);
});

test("reachable finds what the trigger leads to", () => {
  const g = graph([step("a", "add_tag"), step("b", "add_tag"), step("lost", "add_tag")], [
    [TRIGGER_NODE_ID, "a"],
    ["a", "b"],
  ]);
  const seen = reachable(g);
  assert.ok(seen.has("b"));
  assert.ok(!seen.has("lost"));
});

// --- values -------------------------------------------------------------------------

test("{{ }} fills in, and unknown names become nothing", () => {
  assert.equal(interpolate("Hi {{contact.name}}, order {{ trigger.ref }}!", { "contact.name": "Asha", "trigger.ref": "A1" }), "Hi Asha, order A1!");
  assert.equal(interpolate("Hi {{missing}}.", {}), "Hi .");
  assert.equal(interpolate("{{constructor}}", {}), "", "no prototype leaks");
});

test("a payload flattens into {{ }} names", () => {
  const flat = flatten("trigger", { order: { total: 1250, items: [{ name: "Tee" }] }, paid: true, note: null });
  assert.equal(flat["trigger.order.total"], "1250");
  assert.equal(flat["trigger.order.items.0.name"], "Tee");
  assert.equal(flat["trigger.paid"], "true");
  assert.equal(flat["trigger.note"], "");
});

test("flattening is bounded", () => {
  const huge: Record<string, number> = {};
  for (let i = 0; i < 1000; i += 1) huge[`k${i}`] = i;
  assert.ok(Object.keys(flatten("t", huge)).length <= 200);
});

test("numbers are read the way people write them", () => {
  assert.equal(toNumber("₹1,250.50"), 1250.5);
  assert.ok(Number.isNaN(toNumber("abc")));
  assert.ok(Number.isNaN(toNumber("")));
});

test("conditions", () => {
  const vars = { total: "₹1,500", city: "Mumbai", empty: "" };
  const holds = (left: string, operator: string, right = "") => evaluateCondition({ left, operator, right }, vars);
  assert.ok(holds("{{city}}", "equals", "mumbai"));
  assert.ok(holds("{{city}}", "contains", "mum"));
  assert.ok(!holds("{{city}}", "contains", ""));
  assert.ok(holds("{{city}}", "starts_with", "Mu"));
  assert.ok(holds("{{total}}", "greater_than", "1000"));
  assert.ok(!holds("{{total}}", "less_than", "1000"));
  assert.ok(!holds("{{city}}", "greater_than", "5"), "text is never more than a number");
  assert.ok(holds("{{empty}}", "is_empty"));
  assert.ok(holds("{{city}}", "is_set"));
  assert.ok(holds("{{city}}", "not_equals", "Delhi"));
  assert.ok(holds("{{city}}", "not_contains", "Delhi"));
  assert.ok(!holds("{{city}}", "unknown_operator", "x"));
});

test("a splitter divides by share", () => {
  const branches = branchesOf({ branches: [{ id: "a", label: "A", percent: 70 }, { id: "b", label: "B", percent: 30 }] });
  assert.equal(chooseBranch(branches, 0), "a");
  assert.equal(chooseBranch(branches, 69.9), "a");
  assert.equal(chooseBranch(branches, 70), "b");
  assert.equal(chooseBranch(branches, 100), "b");
  assert.equal(chooseBranch([], 50), null);
});

test("a splitter's shares hold over many people", () => {
  const branches = branchesOf({ branches: [{ id: "a", percent: 25 }, { id: "b", percent: 75 }] });
  let a = 0;
  for (let roll = 0; roll < 100; roll += 0.01) if (chooseBranch(branches, roll) === "a") a += 1;
  assert.ok(Math.abs(a / 10_000 - 0.25) < 0.001);
});

test("working hours, in the business's own time zone", () => {
  const hours = { days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00", timezone: "Asia/Kolkata" };
  // Monday 2026-12-14 10:00 IST = 04:30 UTC.
  assert.ok(isOpen(hours, new Date("2026-12-14T04:30:00Z")));
  // Monday 19:00 IST.
  assert.ok(!isOpen(hours, new Date("2026-12-14T13:30:00Z")));
  // Sunday 11:00 IST.
  assert.ok(!isOpen(hours, new Date("2026-12-13T05:30:00Z")));
});

test("overnight hours belong to the day they started", () => {
  const late = { days: ["fri"], start: "20:00", end: "02:00", timezone: "UTC" };
  assert.ok(isOpen(late, new Date("2026-12-18T21:00:00Z")), "Friday 21:00");
  assert.ok(isOpen(late, new Date("2026-12-19T01:00:00Z")), "Saturday 01:00 is still Friday night");
  assert.ok(!isOpen(late, new Date("2026-12-19T21:00:00Z")), "Saturday 21:00");
});

test("an unknown time zone falls back rather than throwing", () => {
  assert.doesNotThrow(() => isOpen({ timezone: "Mars/Olympus" }, new Date()));
});

test("a Wait is at least a minute and at most thirty days", () => {
  assert.equal(delayMs({ amount: 2, unit: "hours" }), 7_200_000);
  assert.equal(delayMs({ amount: 0, unit: "hours" }), 60_000);
  assert.equal(delayMs({ amount: 90, unit: "days" }), 30 * 86_400_000);
  assert.equal(delayMs({ amount: "abc" }), 60_000);
});

test("keywords: any of them, anywhere, any case", () => {
  assert.ok(keywordHit("price, link", "What's the PRICE?"));
  assert.ok(!keywordHit("price, link", "nice post"));
  assert.ok(keywordHit("", "anything"));
  assert.ok(keywordHit(" , ", "anything"));
});

// --- triggers -----------------------------------------------------------------------

test("a flow only starts for its own kind of event", () => {
  assert.ok(triggerMatches("wa_new_contact", {}, { type: "wa_new_contact" }));
  assert.ok(!triggerMatches("wa_new_contact", {}, { type: "wa_ad_click" }));
});

test("ad, form, post and amount filters", () => {
  assert.ok(triggerMatches("wa_ad_click", { ad_id: "" }, { type: "wa_ad_click", adId: "1" }));
  assert.ok(triggerMatches("wa_ad_click", { ad_id: "1" }, { type: "wa_ad_click", adId: "1" }));
  assert.ok(!triggerMatches("wa_ad_click", { ad_id: "1" }, { type: "wa_ad_click", adId: "2" }));

  assert.ok(!triggerMatches("wa_form_submitted", { form_id: "f1" }, { type: "wa_form_submitted", formId: "f2" }));

  assert.ok(triggerMatches("payment_received", { min_total: "500" }, { type: "payment_received", total: 500 }));
  assert.ok(!triggerMatches("payment_received", { min_total: "500" }, { type: "payment_received", total: 499 }));
  assert.ok(triggerMatches("wa_order_received", { min_total: "" }, { type: "wa_order_received", total: 1 }));

  assert.ok(triggerMatches("ig_comment", { media_id: "m1", keywords: "link" }, { type: "ig_comment", mediaId: "m1", text: "send link pls" }));
  assert.ok(!triggerMatches("ig_comment", { media_id: "m1" }, { type: "ig_comment", mediaId: "m2", text: "" }));
  assert.ok(!triggerMatches("ig_comment", { keywords: "link" }, { type: "ig_comment", text: "wow" }));
});

test("an API event flow needs its name, matched loosely", () => {
  assert.ok(triggerMatches("api_event", { event_name: "Booking.Confirmed" }, { type: "api_event", eventName: "booking.confirmed" }));
  assert.ok(!triggerMatches("api_event", { event_name: "" }, { type: "api_event", eventName: "x" }));
});

test("who an inbound webhook is about, however the app spells it", () => {
  assert.deepEqual(contactFromPayload({ phone: "+91 98765 43210", name: "Asha", email: "a@b.in" }), {
    phone: "+91 98765 43210",
    name: "Asha",
    email: "a@b.in",
  });
  assert.equal(contactFromPayload({ customer: { mobile_number: "9876543210", first_name: "Ravi" } }).phone, "9876543210");
  assert.equal(contactFromPayload({ customer: { mobile_number: "9876543210", first_name: "Ravi" } }).name, "Ravi");
  assert.equal(contactFromPayload({ data: { whatsapp: "919000000000", phone: "1" } }).phone, "919000000000");
  assert.deepEqual(contactFromPayload({}), { phone: "", name: "", email: "" });
});

// --- checking a flow ------------------------------------------------------------------

test("a flow with no steps can't go live", () => {
  const check = checkWorkflow("wa_new_contact", {}, emptyGraph("wa_new_contact"));
  assert.ok(check.errors.some((e) => /first step/.test(e)));
});

test("a complete flow passes", () => {
  const g = graph(
    [step("t", "wa_template", { template_id: "tpl" }), step("tag", "add_tag", { tag: "lead" })],
    [
      [TRIGGER_NODE_ID, "t"],
      ["t", "tag", "next"],
    ]
  );
  assert.deepEqual(checkWorkflow("wa_ad_click", {}, g).errors, []);
});

test("missing settings are named in words", () => {
  const g = graph([step("t", "wa_template")], [[TRIGGER_NODE_ID, "t"]]);
  assert.ok(checkWorkflow("wa_ad_click", {}, g).errors.includes("“Send template” needs “Template”."));
});

test("an Instagram step after a WhatsApp trigger is refused", () => {
  const g = graph([step("d", "ig_dm", { body: "hi" })], [[TRIGGER_NODE_ID, "d"]]);
  assert.ok(checkWorkflow("payment_received", {}, g).errors.some((e) => /Instagram step/.test(e)));
});

test("the API event trigger needs its event name", () => {
  const g = graph([step("tag", "add_tag", { tag: "x" })], [[TRIGGER_NODE_ID, "tag"]]);
  assert.ok(checkWorkflow("api_event", {}, g).errors.some((e) => /Event name/.test(e)));
  assert.deepEqual(checkWorkflow("api_event", { event_name: "a" }, g).errors, []);
});

test("splitter shares must add to 100", () => {
  const g = graph([step("s", "splitter", { branches: [{ id: "a", label: "A", percent: 60 }, { id: "b", label: "B", percent: 30 }] })], [[TRIGGER_NODE_ID, "s"]]);
  assert.ok(checkWorkflow("wa_new_contact", {}, g).errors.some((e) => /90%/.test(e)));
});

test("web addresses must be https", () => {
  const g = graph([step("w", "webhook", { url: "http://example.com" })], [[TRIGGER_NODE_ID, "w"]]);
  assert.ok(checkWorkflow("inbound_webhook", {}, g).errors.some((e) => /https/.test(e)));
});

test("an unconnected step is a warning, not an error", () => {
  const g = graph([step("a", "add_tag", { tag: "x" }), step("lost", "wa_template")], [[TRIGGER_NODE_ID, "a"]]);
  const check = checkWorkflow("wa_new_contact", {}, g);
  assert.deepEqual(check.errors, []);
  assert.ok(check.warnings.some((w) => /never run/.test(w)));
});

test("an unknown trigger is refused", () => {
  assert.deepEqual(checkWorkflow("nope", {}, emptyGraph("wa_new_contact")).errors, ["Choose what starts this flow."]);
});

test("headers are read one per line, filled in, and nothing odd gets through", () => {
  assert.deepEqual(parseHeaders("Authorization: Bearer {{key}}\nbad line\nX-Ok: 1\nBad Name: x", { key: "k" }), {
    Authorization: "Bearer k",
    "X-Ok": "1",
  });
});

// --- Instagram story events -----------------------------------------------------------

test("a story reply and a story mention are recognised", () => {
  const events = parseStoryEvents({
    messaging: [
      {
        sender: { id: "u1" },
        recipient: { id: "me" },
        message: { mid: "m1", text: "Love this!", reply_to: { story: { id: "s1", url: "https://cdn/s1" } } },
      },
      {
        sender: { id: "u2" },
        recipient: { id: "me" },
        message: { mid: "m2", attachments: [{ type: "story_mention", payload: { url: "https://cdn/s2" } }] },
      },
      { sender: { id: "u3" }, recipient: { id: "me" }, message: { mid: "m3", text: "plain DM" } },
      { sender: { id: "me" }, recipient: { id: "u1" }, message: { mid: "m4", is_echo: true, reply_to: { story: { id: "s" } } } },
    ],
  });
  assert.deepEqual(
    events.map((e) => [e.kind, e.messageId, e.text, e.storyUrl]),
    [
      ["story_reply", "m1", "Love this!", "https://cdn/s1"],
      ["story_mention", "m2", "", "https://cdn/s2"],
    ]
  );
});

test("trigger definitions name what they provide", () => {
  for (const trigger of TRIGGERS) {
    assert.ok(trigger.provides.length > 0, trigger.type);
    assert.ok(triggerDef(trigger.type));
  }
});

test("API and webhook steps only call public https addresses", async () => {
  const { isPublicHttpsUrl } = await import("../src/lib/workflows/engine.ts");
  assert.ok(isPublicHttpsUrl("https://hooks.slack.com/services/x"));
  assert.ok(isPublicHttpsUrl("https://n8n.example.com/webhook/abc"));
  for (const bad of [
    "http://example.com",
    "https://localhost/x",
    "https://127.0.0.1/",
    "https://10.0.0.5/",
    "https://192.168.1.1/",
    "https://172.20.0.1/",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/",
    "https://metadata.internal/",
    "not a url",
  ]) {
    assert.equal(isPublicHttpsUrl(bad), false, bad);
  }
});

test("a JSON body stays valid whatever the values hold", async () => {
  const { interpolateJson } = await import("../src/lib/workflows/engine.ts");
  const body = interpolateJson('{"name": "{{name}}", "note": "{{note}}"}', { name: 'O"Brien', note: "line\nbreak" });
  assert.deepEqual(JSON.parse(body), { name: 'O"Brien', note: "line\nbreak" });
});

test("template values are split before they are filled in", async () => {
  const { splitValues } = await import("../src/lib/workflows/engine.ts");
  // A value containing a comma must not become two values.
  assert.deepEqual(splitValues("{{name}}, {{ref}}", { name: "Sharma, Asha", ref: "A1" }), ["Sharma, Asha", "A1"]);
  assert.deepEqual(splitValues("", {}), []);
});

test("every recipe is a sound flow apart from the choices only its owner can make", async () => {
  const { RECIPES, recipeGraph } = await import("../src/lib/workflows/recipes.ts");
  // What a recipe leaves for its owner: which template, which form, where to post.
  const ownersChoice = /needs “(Template|Form|Incoming webhook address|Sequence)”|https/;
  for (const entry of RECIPES) {
    const g = recipeGraph(entry);
    const check = checkWorkflow(entry.trigger, {}, g);
    const real = check.errors.filter((error) => !ownersChoice.test(error));
    assert.deepEqual(real, [], `${entry.id}: ${real.join(" / ")}`);
    assert.deepEqual(check.warnings, [], `${entry.id} warnings`);
    // Every step is reachable, in order.
    assert.equal(reachable(g).size, g.nodes.length, entry.id);
  }
});

test("recipe ids are unique and every recipe's steps suit its trigger", async () => {
  const { RECIPES } = await import("../src/lib/workflows/recipes.ts");
  assert.equal(new Set(RECIPES.map((r) => r.id)).size, RECIPES.length);
  for (const entry of RECIPES) {
    const allowed = stepsFor(entry.trigger).map((s) => s.kind);
    for (const s of entry.steps) assert.ok(allowed.includes(s.kind), `${entry.id}: ${s.kind}`);
  }
});

// --- the second batch: questions, formatting, orders, appointments, email ----------

test("a question has a path per button, then anything else, then no reply", async () => {
  const { askOutlets } = await import("../src/lib/workflows/engine.ts");
  const outlets = askOutlets({ buttons: [{ id: "p", title: "Price" }, { id: "c", title: "Catalogue" }] });
  assert.deepEqual(outlets.map((o) => o.id), ["p", "c", "answered", "no_reply"]);
  assert.deepEqual(askOutlets({}).map((o) => o.id), ["answered", "no_reply"]);
  // Never more than three buttons, whatever was stored.
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, title: `B${i}` }));
  assert.equal(askOutlets({ buttons: many }).length, 5);
});

test("a reply goes down the button tapped, or the button whose words were typed", async () => {
  const { matchReply } = await import("../src/lib/workflows/engine.ts");
  const data = { buttons: [{ id: "p", title: "Price" }, { id: "c", title: "Catalogue" }] };
  assert.equal(matchReply(data, { buttonId: "p" }), "p");
  assert.equal(matchReply(data, { buttonId: "node_1:c" }), "c");
  assert.equal(matchReply(data, { text: "  catalogue " }), "c");
  assert.equal(matchReply(data, { text: "how much is it?" }), "answered");
  assert.equal(matchReply({}, { text: "hello" }), "answered");
  assert.equal(matchReply(data, { text: "" }), "answered");
});

test("a question waits a day by default, between five minutes and seven days", async () => {
  const { askWaitMs } = await import("../src/lib/workflows/engine.ts");
  assert.equal(askWaitMs({}), 24 * 3_600_000);
  assert.equal(askWaitMs({ wait_hours: 2 }), 2 * 3_600_000);
  assert.equal(askWaitMs({ wait_hours: 0.01 }), 5 * 60_000);
  assert.equal(askWaitMs({ wait_hours: 1000 }), 7 * 86_400_000);
  assert.equal(askWaitMs({ wait_hours: "abc" }), 24 * 3_600_000);
});

test("answer names are made safe", async () => {
  const { variableName } = await import("../src/lib/workflows/engine.ts");
  assert.equal(variableName("{{ city }}", "answer"), "city");
  assert.equal(variableName("their answer", "answer"), "their_answer");
  assert.equal(variableName("", "answer"), "answer");
});

test("formatting values", async () => {
  const { formatValue } = await import("../src/lib/workflows/engine.ts");
  const now = new Date("2026-12-19T06:00:00Z");
  const f = (op: string, input: string, arg = "", rep = "") => formatValue(op, input, arg, rep, now);
  assert.equal(f("first_word", "  Priya Sharma "), "Priya");
  assert.equal(f("capitalize", "priya o'brien-sharma"), "Priya O'Brien-Sharma");
  assert.equal(f("upper", "abc"), "ABC");
  assert.equal(f("lower", "ABC"), "abc");
  assert.equal(f("trim", "  a   b "), "a b");
  assert.equal(f("digits", "+91 98765-43210"), "919876543210");
  assert.equal(f("add", "₹1,000", "250"), "1250");
  assert.equal(f("subtract", "10", "2.5"), "7.5");
  assert.equal(f("multiply", "3", "1.5"), "4.5");
  assert.equal(f("divide", "10", "4"), "2.5");
  assert.equal(f("divide", "10", "0"), "", "no dividing by zero");
  assert.equal(f("percent_off", "2000", "10"), "1800");
  assert.equal(f("round", "4.6"), "5");
  assert.equal(f("add", "abc", "1"), "", "not a number comes out empty");
  assert.equal(f("date_plus_days", "", "3"), "22 Dec 2026");
  assert.equal(f("date_plus_days", "", "x"), "");
  assert.equal(f("replace", "Hello NAME", "NAME", "Asha"), "Hello Asha");
  assert.equal(f("default", "", "friend"), "friend");
  assert.equal(f("default", "Asha", "friend"), "Asha");
  assert.equal(f("unknown", "same"), "same");
});

test("the date is the business's date, not the server's", async () => {
  const { formatValue } = await import("../src/lib/workflows/engine.ts");
  // 20:00 UTC on the 18th is already the 19th in India.
  assert.equal(formatValue("date_plus_days", "", "0", "", new Date("2026-12-18T20:00:00Z")), "19 Dec 2026");
});

test("email lists", async () => {
  const { emailList } = await import("../src/lib/workflows/engine.ts");
  assert.deepEqual(emailList("a@b.in, c@d.com"), ["a@b.in", "c@d.com"]);
  assert.deepEqual(emailList("{{contact.email}}"), ["{{contact.email}}"]);
  assert.equal(emailList("a@b.in, nope"), null);
});

test("order-status and appointment triggers", () => {
  assert.ok(triggerMatches("order_status_changed", { status: "" }, { type: "order_status_changed", status: "shipped" }));
  assert.ok(triggerMatches("order_status_changed", { status: "shipped" }, { type: "order_status_changed", status: "shipped" }));
  assert.ok(!triggerMatches("order_status_changed", { status: "shipped" }, { type: "order_status_changed", status: "delivered" }));
  assert.ok(triggerMatches("appointment", { event: "booked" }, { type: "appointment", status: "booked" }));
  assert.ok(!triggerMatches("appointment", { event: "booked" }, { type: "appointment", status: "cancelled" }));
  assert.ok(!triggerMatches("appointment", {}, { type: "appointment", status: "booked" }), "no event chosen fires nothing");
});

test("the appointment trigger needs its event before it can go live", () => {
  const g = graph([step("tag", "add_tag", { tag: "x" })], [[TRIGGER_NODE_ID, "tag"]]);
  assert.ok(checkWorkflow("appointment", {}, g).errors.some((e) => /When it is/.test(e)));
  assert.deepEqual(checkWorkflow("appointment", { event: "booked" }, g).errors, []);
});

test("question checks", () => {
  const ask = (data: Record<string, unknown>) =>
    checkWorkflow("wa_new_contact", {}, graph([step("q", "wa_ask", data)], [[TRIGGER_NODE_ID, "q"]])).errors;
  assert.deepEqual(ask({}), []);
  assert.ok(ask({ buttons: [{ id: "a", title: "x".repeat(21) }] }).some((e) => /20 characters/.test(e)));
  assert.ok(ask({ buttons: [{ id: "a", title: "Yes" }, { id: "b", title: "yes" }] }).some((e) => /same thing/.test(e)));
  assert.ok(ask({ buttons: [{ id: "a", title: "" }] }).some((e) => /no text/.test(e)));
  assert.ok(ask({ wait_hours: 500 }).some((e) => /168/.test(e)));
});

test("format, media and email checks", () => {
  const one = (kind: WorkflowNode["kind"], data: Record<string, unknown>) =>
    checkWorkflow("wa_new_contact", {}, graph([step("s", kind, data)], [[TRIGGER_NODE_ID, "s"]])).errors;
  assert.ok(one("format_value", { operation: "add", argument: "" }).some((e) => /needs a number/.test(e)));
  assert.ok(one("format_value", { operation: "add", argument: "ten" }).some((e) => /has to be a number/.test(e)));
  assert.deepEqual(one("format_value", { operation: "add", argument: "{{counter.x}}" }), []);
  assert.ok(one("format_value", { operation: "replace", argument: "" }).some((e) => /text to find/.test(e)));
  assert.ok(one("wa_media", { url: "http://x.com/a.jpg" }).some((e) => /https/.test(e)));
  assert.deepEqual(one("wa_media", { url: "https://x.com/a.jpg" }), []);
  assert.ok(one("email_alert", { to: "boss@shop.in, nope" }).some((e) => /isn't an email/.test(e)));
  assert.ok(one("email_alert", { to: "a@a.in b@b.in c@c.in d@d.in e@e.in f@f.in" }).some((e) => /five/.test(e)));
  assert.deepEqual(one("email_alert", { to: "boss@shop.in" }), []);
});

test("the new steps are offered where they make sense", () => {
  const afterAppointment = stepsFor("appointment").map((s) => s.kind);
  assert.ok(afterAppointment.includes("wa_ask"));
  assert.ok(afterAppointment.includes("ai_reply"));
  assert.ok(!stepsFor("ig_comment").map((s) => s.kind).includes("wa_ask"));
  assert.ok(stepsFor("ig_comment").map((s) => s.kind).includes("ai_reply"));
  assert.ok(stepsFor("ig_comment").map((s) => s.kind).includes("email_alert"));
});

test("a branching recipe hangs each path off the right button", async () => {
  const { recipe, recipeGraph } = await import("../src/lib/workflows/recipes.ts");
  const g = recipeGraph(recipe("ask-and-route")!);
  const ask = g.nodes.find((n) => n.kind === "wa_ask")!;
  assert.equal(nextNodeId(g, ask.id, "price"), "add_tag_2");
  assert.equal(nextNodeId(g, ask.id, "talk"), "handoff_3");
  assert.equal(nextNodeId(g, ask.id, "no_reply"), "add_tag_4");
  // Side by side, not stacked on one another.
  const xs = ["add_tag_2", "handoff_3", "add_tag_4"].map((id) => g.nodes.find((n) => n.id === id)!.position.x);
  assert.equal(new Set(xs).size, 3);
});
