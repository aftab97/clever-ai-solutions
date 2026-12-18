// Spend and abuse limits for demo lines. See migrations/004_spend_limits.sql.
import { db } from "./client";
import { getSetting } from "./settings";

export const LIMITS_SETTING_KEY = "spend_limits";
export interface SpendLimits {
  /** Total voice spend (USD) per London day across all demo lines; 0 or null = no daily cap. */
  daily_demo_cap_usd: number | null;
  /** Calls per caller number per rolling hour on demo lines; 0 or null = no limit. */
  caller_calls_per_hour: number | null;
}
export const DEFAULT_LIMITS: SpendLimits = { daily_demo_cap_usd: 10, caller_calls_per_hour: 5 };

export async function getSpendLimits(): Promise<SpendLimits> {
  const stored = await getSetting<Partial<SpendLimits>>(LIMITS_SETTING_KEY);
  return { ...DEFAULT_LIMITS, ...(stored ?? {}) };
}

export interface BusinessSpend {
  /** USD spent on calls since `since` (the current demo number's assignment). */
  spent_usd: number;
  cap_usd: number | null;
  since: string | null;
  /** The business's demo number the spend is counted on, if any. */
  number: string | null;
  /** True when the business has a client number: client lines are never capped. */
  has_client_number: boolean;
  over_cap: boolean;
}

/**
 * Spend on a business since its current demo number was assigned. Pass `number` to count from that
 * specific number's assignment (the number being called); otherwise the latest demo assignment.
 */
export async function businessSpend(businessId: string, number?: string | null): Promise<BusinessSpend> {
  const sql = db();
  const [biz] = await sql<{ voice_cap_usd: string | null }[]>`select voice_cap_usd from businesses where id = ${businessId}`;
  const nums = await sql<{ number: string; purpose: string; assigned_at: Date | null }[]>`
    select number, purpose, assigned_at from phone_numbers where business_id = ${businessId} order by assigned_at desc nulls last`;
  const demo = nums.find((n) => n.number === number && n.purpose === "demo") ?? nums.find((n) => n.purpose === "demo") ?? null;
  const since = demo?.assigned_at ?? null;
  const [row] = await sql<{ spent: string | null }[]>`
    select coalesce(sum(cost_usd), 0) as spent from calls
    where business_id = ${businessId} and (${since}::timestamptz is null or created_at >= ${since})`;
  const spent = Number(row?.spent ?? 0);
  const cap = biz?.voice_cap_usd == null ? null : Number(biz.voice_cap_usd);
  return {
    spent_usd: Math.round(spent * 10000) / 10000,
    cap_usd: cap,
    since: since ? new Date(since).toISOString() : null,
    number: demo?.number ?? null,
    has_client_number: nums.some((n) => n.purpose === "client"),
    over_cap: cap != null && spent >= cap,
  };
}

/** Calls (including attempts turned away) from a caller in the last hour, on any non-client line. */
export async function recentCallsFromCaller(customerNumber: string, minutes = 60): Promise<number> {
  const [row] = await db()<{ n: number }[]>`
    select count(*)::int as n from calls c
    left join phone_numbers p on p.number = c.called_number
    where c.customer_number = ${customerNumber}
      and c.created_at > now() - make_interval(mins => ${minutes})
      and coalesce(p.purpose, 'demo') <> 'client'`;
  return row?.n ?? 0;
}

/** Voice spend on demo lines (anything but client numbers) since `since` (the start of the London day). */
export async function demoSpendSince(since: Date): Promise<number> {
  const [row] = await db()<{ spent: string | null }[]>`
    select coalesce(sum(c.cost_usd), 0) as spent from calls c
    left join phone_numbers p on p.number = c.called_number
    where c.created_at >= ${since} and coalesce(p.purpose, 'demo') <> 'client'`;
  return Number(row?.spent ?? 0);
}

/** Record a call the moment it starts, so limits see it before the end-of-call report arrives. */
export async function recordCallStart(call: { id: string; business_id: string | null; called_number: string | null; customer_number: string | null; ended_reason?: string | null }): Promise<void> {
  await db()`
    insert into calls (id, business_id, called_number, customer_number, started_at, ended_reason)
    values (${call.id}, ${call.business_id}, ${call.called_number}, ${call.customer_number}, now(), ${call.ended_reason ?? null})
    on conflict (id) do nothing`;
}

/** The pool row for the number that was called (by number or Vapi phone-number id). */
export async function calledLine(calledNumber: string | null, vapiPhoneNumberId: string | null): Promise<{ number: string; purpose: string; business_id: string | null } | null> {
  if (!calledNumber && !vapiPhoneNumberId) return null;
  const rows = await db()<{ number: string; purpose: string; business_id: string | null }[]>`
    select number, purpose, business_id from phone_numbers
    where (${calledNumber}::text is not null and number = ${calledNumber})
       or (${vapiPhoneNumberId}::text is not null and vapi_phone_number_id = ${vapiPhoneNumberId})
    limit 1`;
  return rows[0] ?? null;
}
