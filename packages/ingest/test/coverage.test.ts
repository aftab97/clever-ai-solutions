// Crawler coverage fixes, from cross-checking 28 Manchester agencies against their live sites (18 Dec 2026).
import assert from "node:assert/strict";
import { addressWords, sameListing } from "@cas/db";
import { cleanListings, extractionWindows, monthlyRent } from "../src/extract";
import { pageKind } from "../src/runner";
import { decodeCfEmail, isJunkPage, isPaginationOf, isSeoAreaPage, needsBrowser, parseHtml } from "../src/web";

// Prices, beds and status badges are short loose text; they used to be thrown away (< 30 chars).
const card = `<html><head><title>To let</title></head><body><main>
<div class="card"><div class="addr"><span>14 High Street, Prestwich</span></div><div><span>£1,250 pcm</span></div><span>3 bed</span>
<div class="ribbon let-agreed"></div></div>
<div class="card"><img src="x.png" alt="Sold STC"><span>Flat 2, Mill House</span><span>£185,000</span></div>
<div class="card"><img src="y.png" alt="Flats to let in Manchester city centre"></div>
<div><span>Menu</span><span>Home</span></div></main></body></html>`;
const parsed = parseHtml(card, "https://x.co.uk/to-let");
assert.match(parsed.text, /£1,250 pcm/);
assert.match(parsed.text, /3 bed/);
assert.match(parsed.text, /\[Status: let agreed\]/i);
assert.match(parsed.text, /\[Status: Sold STC\]/);
assert.doesNotMatch(parsed.text, /\[Status: Flats to let/); // ordinary alt text is not a status
assert.doesNotMatch(parsed.text, /\bMenu\b|\bHome\b/);   // short chrome still dropped
console.log("✓ prices, bedrooms and status badges (class or image) survive page cleaning");

// Cloudflare email protection: "info@agency.co.uk" with key 0x42.
const hex = "42" + [..."info@agency.co.uk"].map((c) => (c.charCodeAt(0) ^ 0x42).toString(16).padStart(2, "0")).join("");
assert.equal(decodeCfEmail(hex), "info@agency.co.uk");
const cf = parseHtml(`<html><body><main><p>Email us at <a href="/cdn-cgi/l/email-protection#${hex}"><span class="__cf_email__" data-cfemail="${hex}">[email&#160;protected]</span></a> any time you like.</p></main></body></html>`, "https://x.co.uk/contact");
assert.match(cf.text, /info@agency\.co\.uk/);
assert.doesNotMatch(cf.text, /email.protected/);
console.log("✓ Cloudflare-protected emails are decoded");

// <base href> and redirects decide where relative links go.
const based = parseHtml(`<html><head><base href="https://x.co.uk/lettings/"></head><body><a href="flat-2">x</a><a href="javascript:void(0)">y</a></body></html>`, "https://x.co.uk/lettings/index.php");
assert.deepEqual(based.links, ["https://x.co.uk/lettings/flat-2"]);
console.log("✓ relative links honour <base href>; javascript: links ignored");

// Pagers that only a browser can follow.
const postback = parseHtml(`<html><body><main>${"<p>£950 pcm 2 bed flat in Salford Quays with balcony and parking, available now</p>".repeat(4)}<a href="javascript:__doPostBack('ctl00$pager','Next')">Next</a></main></body></html>`, "https://x.co.uk/properties.aspx");
assert.equal(postback.pager, "postback");
assert.match(needsBrowser("https://x.co.uk/properties.aspx", { ...postback, via: "http" }, "auto", false) ?? "", /postback/);
const loadMore = parseHtml(`<html><body><main><p>£950 pcm 2 bed flat in Salford Quays with balcony</p><button>Load more</button></main></body></html>`, "https://x.co.uk/to-rent");
assert.equal(loadMore.pager, "load_more");
console.log("✓ Load more buttons and ASP.NET postback pagers send the page to the browser");

// Pagination of the same results.
assert.equal(isPaginationOf("https://x.co.uk/to-let?page=2", "https://x.co.uk/to-let"), true);
assert.equal(isPaginationOf("https://x.co.uk/to-let?type=rent&page=3", "https://x.co.uk/to-let?type=rent&page=2"), true);
assert.equal(isPaginationOf("https://x.co.uk/properties/page/2", "https://x.co.uk/properties"), true);
assert.equal(isPaginationOf("https://x.co.uk/to-let?bedrooms=3", "https://x.co.uk/to-let"), false);
assert.equal(isPaginationOf("https://x.co.uk/for-sale?page=2", "https://x.co.uk/to-let"), false);
console.log("✓ page 2, 3… of a results page are recognised");

// Junk and SEO pages.
for (const u of ["https://x.co.uk/privacy-policy", "https://x.co.uk/cookies", "https://x.co.uk/fr/about", "https://x.co.uk/property/12-high-st/photos", "https://x.co.uk/careers"]) assert.equal(isJunkPage(u), true, u);
for (const u of ["https://x.co.uk/about-us", "https://x.co.uk/tenant-fees", "https://x.co.uk/property/12-high-st", "https://x.co.uk/frequently-asked-questions"]) assert.equal(isJunkPage(u), false, u);
assert.equal(isSeoAreaPage("https://x.co.uk/estate-agents-in-whitefield"), true);
assert.equal(isSeoAreaPage("https://x.co.uk/lettings-bl9"), true);
assert.equal(isSeoAreaPage("https://x.co.uk/landlord-services"), false);
console.log("✓ privacy/cookie/careers/translations/photo pages skipped; postcode SEO pages capped");

assert.equal(pageKind("https://x.co.uk/property/12-high-street"), "detail");
assert.equal(pageKind("https://x.co.uk/to-let?page=2"), "index");
assert.equal(pageKind("https://x.co.uk/tenant-fees"), "info");
console.log("✓ pages sorted into info / results / property budgets");

// Rent computed in code, including student houses quoted per person per week.
assert.deepEqual(monthlyRent({ rent_amount: 1250, rent_period: "month", rent_per_person: false, bedrooms: 2 }), { rent_pcm: 1250, note: null });
assert.equal(monthlyRent({ rent_amount: 300, rent_period: "week", rent_per_person: false, bedrooms: 1 }).rent_pcm, 1300);
const student = monthlyRent({ rent_amount: 125, rent_period: "week", rent_per_person: true, bedrooms: 5 });
assert.equal(student.rent_pcm, 2708);
assert.match(student.note!, /£125 per person per week/);
const { kept, dropped } = cleanListings([
  { listing_type: "rent", address: "12 Mauldeth Rd", area: "Fallowfield", bedrooms: 5, rent_amount: 125, rent_period: "week", rent_per_person: true, status: "available" },
  { listing_type: "rent", address: "3 Ladybarn Ln", area: "Fallowfield", bedrooms: null, rent_amount: 110, rent_period: "week", rent_per_person: true, status: "available" },
]);
assert.equal(kept[0]!.rent_pcm, 2708);
assert.match(String(kept[0]!.features), /per person/);
assert.equal("rent_amount" in kept[0]!, false);
assert.match(dropped[0]!.reason, /bedrooms unknown/);
console.log("✓ per-person weekly rents become whole-house monthly rent; unknown size isn't guessed");

// Long listing pages are read in windows instead of being cut at 30k characters.
const longPage = Array.from({ length: 12 }, (_, i) => `## Results page ${i + 1}\n\n${"£900 pcm 2 bed flat. ".repeat(250)}`).join("\n\n");
const windows = extractionWindows(longPage, 30000);
assert.ok(windows.length >= 2, `windows: ${windows.length}`);
assert.ok(windows.every((w) => w.length <= 30000));
assert.equal(extractionWindows("About us. ".repeat(5000), 30000).length, 1); // non-listing pages stay one call
console.log("✓ long results pages are split into windows");

// Duplicates: results card vs property page.
assert.deepEqual(addressWords("Flat 2, 14 High St., Prestwich, M25 1AB"), ["flat", "2", "14", "high", "street", "prestwich"]);
const cardRow = { listing_type: "rent", address: "14 High Street", bedrooms: 3, rent_pcm: 1250, ref: null };
assert.equal(sameListing(cardRow, { listing_type: "rent", address: "14 High St, Prestwich, M25 1AB", bedrooms: 3, rent_pcm: 1250, ref: "PR123" }), true);
assert.equal(sameListing(cardRow, { listing_type: "rent", address: "16 High Street", bedrooms: 3, rent_pcm: 1250 }), false);
assert.equal(sameListing(cardRow, { listing_type: "sale", address: "14 High Street", bedrooms: 3, price: 250000 }), false);
// Same building, different flats: not merged.
assert.equal(sameListing({ address: "Clippers Quay, Salford", rent_pcm: 1100, bedrooms: 2 }, { address: "Clippers Quay, Salford", rent_pcm: 1300, bedrooms: 2 }), false);
assert.equal(sameListing({ address: "Salford Quays" }, { address: "Salford Quays, M50" }), false);
// Two barns at one postcode: not merged.
assert.equal(sameListing({ address: "The Shippon, Moss Lane, BL9 6AA", bedrooms: 3 }, { address: "The Old Barn, Moss Lane, BL9 6AA", bedrooms: 3 }), false);
console.log("✓ the same property from a results card and its own page is one record; neighbours aren't merged");

// Hotfix: relative sitemap URLs, discovery balance, street-only duplicates.
{
  const { sitemapUrls, discoverUrls } = await import("../src/web");
  const realFetch = globalThis.fetch;
  const props = Array.from({ length: 300 }, (_, i) => `<url><loc>/property/${i}-street-salford/${28349000 + i}/</loc></url>`).join("");
  globalThis.fetch = (async (input: string | URL) => {
    const u = String(input);
    const body = u.endsWith("/sitemap.xml") ? `<urlset>${props}<url><loc>https://x.co.uk/about-us</loc></url><url><loc>https://x.co.uk/to-let</loc></url><url><loc>::bad::</loc></url></urlset>`
      : u.endsWith("robots.txt") ? "" : `<html><head><title>Home</title></head><body><main><p>${"Independent letting agent in Salford with lots of homes. ".repeat(5)}</p><a href="/contact">Contact</a><a href="/fees">Fees</a></main></body></html>`;
    return new Response(body, { status: 200, headers: { "content-type": u.endsWith(".xml") ? "application/xml" : "text/html" } });
  }) as typeof fetch;
  try {
    const sm = await sitemapUrls("https://x.co.uk");
    assert.ok(sm.includes("https://x.co.uk/property/0-street-salford/28349000"), "relative sitemap URL resolved");
    const d = await discoverUrls("https://x.co.uk", 25, "never");
    assert.ok(d.urls.includes("https://x.co.uk/about-us") && d.urls.includes("https://x.co.uk/to-let") && d.urls.includes("https://x.co.uk/fees"));
    assert.ok(d.urls.filter((u) => u.includes("/property/")).length <= 40);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("✓ relative sitemap URLs resolve; property pages can't push results and info pages out of discovery");
}
assert.equal(sameListing({ address: "Dane Road", bedrooms: 3, price: 350000, listing_type: "sale" }, { address: "Dane Road, Sale, M33 7AA", bedrooms: 3, price: 350000, listing_type: "sale" }), true);
assert.equal(sameListing({ address: "Dane Road", bedrooms: 3, price: 350000, listing_type: "sale" }, { address: "Dane Road, Sale", bedrooms: 2, price: 350000, listing_type: "sale" }), false);
assert.equal(sameListing({ address: "Dane Road", price: 350000, listing_type: "sale" }, { address: "Dane Road, Sale", price: 350000, listing_type: "sale" }), false);
console.log("✓ street-only addresses merge only when price and bedrooms both match");

{
  const { looksLikeSpam, JUNK_TITLE } = await import("../src/web");
  assert.equal(looksLikeSpam("Situs slot gacor maxwin terpercaya, slot online gacor hari ini"), true);
  assert.equal(looksLikeSpam("Independent letting agent in Oldham with a casino nearby"), false);
  assert.equal(JUNK_TITLE.test("Privacy Policy – Searz"), true);
  assert.equal(JUNK_TITLE.test("Landlord fees and charges"), false);
  assert.equal(isJunkPage("https://x.co.uk/?taxonomy=property-type&term=flat"), true);
  const iconPager = parseHtml(`<html><body><main><p>£950 pcm 2 bed flat in Royton, available now with parking and garden.</p><a id="ctl00_pager_next" href="javascript:__doPostBack('ctl00$pager$next','')"><i class="fa fa-chevron-right"></i></a></main></body></html>`, "https://x.co.uk/properties.aspx");
  assert.equal(iconPager.pager, "postback");
  console.log("✓ spam pages, junk titles and WordPress query pages skipped; icon-only postback Next recognised");
}

assert.equal(isPaginationOf("https://x.co.uk/search/2.html", "https://x.co.uk/search.html"), true);
assert.equal(isPaginationOf("https://x.co.uk/search/3.html", "https://x.co.uk/search/2.html"), true);
assert.equal(isPaginationOf("https://x.co.uk/property/12345", "https://x.co.uk/property/12344"), false);
assert.match(parseHtml(`<html><body><main><div class="card"><span>Let</span><p>Flat 3, 12 Wilmslow Road, Withington, with a garden</p></div></main></body></html>`, "https://x.co.uk/to-let").text, /^Let$/m);
assert.equal(cleanListings([{ listing_type: "rent", address: "Address not stated", bedrooms: 2, rent_amount: 900, rent_period: "month", rent_per_person: false }]).kept.length, 0);
assert.equal(isJunkPage("https://x.co.uk/author/admin/"), true);
console.log("✓ /search/2.html pagination, bare 'Let' badges, placeholder addresses, author pages");

assert.equal(isPaginationOf("https://x.co.uk/properties/?paged=3", "https://x.co.uk/properties/?paged=2"), true);
assert.equal(pageKind("https://x.co.uk/property-for-sale/3-bed-semi-hindley"), "detail");
assert.equal(isSeoAreaPage("https://x.co.uk/properties/bungalow-for-sale/in-ince"), true);
console.log("✓ ?paged= pagination, /property-for-sale/<slug> pages, faceted area pages capped");

assert.equal(isPaginationOf("https://x.co.uk/page/2", "https://x.co.uk"), false);
assert.equal(isPaginationOf("https://x.co.uk/blog/page/3", "https://x.co.uk/blog/page/2"), false);
assert.match(parseHtml(`<html><body><main><div><span>Bedrooms</span><span>4</span></div><p>Detached family home on Station Road, Cheadle Hulme with garden</p></main></body></html>`, "https://x.co.uk/property/1").text, /Bedrooms/);
console.log("✓ blog /page/N archives aren't results pagination; 'Bedrooms' labels kept");

{
  const { sameStreetLevelListing } = await import("../src/apply");
  const flat = { address: "Reed Close, Farnworth, BL4", bedrooms: 2, rent_pcm: 850, price: null, listing_type: "rent" as const };
  assert.equal(sameStreetLevelListing(flat, "Reed Close, Farnworth", 2, 850), true);
  assert.equal(sameStreetLevelListing(flat, "Reed Close, Farnworth", 3, 850), false);
  assert.equal(sameStreetLevelListing(flat, "Reed Close, Farnworth", 2, 950), false);
  assert.equal(sameStreetLevelListing({ ...flat, address: "12 Reed Close, Farnworth" }, "12 Reed Close", 3, 950), true);
  console.log("✓ applying street-only listings: same street, different flats stay separate");
}

{
  const { department } = await import("../src/runner");
  assert.equal(department("https://x.co.uk/search?buyorrent=buy"), "sale");
  assert.equal(department("https://x.co.uk/property-to-rent?page=2"), "rent");
  assert.equal(department("https://x.co.uk/properties?page=2"), "any");
  assert.match(parseHtml(`<html><body><main><div><img src="/img/status-let.png"><p>2 bed flat on King Street, Knutsford, £1,100 pcm</p></div></main></body></html>`, "https://x.co.uk/lettings").text, /\[Status: let\]/);
  assert.equal(isJunkPage("https://x.co.uk/saved-properties"), true);
  console.log("✓ results departments, status from badge image file names, saved-properties pages skipped");
}
