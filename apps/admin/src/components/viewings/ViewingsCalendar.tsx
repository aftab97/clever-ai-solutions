// Viewings as a calendar, shared by the admin and the client portal. Read-only: it shows what it's given and
// opens a viewing's details; anything that changes data (the admin's Edit) comes in through `renderActions`.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDayKey, layoutOverlaps, londonClock, mondayOf, type CalendarViewing } from "@cas/shared/browser";
import { Badge, Slideout } from "../ui";
import { fadedStatus, KIND_STYLE, shortAddress, viewingKind, viewingStatus } from "./viewingStyle";
import { ViewingDetail } from "./ViewingDetail";

type View = "day" | "week" | "month" | "list";
type Placed<V> = { v: V; day: string; start: number; end: number };

const HOUR_PX = 64;
const VIEWS: { id: View; label: string }[] = [
  { id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }, { id: "list", label: "List" },
];

const dayDate = (day: string) => new Date(`${day}T12:00:00Z`);
const fmtDay = (day: string, o: Intl.DateTimeFormatOptions) => dayDate(day).toLocaleDateString("en-GB", { timeZone: "UTC", ...o });
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const hourLabel = (h: number) => (h === 12 ? "12pm" : h > 12 ? `${h - 12}pm` : `${h}am`);

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const isSmallScreen = () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
const VIEW_KEY = "cas-viewings-view";
/** Small screens open on the list (a time grid is cramped on a phone); desktop on the week. A choice made this session wins. */
function initialView(): View {
  try {
    const saved = sessionStorage.getItem(VIEW_KEY);
    if (saved && VIEWS.some((v) => v.id === saved)) return saved as View;
  } catch { /* storage unavailable */ }
  return isSmallScreen() ? "list" : "week";
}

function title(view: View, anchor: string): string {
  if (view === "day") return fmtDay(anchor, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (view === "month") return fmtDay(anchor, { month: "long", year: "numeric" });
  if (view === "list") return "All viewings";
  const start = mondayOf(anchor);
  const end = addDayKey(start, 6);
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const left = fmtDay(start, sameMonth ? { day: "numeric" } : sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
  return `${left} to ${fmtDay(end, { day: "numeric", month: sameMonth ? "long" : "short", year: "numeric" })}`;
}

function step(view: View, anchor: string, dir: 1 | -1): string {
  if (view === "day") return addDayKey(anchor, dir);
  if (view === "week") return addDayKey(anchor, 7 * dir);
  const d = dayDate(anchor);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + dir);
  return d.toISOString().slice(0, 10);
}

export function ViewingsCalendar<V extends CalendarViewing>({ viewings, renderCall, renderActions, slotMinutes = 30 }: {
  viewings: V[];
  /** The booking call, shown in the details panel (admin adds the recording; the portal doesn't). */
  renderCall: (v: V) => ReactNode;
  renderActions?: (v: V) => ReactNode;
  slotMinutes?: number;
}) {
  const now = useNow();
  const today = londonClock(now).day;
  const [view, setViewState] = useState<View>(initialView);
  const setView = (v: View) => {
    setViewState(v);
    try { sessionStorage.setItem(VIEW_KEY, v); } catch { /* storage unavailable */ }
  };
  const [anchor, setAnchor] = useState(today);
  const [openId, setOpenId] = useState<string | null>(null);

  const placed = useMemo<Placed<V>[]>(() => viewings.map((v) => {
    const { day, minutes } = londonClock(v.slotStart);
    return { v, day, start: minutes, end: minutes + slotMinutes };
  }), [viewings, slotMinutes]);
  const open = viewings.find((v) => v.id === openId) ?? null;
  const openDay = (day: string) => { setAnchor(day); setView("day"); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="order-first flex w-full rounded-md border border-gray-300 bg-white p-0.5 sm:order-last sm:ml-auto sm:w-auto" role="group" aria-label="Calendar view">
          {VIEWS.map((x) => (
            <button key={x.id} type="button" aria-pressed={view === x.id} onClick={() => setView(x.id)}
              className={`min-h-[40px] flex-1 rounded px-3 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary-500 sm:min-h-0 sm:flex-none sm:py-1 ${view === x.id ? "bg-primary-50 text-primary-700" : "text-gray-600 hover:bg-gray-50"}`}>
              {x.label}
            </button>
          ))}
        </div>
        {view !== "list" && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setAnchor(today)} className="mr-1 min-h-[40px] rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 sm:min-h-0 sm:py-1.5">Today</button>
            <button type="button" aria-label="Previous" onClick={() => setAnchor(step(view, anchor, -1))} className="inline-flex h-10 w-10 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500 sm:h-8 sm:w-8"><ChevronLeft className="h-5 w-5" /></button>
            <button type="button" aria-label="Next" onClick={() => setAnchor(step(view, anchor, 1))} className="inline-flex h-10 w-10 items-center justify-center rounded-full text-gray-600 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500 sm:h-8 sm:w-8"><ChevronRight className="h-5 w-5" /></button>
          </div>
        )}
        <h2 className="text-lg font-semibold text-gray-900">{title(view, anchor)}</h2>
        <Legend />
      </div>

      {view === "day" && <TimeGrid days={[anchor]} events={placed} today={today} now={now} onOpen={setOpenId} />}
      {view === "week" && <TimeGrid days={Array.from({ length: 7 }, (_, i) => addDayKey(mondayOf(anchor), i))} events={placed} today={today} now={now} onOpen={setOpenId} onDay={openDay} />}
      {view === "month" && <MonthGrid anchor={anchor} events={placed} today={today} onOpen={setOpenId} onDay={openDay} />}
      {view === "list" && <ListView events={placed} now={now} onOpen={setOpenId} />}

      <Slideout open={!!open} onClose={() => setOpenId(null)} title={open ? shortAddress(open.property.address) : ""}
        subtitle={open ? `Viewing with ${open.name}` : undefined}>
        {open && <ViewingDetail viewing={open} slotMinutes={slotMinutes} call={renderCall(open)} actions={renderActions?.(open)} />}
      </Slideout>
    </div>
  );
}

