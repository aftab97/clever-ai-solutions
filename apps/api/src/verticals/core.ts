// Tools every vertical gets, plus prompt helpers shared across verticals.
import { insertMessage, searchChunks } from "@cas/db";
import { embedQuery } from "@cas/ingest";
import type { Business, OfficeHours, WeekdayKey } from "@cas/shared";
import { notifier } from "../notifier";
import { bool, str, type ToolHandler, UNCONFIRMED_MOBILE } from "./types";

export const searchKnowledgeBase: ToolHandler = async ({ business }, args) => {
  const query = str(args.query);
  if (!query) return "No question given.";
  const chunks = await searchChunks(business.id, await embedQuery(query), 3);
  if (!chunks.length) return "Nothing in the knowledge base about this. Offer to take a message for the team.";
  // Keep results short: they're resent to the LLM on every turn of the call.
  return {
    results: chunks.map((c) => c.content.replace(/\s+/g, " ").slice(0, 600)),
    note: "Answer only from these results. If they don't answer the question, say you'll pass it to the team.",
  };
};

export const takeMessage: ToolHandler = async ({ business, callId }, args) => {
  const callerName = str(args.caller_name);
  const mobile = str(args.mobile);
  const message = str(args.message);
  if (!callerName || !mobile || !message) return "Missing caller name, mobile or message. Ask the caller for it.";
  if (bool(args.mobile_confirmed) !== true) return UNCONFIRMED_MOBILE;
  const priority = args.priority === "high" ? "high" : "normal";
  const forTeam = str(args.for_team) ?? "the team";
  await insertMessage({
    business_id: business.id, call_id: callId, for_team: forTeam, caller_name: callerName, mobile,
    caller_type: str(args.caller_type) ?? null, message, priority,
  });
  await notifier.sms(business.id, business.alert_mobile,
    `${priority === "high" ? "[HIGH] " : ""}Message for ${forTeam} from ${callerName} (${mobile}): ${message}`);
  return { status: "sent", say: `Your message has been passed to ${forTeam}.` };
};

const DAY_NAMES: Record<WeekdayKey, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};
const ORDER: WeekdayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** "Monday to Friday 09:00 to 18:00, Saturday 10:00 to 16:00, closed Sunday". */
export function describeHours(hours: OfficeHours): string {
  const groups: { from: WeekdayKey; to: WeekdayKey; value: string }[] = [];
  for (const day of ORDER) {
    const h = hours[day];
    const value = h ? `${h[0]} to ${h[1]}` : "closed";
    const last = groups[groups.length - 1];
    if (last && last.value === value) last.to = day;
    else groups.push({ from: day, to: day, value });
  }
  return groups
    .map((g) => {
      const days = g.from === g.to ? DAY_NAMES[g.from] : `${DAY_NAMES[g.from]} to ${DAY_NAMES[g.to]}`;
      return g.value === "closed" ? `closed ${days}` : `${days} ${g.value}`;
    })
    .join(", ");
}

/** Whether the office is open at `now` (London time). */
/** True if any opening hours are set (unknown hours must never be read out as "closed"). */
export const hasHours = (b: Business) => Object.values(b.office_hours ?? {}).some(Boolean);

export function isOpen(business: Business, now: Date): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const day = String(parts.weekday).toLowerCase().slice(0, 3) as WeekdayKey;
  const h = business.office_hours[day];
  if (!h) return false;
  const t = `${parts.hour}:${parts.minute}`;
  return t >= h[0] && t < h[1];
}

export function londonNowText(now: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
}
