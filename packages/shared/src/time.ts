// Europe/London time helpers. Viewing slots are defined in local time; DST is handled via Intl.

export const LONDON_TZ = "Europe/London";
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function partsInLondon(date: Date) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  });
  const out: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) out[p.type] = p.value;
  return out;
}

/** Offset of London from UTC at the given instant, in milliseconds (0 in winter, 3,600,000 in BST). */
function londonOffsetMs(instant: Date): number {
  const p = partsInLondon(instant);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Convert a London wall-clock date ("YYYY-MM-DD") and time ("HH:MM") to a UTC Date. */
export function londonToUtc(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y!, m! - 1, d!, hh!, mm!);
  const offset = londonOffsetMs(new Date(guess));
  return new Date(guess - offset);
}

/** Today's date in London as YYYY-MM-DD. */
export function londonToday(now = new Date()): string {
  const p = partsInLondon(now);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Add days to a YYYY-MM-DD date string. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

/** Weekday key (mon..sun) of a YYYY-MM-DD date. */
export function weekdayOf(date: string): (typeof WEEKDAYS)[number] {
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()]!;
}

/** Human, speakable label in London time, e.g. "Saturday 19 December at 11:00". */
export function spokenLondon(instant: Date): string {
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON_TZ, weekday: "long", day: "numeric", month: "long" }).format(instant);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
  return `${day.replace(",", "")} at ${time}`;
}

/** Hour (0-23) in London for an instant. */
export function londonHour(instant: Date): number {
  return Number(partsInLondon(instant).hour);
}
