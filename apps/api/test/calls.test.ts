// Phone-call behaviour found in the first real test call (17 Dec 2026):
// 1. never promise a text that wasn't sent; 2. spoken addresses match despite spelling; 3. only confirmed emails are kept.
// Runs against the seeded Hartwell demo agency. Needs DATABASE_URL.
import assert from "node:assert/strict";

process.env.NOTIFIER = "twilio";          // like production…
process.env.TWILIO_ACCOUNT_SID = "";      // …but nothing can be sent
process.env.TWILIO_FROM_NUMBER = "";
process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);

const { db, closeDb, getBusinessBySlug, lettings } = await import("@cas/db");
const { runTool } = await import("../src/vapi/webhook");
const { londonToday, addDays } = await import("@cas/shared");

const business = await getBusinessBySlug("hartwell-demo");
assert.ok(business, "seeded Hartwell demo agency (run pnpm db:seed)");
const log = { info() {}, warn() {}, error() {}, debug() {} } as never;
const tool = async (name: string, args: Record<string, unknown>) => {
  const out = await runTool(business!, name, args, null, "+447700900123", log);
  try { return JSON.parse(out); } catch { return out; }
};

// ---- 2. address matching
const { addressScore } = lettings;
const canonbury = { address: "Flat 3, 12 Canonbury Road, London N1", area: "Canonbury", postcode: "N1" };
assert.equal(addressScore("12 Cannonbury Road flat 3", canonbury), 1);
assert.equal(addressScore("flat 3 12 canonbury rd", canonbury), 1);
assert.equal(addressScore("Canonbery Road", canonbury), 1, "one typo");
assert.equal(addressScore("14 Canonbury Road", canonbury), 0, "wrong house number never matches");
assert.equal(addressScore("Mildmay Grove", canonbury), 0);

const exact = await tool("get_property_details", { address_hint: "12 Cannonbury Road flat 3" });
assert.equal(exact.ref, "HW-1023", JSON.stringify(exact));
const mildmay = await tool("get_property_details", { address_hint: "Mildmay Grove" });
assert.equal(mildmay.ref, "HW-1031");
const none = await tool("get_property_details", { address_hint: "99 Baker Street" });
assert.match(none, /isn't on our books/);
console.log("✓ spoken addresses match (Cannonbury → Canonbury, Rd → Road, any order); wrong numbers don't");

// Ambiguity: two flats in the same building → ask which one
await db()`insert into la_properties (business_id, ref, address, area, postcode, bedrooms, rent_pcm, status)
  values (${business!.id}, 'TEST-1', 'Flat 1, 50 Test Lane, London N1', 'Testbury', 'N1', 1, 1000, 'available'),
         (${business!.id}, 'TEST-2', 'Flat 2, 50 Test Lane, London N1', 'Testbury', 'N1', 2, 1500, 'available')`;
try {
  const both = await tool("get_property_details", { address_hint: "50 Test Lane" });
  assert.equal(both.possible_matches?.length, 2, JSON.stringify(both));
  assert.match(both.note, /Ask which one/);
  const one = await tool("get_property_details", { address_hint: "flat 2 50 test lane" });
  assert.equal(one.ref, "TEST-2");
  console.log("✓ several close matches → asks which one");
} finally {
  await db()`delete from la_properties where business_id = ${business!.id} and ref like 'TEST-%'`;
}

// ---- 1 + 3. booking: honest about texts, keeps only confirmed emails
const avail = await tool("check_viewing_availability", { property_ref: "HW-1023", preferred_date: addDays(londonToday(), 2) });
const slot = avail.slots?.[0]?.slot_start;
assert.ok(slot, JSON.stringify(avail));
const before = (await db()`select count(*)::int as n from notifications where business_id = ${business!.id}`)[0]!.n;

const unconfirmed = await tool("book_viewing", {
  property_ref: "HW-1023", slot_start: slot, full_name: "Test Caller", mobile: "07700900123", email: "test.caller@example.com",
});
assert.equal(unconfirmed.status, "booked", JSON.stringify(unconfirmed));
assert.equal(unconfirmed.text_sent, false);
assert.doesNotMatch(unconfirmed.say, /text/i, "never promises a text that wasn't sent");
assert.equal(unconfirmed.email_saved, false, "unconfirmed email not kept");
const failed = await db()`select status, error from notifications where business_id = ${business!.id} order by created_at desc limit 1`;
assert.equal(failed[0]!.status, "failed");
assert.match(failed[0]!.error, /TWILIO_FROM_NUMBER/);
assert.ok((await db()`select count(*)::int as n from notifications where business_id = ${business!.id}`)[0]!.n > before);

const slot2 = avail.slots?.[1]?.slot_start ?? slot;
const confirmed = await tool("book_viewing", {
  property_ref: "HW-1023", slot_start: slot2, full_name: "Test Caller", mobile: "07700900123",
  email: "test.caller@example.com", email_confirmed: true,
});
assert.equal(confirmed.email_saved, true, JSON.stringify(confirmed));
const saved = await db()`select email from la_viewings where full_name = 'Test Caller' order by created_at desc limit 1`;
assert.equal(saved[0]!.email, "test.caller@example.com");
console.log("✓ booking says no text when none was sent; keeps the email only when confirmed");

// Emergency with nobody reachable: never claims the on-call manager was alerted
const emergency = await tool("log_maintenance_request", {
  tenant_name: "Test Tenant", mobile: "07700900123", property_address: "Flat 3, 12 Canonbury Road",
  description: "Water pouring through the ceiling", urgency: "emergency", category: "leak",
});
assert.equal(emergency.status, "logged_not_escalated", JSON.stringify(emergency));
assert.doesNotMatch(emergency.say, /alerted the on-call/);
assert.match(emergency.say, /999/);
console.log("✓ emergency that couldn't be escalated says so (and gives 999 / gas line)");

await db()`delete from la_viewings where full_name = 'Test Caller'`;
await db()`delete from la_maintenance_tickets where tenant_name = 'Test Tenant'`;
await closeDb();
