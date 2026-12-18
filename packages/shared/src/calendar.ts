import type { CalendarViewing } from "./portal";
import type { CallRecord, Viewing } from "./types";

/** Admin calendar entry: the calendar fields unmasked, plus the raw viewing (to edit) and the full call (recording). */
export type AdminCalendarViewing = CalendarViewing & { viewing: Viewing; callRecord: CallRecord | null };

// Calendar maths shared by the admin and the client portal: London-time day keys and the side-by-side layout
// for overlapping events (like Google Calendar). Pure functions, no DOM.

export type TimedEvent = { id: string; start: number; end: number };
export type PlacedEvent = { id: string; column: number; columns: number };

/**
 * Lays out events that overlap in time side by side. Events are grouped into clusters that overlap
 * (directly or through a chain); each cluster is split into the fewest columns needed, and every event
 * in a cluster gets the same column count so blocks line up. Nothing is hidden.
 */
export function layoutOverlaps(events: TimedEvent[]): PlacedEvent[] {
  const sorted = [...events].sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  const out: PlacedEvent[] = [];
  let cluster: { id: string; column: number }[] = [];
  let columnEnds: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    for (const e of cluster) out.push({ id: e.id, column: e.column, columns: columnEnds.length });
    cluster = [];
    columnEnds = [];
  };
  for (const e of sorted) {
    if (e.start >= clusterEnd) flush();
    let column = columnEnds.findIndex((end) => end <= e.start);
    if (column === -1) column = columnEnds.push(e.end) - 1;
    else columnEnds[column] = e.end;
    cluster.push({ id: e.id, column });
    clusterEnd = Math.max(clusterEnd, e.end);
  }
  flush();
  return out;
}

const londonFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** London calendar date and minutes past midnight for an instant. */
export function londonClock(at: Date | string): { day: string; minutes: number } {
  const p = Object.fromEntries(londonFormat.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** "2026-12-21" plus n days, as a date key (calendar arithmetic, no time zones involved). */
export function addDayKey(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing `day` (weeks run Monday to Sunday, as in the UK). */
export function mondayOf(day: string): string {
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDayKey(day, -dow);
}
