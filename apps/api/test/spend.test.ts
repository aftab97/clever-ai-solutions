// Spend timeline and per-call events (Dec 2026). Needs DATABASE_URL (local Postgres, migrated).
import assert from "node:assert/strict";

process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);
process.env.NOTIFIER = "console";

const { db, closeDb, createBusiness, addPhoneNumber, assignPhoneNumber, spendTimeline, callEvents } = await import("@cas/db");
const { runTool } = await import("../src/vapi/webhook");
const { buildApp } = await import("../src/app");

const sql = db();
const tag = `spendtest${Date.now()}`;
const DEMO = "+449990000011";
const a = await createBusiness({ name: `Spend A ${tag}`, slug: `${tag}-a`, vertical: "letting_agent" });
const b = await createBusiness({ name: `Spend B ${tag}`, slug: `${tag}-b`, vertical: "letting_agent" });
const app = await buildApp();
const quietLog = { info() {}, warn() {}, error() {}, debug() {} } as never;
let n = 0;
const call = (businessId: string, cost: number, hoursAgo: number) => sql`
  insert into calls (id, business_id, customer_number, cost_usd, started_at, duration_seconds, ended_reason, created_at)
  values (${`${tag}-${n++}`}, ${businessId}, '+447700900123', ${cost}, now() - make_interval(hours => ${hoursAgo}), 60, 'customer-ended-call', now() - make_interval(hours => ${hoursAgo}))`;

try {
  await call(a.id, 0.5, 48);
  await call(a.id, 0.25, 30);
  await call(b.id, 9, 20);
  await call(a.id, 0.3, 2);

  // ---- running totals, oldest first, per business
  const t = await spendTimeline({ businessId: a.id, from: null, to: null });
  assert.deepEqual(t.calls.map((c) => c.cost_usd), [0.5, 0.25, 0.3]);
  assert.deepEqual(t.calls.map((c) => c.cumulative_usd), [0.5, 0.75, 1.05]);
  assert.equal(t.total_usd, 1.05);
  assert.ok(t.calls.every((c) => c.business_name === a.name));
  console.log("✓ cumulative spend per business, oldest first");

  // ---- date range
  const last24 = await spendTimeline({ businessId: a.id, from: new Date(Date.now() - 24 * 3600_000), to: null });
  assert.deepEqual(last24.calls.map((c) => c.cost_usd), [0.3]);
  assert.equal(last24.total_usd, 0.3);
  console.log("✓ from/to filter");

  // ---- cap and demo period start come with a single business
  await addPhoneNumber({ number: DEMO, purpose: "demo" });
  await assignPhoneNumber(DEMO, a.id, new Date(Date.now() + 7 * 86400_000).toISOString(), "demo");
  const withCap = await spendTimeline({ businessId: a.id, from: null, to: null });
  assert.equal(withCap.cap_usd, 2);
  assert.ok(withCap.period_start && Date.now() - new Date(withCap.period_start).getTime() < 60_000, "period starts at the assignment");
  console.log("✓ cap and demo period start for one business");

  // ---- the admin endpoint: all businesses, token required
  assert.equal((await app.inject({ method: "GET", url: "/api/admin/spend" })).statusCode, 401);
  const auth = { authorization: `Bearer ${"a".repeat(40)}` };
  const all = (await app.inject({ method: "GET", url: `/api/admin/spend?business=all&from=${encodeURIComponent(new Date(Date.now() - 72 * 3600_000).toISOString())}`, headers: auth })).json();
  const mine = all.calls.filter((c: { id: string }) => c.id.startsWith(tag));
  assert.equal(mine.length, 4, "all businesses included");
  assert.equal(all.cap_usd, null, "no cap line across all businesses");
  assert.equal((await app.inject({ method: "GET", url: "/api/admin/spend?business=nope", headers: auth })).statusCode, 400);
  console.log("✓ /api/admin/spend across all businesses");

  // ---- older calls: events derived from other records
  const old = await callEvents(`${tag}-0`);
  assert.ok(old && !old.detailed);
  assert.deepEqual(old.events.map((e) => e.kind), ["call_start", "call_end"]);
  console.log("✓ derived events for calls before detailed recording");

  // ---- new calls: tool calls are recorded as events (fire-and-forget, so wait briefly)
  const liveId = `${tag}-live`;
  await sql`insert into calls (id, business_id, started_at) values (${liveId}, ${a.id}, now())`;
  await runTool(a as never, "search_properties", JSON.stringify({ listing_type: "rent", area: "Nowhere" }), liveId, "+447700900123", quietLog);
  let events: Awaited<ReturnType<typeof callEvents>> = null;
  for (let i = 0; i < 20 && !(events?.detailed); i++) {
    await new Promise((r) => setTimeout(r, 50));
    events = await callEvents(liveId);
  }
  assert.ok(events?.detailed, "detailed events recorded");
  const tool = events.events.find((e) => e.kind === "tool");
  assert.equal(tool?.label, "Searched listings");
  assert.equal(tool?.ok, true);
  assert.match(tool?.detail ?? "", /area: Nowhere/);
  const res = await app.inject({ method: "GET", url: `/api/admin/calls/${liveId}/events`, headers: auth });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().call.id, liveId);
  console.log("✓ tool calls recorded as call events");
} finally {
  await sql`delete from call_events where call_id like ${tag + "-%"}`;
  await sql`delete from calls where id like ${tag + "-%"}`;
  await sql`delete from phone_numbers where number = ${DEMO}`;
  await sql`delete from businesses where slug like ${tag + "-%"}`;
  await app.close();
  await closeDb();
}
console.log("spend tests passed");
