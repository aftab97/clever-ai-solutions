// Spend and abuse limits on demo lines (Dec 2026). Needs DATABASE_URL (local Postgres, migrated).
import assert from "node:assert/strict";

process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);

const { db, closeDb, createBusiness, addPhoneNumber, assignPhoneNumber, businessSpend, setSetting, getSetting, LIMITS_SETTING_KEY } = await import("@cas/db");
const { checkCallLimits, LIMIT_MESSAGE } = await import("../src/vapi/limits");
const { buildAssistant, CALL_LIMITS } = await import("../src/vapi/assistant");

const sql = db();
const tag = `limtest${Date.now()}`;
const DEMO = "+449990000001", CLIENT = "+449990000002", CALLER = "+447700900999";
const savedLimits = await getSetting(LIMITS_SETTING_KEY);
const savedAlert = await getSetting("spend_alert_sent_on");
const noLimits = () => setSetting(LIMITS_SETTING_KEY, { daily_demo_cap_usd: null, caller_calls_per_hour: null });

const demoBiz = await createBusiness({ name: `Demo ${tag}`, slug: `${tag}-demo`, vertical: "letting_agent" });
const clientBiz = await createBusiness({ name: `Client ${tag}`, slug: `${tag}-client`, vertical: "letting_agent", status: "active" });
let n = 0;
const call = (businessId: string, called: string, cost: number, opts: { caller?: string; minutesAgo?: number } = {}) => sql`
  insert into calls (id, business_id, called_number, customer_number, cost_usd, created_at)
  values (${`${tag}-${n++}`}, ${businessId}, ${called}, ${opts.caller ?? "+447700900000"}, ${cost}, now() - make_interval(mins => ${opts.minutesAgo ?? 0}))`;

