import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import {
  chooseChannel,
  ctwaFreeWindowUntil,
  hasConsent,
  isFreeEntryWindowOpen,
  isServiceWindowOpen,
  type WindowLead,
} from "../../src/lib/funnel/window.ts";

const now = new Date("2026-12-10T12:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
const base: WindowLead = {
  opt_in_at: hoursAgo(100),
  stopped: false,
  last_inbound_at: null,
  free_window_until: null,
};

describe("24 h customer service window", () => {
  it("open just inside 24 h, closed at 24 h", () => {
    expect(isServiceWindowOpen({ ...base, last_inbound_at: hoursAgo(23.99) }, now)).toBe(true);
    expect(isServiceWindowOpen({ ...base, last_inbound_at: hoursAgo(24) }, now)).toBe(false);
    expect(isServiceWindowOpen({ ...base, last_inbound_at: hoursAgo(30) }, now)).toBe(false);
  });

  it("closed when the lead never wrote (form opt-in)", () => {
    expect(isServiceWindowOpen(base, now)).toBe(false);
  });

  it("free-form inside the window, template outside", () => {
    expect(chooseChannel({ ...base, last_inbound_at: hoursAgo(1) }, now)).toBe("freeform");
    expect(chooseChannel({ ...base, last_inbound_at: hoursAgo(25) }, now)).toBe("template");
  });
});

describe("consent gate", () => {
  it("blocks everything without a recorded opt-in", () => {
    const noOptIn = { ...base, opt_in_at: null, last_inbound_at: hoursAgo(1) };
    expect(hasConsent(noOptIn)).toBe(false);
    expect(chooseChannel(noOptIn, now)).toBe("blocked");
  });

  it("blocks everything after STOP, even inside the window", () => {
    const stopped = { ...base, stopped: true, last_inbound_at: hoursAgo(1) };
    expect(chooseChannel(stopped, now)).toBe("blocked");
  });
});

describe("CTWA 72 h free entry window", () => {
  it("lasts exactly 72 h from our first reply", () => {
    const until = ctwaFreeWindowUntil(now);
    expect(until.getTime() - now.getTime()).toBe(72 * 3_600_000);
  });

  it("is open before its end and closed after", () => {
    const lead = { ...base, free_window_until: ctwaFreeWindowUntil(new Date(hoursAgo(71))).toISOString() };
    expect(isFreeEntryWindowOpen(lead, now)).toBe(true);
    const old = { ...base, free_window_until: ctwaFreeWindowUntil(new Date(hoursAgo(73))).toISOString() };
    expect(isFreeEntryWindowOpen(old, now)).toBe(false);
  });

  it("does not by itself allow free-form messages after 24 h", () => {
    const lead = {
      ...base,
      last_inbound_at: hoursAgo(30),
      free_window_until: ctwaFreeWindowUntil(new Date(hoursAgo(30))).toISOString(),
    };
    expect(isFreeEntryWindowOpen(lead, now)).toBe(true);
    expect(chooseChannel(lead, now)).toBe("template");
  });
});
