import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SKIP_FOR_MS,
  isMarketingCategory,
  markNotSignedUp,
  markSignedUp,
  readMarketingStatus,
  resetMarketingRoutes,
  shouldTryMarketingApi,
} from "../src/lib/marketing-route.ts";

test("only marketing templates take the marketing road", () => {
  assert.equal(isMarketingCategory("MARKETING"), true);
  assert.equal(isMarketingCategory("marketing"), true);
  assert.equal(isMarketingCategory(" Marketing "), true);
  assert.equal(isMarketingCategory("UTILITY"), false);
  assert.equal(isMarketingCategory("AUTHENTICATION"), false);
  assert.equal(isMarketingCategory(null), false);
  assert.equal(isMarketingCategory(undefined), false);
  assert.equal(isMarketingCategory(""), false);
});

test("a number is tried until it is found not signed up", () => {
  resetMarketingRoutes();
  assert.equal(shouldTryMarketingApi("111", 1000), true);
  markNotSignedUp("111", 1000);
  assert.equal(shouldTryMarketingApi("111", 1001), false);
  // Another number is not affected.
  assert.equal(shouldTryMarketingApi("222", 1001), true);
});

test("a number not signed up is tried again after the wait", () => {
  resetMarketingRoutes();
  markNotSignedUp("111", 0);
  assert.equal(shouldTryMarketingApi("111", SKIP_FOR_MS - 1), false);
  assert.equal(shouldTryMarketingApi("111", SKIP_FOR_MS), true);
  // And stays tryable: the expired mark is gone.
  assert.equal(shouldTryMarketingApi("111", SKIP_FOR_MS + 1), true);
});

test("a success clears the mark straight away", () => {
  resetMarketingRoutes();
  markNotSignedUp("111", 0);
  markSignedUp("111");
  assert.equal(shouldTryMarketingApi("111", 1), true);
});


test("Meta's onboarding status is read whatever shape it comes in", () => {
  assert.deepEqual(readMarketingStatus({ marketing_messages_onboarding_status: "ONBOARDED" }), { on: true });
  assert.deepEqual(readMarketingStatus({ marketing_messages_onboarding_status: { status: "onboarded" } }), { on: true });
  assert.deepEqual(readMarketingStatus({ marketing_messages_onboarding_status: "ELIGIBLE" }), { on: false, meta: "ELIGIBLE" });
  // Not said is not the same as off.
  assert.equal(readMarketingStatus({ id: "123" }), null);
  assert.equal(readMarketingStatus(null), null);
  assert.equal(readMarketingStatus({ marketing_messages_onboarding_status: "" }), null);
});
