// Browser fallback: a fictional agency site whose listings are loaded by JavaScript from a JSON endpoint.
// Needs Chrome/Chromium: uses CHROMIUM_PATH, else /usr/bin/google-chrome (present on GitHub's runners), else skips.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";

process.env.CRAWL_ALLOW_LOCAL = "true";
process.env.CHROMIUM_PATH ||= existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : "";
if (!process.env.CHROMIUM_PATH && !process.env.PLAYWRIGHT_BROWSERS_PATH) {
  console.log("- browser tests skipped (no Chrome found; set CHROMIUM_PATH)");
  process.exit(0);
}

const { closeBrowser, fetchPage, fetchPageWithBrowser, isPublicHttpUrl, needsBrowser, discoverUrls } = await import("../src/index");

const layout = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><main>${body}</main></body></html>`;
const pages: Record<string, string> = {
  "/": layout("Northfield Lettings", `<h1>Northfield Lettings</h1><p>Independent letting agent in Stoke Newington since 2009, managing homes across Hackney and Islington.</p><div id="nav"></div>
    <script>document.getElementById("nav").innerHTML = '<a href="/to-let">Properties to let</a> <a href="/to-let/flat-2">Flat 2</a> <a href="/about">About us</a>';</script>`),
  "/about": layout("About", `<h1>About us</h1><p>Our office on Church Street is open Monday to Friday 9am to 6pm and Saturday 10am to 4pm. Holding deposits are one week's rent.</p><h2>Fees</h2><p>We follow the Tenant Fees Act: no admin fees, a holding deposit of one week's rent and a security deposit of five weeks' rent.</p>`),
  "/to-let": layout("Properties to let", `<h1>Properties to let</h1><div id="results">Loading…</div>
    <script>fetch("/api/search?type=let").then(r => r.json()).then(d => {
      document.getElementById("results").innerHTML = d.results.map(p => "<article><h2>" + p.address + "</h2><p>" + p.beds + " bedroom flat, £" + p.rent + " pcm</p></article>").join("");
    });</script>`),
  "/to-let/flat-2": layout("Flat 2", `<div id="d">Loading…</div><script>fetch("/api/property/2").then(r => r.json()).then(p => { document.getElementById("d").innerHTML = "<h1>" + p.address + "</h1><p>" + p.beds + " bed, £" + p.rent + " pcm, available " + p.available + "</p>"; });</script>`),
};
const api: Record<string, unknown> = {
  "/api/search": { results: [{ id: 1, address: "14 Albion Road, N16", beds: 2, rent: 2350 }, { id: 2, address: "Flat 2, 88 Church Street, N16", beds: 1, rent: 1850 }] },
  "/api/property/2": { id: 2, address: "Flat 2, 88 Church Street, N16", beds: 1, rent: 1850, available: "2027-01-15" },
};
const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0]!;
  if (api[path]) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify(api[path])); }
  if (pages[path]) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(pages[path]); }
  res.writeHead(404).end();
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

try {
  // Safety: internal addresses are refused unless explicitly allowed (local tests only)
  assert.equal(isPublicHttpUrl("http://metadata.google.internal/computeMetadata/v1/", false), false);
  assert.equal(isPublicHttpUrl("http://169.254.169.254/", false), false);
  assert.equal(isPublicHttpUrl("http://10.0.0.5/", false), false);
  assert.equal(isPublicHttpUrl("https://www.example-agency.co.uk/to-let", false), true);
  assert.equal(isPublicHttpUrl("file:///etc/passwd", false), false);
  console.log("✓ internal addresses blocked");

  // Plain download misses the listings; the decision says use the browser
  const plain = await fetchPage(`${base}/to-let`);
  assert.ok(plain.ok && !plain.text.includes("Albion Road"));
  assert.match(needsBrowser(`${base}/to-let`, plain, "auto", false) ?? "", /listings page|almost empty/);
  assert.equal(needsBrowser(`${base}/to-let`, plain, "never", false), null);
  const about = await fetchPage(`${base}/about`);
  assert.equal(needsBrowser(`${base}/about`, about, "auto", false), null, "static page keeps the plain download");
  assert.match(needsBrowser(`${base}/to-let/flat-3`, null, "auto", true) ?? "", /only appear in the browser/);
  console.log("✓ decides when the browser is needed");

  // The browser sees the listings and captures the JSON the page loaded
  const rendered = await fetchPageWithBrowser(`${base}/to-let`);
  assert.ok(rendered.ok, JSON.stringify(rendered));
  assert.equal(rendered.via, "browser");
  assert.match(rendered.text, /14 Albion Road, N16/);
  assert.match(rendered.text, /£2350 pcm/);
  assert.equal(rendered.dataResponses, 1);
  assert.match(rendered.text, /Data the page loaded[\s\S]*"rent":1850/);
  console.log(`✓ browser render found listings and captured ${rendered.dataResponses} data response (${rendered.renderMs} ms)`);

  // Discovery: the start page builds its links with JavaScript and there's no sitemap
  const found = await discoverUrls(base, 10, "auto");
  assert.equal(found.startPageVia, "browser");
  assert.ok(found.urls.some((u) => u.endsWith("/to-let/flat-2")), found.urls.join(", "));
  console.log(`✓ discovery used the browser for a JavaScript-built start page (${found.urls.length} pages)`);
} finally {
  server.close();
  await closeBrowser();
}
