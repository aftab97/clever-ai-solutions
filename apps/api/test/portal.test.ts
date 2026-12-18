// Client portal: link access and expiry, view-only API, and what a portal viewer can (not) see.
// Needs DATABASE_URL (local Postgres, migrated).
import assert from "node:assert/strict";

process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);

const { db, closeDb, createBusiness, addPhoneNumber, assignPhoneNumber, resolvePortalToken, regeneratePortalToken, claimCallRecap, getBusiness } = await import("@cas/db");
const { buildApp } = await import("../src/app");

const sql = db();
const tag = `portaltest${Date.now()}`;
const CLIENT = "+449990000777";
const app = await buildApp();
const get = (url: string) => app.inject({ method: "GET", url });

try {
  const b = await createBusiness({ name: `Portal ${tag}`, slug: `${tag}-demo`, vertical: "letting_agent" });
  const token = (await getBusiness(b.id))!.portal_token!;
  assert.match(token, /^[a-f0-9]{64}$/, "every new business gets an unguessable portal token");

  // A call with a recording and cost: the portal shows neither, and masks the caller.
  await sql`insert into calls (id, business_id, customer_number, summary, transcript, recording_url, cost_usd, started_at, duration_seconds)
    values (${`${tag}-call`}, ${b.id}, '+447700900123', 'Asked about Flat 3', 'AI: Hello\nUser: Hi', 'https://private.example/rec.wav', 0.42, now(), 95)`;

  const summary = await get(`/api/portal/${token}`);
  assert.equal(summary.statusCode, 200);
  assert.equal(summary.headers["x-robots-tag"], "noindex, nofollow");
  const s = summary.json();
  assert.equal(s.profile.name, b.name);
  assert.equal(s.stats.calls, 1);
  assert.equal(s.demo, true);
  assert.ok(s.expiresAt, "demo links expire");

  const activity = await get(`/api/portal/${token}/activity`);
  const body = activity.body;
  assert.equal(activity.statusCode, 200);
  assert.ok(!body.includes("private.example") && !body.includes("recording") && !body.includes("cost"), "no recordings or costs");
  assert.ok(!body.includes("+447700900123") && body.includes("•••• 123"), "caller number masked to last 3 digits");
  assert.ok(!summary.body.includes(token), "the portal never echoes its own token");

  for (const r of ["knowledge", "listings", "viewings", "repairs", "checklist"]) {
    assert.equal((await get(`/api/portal/${token}/${r}`)).statusCode, 200, r);
  }
  const checklist = (await get(`/api/portal/${token}/checklist`)).body;
  assert.ok(!/hint|extract|crawl|pipeline|approved document/i.test(checklist), "checklist has no internal wording");

  // View-only: anything but GET is refused, including on paths that exist.
  for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
    assert.equal((await app.inject({ method, url: `/api/portal/${token}` })).statusCode, 405, method);
    assert.equal((await app.inject({ method, url: `/api/portal/${token}/viewings` })).statusCode, 405, method);
  }

  // Bad and expired links.
  assert.equal((await get(`/api/portal/${"0".repeat(64)}`)).statusCode, 404);
  assert.equal((await get(`/api/portal/not-a-token`)).statusCode, 404);
  await sql`update businesses set portal_expires_at = now() - interval '1 minute' where id = ${b.id}`;
  const expired = await get(`/api/portal/${token}`);
  assert.equal(expired.statusCode, 410);
  assert.equal(expired.json().businessName, b.name);
  assert.equal((await resolvePortalToken(token)).ok, false);

  // A client number means the link never expires.
  await addPhoneNumber({ number: CLIENT, purpose: "client" });
  await assignPhoneNumber(CLIENT, b.id, null, "client");
  const client = await resolvePortalToken(token);
  assert.ok(client.ok && client.expiresAt === null, "client businesses' links don't expire");
  await sql`update phone_numbers set business_id = null, purpose = 'demo' where number = ${CLIENT}`;

  // Regenerating replaces the link and gives a fresh 7 days; data is untouched.
  const fresh = (await regeneratePortalToken(b.id))!;
  assert.notEqual(fresh.portal_token, token);
  assert.equal((await get(`/api/portal/${token}`)).statusCode, 404, "old link stops working");
  const days = (new Date(fresh.portal_expires_at!).getTime() - Date.now()) / 86400_000;
  assert.ok(days > 6.9 && days <= 7, "fresh 7-day window");
  assert.equal((await get(`/api/portal/${fresh.portal_token}`)).json().stats.calls, 1, "no data deleted");

  // Recaps are claimed once per call.
  assert.equal(await claimCallRecap(`${tag}-call`), true);
  assert.equal(await claimCallRecap(`${tag}-call`), false);

  // The SPA: /portal/* serves the portal bundle, never the admin one (only when the admin build exists).
  const page = await get(`/portal/${fresh.portal_token}`);
  if (page.statusCode === 200) {
    assert.match(page.body, /noindex/);
    assert.ok(!page.body.includes("src/main.tsx") && !page.body.includes("Console"), "portal page is not the admin console");
  }
  console.log("portal tests passed");
} finally {
  await sql`delete from calls where business_id in (select id from businesses where slug like ${`${tag}%`})`;
  await sql`delete from phone_numbers where number = ${CLIENT}`;
  await sql`delete from businesses where slug like ${`${tag}%`}`;
  await app.close();
  await closeDb();
}
