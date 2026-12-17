// Page cleaning and crawl order, from the first live crawl (Granite Lettings, ASP.NET site).
import assert from "node:assert/strict";
import { looksLikeListingUrl, parseHtml, rankUrls } from "../src/web";

// ASP.NET WebForms wraps the whole page in one <form>: the content must survive cleaning.
const aspnet = `<!doctype html><html><head><title>About us</title></head><body>
<form method="post" action="./about-us.htm" id="aspnetForm"><input type="hidden" name="__VIEWSTATE" value="xyz">
<div class="content"><h1>About Granite</h1><p>We are an independent letting agent in the Northern Quarter with over 25 years of experience.</p>
<p>Our office is open Monday to Friday 9am to 5.30pm.</p><button>Send</button></div></form></body></html>`;
const page = parseHtml(aspnet, "https://example.co.uk/about-us.htm");
assert.match(page.text, /independent letting agent in the Northern Quarter/);
assert.match(page.text, /Monday to Friday 9am/);
assert.doesNotMatch(page.text, /VIEWSTATE|Send/);
console.log("✓ pages wrapped in a single <form> (ASP.NET) keep their content");

assert.equal(looksLikeListingUrl("https://x.co.uk/properties.aspx?mode=0&menuID=4"), true);
assert.equal(looksLikeListingUrl("https://x.co.uk/to-let/flat-2-church-street"), true);
assert.equal(looksLikeListingUrl("https://x.co.uk/property-maintenance.htm"), false);
assert.equal(looksLikeListingUrl("https://x.co.uk/property-management-service.htm"), false);

const start = "https://x.co.uk";
const ranked = rankUrls([
  "https://x.co.uk/careers.htm", "https://x.co.uk/useful-links.htm", "https://x.co.uk/property-maintenance.htm",
  "https://x.co.uk/about-us.htm", "https://x.co.uk/properties.aspx?mode=0", "https://x.co.uk/property/12345/flat-2",
  "https://x.co.uk", "https://x.co.uk/frequently-asked-questions.htm",
], start);
assert.deepEqual(ranked.slice(0, 3), ["https://x.co.uk", "https://x.co.uk/property/12345/flat-2", "https://x.co.uk/properties.aspx?mode=0"]);
assert.deepEqual(ranked.slice(-2), ["https://x.co.uk/careers.htm", "https://x.co.uk/useful-links.htm"]);
console.log("✓ crawl order: start page, listing pages, key info; careers and link pages last");

import { hasPropertySignals } from "../src/web";
assert.equal(hasPropertySignals("Flat 2, Lower Ormond Street. £1,150 pcm. Bedrooms: 2. Bathrooms: 1"), true);
assert.equal(hasPropertySignals("2 bedroom apartment, £950 pcm"), true);
assert.equal(hasPropertySignals("Our property management service starts at 10%"), false);
console.log("✓ property details recognised in either 'Bedrooms: 2' or '2 bedroom' form");

// Leads crawl 17 Dec: blogs with "rental" in the URL ranked as listings; detail pages linked only from indexes were missed.
import { isListingDetailPath, listingDetailLinks, urlPriority } from "../src/web";
assert.equal(urlPriority("https://b.co.uk/blog/M9_rental_properties", "https://b.co.uk"), 9, "blog first, even with 'rental' in it");
assert.equal(isListingDetailPath("/homes/1256"), true);
assert.equal(isListingDetailPath("/properties/the-residence-st-john-street-m1/"), true);
assert.equal(isListingDetailPath("/property/school-street-printing-press-house-m4"), true);
assert.equal(isListingDetailPath("/property-search/?department=residential-lettings"), false, "index, not a detail page");
assert.equal(isListingDetailPath("/homes-for-rent/?branch=27123"), false);
assert.equal(isListingDetailPath("/property-management"), false);
assert.deepEqual(
  listingDetailLinks([
    "https://b.co.uk/homes/1256", "https://b.co.uk/homes/1256#photos", "https://b.co.uk/homes", "https://b.co.uk/contactus",
    "https://other.co.uk/homes/9", "https://b.co.uk/homes/1301",
  ], "https://b.co.uk"),
  ["https://b.co.uk/homes/1256", "https://b.co.uk/homes/1301"],
);
console.log("✓ property pages linked from a listing index are followed; blogs never count as listings");

import { cleanListings } from "../src/extract";
const cleaned = cleanListings([
  { address: "Ivy Street, Moston", rent_pcm: 995 },
  { address: "", rent_pcm: 995 },
  { address: "Advent House, Ancoats", rent_pcm: 0 },
  { address: "Kirkham Avenue", rent_pcm: null },
  { address: "Millbank Street", rent_pcm: 600000 },
]);
assert.deepEqual(cleaned.kept.map((r) => r.address), ["Ivy Street, Moston"]);
assert.deepEqual(cleaned.dropped.map((d) => d.reason), ["no address", "no rent shown", "no rent shown", "price looks like a sale price, not monthly rent"]);
console.log("✓ listings without an address or a real monthly rent are left out (no '£0 a month')");

const sales = cleanListings([
  { listing_type: "sale", address: "7 Mill Lane", price: 250000, rent_pcm: 1200 },
  { listing_type: "sale", address: "9 Mill Lane", price: null },
  { listing_type: "sale", address: "11 Mill Lane", price: 1500 },
  { listing_type: "rent", address: "13 Mill Lane", rent_pcm: null, price: 275000 },
]);
assert.deepEqual(sales.kept.map((r) => [r.address, r.price, r.rent_pcm]), [["7 Mill Lane", 250000, null]]);
assert.deepEqual(sales.dropped.map((d) => d.reason), ["no asking price shown", "price too low for a sale (rent marked as a sale?)", "price looks like a sale price, not monthly rent"]);
assert.equal(isListingDetailPath("/property-for-sale/123-high-street"), true, "sales pages are followed now");
assert.equal(isListingDetailPath("/sales/flat-2-mill-lane"), true);
console.log("✓ sale listings need an asking price; rentals need a monthly rent");
