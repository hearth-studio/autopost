import * as chrono from "chrono-node";
import { DateTime, IANAZone } from "luxon";

export const DEFAULT_TIMEZONE = "UTC";

const ALL_ZONES: string[] = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];

export function isValidZone(zone: string): boolean {
  return IANAZone.isValidZone(zone);
}

/** Up to 25 time zone names matching what the user has typed, for autocomplete. */
export function suggestZones(query: string): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "_");
  if (!q) return ["UTC", "America/New_York", "America/Chicago", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Asia/Kolkata", "Asia/Tokyo", "Australia/Sydney"];
  return ALL_ZONES.filter((z) => z.toLowerCase().includes(q)).slice(0, 25);
}

/**
 * Parses natural language like "friday 8pm", "tomorrow 18:30" or "2026-12-31 21:00"
 * as a wall-clock time in `zone`. If the text names its own zone ("8pm EST"), that wins.
 * Returns unix seconds, or null if nothing could be parsed.
 */
export function parseWhen(text: string, zone: string): number | null {
  // chrono reads the reference date's local fields, so hand it "now" as seen in the target zone.
  const now = DateTime.now().setZone(zone);
  const ref = new Date(now.year, now.month - 1, now.day, now.hour, now.minute, now.second);
  const result = chrono.parse(text, ref, { forwardDate: true })[0];
  if (!result) return null;

  const s = result.start;
  if (s.isCertain("timezoneOffset")) return Math.floor(s.date().getTime() / 1000);

  const dt = DateTime.fromObject(
    {
      year: s.get("year") ?? now.year,
      month: s.get("month") ?? now.month,
      day: s.get("day") ?? now.day,
      hour: s.get("hour") ?? 0,
      minute: s.get("minute") ?? 0,
    },
    { zone },
  );
  return dt.isValid ? Math.floor(dt.toSeconds()) : null;
}

/** How often a post repeats: once, a calendar step, or every N hours. */
export type Repeat = "once" | "daily" | "weekly" | "biweekly" | "monthly" | `hours:${number}`;

export const REPEAT_CHOICES = [
  { name: "Once", value: "once" },
  { name: "Every day", value: "daily" },
  { name: "Every week", value: "weekly" },
  { name: "Every 2 weeks", value: "biweekly" },
  { name: "Every month", value: "monthly" },
] as const;

export function repeatLabel(repeat: string): string {
  if (repeat.startsWith("hours:")) {
    const n = Number(repeat.slice(6));
    return n === 1 ? "every hour" : `every ${n} hours`;
  }
  return { once: "once", daily: "every day", weekly: "every week", biweekly: "every 2 weeks", monthly: "every month" }[repeat] ?? repeat;
}

/**
 * The k-th scheduled time (k = 0 is the anchor), in unix seconds, or null for a one-off post past k = 0.
 * Calendar steps are counted from the anchor in its own time zone, so the wall-clock time survives
 * daylight saving changes and a post on the 31st lands on the last day of shorter months without drifting.
 */
export function slotAt(anchorAt: number, repeat: string, zone: string, k: number): number | null {
  if (k === 0) return anchorAt;
  if (repeat.startsWith("hours:")) return anchorAt + k * Number(repeat.slice(6)) * 3600;
  const start = DateTime.fromSeconds(anchorAt, { zone });
  const step = { daily: { days: k }, weekly: { weeks: k }, biweekly: { weeks: 2 * k }, monthly: { months: k } }[repeat];
  return step ? Math.floor(start.plus(step).toSeconds()) : null;
}

/** The first slot after `runs` that is still in the future. Missed slots are skipped, not posted late. */
export function nextSlot(anchorAt: number, repeat: string, zone: string, runs: number, nowSec: number): { runs: number; at: number } | null {
  let k = runs + 1;
  if (repeat.startsWith("hours:")) {
    const step = Number(repeat.slice(6)) * 3600;
    k = Math.max(k, Math.floor((nowSec - anchorAt) / step) + 1);
  }
  for (;;) {
    const at = slotAt(anchorAt, repeat, zone, k);
    if (at === null) return null;
    if (at > nowSec) return { runs: k, at };
    k++;
  }
}
