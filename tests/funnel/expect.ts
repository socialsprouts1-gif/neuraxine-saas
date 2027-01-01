// A small expect() over node:assert, so the funnel tests read the same as
// they did under Vitest while running on `node --test` like the rest.
import assert from "node:assert/strict";

function contains(haystack: unknown, needle: unknown): boolean {
  if (typeof haystack === "string") return haystack.includes(String(needle));
  if (Array.isArray(haystack)) return haystack.includes(needle);
  return false;
}

function containsEqual(haystack: unknown, needle: unknown): boolean {
  if (!Array.isArray(haystack)) return false;
  return haystack.some((item) => {
    try {
      assert.deepStrictEqual(item, needle);
      return true;
    } catch {
      return false;
    }
  });
}

export function expect(actual: unknown, message?: string) {
  return {
    toBe: (expected: unknown) => assert.equal(actual, expected, message),
    toEqual: (expected: unknown) => assert.deepStrictEqual(actual, expected),
    toBeNull: () => assert.equal(actual, null),
    toContain: (needle: unknown) =>
      assert.ok(contains(actual, needle), `expected ${JSON.stringify(actual)} to contain ${JSON.stringify(needle)}`),
    toContainEqual: (needle: unknown) =>
      assert.ok(
        containsEqual(actual, needle),
        `expected ${JSON.stringify(actual)} to contain ${JSON.stringify(needle)}`
      ),
    toHaveLength: (length: number) => assert.equal((actual as { length: number }).length, length),
    toMatch: (pattern: RegExp) => assert.match(String(actual), pattern),
    toThrow: () => assert.throws(actual as () => unknown),
    not: {
      toBe: (expected: unknown) => assert.notEqual(actual, expected),
      toMatch: (pattern: RegExp) => assert.doesNotMatch(String(actual), pattern),
      toThrow: () => assert.doesNotThrow(actual as () => unknown),
      toContain: (needle: unknown) =>
        assert.ok(!contains(actual, needle), `expected ${JSON.stringify(actual)} not to contain ${JSON.stringify(needle)}`),
    },
  };
}
