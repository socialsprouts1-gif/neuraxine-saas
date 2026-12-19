import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  flowManagerUrl,
  templateHandoverFields,
  templateManagerUrl,
} from "../src/lib/meta-links.ts";

test("the link opens the right account, not the account picker", () => {
  // Without asset_id somebody with four businesses lands on a chooser
  // and creates the template on the wrong one, which this app then
  // never finds.
  const url = templateManagerUrl("1554188030070611");
  assert.ok(url.includes("asset_id=1554188030070611"), url);
  assert.ok(url.includes("message_templates"), url);
});

test("no account id still gives a usable link", () => {
  const url = templateManagerUrl(null);
  assert.ok(url.startsWith("https://business.facebook.com/"), url);
  assert.ok(!url.includes("asset_id="), url);
});

test("an account id is escaped rather than pasted into the URL", () => {
  const url = templateManagerUrl("12 34&foo=bar");
  assert.ok(!url.includes("&foo=bar"), url);
  assert.ok(url.includes("12%2034%26foo%3Dbar"), url);
});

test("forms point at Flows, which is what Meta calls them", () => {
  const url = flowManagerUrl("999");
  assert.ok(url.includes("/flows"), url);
  assert.ok(url.includes("asset_id=999"), url);
});

test("the name is first and says why it matters", () => {
  // A template created under a different name is one Sync will never
  // match, and the person has no way to know that went wrong.
  const fields = templateHandoverFields({
    name: "order_shipped",
    category: "UTILITY",
    language: "en_US",
    body: "Hi {{1}}, your order is on its way.",
    buttons: [],
  });

  assert.equal(fields[0].label, "Name");
  assert.equal(fields[0].value, "order_shipped");
  assert.ok(/exactly/i.test(fields[0].hint ?? ""));
});

test("every part of the template is handed over", () => {
  const fields = templateHandoverFields({
    name: "promo",
    category: "MARKETING",
    language: "en",
    header: "Big news",
    body: "Hello {{1}}",
    footer: "Reply STOP to opt out",
    buttons: ["Shop now", "Call us"],
  });

  const labels = fields.map((field) => field.label);
  assert.deepEqual(labels, [
    "Name",
    "Category",
    "Language",
    "Header",
    "Body",
    "Footer",
    "Button 1",
    "Button 2",
  ]);
});

test("parts that are not there are left out, not sent as blanks", () => {
  // An empty Footer box in the list reads as something to fill in.
  const fields = templateHandoverFields({
    name: "plain",
    category: "UTILITY",
    language: "en",
    header: "   ",
    body: "Just words.",
    footer: "",
    buttons: ["", "  "],
  });

  assert.deepEqual(fields.map((field) => field.label), [
    "Name",
    "Category",
    "Language",
    "Body",
  ]);
});

test("the body keeps its placeholders exactly", () => {
  const fields = templateHandoverFields({
    name: "x",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, your order {{2}} ships on {{3}}.",
    buttons: [],
  });
  const body = fields.find((field) => field.label === "Body");
  assert.equal(body?.value, "Hi {{1}}, your order {{2}} ships on {{3}}.");
});
