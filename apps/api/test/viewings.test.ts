// Viewings calendar: side-by-side layout for overlapping viewings, London day keys, and what the portal may see.
import assert from "node:assert/strict";
import { addDayKey, layoutOverlaps, londonClock, maskEmail, mondayOf } from "@cas/shared";
import { adminCalendarViewing, portalCalendarViewing } from "../src/viewings";

// --- layout: like Google Calendar, overlapping events share the width, nothing is hidden
const byId = (xs: ReturnType<typeof layoutOverlaps>) => Object.fromEntries(xs.map((x) => [x.id, `${x.column}/${x.columns}`]));
assert.deepEqual(byId(layoutOverlaps([{ id: "a", start: 540, end: 570 }])), { a: "0/1" });
// three at the same time → three columns
assert.deepEqual(byId(layoutOverlaps([
  { id: "a", start: 540, end: 570 }, { id: "b", start: 540, end: 570 }, { id: "c", start: 540, end: 570 },
])), { a: "0/3", b: "1/3", c: "2/3" });
// chain a–b–c overlaps; c reuses a's column once a has ended; the separate d stays full width
assert.deepEqual(byId(layoutOverlaps([
  { id: "a", start: 540, end: 600 }, { id: "b", start: 570, end: 630 }, { id: "c", start: 600, end: 660 }, { id: "d", start: 720, end: 750 },
])), { a: "0/2", b: "1/2", c: "0/2", d: "0/1" });
// back-to-back viewings don't overlap
assert.deepEqual(byId(layoutOverlaps([{ id: "a", start: 540, end: 570 }, { id: "b", start: 570, end: 600 }])), { a: "0/1", b: "0/1" });

// --- London days (GMT in December, BST in summer)
assert.deepEqual(londonClock("2026-12-21T09:00:00Z"), { day: "2026-12-21", minutes: 540 });
assert.deepEqual(londonClock("2026-07-01T23:30:00Z"), { day: "2026-07-02", minutes: 30 });
assert.equal(mondayOf("2026-12-27"), "2026-12-21");
assert.equal(mondayOf("2026-12-21"), "2026-12-21");
assert.equal(addDayKey("2026-12-31", 1), "2027-01-01");

// --- masking
assert.equal(maskEmail("neeloferuk@yahoo.co.uk"), "n•••@yahoo.co.uk");
assert.equal(maskEmail(null), null);
assert.equal(maskEmail("not an email"), null);

const detail = {
  id: "v1", business_id: "b1", property_id: "p1", property_ref: "1759",
  property_address: "The Burton Building, 90-94 Oldham Street, Northern Quarter, Manchester, M4 1LJ",
  call_id: "call-1", slot_start: "2026-12-21T09:00:00.000Z", full_name: "Shahid Alam", mobile: "07491950049",
  email: "neeloferuk@yahoo.co.uk", notes: null, status: "booked", created_at: "2026-12-18T13:00:55.000Z",
  listing_type: "rent" as const, rent_pcm: "1200" as unknown as number, price: null, price_qualifier: null, bedrooms: 1,
  property_status: "available" as const, furnished: null, area: "Manchester", features: null,
  call: {
    id: "call-1", business_id: "b1", called_number: "+442039620977", customer_number: "+447491950049",
    started_at: "2026-12-18T12:57:57.000Z", ended_at: "2026-12-18T13:01:20.000Z", duration_seconds: 203,
    ended_reason: "customer-ended-call", summary: "Booked a viewing.", transcript: "AI: Hello\nUser: Hi",
    recording_url: "https://example.com/private.wav", cost_usd: "0.2674", created_at: "2026-12-18T12:57:56.000Z",
  },
};

const portal = portalCalendarViewing(detail);
assert.equal(portal.name, "Shahid A.");
assert.equal(portal.mobile, "•••• 049");
assert.equal(portal.email, "n•••@yahoo.co.uk");
assert.equal(portal.call?.caller, "•••• 049");
assert.equal(portal.property.rentPcm, 1200);
assert.equal(portal.property.listingType, "rent");
const json = JSON.stringify(portal);
for (const leak of ["07491950049", "447491950049", "neeloferuk@", "Alam", "private.wav", "0.2674", "cost", "recording"]) {
  assert.ok(!json.includes(leak), `portal viewing leaks ${leak}`);
}

const admin = adminCalendarViewing(detail);
assert.equal(admin.name, "Shahid Alam");
assert.equal(admin.email, "neeloferuk@yahoo.co.uk");
assert.equal(admin.callRecord?.recording_url, "https://example.com/private.wav");
assert.equal(admin.viewing.id, "v1");
assert.ok(!("listing_type" in admin.viewing));

// manual viewing: no call
assert.equal(portalCalendarViewing({ ...detail, call_id: null, call: null }).call, null);

console.log("viewings tests passed");
