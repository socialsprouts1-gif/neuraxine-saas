import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAPABILITY_DATA,
  CAPABILITY_HELP,
  CAPABILITY_LABEL,
  INTEGRATIONS,
  WHATSAPP_VALUE,
  integrationBySlug,
  valueFor,
} from "../src/lib/integrations.ts";

test("every slug is unique", () => {
  const seen = new Set<string>();
  for (const def of INTEGRATIONS) {
    assert.ok(!seen.has(def.slug), `duplicate slug: ${def.slug}`);
    seen.add(def.slug);
  }
});

test("every connector answers what it does for you and what it helps you do", () => {
  // This is the whole point of the catalogue: a business owner opening a
  // card has to be told why it is worth their time.
  for (const def of INTEGRATIONS) {
    assert.ok(def.outcomes.length >= 2, `${def.slug}: needs at least two outcomes`);
    assert.ok(def.unlocks.length >= 2, `${def.slug}: needs at least two unlocks`);
    assert.ok(def.example.trim().length > 20, `${def.slug}: example is too thin`);
  }
});

test("no bullet is empty, padded, or longer than a line someone will read", () => {
  for (const def of INTEGRATIONS) {
    for (const line of [...def.outcomes, ...def.unlocks, def.example]) {
      assert.equal(line, line.trim(), `${def.slug}: "${line}" has stray whitespace`);
      assert.ok(line.length > 15, `${def.slug}: "${line}" is too short to say anything`);
      assert.ok(line.length <= 170, `${def.slug}: "${line}" is too long (${line.length})`);
    }
  }
});

test("a bullet never just repeats the description", () => {
  for (const def of INTEGRATIONS) {
    for (const line of [...def.outcomes, ...def.unlocks]) {
      assert.notEqual(
        line.toLowerCase(),
        def.description.toLowerCase(),
        `${def.slug}: a bullet repeats the description verbatim`
      );
    }
  }
});

test("the lists within one connector do not repeat themselves", () => {
  for (const def of INTEGRATIONS) {
    const all = [...def.outcomes, ...def.unlocks].map((line) => line.toLowerCase());
    assert.equal(new Set(all).size, all.length, `${def.slug}: a bullet appears twice`);
  }
});

test("a webhook-driven connector has somewhere to deliver to", () => {
  // connectIntegration creates the outgoing webhook from config.target_url.
  // Without that exact field name the card connects and then does nothing.
  for (const def of INTEGRATIONS.filter((entry) => entry.capability === "via_webhook")) {
    const field = def.fields.find((entry) => entry.name === "target_url");
    assert.ok(field, `${def.slug}: no target_url field`);
    assert.equal(field.required, true, `${def.slug}: target_url must be required`);
    assert.equal(field.type, "url", `${def.slug}: target_url should be a url field`);
  }
});

test("a connector with no fields is one that needs none", () => {
  // The card reads "Configure" rather than "Connect" when fields is empty,
  // so an entry that needs credentials and declares none can never be
  // connected at all.
  for (const def of INTEGRATIONS.filter((entry) => entry.fields.length === 0)) {
    assert.equal(def.capability, "live", `${def.slug}: no fields but not always-on`);
  }
});

test("field names are unique within a connector", () => {
  for (const def of INTEGRATIONS) {
    const names = def.fields.map((field) => field.name);
    assert.equal(new Set(names).size, names.length, `${def.slug}: duplicate field name`);
  }
});

test("every brand colour is a hex the logo tile can tint with", () => {
  for (const def of INTEGRATIONS) {
    assert.match(def.brand, /^#[0-9A-F]{6}$/i, `${def.slug}: ${def.brand}`);
  }
});

test("every capability used has a label, an explanation and a data answer", () => {
  for (const def of INTEGRATIONS) {
    assert.ok(CAPABILITY_LABEL[def.capability], def.slug);
    assert.ok(CAPABILITY_HELP[def.capability], def.slug);
    assert.ok(CAPABILITY_DATA[def.capability], def.slug);
  }
});

test("valueFor answers for every card in the grid, WhatsApp included", () => {
  // WhatsApp is not in the catalogue but it is the first card anyone opens.
  assert.deepEqual(valueFor("whatsapp"), WHATSAPP_VALUE);
  for (const def of INTEGRATIONS) {
    const value = valueFor(def.slug);
    assert.ok(value, def.slug);
    assert.deepEqual(value.outcomes, def.outcomes);
    assert.deepEqual(value.unlocks, def.unlocks);
  }
});

test("valueFor does not invent an answer for something that is not there", () => {
  assert.equal(valueFor("myspace"), undefined);
  assert.equal(integrationBySlug("myspace"), undefined);
});

test("the connectors a business is pointed at first are the ones that work", () => {
  const featured = INTEGRATIONS.filter((def) => def.featured);
  assert.ok(featured.length >= 5);
  for (const def of featured) {
    assert.notEqual(
      def.capability,
      "credentials",
      `${def.slug}: featured but stores credentials and does nothing`
    );
  }
});

test("a connector reachable from a flow is one we can actually call", () => {
  for (const def of INTEGRATIONS.filter((entry) => entry.flows)) {
    assert.ok(
      def.capability === "via_webhook" || def.capability === "live",
      `${def.slug}: marked as flow-reachable but its capability is ${def.capability}`
    );
  }
});
