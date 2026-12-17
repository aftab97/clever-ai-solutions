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
