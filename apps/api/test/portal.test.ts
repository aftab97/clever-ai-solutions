// Client portal: link access and expiry, view-only API, and what a portal viewer can (not) see.
// Needs DATABASE_URL (local Postgres, migrated).
import assert from "node:assert/strict";

process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);
process.env.PORTAL_HOST = "portal.example.test";

const { db, closeDb, createBusiness, addPhoneNumber, assignPhoneNumber, resolvePortalToken, regeneratePortalToken, claimCallRecap, getBusiness, updateBusiness, extendPortal } = await import("@cas/db");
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

  // No number yet: no working link, and the admin shows none.
  assert.equal((await get(`/api/portal/${token}`)).statusCode, 410, "no number, no dashboard");
  const adminLink = await app.inject({ method: "GET", url: `/api/admin/businesses/${b.id}/portal`, headers: { authorization: `Bearer ${"a".repeat(40)}` } });
  assert.equal(adminLink.statusCode, 200);
  assert.ok(adminLink.body === "" || adminLink.body === "null", "admin shows no link before a number is assigned");
  assert.equal((await app.inject({ method: "POST", url: `/api/admin/businesses/${b.id}/portal/extend`, headers: { authorization: `Bearer ${"a".repeat(40)}` }, payload: {} })).statusCode, 400, "nothing to extend without a demo number");

  // Manual assign from the Numbers page: the demo's date follows the chosen length, number and link with it.
  const MANUAL = `+4421${String(Date.now()).slice(-8)}`;
  await addPhoneNumber({ number: MANUAL, purpose: "demo" });
  const auth = { authorization: `Bearer ${"a".repeat(40)}` };
  const chosen = new Date(Date.now() + 3 * 86400_000).toISOString();
  const manual = await app.inject({ method: "POST", url: `/api/admin/phone-numbers/${encodeURIComponent(MANUAL)}/assign`, headers: auth, payload: { business_id: b.id, purpose: "demo", expires_at: chosen } });
  assert.equal(manual.statusCode, 200);
  assert.equal(new Date((await getBusiness(b.id))!.demo_expires_at!).toISOString(), chosen, "manual assign sets the demo's date");
  const viaManual = await resolvePortalToken(token);
  assert.ok(viaManual.ok && viaManual.expiresAt === chosen, "link appears with the same date");
  // No length given: DEMO_DAYS (14) from now.
  await app.inject({ method: "POST", url: `/api/admin/phone-numbers/${encodeURIComponent(MANUAL)}/assign`, headers: auth, payload: { business_id: b.id, purpose: "demo" } });
  const mdays = (new Date((await getBusiness(b.id))!.demo_expires_at!).getTime() - Date.now()) / 86400_000;
  assert.ok(mdays > 13.9 && mdays <= 14, "14 days by default");
  await sql`update phone_numbers set business_id = null where number = ${MANUAL}`;
  assert.equal((await resolvePortalToken(token)).ok, false, "unassigned again: no link");

  // Assign a demo number: the link appears and ends when the demo ends.
  const DEMO = `+4420${String(Date.now()).slice(-8)}`;
  await addPhoneNumber({ number: DEMO, purpose: "demo" });
  await assignPhoneNumber(DEMO, b.id, null, "demo");
  const later = new Date(Date.now() + 14 * 86400_000).toISOString();
  await updateBusiness(b.id, { demo_expires_at: later });
  const [num] = await sql`select expires_at from phone_numbers where number = ${DEMO}`;
  assert.equal(new Date(num!.expires_at).toISOString(), later, "setting the demo date moves the number's end date too");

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

  // Through the portal domain only the portal is reachable (backstop to the Firebase Hosting config).
  const viaPortal = (url: string) => app.inject({ method: "GET", url, headers: { "x-forwarded-host": "portal.example.test" } });
  assert.equal((await viaPortal(`/api/portal/${token}`)).statusCode, 200, "portal API works through the portal host");
  for (const url of ["/api/admin/businesses", "/api/ops/status", "/api/health", "/", "/vapi/webhook"]) {
    assert.equal((await viaPortal(url)).statusCode, 404, `${url} is not reachable through the portal host`);
  }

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
  const withDemo = await resolvePortalToken(token);
  assert.ok(withDemo.ok && withDemo.expiresAt === later, "link follows the demo's end date");

  // Extend: same link, and the demo, its number and the link all move on 14 days together.
  const ext = (await extendPortal(b.id, 14)) as Awaited<ReturnType<typeof getBusiness>>;
  assert.equal(ext!.portal_token, token, "extending keeps the same link");
  const extDate = new Date(new Date(later).getTime() + 14 * 86400_000).toISOString();
  assert.equal(new Date(ext!.demo_expires_at!).toISOString(), extDate, "demo extended 14 days from its end date");
  const [num2] = await sql`select expires_at from phone_numbers where number = ${DEMO}`;
  assert.equal(new Date(num2!.expires_at).toISOString(), extDate, "number extended with it");
  const afterExt = await resolvePortalToken(token);
  assert.ok(afterExt.ok && afterExt.expiresAt === extDate, "old link still works, until the new date");

  // Demo ended: the link shows the ended page.
  await sql`update businesses set demo_expires_at = now() - interval '1 minute' where id = ${b.id}`;
  const expired = await get(`/api/portal/${token}`);
  assert.equal(expired.statusCode, 410);
  assert.equal(expired.json().businessName, b.name);
  // Extending an ended demo counts from now.
  const revived = (await extendPortal(b.id, 14)) as Awaited<ReturnType<typeof getBusiness>>;
  const rdays = (new Date(revived!.demo_expires_at!).getTime() - Date.now()) / 86400_000;
  assert.ok(rdays > 13.9 && rdays <= 14, "14 days from now");
  assert.equal((await resolvePortalToken(token)).ok, true, "same link works again");

  // Number taken back: no dashboard.
  await sql`update phone_numbers set business_id = null where number = ${DEMO}`;
  assert.equal((await resolvePortalToken(token)).ok, false, "no number, no dashboard");

  // A client number means the link never expires.
  await addPhoneNumber({ number: CLIENT, purpose: "client" });
  await assignPhoneNumber(CLIENT, b.id, null, "client");
  const client = await resolvePortalToken(token);
  assert.ok(client.ok && client.expiresAt === null, "client businesses' links don't expire");

  // Replacing the link: the old one stops at once, the end date is unchanged, data untouched.
  const before = (await getBusiness(b.id))!.demo_expires_at;
  const fresh = (await regeneratePortalToken(b.id))!;
  assert.notEqual(fresh.portal_token, token);
  assert.equal((await get(`/api/portal/${token}`)).statusCode, 404, "old link stops working");
  assert.equal(new Date(fresh.demo_expires_at!).toISOString(), new Date(before!).toISOString(), "end date unchanged");
  assert.equal((await get(`/api/portal/${fresh.portal_token}`)).json().stats.calls, 1, "no data deleted");
  await sql`update phone_numbers set business_id = null, purpose = 'demo' where number = ${CLIENT}`;
  await sql`update phone_numbers set business_id = ${b.id} where number = ${DEMO}`;

  // Recaps are claimed once per call.
  assert.equal(await claimCallRecap(`${tag}-call`), true);
  assert.equal(await claimCallRecap(`${tag}-call`), false);

  // Post-call recap: demo business, viewing with a confirmed email → one email, never two.
  const { sendCallRecap } = await import("../src/portal/recap");
  const { callRecapEmail } = await import("../src/email-templates");
  const { DEMO_DISCLAIMER, SALES_CONTACT } = await import("@cas/shared");
  const quiet = { info: () => undefined, error: () => undefined } as never;
  const [prop] = await sql`insert into la_properties (business_id, ref, address, area, bedrooms, rent_pcm) values (${b.id}, ${`${tag}-P1`}, 'Flat 9, 1 Test Street', 'Testville', 2, 1200) returning id`;
  await sql`insert into calls (id, business_id) values (${`${tag}-call2`}, ${b.id})`;
  await sql`insert into la_viewings (business_id, property_id, call_id, slot_start, full_name, mobile, email)
    values (${b.id}, ${prop!.id}, ${`${tag}-call2`}, now() + interval '2 days', 'Sam Jones', '+447700900111', 'sam@example.com')`;
  await sendCallRecap((await getBusiness(b.id))!, `${tag}-call2`, "Booked a viewing", quiet);
  await sendCallRecap((await getBusiness(b.id))!, `${tag}-call2`, "Booked a viewing", quiet);
  const recaps = await sql`select * from notifications where business_id = ${b.id} and channel = 'email' and to_number = 'sam@example.com'`;
  assert.equal(recaps.length, 1, "one recap attempt per call, recorded like other emails");
  assert.match(String(recaps[0]!.body), /^\[DEMO\] Your call with/);
  // No viewing on the call → no recap.
  await sql`insert into calls (id, business_id) values (${`${tag}-call3`}, ${b.id})`;
  assert.equal(await sendCallRecap((await getBusiness(b.id))!, `${tag}-call3`, null, quiet), false);

  const mail = callRecapEmail({ agency: "Townhouse", fullName: "Sam Jones", summary: "Asked about Flat 3", viewings: [{ address: "Flat 3", when: "Monday 21 December at 11:00" }],
    portal: { url: "https://x.test/portal/abc", expiresOn: "Friday 25 December" } });
  for (const part of [mail.html, mail.text]) {
    assert.ok(part.includes(DEMO_DISCLAIMER) && part.includes(SALES_CONTACT.email), "disclaimer and contact");
    assert.ok(part.includes("https://x.test/portal/abc") && part.includes("works until Friday 25 December"), "dashboard link and expiry");
    assert.ok(part.includes("Asked about Flat 3") && part.includes("Monday 21 December at 11:00"), "summary and booking");
  }
  assert.match(mail.html, /See your AI receptionist&#39;s dashboard/);
  assert.ok(!/transcript:/i.test(mail.text), "summary, not the transcript");

  // The SPA: /portal/* serves the portal bundle, never the admin one (only when the admin build exists).
  const page = await get(`/portal/${fresh.portal_token}`);
  if (page.statusCode === 200) {
    assert.match(page.body, /noindex/);
    assert.ok(!page.body.includes("src/main.tsx") && !page.body.includes("Console"), "portal page is not the admin console");
  }
  console.log("portal tests passed");
} finally {
  await sql`delete from notifications where business_id in (select id from businesses where slug like ${`${tag}%`})`;
  await sql`delete from la_viewings where business_id in (select id from businesses where slug like ${`${tag}%`})`;
  await sql`delete from la_properties where business_id in (select id from businesses where slug like ${`${tag}%`})`;
  await sql`delete from calls where business_id in (select id from businesses where slug like ${`${tag}%`})`;
  await sql`delete from phone_numbers where number = ${CLIENT}`;
  await sql`delete from businesses where slug like ${`${tag}%`}`;
  await app.close();
  await closeDb();
}
