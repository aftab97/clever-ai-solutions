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
  property_ref: "HW-1023", slot_start: slot, full_name: "Test Caller", mobile: "07700900123", mobile_confirmed: true, email: "test.caller@example.com",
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
  property_ref: "HW-1023", slot_start: slot2, full_name: "Test Caller", mobile: "07700900123", mobile_confirmed: true,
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

// ---- demo businesses: honest greeting, demo-marked email/text, email only when actually sent
const { lettingAgent } = await import("../src/verticals/letting-agent");
assert.match(lettingAgent.firstMessage(business!), /demo AI receptionist set up for Hartwell/);
assert.doesNotMatch(lettingAgent.firstMessage({ ...business!, slug: "real-agency", status: "active" }), /demo/i);

const { viewingConfirmationEmail, viewingConfirmationText } = await import("../src/email-templates");
const property = (await lettings.findProperty(business!.id, "HW-1023"))!;
const mail = viewingConfirmationEmail({ business: { ...business!, name: "Smith & <Sons>" }, property, fullName: "Aftab Alam", when: "Friday 18 December at 10:00", demo: true });
assert.match(mail.subject, /^\[DEMO\] Viewing confirmed: Flat 3, 12 Canonbury Road/);
assert.match(mail.html, /Demo only\./);
{
  const { DEMO_DISCLAIMER, SALES_CONTACT } = await import("@cas/shared");
  assert.ok(mail.html.includes(DEMO_DISCLAIMER) && mail.text.includes(DEMO_DISCLAIMER), "demo emails carry the disclaimer");
  assert.ok(mail.html.includes(SALES_CONTACT.email) && mail.text.includes(SALES_CONTACT.phone), "demo emails carry our sales contact");
  const real = viewingConfirmationEmail({ business: business!, property, fullName: "Aftab Alam", when: "Friday", demo: false });
  assert.ok(!real.html.includes(DEMO_DISCLAIMER) && !real.html.includes(SALES_CONTACT.email), "a client's tenants get neither");
}
assert.match(mail.html, /Smith &amp; &lt;Sons&gt;/, "agency name is HTML-escaped");
assert.match(mail.html, /Dear Aftab/);
assert.match(mail.html, /£1,950 pcm/);
assert.match(mail.html, /holding deposit is £450/);
assert.match(mail.text, /Demo only\. This booking was made with an AI receptionist demo/);
assert.match(mail.html, /nothing to change or cancel/);
assert.match(viewingConfirmationText("Hartwell", "Flat 3", "Friday", true), /^DEMO ONLY, no viewing has been arranged/);
assert.doesNotMatch(viewingConfirmationText("Hartwell", "Flat 3", "Friday", false), /DEMO/);

const { buildMime } = await import("../src/email");
const mime = buildMime({ to: "a@b.co", subject: "[DEMO] Viewing confirmed – £1,950", html: "<p>x</p>", text: "x" }, { name: "Hartwell (demo)", address: "bookings@cleveraisolutions.co.uk" });
assert.match(mime, /^From: Hartwell \(demo\) <bookings@cleveraisolutions\.co\.uk>\r\n/);
assert.match(mime, /Subject: =\?UTF-8\?B\?/, "non-ASCII subject is encoded");
assert.match(mime, /multipart\/alternative/);

const slot3 = avail.slots?.[2]?.slot_start ?? slot;
const demoBooking = await tool("book_viewing", {
  property_ref: "HW-1023", slot_start: slot3, full_name: "Test Caller", mobile: "07700900123", mobile_confirmed: true,
  email: "test.caller@example.com", email_confirmed: true,
});
assert.equal(demoBooking.email_sent, false, "email isn't set up in tests");
assert.doesNotMatch(demoBooking.say, /email|text/i);
const emailRow = await db()`select channel, status, error, to_number from notifications where business_id = ${business!.id} and channel = 'email' order by created_at desc limit 1`;
assert.equal(emailRow[0]?.status, "failed");
assert.match(emailRow[0]?.error ?? "", /Email isn.t set up/);
assert.equal(emailRow[0]?.to_number, "test.caller@example.com");
console.log("✓ demo greeting, demo-marked email and text, email recorded and never claimed when not sent");

