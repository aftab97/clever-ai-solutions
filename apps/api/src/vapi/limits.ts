// Spend and abuse limits, checked on every incoming call (assistant-request) before an assistant is built.
// Client numbers are never limited. Demo lines (pool numbers, the public demo line, and unassigned numbers
// that fall back to it) are subject to: a per-caller hourly limit, a daily spend cap across all demo lines,
// and each business's own cap counted from when its current demo number was assigned.
import { businessSpend, calledLine, demoSpendSince, getSetting, getSpendLimits, recentCallsFromCaller, setSetting } from "@cas/db";
import { londonToday, londonToUtc, type Business } from "@cas/shared";
import { notifier } from "../notifier";

export const LIMIT_MESSAGE = "This demo has reached its limit. Please contact Clever AI Solutions to continue.";
export const ALERT_EMAIL = "aftabalam.work@gmail.com";
const ALERT_SENT_KEY = "spend_alert_sent_on";

export type LimitCheck =
  | { ok: true; line: "client" | "demo" }
  | { ok: false; line: "demo"; event: "caller_rate_limited" | "daily_cap_reached" | "cap_reached"; detail: Record<string, unknown> };

export async function checkCallLimits(input: {
  business: Business;
  calledNumber: string | null;
  phoneNumberId: string | null;
  customerNumber: string | null;
  now?: Date;
}): Promise<LimitCheck> {
  const { business, customerNumber } = input;
  const line = await calledLine(input.calledNumber, input.phoneNumberId);
  // A client number that reaches its own business is never limited.
  if (line?.purpose === "client" && line.business_id === business.id) return { ok: true, line: "client" };

  const limits = await getSpendLimits();
  const now = input.now ?? new Date();

  if (customerNumber && limits.caller_calls_per_hour && limits.caller_calls_per_hour > 0) {
    const recent = await recentCallsFromCaller(customerNumber);
    // `recent` includes this call when it was recorded before the check, so compare with >.
    if (recent > limits.caller_calls_per_hour) {
      return { ok: false, line: "demo", event: "caller_rate_limited", detail: { recent, limit: limits.caller_calls_per_hour } };
    }
  }

  if (limits.daily_demo_cap_usd && limits.daily_demo_cap_usd > 0) {
    const today = londonToday(now);
    const spent = await demoSpendSince(londonToUtc(today, "00:00"));
    if (spent >= limits.daily_demo_cap_usd) {
      await alertDailyCap(today, spent, limits.daily_demo_cap_usd).catch(() => undefined);
      return { ok: false, line: "demo", event: "daily_cap_reached", detail: { spent, cap: limits.daily_demo_cap_usd } };
    }
  }

  // The business's own cap applies only when it was reached through its own demo number.
  if (line?.purpose === "demo" && line.business_id === business.id) {
    const spend = await businessSpend(business.id, line.number);
    if (spend.over_cap) {
      return { ok: false, line: "demo", event: "cap_reached", detail: { spent: spend.spent_usd, cap: spend.cap_usd, since: spend.since } };
    }
  }
  return { ok: true, line: "demo" };
}

let sentInProcess: string | null = null;
/** Email Aftab once per London day when the daily demo cap is hit. */
async function alertDailyCap(today: string, spent: number, cap: number): Promise<void> {
  if (sentInProcess === today) return;
  sentInProcess = today;
  if ((await getSetting<string>(ALERT_SENT_KEY)) === today) return;
  await setSetting(ALERT_SENT_KEY, today);
  const text = `Demo calls have used $${spent.toFixed(2)} today, which reaches the daily cap of $${cap.toFixed(2)}. ` +
    `Demo lines will play the limit message until midnight (London time). Client numbers are unaffected. ` +
    `Change the cap in Settings → Spend limits.`;
  await notifier.email(null, {
    to: ALERT_EMAIL,
    subject: "Clever AI Solutions: daily demo spend cap reached",
    text,
    html: `<p>${text}</p>`,
  });
}
