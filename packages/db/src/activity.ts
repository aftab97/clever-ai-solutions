import type { CallRecord, CoreActivity, Lead, Message, NotificationRecord } from "@cas/shared";
import { currentCallId, notificationEvent, recordCallEvent } from "./calls";
import { db } from "./client";

export async function upsertCall(call: Omit<CallRecord, "created_at">): Promise<void> {
  await db()`
    insert into calls (id, business_id, called_number, customer_number, started_at, ended_at, duration_seconds,
      ended_reason, summary, transcript, recording_url, cost_usd)
    values (${call.id}, ${call.business_id}, ${call.called_number}, ${call.customer_number}, ${call.started_at},
      ${call.ended_at}, ${call.duration_seconds}, ${call.ended_reason}, ${call.summary}, ${call.transcript},
      ${call.recording_url}, ${call.cost_usd})
    on conflict (id) do update set
      business_id = coalesce(excluded.business_id, calls.business_id),
      called_number = coalesce(excluded.called_number, calls.called_number),
      customer_number = coalesce(excluded.customer_number, calls.customer_number),
      started_at = coalesce(excluded.started_at, calls.started_at), ended_at = excluded.ended_at, duration_seconds = excluded.duration_seconds,
      ended_reason = coalesce(excluded.ended_reason, calls.ended_reason), summary = excluded.summary, transcript = excluded.transcript,
      recording_url = excluded.recording_url, cost_usd = excluded.cost_usd`;
}

export async function insertLead(lead: Omit<Lead, "id" | "created_at" | "status">): Promise<Lead> {
  const rows = await db()<Lead[]>`
    insert into leads (business_id, call_id, kind, full_name, mobile, email, summary, details)
    values (${lead.business_id}, ${lead.call_id}, ${lead.kind}, ${lead.full_name}, ${lead.mobile}, ${lead.email},
      ${lead.summary}, ${db().json(lead.details as never)})
    returning *`;
  return rows[0]!;
}

export async function insertMessage(msg: Omit<Message, "id" | "created_at">): Promise<Message> {
  const rows = await db()<Message[]>`
    insert into messages (business_id, call_id, for_team, caller_name, mobile, caller_type, message, priority)
    values (${msg.business_id}, ${msg.call_id}, ${msg.for_team}, ${msg.caller_name}, ${msg.mobile},
      ${msg.caller_type}, ${msg.message}, ${msg.priority})
    returning *`;
  return rows[0]!;
}

export async function insertNotification(n: Omit<NotificationRecord, "id" | "created_at" | "call_id">): Promise<void> {
  // Texts/emails sent while handling a call (inside withCallScope) are tied to that call.
  const callId = currentCallId();
  await db()`
    insert into notifications (business_id, channel, to_number, body, status, provider_id, error, call_id)
    values (${n.business_id}, ${n.channel}, ${n.to_number}, ${n.body}, ${n.status}, ${n.provider_id}, ${n.error}, ${callId})`;
  if (callId) {
    const e = notificationEvent(n.channel, n.status, n.to_number, n.body, n.error);
    recordCallEvent({ call_id: callId, business_id: n.business_id, kind: "notification", label: e.label, detail: e.detail, ok: e.ok })
      .catch((err) => console.error(JSON.stringify({ severity: "WARNING", event: "call_event", callId, message: `couldn't record notification event: ${(err as Error).message}` })));
  }
}

export async function getCoreActivity(businessId: string, limit = 100): Promise<CoreActivity> {
  const sql = db();
  const [calls, leads, messages, notifications] = await Promise.all([
    sql<CallRecord[]>`select * from calls where business_id = ${businessId} order by created_at desc limit ${limit}`,
    sql<Lead[]>`select * from leads where business_id = ${businessId} order by created_at desc limit ${limit}`,
    sql<Message[]>`select * from messages where business_id = ${businessId} order by created_at desc limit ${limit}`,
    sql<NotificationRecord[]>`select * from notifications where business_id = ${businessId} order by created_at desc limit ${limit}`,
  ]);
  return { calls, leads, messages, notifications };
}

export interface PurgeCounts {
  calls: number;
  leads: number;
  messages: number;
  notifications: number;
  events: number;
  viewings: number;
  tickets: number;
  extracted: number;
}

/**
 * Delete personal data captured from callers for one business (calls, leads, messages, texts sent,
 * viewings, repair tickets). Keeps the business profile, listings, knowledge base and pipeline history.
 */
export async function purgeCallerData(businessId: string): Promise<PurgeCounts> {
  return db().begin(async (tx) => {
    const count = async (q: PromiseLike<readonly unknown[]>) => (await q).length;
    return {
      calls: await count(tx`delete from calls where business_id = ${businessId} returning id`),
      leads: await count(tx`delete from leads where business_id = ${businessId} returning id`),
      messages: await count(tx`delete from messages where business_id = ${businessId} returning id`),
      notifications: await count(tx`delete from notifications where business_id = ${businessId} returning id`),
      events: await count(tx`delete from call_events where business_id = ${businessId} returning id`),
      viewings: await count(tx`delete from la_viewings where business_id = ${businessId} returning id`),
      tickets: await count(tx`delete from la_maintenance_tickets where business_id = ${businessId} returning id`),
      extracted: 0,
    };
  });
}