// Contact number: the agent asks whether the caller ID is the best number; tools refuse unconfirmed numbers
const prompt = lettingAgent.buildPrompt(business!, new Date(), { callerNumber: "+447491950049" });
assert.match(prompt, /Is 07491 950049 the best number to contact you on\?/);
assert.match(prompt, /capital letters separated by commas/);
assert.match(lettingAgent.buildPrompt(business!, new Date(), {}), /number is withheld/);
const slot4 = avail.slots?.[3]?.slot_start ?? slot;
const noMobile = await tool("book_viewing", { property_ref: "HW-1023", slot_start: slot4, full_name: "Test Caller" });
assert.match(noMobile, /Missing property, slot, name or mobile/, "no silent fallback to caller ID");
const unconfirmed2 = await tool("book_viewing", { property_ref: "HW-1023", slot_start: slot4, full_name: "Test Caller", mobile: "07491950049" });
assert.match(unconfirmed2, /isn't confirmed/);
const lead = await tool("capture_landlord_lead", { full_name: "Test Caller", mobile: "07491950049", property_address: "1 Test Road" });
assert.match(lead, /isn't confirmed/);
const msg = await tool("take_message", { for_team: "lettings", caller_name: "Test Caller", mobile: "07491950049", message: "Call me" });
assert.match(msg, /isn't confirmed/);
console.log("✓ asks if the caller ID is the best number; nothing stored until the number is confirmed (emergencies excepted)");

const noEmail = await tool("book_viewing", { property_ref: "HW-1023", slot_start: slot4, full_name: "Test Caller", mobile: "07491950049", mobile_confirmed: true });
assert.match(noEmail, /Ask for an email address/);
const declined = await tool("book_viewing", { property_ref: "HW-1023", slot_start: slot4, full_name: "Test Caller", mobile: "07491950049", mobile_confirmed: true, email_declined: true });
assert.equal(declined.status, "booked", JSON.stringify(declined));
assert.match(lettingAgent.buildPrompt(business!, new Date(), {}), /Before saying you don't have information/);
// Editing a viewing: cancelling frees the slot for the next caller
const booked = (await db()`select id, slot_start from la_viewings where full_name = 'Test Caller' and status = 'booked' order by created_at desc limit 1`)[0]!;
const cancelled = await lettings.updateViewing(business!.id, booked.id as string, { status: "cancelled", notes: "Caller rang to cancel" });
assert.equal(cancelled?.status, "cancelled");
assert.equal(cancelled?.notes, "Caller rang to cancel");
assert.equal(await lettings.updateViewing("00000000-0000-0000-0000-000000000000", booked.id as string, { status: "booked" }), null, "can't edit another business's viewing");
console.log("✓ viewings can be edited (status, notes); only within their own business");
console.log("✓ viewings: the agent must ask for an email (or record that the caller declined); searches before saying it doesn't know");

// Demo defaults: no viewing schedule → weekday 9–5 slots; no opening hours → never "closed"
const bare = { ...business!, slug: "bare-demo", status: "demo" as const, settings: {}, office_hours: {} };
const bareSlots = await runTool(bare as never, "check_viewing_availability", { property_ref: "HW-1023" }, null, null, log);
const parsedSlots = JSON.parse(bareSlots).slots as { spoken: string }[];
assert.ok(parsedSlots.length > 0, bareSlots);
assert.ok(parsedSlots.every((x) => /^(Monday|Tuesday|Wednesday|Thursday|Friday) .* at (09|1[0-6]):00$/.test(x.spoken)), JSON.stringify(parsedSlots));
const barePrompt = lettingAgent.buildPrompt(bare as never, new Date(), {});
assert.doesNotMatch(barePrompt, /currently CLOSED|currently OPEN/);
assert.match(barePrompt, /Office hours: not listed/);
const clientNoSchedule = await runTool({ ...bare, slug: "bare-client", status: "active" } as never, "check_viewing_availability", { property_ref: "HW-1023" }, null, null, log);
assert.match(clientNoSchedule, /No viewing slots/, "live clients never get invented viewing times");
console.log("✓ demos without settings offer Mon–Fri 9–5 viewings and don't claim the office is closed");

// Property search (Granite call 17 Dec): "Manchester M11 3UA" was matched as one phrase and found nothing.
const { parseArea } = lettings;
assert.deepEqual(parseArea("Manchester M11 3UA"), { outward: "M11", words: ["manchester"] });
assert.deepEqual(parseArea("near Angel"), { outward: undefined, words: ["angel"] });
assert.deepEqual(parseArea("N1"), { outward: "N1", words: [] });
await db()`insert into la_properties (business_id, ref, address, area, postcode, bedrooms, rent_pcm, status)
  values (${business!.id}, 'SRCH-1', '5 Ashton Old Road, Manchester M11 2AB', 'Openshaw', 'M11 2AB', 3, 1400, 'available'),
         (${business!.id}, 'SRCH-2', '9 Deansgate, Manchester M1 1AA', 'City Centre', 'M1 1AA', 3, 1450, 'available'),
         (${business!.id}, 'SRCH-3', '2 Chapel Street, Salford M3 5JZ', 'Salford', 'M3 5JZ', 4, 1650, 'available')`;
try {
  const m11 = await tool("search_properties", { area: "Manchester M11 3UA", min_bedrooms: 3, max_rent_pcm: 1500 });
  assert.deepEqual(m11.properties.map((p: { ref: string }) => p.ref), ["SRCH-1"], JSON.stringify(m11));
  const m1 = await tool("search_properties", { area: "M1", min_bedrooms: 3, max_rent_pcm: 1500 });
  assert.deepEqual(m1.properties.map((p: { ref: string }) => p.ref), ["SRCH-2"], "M1 must not match M11");
  const away = await tool("search_properties", { area: "Didsbury", min_bedrooms: 3, max_rent_pcm: 1500 });
  assert.ok(away.properties.length >= 1, JSON.stringify(away));
  assert.match(away.note, /Nothing to rent matches in Didsbury.*other areas/);
  const stretch = await tool("search_properties", { area: "Salford", min_bedrooms: 4, max_rent_pcm: 1500 });
  assert.deepEqual(stretch.properties.map((p: { ref: string }) => p.ref), ["SRCH-3"], JSON.stringify(stretch));
  assert.match(stretch.note, /slightly over budget/);
  const nothing = await tool("search_properties", { area: "Salford", min_bedrooms: 9, max_rent_pcm: 1500 });
  assert.match(nothing, /No properties to rent match/);
  console.log("✓ property search: postcode district first, then elsewhere on the books, then up to 15% over budget");
} finally {
  await db()`delete from la_properties where business_id = ${business!.id} and ref like 'SRCH-%'`;
}

// Rent vs buy (17 Dec): sale listings are searched separately and never mixed with rentals.
await db()`insert into la_properties (business_id, ref, address, area, postcode, bedrooms, listing_type, rent_pcm, price, price_qualifier, tenure, status)
  values (${business!.id}, 'SALE-1', '7 Mill Lane, Manchester M4 6AA', 'Ancoats', 'M4 6AA', 2, 'sale', null, 250000, 'Offers over', 'Leasehold', 'available'),
         (${business!.id}, 'SALE-2', '9 Mill Lane, Manchester M4 6AA', 'Ancoats', 'M4 6AA', 3, 'sale', null, 320000, null, 'Freehold', 'under_offer'),
         (${business!.id}, 'LET-1', '11 Mill Lane, Manchester M4 6AA', 'Ancoats', 'M4 6AA', 2, 'rent', 1300, null, null, null, 'available')`;
try {
  const buy = await tool("search_properties", { listing_type: "sale", area: "Ancoats", max_price: 300000 });
  assert.deepEqual(buy.properties.map((p: { ref: string }) => p.ref), ["SALE-1"], JSON.stringify(buy));
  assert.equal(buy.properties[0].asking_price_gbp, 250000);
  assert.equal(buy.properties[0].price_qualifier, "Offers over");
  assert.equal(buy.properties[0].holding_deposit_gbp, undefined, "no rental deposits on a sale");
  const rent = await tool("search_properties", { listing_type: "rent", area: "Ancoats" });
  assert.deepEqual(rent.properties.map((p: { ref: string }) => p.ref), ["LET-1"], "rentals never include sales");
  const stretchBuy = await tool("search_properties", { listing_type: "sale", area: "Ancoats", max_price: 230000 });
  assert.match(stretchBuy.note, /slightly over budget/);
  assert.doesNotMatch(stretchBuy.note, /a month/);
  const none = await tool("search_properties", { listing_type: "sale", area: "Ancoats", min_bedrooms: 5 });
  assert.match(none, /No properties for sale match.*'sales'/);
  const details = await tool("get_property_details", { property_ref: "SALE-1" });
  assert.equal(details.listing_type, "for sale");
  assert.equal(details.tenure, "Leasehold");

  // A buyer's viewing records their position for the sales team.
  const slots = await tool("check_viewing_availability", { property_ref: "SALE-1", preferred_date: addDays(londonToday(), 2) });
  const saleSlot = slots.slots?.[0]?.slot_start;
  assert.ok(saleSlot, JSON.stringify(slots));
  const booked = await tool("book_viewing", {
    property_ref: "SALE-1", slot_start: saleSlot, full_name: "Test Buyer", mobile: "07700900222", mobile_confirmed: true, email_declined: true,
    mortgage_in_principle: true, property_to_sell: "nothing_to_sell", first_time_buyer: true,
  });
  assert.equal(booked.status, "booked", JSON.stringify(booked));
  const [v] = await db()<{ notes: string }[]>`select notes from la_viewings where full_name = 'Test Buyer'`;
  assert.equal(v!.notes, "Buyer: has a mortgage agreement in principle, nothing to sell, first-time buyer");

  const prompt = lettingAgent.buildPrompt(business!, new Date(), {});
  assert.match(prompt, /## Buyers/);
  assert.match(prompt, /never accept, negotiate or comment on whether an offer/);
  assert.match(lettingAgent.firstMessage(business!), /rent or to buy/);
  console.log("✓ rent vs buy: separate searches, sale prices and tenure, buyer position on the viewing, offers go to the team");
} finally {
  await db()`delete from la_viewings where full_name = 'Test Buyer'`;
  await db()`delete from la_properties where business_id = ${business!.id} and ref in ('SALE-1', 'SALE-2', 'LET-1')`;
}

await db()`delete from notifications where business_id = ${business!.id} and to_number = 'test.caller@example.com'`;
await db()`delete from la_viewings where full_name = 'Test Caller'`;
await db()`delete from la_maintenance_tickets where tenant_name = 'Test Tenant'`;
await closeDb();

// A sender setting that isn't an email address (e.g. a pasted shell command) is reported, not sent with.
{
  const { emailConfig } = await import("../src/email");
  const before = process.env.EMAIL_SENDER_USER;
  process.env.EMAIL_SENDER_USER = "cd ~/Desktop/clever-ai-solutions && ./scripts/setup.sh secrets";
  assert.equal(emailConfig().senderUser, "");
  assert.match(emailConfig().senderProblem ?? "", /isn't an email address/);
  process.env.EMAIL_SENDER = "aftab@cleveraisolutions.co.uk";
  assert.equal(emailConfig().senderUser, "aftab@cleveraisolutions.co.uk");
  delete process.env.EMAIL_SENDER;
  if (before === undefined) delete process.env.EMAIL_SENDER_USER; else process.env.EMAIL_SENDER_USER = before;
  console.log("✓ invalid sender mailbox reported; EMAIL_SENDER wins");
}