try {
  assert.equal(Number(demoBiz.voice_cap_usd), 2, "new businesses get a $2 cap");
  await addPhoneNumber({ number: DEMO, purpose: "demo" });
  await addPhoneNumber({ number: CLIENT, purpose: "client" });
  await assignPhoneNumber(DEMO, demoBiz.id, new Date(Date.now() + 7 * 86400_000).toISOString(), "demo");
  await assignPhoneNumber(CLIENT, clientBiz.id, null, "client");
  await noLimits();

  // ---- per-business cap, counted since the current assignment
  await call(demoBiz.id, DEMO, 1.25);
  let spend = await businessSpend(demoBiz.id);
  assert.equal(spend.spent_usd, 1.25); assert.equal(spend.over_cap, false); assert.equal(spend.number, DEMO);
  assert.equal((await checkCallLimits({ business: demoBiz, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER })).ok, true);
  await call(demoBiz.id, DEMO, 0.9);
  const capped = await checkCallLimits({ business: demoBiz, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER });
  assert.equal(capped.ok, false); assert.equal(!capped.ok && capped.event, "cap_reached");
  console.log("✓ demo business over its $2 cap is refused");

  await sql`update calls set created_at = now() - interval '1 minute' where id like ${tag + "-%"}`;
  await assignPhoneNumber(DEMO, demoBiz.id, new Date(Date.now() + 7 * 86400_000).toISOString(), "demo");
  spend = await businessSpend(demoBiz.id);
  assert.equal(spend.spent_usd, 0, "a fresh assignment resets the counter");
  assert.equal((await checkCallLimits({ business: demoBiz, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER })).ok, true);
  console.log("✓ a new number assignment resets the spend counter");

  await call(demoBiz.id, DEMO, 5);
  await sql`update businesses set voice_cap_usd = null where id = ${demoBiz.id}`;
  const uncapped = (await sql`select * from businesses where id = ${demoBiz.id}`)[0] as never;
  assert.equal((await checkCallLimits({ business: uncapped, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER })).ok, true);
  console.log("✓ blank cap = no cap");

  // ---- client numbers are never limited
  await call(clientBiz.id, CLIENT, 50);
  for (let i = 0; i < 8; i++) await call(clientBiz.id, CLIENT, 0, { caller: CALLER });
  await setSetting(LIMITS_SETTING_KEY, { daily_demo_cap_usd: 0.01, caller_calls_per_hour: 1 });
  const client = await checkCallLimits({ business: clientBiz, calledNumber: CLIENT, phoneNumberId: null, customerNumber: CALLER });
  assert.deepEqual(client, { ok: true, line: "client" });
  const a = await buildAssistant(clientBiz, "https://example.test/vapi/webhook", new Date(), { line: "client" });
  assert.equal(a.maxDurationSeconds, CALL_LIMITS.client.maxDurationSeconds);
  const d = await buildAssistant(demoBiz, "https://example.test/vapi/webhook");
  assert.equal(d.maxDurationSeconds, 360); assert.equal(d.silenceTimeoutSeconds, 30);
  console.log("✓ client numbers skip every limit; demo calls max 6 min / 30s silence, client 30 min");

  // ---- per-caller hourly limit (client-line calls above don't count)
  await setSetting(LIMITS_SETTING_KEY, { daily_demo_cap_usd: null, caller_calls_per_hour: 5 });
  const CALLER2 = "+447700900998";
  for (let i = 0; i < 5; i++) await call(demoBiz.id, DEMO, 0, { caller: CALLER2 });
  await call(demoBiz.id, DEMO, 0, { caller: CALLER2, minutesAgo: 90 }); // outside the hour
  assert.equal((await checkCallLimits({ business: uncapped, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER2 })).ok, true, "5 in the hour is allowed");
  await call(demoBiz.id, DEMO, 0, { caller: CALLER2 });
  const limited = await checkCallLimits({ business: uncapped, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER2 });
  assert.equal(!limited.ok && limited.event, "caller_rate_limited");
  console.log("✓ 6th call from one caller within the hour is refused");

  // ---- daily cap across demo lines (client spend excluded)
  const [{ today }] = await sql<{ today: string }[]>`
    select coalesce(sum(c.cost_usd), 0)::float as today from calls c left join phone_numbers p on p.number = c.called_number
    where c.created_at >= now() - interval '1 hour' and coalesce(p.purpose, 'demo') <> 'client'`;
  assert.ok(Number(today) < 50, "client spend isn't counted");
  await setSetting(LIMITS_SETTING_KEY, { daily_demo_cap_usd: 1000, caller_calls_per_hour: null });
  assert.equal((await checkCallLimits({ business: uncapped, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER })).ok, true);
  await setSetting(LIMITS_SETTING_KEY, { daily_demo_cap_usd: 1, caller_calls_per_hour: null });
  const daily = await checkCallLimits({ business: uncapped, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER });
  assert.equal(!daily.ok && daily.event, "daily_cap_reached");
  const alerts = await sql`select status from notifications where channel = 'email' and body like '%daily demo spend cap%' and created_at > now() - interval '1 minute'`;
  assert.equal(alerts.length, 1, "one alert email attempt recorded");
  await checkCallLimits({ business: uncapped, calledNumber: DEMO, phoneNumberId: null, customerNumber: CALLER });
  const again = await sql`select 1 from notifications where channel = 'email' and body like '%daily demo spend cap%' and created_at > now() - interval '1 minute'`;
  assert.equal(again.length, 1, "only one alert per day");
  console.log("✓ daily demo cap refuses demo calls and emails once");
  assert.match(LIMIT_MESSAGE, /reached its limit/);
} finally {
  await sql`delete from notifications where channel = 'email' and body like '%daily demo spend cap%' and created_at > now() - interval '10 minutes'`;
  await sql`delete from calls where id like ${tag + "-%"}`;
  await sql`delete from phone_numbers where number in (${DEMO}, ${CLIENT})`;
  await sql`delete from businesses where slug like ${tag + "-%"}`;
  if (savedLimits) await setSetting(LIMITS_SETTING_KEY, savedLimits); else await sql`delete from app_settings where key = ${LIMITS_SETTING_KEY}`;
  if (savedAlert) await setSetting("spend_alert_sent_on", savedAlert); else await sql`delete from app_settings where key = 'spend_alert_sent_on'`;
  await closeDb();
}
console.log("limits tests passed");
