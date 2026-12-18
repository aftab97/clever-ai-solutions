// Call events (what happened during a call) and the spend timeline. See migrations/006_call_events.sql.
import { AsyncLocalStorage } from "node:async_hooks";
import { spokenLondon, type CallEvent, type CallEventKind, type CallEventsResponse, type CallRecord, type SpendPoint, type SpendTimeline } from "@cas/shared";
import { db } from "./client";
import { businessSpend } from "./limits";

/** The call a piece of work belongs to, so texts/emails sent deep inside a tool get tied to it. */
const callScope = new AsyncLocalStorage<{ callId: string; businessId: string | null }>();
export const withCallScope = <T>(callId: string | null, businessId: string | null, fn: () => Promise<T>): Promise<T> =>
  callId ? callScope.run({ callId, businessId }, fn) : fn();
export const currentCallId = (): string | null => callScope.getStore()?.callId ?? null;

export interface NewCallEvent {
  call_id: string;
  business_id: string | null;
  kind: Exclude<CallEventKind, "booking" | "repair" | "lead" | "message">;
  label: string;
  detail?: string | null;
  ok?: boolean | null;
  data?: unknown;
  at?: Date;
}

const clip = (s: string | null | undefined, n: number) => (s == null ? null : s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function recordCallEvent(e: NewCallEvent): Promise<void> {
  await db()`
    insert into call_events (call_id, business_id, at, kind, label, detail, ok, data)
    values (${e.call_id}, ${e.business_id}, ${e.at ?? new Date()}, ${e.kind}, ${e.label}, ${clip(e.detail ?? null, 500)},
      ${e.ok ?? null}, ${e.data === undefined ? null : db().json(e.data as never)})`;
}

const num = (v: unknown) => (v == null ? 0 : Number(v));
const round = (n: number) => Math.round(n * 10000) / 10000;

/**
 * Calls with their cost and a running total, oldest first. `businessId` null = all businesses.
 * With one business selected, also returns its cap and current demo period start for the chart.
 */
export async function spendTimeline(opts: { businessId: string | null; from: Date | null; to: Date | null }): Promise<SpendTimeline> {
  const { businessId, from, to } = opts;
  const rows = await db()<(Omit<SpendPoint, "cost_usd" | "cumulative_usd" | "at"> & { at: Date; cost_usd: string | null })[]>`
    select c.id, c.business_id, b.name as business_name, coalesce(c.started_at, c.created_at) as at,
      c.duration_seconds, c.cost_usd, c.ended_reason, c.customer_number, c.summary
    from calls c left join businesses b on b.id = c.business_id
    where (${businessId}::uuid is null or c.business_id = ${businessId}::uuid)
      and (${from}::timestamptz is null or coalesce(c.started_at, c.created_at) >= ${from})
      and (${to}::timestamptz is null or coalesce(c.started_at, c.created_at) <= ${to})
    order by coalesce(c.started_at, c.created_at) asc, c.id asc`;
  let running = 0;
  const calls: SpendPoint[] = rows.map((r) => {
    const cost = num(r.cost_usd);
    running += cost;
    return { ...r, at: new Date(r.at).toISOString(), cost_usd: round(cost), cumulative_usd: round(running) };
  });
  let cap: number | null = null;
  let periodStart: string | null = null;
  if (businessId) {
    const s = await businessSpend(businessId);
    cap = s.has_client_number ? null : s.cap_usd;
    periodStart = s.since;
  }
  return {
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    business_id: businessId,
    calls,
    total_usd: round(running),
    cap_usd: cap,
    period_start: periodStart,
  };
}

/** One call with everything that happened during it. Older calls get events derived from other tables. */
export async function callEvents(callId: string): Promise<CallEventsResponse | null> {
  const sql = db();
  const [call] = await sql<(CallRecord & { business_name: string | null })[]>`
    select c.*, b.name as business_name from calls c left join businesses b on b.id = c.business_id where c.id = ${callId}`;
  if (!call) return null;
  const iso = (d: Date | string) => new Date(d).toISOString();
  const stored = await sql<{ at: Date; kind: CallEventKind; label: string; detail: string | null; ok: boolean | null }[]>`
    select at, kind, label, detail, ok from call_events where call_id = ${callId} order by at asc, id asc`;
  if (stored.length) return { call, events: stored.map((e) => ({ ...e, at: iso(e.at) })), detailed: true };

  // Derived timeline for calls from before call_events existed.
  const start = new Date(call.started_at ?? call.created_at);
  const end = call.ended_at ? new Date(call.ended_at) : new Date(start.getTime() + (call.duration_seconds ?? 0) * 1000);
  const windowEnd = new Date(end.getTime() + 2 * 60_000);
  const [viewings, tickets, leads, messages, notes] = await Promise.all([
    sql<{ created_at: Date; slot_start: Date; full_name: string; address: string | null }[]>`
      select v.created_at, v.slot_start, v.full_name, p.address from la_viewings v left join la_properties p on p.id = v.property_id where v.call_id = ${callId}`,
    sql<{ created_at: Date; ref: string; category: string; description: string }[]>`
      select created_at, ref, category, description from la_maintenance_tickets where call_id = ${callId}`,
    sql<{ created_at: Date; kind: string; summary: string }[]>`select created_at, kind, summary from leads where call_id = ${callId}`,
    sql<{ created_at: Date; for_team: string; message: string }[]>`select created_at, for_team, message from messages where call_id = ${callId}`,
    call.business_id
      ? sql<{ created_at: Date; channel: string; status: string; to_number: string | null; body: string; error: string | null }[]>`
          select created_at, channel, status, to_number, body, error from notifications
          where business_id = ${call.business_id} and (call_id = ${callId}
            or (call_id is null and created_at between ${start} and ${windowEnd}))`
      : Promise.resolve([]),
  ]);
  const events: CallEvent[] = [
    { at: iso(start), kind: "call_start", label: "Call started", detail: call.customer_number ? `From ${call.customer_number}` : null, ok: null },
    ...viewings.map((v) => ({ at: iso(v.created_at), kind: "booking" as const, label: "Viewing booked", detail: `${v.full_name} · ${v.address ?? ""} · for ${spokenLondon(new Date(v.slot_start))}`, ok: true })),
    ...tickets.map((t) => ({ at: iso(t.created_at), kind: "repair" as const, label: `Repair ${t.ref} logged`, detail: `${t.category}: ${clip(t.description, 160)}`, ok: true })),
    ...leads.map((l) => ({ at: iso(l.created_at), kind: "lead" as const, label: `${l.kind} lead captured`, detail: l.summary, ok: true })),
    ...messages.map((m) => ({ at: iso(m.created_at), kind: "message" as const, label: `Message for ${m.for_team}`, detail: clip(m.message, 200), ok: true })),
    ...notes.map((n) => notificationEvent(n.channel, n.status, n.to_number, n.body, n.error, n.created_at)),
  ];
  if (call.ended_at || call.ended_reason) {
    events.push({ at: iso(end), kind: "call_end", label: "Call ended", detail: endDetail(call.ended_reason, call.duration_seconds, num(call.cost_usd)), ok: null });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return { call, events, detailed: false };
}

const CHANNEL = { sms: "Text", email: "Email", voice: "Voice alert" } as Record<string, string>;

export function notificationEvent(channel: string, status: string, to: string | null, body: string, error: string | null, at: Date | string = new Date()): CallEvent {
  const what = CHANNEL[channel] ?? channel;
  const sent = status === "sent" || status === "logged";
  return {
    at: new Date(at).toISOString(),
    kind: "notification",
    label: `${what} ${status === "logged" ? "logged (not sent)" : status}`,
    detail: [to ? `To ${to}` : null, clip(body.split("\n")[0] ?? body, 140), error].filter(Boolean).join(" · "),
    ok: sent,
  };
}

export function endDetail(reason: string | null, seconds: number | null, cost: number): string {
  const parts = [reason?.replace(/-/g, " ") ?? null, seconds != null ? `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s` : null, cost ? `$${cost.toFixed(2)}` : null];
  return parts.filter(Boolean).join(" · ");
}
