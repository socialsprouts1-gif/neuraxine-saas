// Opening-hours arithmetic on Google Places `regularOpeningHours`.
// These are the only figures the funnel derives itself, and they are plain
// arithmetic on the business's own published hours: nothing is estimated.

export interface PlacesTimePoint {
  day: number; // 0 = Sunday … 6 = Saturday
  hour: number;
  minute: number;
}

export interface PlacesOpeningHours {
  periods?: Array<{ open: PlacesTimePoint; close?: PlacesTimePoint }>;
  weekdayDescriptions?: string[];
}

const MINUTES_PER_DAY = 24 * 60;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;

function minuteOfWeek(p: PlacesTimePoint): number {
  return p.day * MINUTES_PER_DAY + p.hour * 60 + p.minute;
}

/** True when Google lists the place as open 24/7 (one period, no close). */
export function isAlwaysOpen(hours: PlacesOpeningHours): boolean {
  const periods = hours.periods ?? [];
  return periods.length === 1 && !periods[0].close;
}

/**
 * Minutes per week the business is open, or null when Google has no
 * usable periods (we then say nothing about hours rather than guess).
 */
export function openMinutesPerWeek(hours: PlacesOpeningHours | null | undefined): number | null {
  const periods = hours?.periods;
  if (!periods || periods.length === 0) return null;
  if (isAlwaysOpen(hours!)) return MINUTES_PER_WEEK;

  let total = 0;
  for (const period of periods) {
    if (!period.close) return null; // malformed: a non-24/7 period without a close
    const start = minuteOfWeek(period.open);
    const end = minuteOfWeek(period.close);
    // Periods can wrap past Saturday night into Sunday.
    total += (end - start + MINUTES_PER_WEEK) % MINUTES_PER_WEEK;
  }
  return Math.min(total, MINUTES_PER_WEEK);
}

/** Whole hours per week the business is closed (168 − open hours), or null if unknown. */
export function closedHoursPerWeek(hours: PlacesOpeningHours | null | undefined): number | null {
  const open = openMinutesPerWeek(hours);
  if (open === null) return null;
  return Math.round((MINUTES_PER_WEEK - open) / 60);
}

/** "9:00 pm" style. */
export function formatClock(hour: number, minute: number): string {
  const suffix = hour >= 12 && hour < 24 ? "pm" : "am";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/**
 * The closing time used on most days (ties → the later time), or null when
 * unknown or open 24/7.
 */
export function usualClosingTime(hours: PlacesOpeningHours | null | undefined): string | null {
  const periods = hours?.periods;
  if (!periods || periods.length === 0 || isAlwaysOpen(hours!)) return null;

  const counts = new Map<number, number>();
  for (const p of periods) {
    if (!p.close) continue;
    const key = p.close.hour * 60 + p.close.minute;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (counts.size === 0) return null;

  let best = -1;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount || (count === bestCount && key > best)) {
      best = key;
      bestCount = count;
    }
  }
  return formatClock(Math.floor(best / 60), best % 60);
}
