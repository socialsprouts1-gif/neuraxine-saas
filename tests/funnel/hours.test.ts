import { describe, it } from "node:test";
import { expect } from "./expect.ts";
import { closedHoursPerWeek, isAlwaysOpen, usualClosingTime, type PlacesOpeningHours } from "../../src/lib/funnel/hours.ts";

const day = (d: number, open: [number, number], close: [number, number]) => ({
  open: { day: d, hour: open[0], minute: open[1] },
  close: { day: d, hour: close[0], minute: close[1] },
});

describe("opening hours arithmetic", () => {
  it("10am–9pm, 6 days → 168 − 66 = 102 closed hours", () => {
    const hours: PlacesOpeningHours = { periods: [1, 2, 3, 4, 5, 6].map((d) => day(d, [10, 0], [21, 0])) };
    expect(closedHoursPerWeek(hours)).toBe(102);
    expect(usualClosingTime(hours)).toBe("9:00 pm");
  });

  it("handles periods that run past midnight and wrap Saturday → Sunday", () => {
    const hours: PlacesOpeningHours = {
      periods: [{ open: { day: 6, hour: 18, minute: 0 }, close: { day: 0, hour: 2, minute: 0 } }],
    };
    expect(closedHoursPerWeek(hours)).toBe(160);
  });

  it("24/7 listing → 0 closed, no closing time", () => {
    const hours: PlacesOpeningHours = { periods: [{ open: { day: 0, hour: 0, minute: 0 } }] };
    expect(isAlwaysOpen(hours)).toBe(true);
    expect(closedHoursPerWeek(hours)).toBe(0);
    expect(usualClosingTime(hours)).toBeNull();
  });

  it("unknown hours → null, never a guess", () => {
    expect(closedHoursPerWeek(null)).toBeNull();
    expect(closedHoursPerWeek({})).toBeNull();
    expect(usualClosingTime({ periods: [] })).toBeNull();
  });

  it("closing time is the most common one", () => {
    const hours: PlacesOpeningHours = {
      periods: [day(1, [9, 0], [20, 30]), day(2, [9, 0], [20, 30]), day(3, [9, 0], [14, 0])],
    };
    expect(usualClosingTime(hours)).toBe("8:30 pm");
  });
});
