import { test } from "node:test";
import assert from "node:assert/strict";

import { isMetaTestNumber, pickPlatformSender } from "../src/lib/platform-sender.ts";

const rows = [
  { id: "test1", waba_id: "w-test", display_phone_number: "+1 555-148-6335", created_at: "2026-08-20T00:00:00Z" },
  { id: "old", waba_id: "w-old", display_phone_number: "+91 74477 39348", created_at: "2026-09-15T00:00:00Z" },
  { id: "new", waba_id: "w-new", display_phone_number: "+91 92724 47307", created_at: "2026-12-21T00:00:00Z" },
];

test("Meta test numbers are recognised", () => {
  assert.equal(isMetaTestNumber("+1 555-148-6335"), true);
  assert.equal(isMetaTestNumber("15553276567"), true);
  assert.equal(isMetaTestNumber("+91 92724 47307"), false);
  assert.equal(isMetaTestNumber(null), false);
});

test("the number with the template approved wins", () => {
  assert.equal(pickPlatformSender(rows, ["w-old"])?.id, "old");
});

test("an approved template counts for more than being a real number", () => {
  // A number that cannot send the template cannot send at all, so it loses
  // even to a test number that can.
  assert.equal(pickPlatformSender(rows, ["w-test"])?.id, "test1");
});

test("without any approved template the newest real number is used", () => {
  assert.equal(pickPlatformSender(rows, [])?.id, "new");
});

test("nothing to pick from gives nothing", () => {
  assert.equal(pickPlatformSender([], ["w-old"]), null);
});