function Legend() {
  return (
    <ul className="flex items-center gap-3 text-xs text-gray-600" aria-label="Colour key">
      {(["rent", "sale", "cancelled"] as const).map((k) => (
        <li key={k} className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${KIND_STYLE[k].dot}`} />{KIND_STYLE[k].label}</li>
      ))}
    </ul>
  );
}

function EventBlock<V extends CalendarViewing>({ e, style, onOpen }: { e: Placed<V>; style: React.CSSProperties; onOpen: (id: string) => void }) {
  const k = KIND_STYLE[viewingKind(e.v)];
  const tall = Number(style.height) >= 28;
  return (
    <button type="button" onClick={() => onOpen(e.v.id)} style={style}
      title={`${hhmm(e.start)} ${e.v.property.address ?? ""} · ${e.v.name}`}
      className={`absolute overflow-hidden rounded-md px-1.5 py-px text-left text-[11px] leading-[13px] shadow-sm ring-1 ring-white focus:z-20 focus:outline-none focus:ring-2 focus:ring-gray-900 ${k.block} ${fadedStatus(e.v.status) ? "opacity-60" : ""}`}>
      <span className="block truncate font-semibold">{shortAddress(e.v.property.address)}</span>
      {tall && <span className="block truncate opacity-90">{hhmm(e.start)}, {e.v.name}</span>}
    </button>
  );
}

function TimeGrid<V extends CalendarViewing>({ days, events, today, now, onOpen, onDay }: {
  days: string[]; events: Placed<V>[]; today: string; now: Date; onOpen: (id: string) => void; onDay?: (day: string) => void;
}) {
  const visible = events.filter((e) => days.includes(e.day));
  const firstHour = Math.min(8, ...visible.map((e) => Math.floor(e.start / 60)));
  const lastHour = Math.max(20, ...visible.map((e) => Math.ceil(e.end / 60)));
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const height = hours.length * HOUR_PX;
  const top = (m: number) => ((m - firstHour * 60) / 60) * HOUR_PX;
  const nowClock = londonClock(now);
  const cols = `3.5rem repeat(${days.length}, minmax(0, 1fr))`;

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="grid border-b border-gray-200" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => {
          const isToday = d === today;
          const count = visible.filter((e) => e.day === d).length;
          const label = (
            <span className="flex flex-col items-center py-2">
              <span className={`text-xs ${isToday ? "text-primary-700" : "text-gray-500"}`}>{fmtDay(d, { weekday: "short" })}</span>
              <span className={`mt-0.5 flex h-8 w-8 items-center justify-center rounded-full text-lg ${isToday ? "bg-primary-600 font-semibold text-white" : "text-gray-900"}`}>{fmtDay(d, { day: "numeric" })}</span>
              <span className="sr-only">{count} viewing{count === 1 ? "" : "s"}</span>
            </span>
          );
          return onDay
            ? <button key={d} type="button" onClick={() => onDay(d)} className="border-l border-gray-100 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500">{label}</button>
            : <div key={d} className="border-l border-gray-100">{label}</div>;
        })}
      </div>
      <div className="max-h-[640px] overflow-y-auto">
        <div className="grid" style={{ gridTemplateColumns: cols, height }}>
          <div className="relative">
            {hours.map((h, i) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-[11px] text-gray-500" style={{ top: i * HOUR_PX }}>{i === 0 ? "" : hourLabel(h)}</span>
            ))}
          </div>
          {days.map((d) => {
            const mine = visible.filter((e) => e.day === d);
            const layout = new Map(layoutOverlaps(mine.map((e) => ({ id: e.v.id, start: e.start, end: e.end }))).map((p) => [p.id, p]));
            const showNow = d === today && nowClock.minutes >= firstHour * 60 && nowClock.minutes <= lastHour * 60;
            return (
              <div key={d} className="relative border-l border-gray-100">
                {hours.map((h, i) => <div key={h} className="absolute inset-x-0 border-t border-gray-100" style={{ top: i * HOUR_PX }} />)}
                {mine.map((e) => {
                  const p = layout.get(e.v.id)!;
                  const w = 100 / p.columns;
                  return (
                    <EventBlock key={e.v.id} e={e} onOpen={onOpen}
                      style={{ top: top(e.start) + 1, height: Math.max(22, ((e.end - e.start) / 60) * HOUR_PX - 2), left: `calc(${p.column * w}% + 2px)`, width: `calc(${w}% - 4px)`, zIndex: 10 + p.column }} />
                  );
                })}
                {showNow && (
                  <div className="pointer-events-none absolute inset-x-0 z-30" style={{ top: top(nowClock.minutes) }} aria-hidden="true">
                    <div className="relative h-0.5 bg-red-500"><span className="absolute -left-1.5 -top-1 h-2.5 w-2.5 rounded-full bg-red-500" /></div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function MonthGrid<V extends CalendarViewing>({ anchor, events, today, onOpen, onDay }: {
  anchor: string; events: Placed<V>[]; today: string; onOpen: (id: string) => void; onDay: (day: string) => void;
}) {
  const month = anchor.slice(0, 7);
  const start = mondayOf(`${month}-01`);
  const days = Array.from({ length: 42 }, (_, i) => addDayKey(start, i));
  const byDay = new Map<string, Placed<V>[]>();
  for (const e of events) byDay.set(e.day, [...(byDay.get(e.day) ?? []), e]);
  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <div className="grid grid-cols-7 border-b border-gray-200 text-center text-xs text-gray-500">
        {days.slice(0, 7).map((d) => <div key={d} className="py-2">{fmtDay(d, { weekday: "short" })}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, i) => {
          const list = (byDay.get(d) ?? []).sort((a, b) => a.start - b.start);
          const inMonth = d.startsWith(month);
          return (
            <div key={d} className={`min-h-[7rem] border-gray-100 p-1.5 ${i % 7 ? "border-l" : ""} ${i >= 7 ? "border-t" : ""} ${inMonth ? "" : "bg-gray-50"}`}>
              <button type="button" onClick={() => onDay(d)} aria-label={`Show ${fmtDay(d, { weekday: "long", day: "numeric", month: "long" })}`}
                className={`mb-1 flex h-7 w-7 items-center justify-center rounded-full text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 ${d === today ? "bg-primary-600 font-semibold text-white" : inMonth ? "text-gray-900 hover:bg-gray-100" : "text-gray-400 hover:bg-gray-100"}`}>
                {fmtDay(d, { day: "numeric" })}
              </button>
              <ul className="space-y-0.5">
                {list.slice(0, 3).map((e) => (
                  <li key={e.v.id}>
                    <button type="button" onClick={() => onOpen(e.v.id)}
                      className={`flex w-full items-center gap-1.5 truncate rounded px-1 py-0.5 text-left text-xs text-gray-800 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500 ${e.v.status === "cancelled" ? "text-gray-400 line-through" : ""}`}>
                      <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_STYLE[viewingKind(e.v)].dot}`} />
                      <span className="font-medium">{hhmm(e.start)}</span>
                      <span className="truncate">{shortAddress(e.v.property.address)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {list.length > 3 && (
                <button type="button" onClick={() => onDay(d)} className="mt-0.5 px-1 text-xs font-medium text-gray-600 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-500">
                  {list.length - 3} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ListView<V extends CalendarViewing>({ events, now, onOpen }: { events: Placed<V>[]; now: Date; onOpen: (id: string) => void }) {
  const t = now.getTime();
  const upcoming = events.filter((e) => new Date(e.v.slotStart).getTime() >= t).sort((a, b) => a.v.slotStart.localeCompare(b.v.slotStart));
  const past = events.filter((e) => new Date(e.v.slotStart).getTime() < t).sort((a, b) => b.v.slotStart.localeCompare(a.v.slotStart));
  return (
    <div className="space-y-6">
      <DayGroups heading="Coming up" events={upcoming} empty="No viewings coming up." onOpen={onOpen} />
      {past.length > 0 && <DayGroups heading="Past" events={past} onOpen={onOpen} />}
    </div>
  );
}

function DayGroups<V extends CalendarViewing>({ heading, events, empty, onOpen }: { heading: string; events: Placed<V>[]; empty?: string; onOpen: (id: string) => void }) {
  const groups: { day: string; items: Placed<V>[] }[] = [];
  for (const e of events) {
    const g = groups[groups.length - 1];
    if (g && g.day === e.day) g.items.push(e);
    else groups.push({ day: e.day, items: [e] });
  }
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-gray-900">{heading}</h3>
      {!groups.length ? <p className="rounded-lg border border-dashed border-gray-200 px-4 py-5 text-sm text-gray-500">{empty}</p> : (
        <div className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white">
          {groups.map((g) => (
            <div key={g.day} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-6">
              <p className="w-40 shrink-0 pt-1.5 text-sm font-medium text-gray-900">{fmtDay(g.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</p>
              <ul className="min-w-0 flex-1 space-y-1">
                {g.items.map((e) => {
                  const st = viewingStatus(e.v.status);
                  return (
                    <li key={e.v.id}>
                      <button type="button" onClick={() => onOpen(e.v.id)}
                        className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${KIND_STYLE[viewingKind(e.v)].dot}`} />
                        <span className="w-12 shrink-0 font-medium text-gray-900">{hhmm(e.start)}</span>
                        <span className={`min-w-0 flex-1 truncate ${e.v.status === "cancelled" ? "text-gray-400 line-through" : "text-gray-800"}`}>{e.v.property.address ?? "Property"}</span>
                        <span className="hidden shrink-0 text-gray-600 sm:inline">{e.v.name}</span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
