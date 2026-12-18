// Fetching and cleaning web pages for the knowledge base.
// Plain HTML download first; pages that build their content with JavaScript fall back to a headless
// browser (browser.ts) when needsBrowser() says the download missed the content.
import { parse, type HTMLElement, type Node } from "node-html-parser";
import { isPublicHttpUrl, renderPage } from "./browser";
import { PipelineError } from "./errors";

const USER_AGENT = "CleverAIBot/0.1 (+knowledge-base import for a client of Clever AI Solutions)";
const SKIP_EXT = /\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3|css|js|ico|xml)(\?|$)/i;

export function normaliseUrl(url: string): string {
  const u = new URL(url);
  u.hash = "";
  return u.toString().replace(/\/$/, "");
}

export async function robotsDisallow(origin: string): Promise<string[]> {
  try {
    const res = await fetch(`${origin}/robots.txt`, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return [];
    const rules: string[] = [];
    let applies = false;
    for (const line of (await res.text()).split("\n").map((l) => l.trim())) {
      const [rawKey, ...rest] = line.split(":");
      const key = rawKey?.toLowerCase();
      const value = rest.join(":").trim();
      if (key === "user-agent") applies = value === "*";
      else if (applies && key === "disallow" && value) rules.push(value);
    }
    return rules;
  } catch {
    return [];
  }
}

/** Candidate page URLs from sitemap.xml and the start page's links, same origin only. */
export async function discoverUrls(
  startUrl: string,
  maxPages: number,
  mode: CrawlRenderMode = "auto",
): Promise<{ urls: string[]; start: string; fromSitemap: number; blocked: number; startPageVia: "http" | "browser" }> {
  const requested = normaliseUrl(startUrl);
  // Load the start page first: a site that redirects (www ↔ bare domain, http → https) must be crawled on the
  // address it lands on, or every link looks off-site and the crawl stops at one page (Pearson Ferrier).
  let page = mode === "always" ? await fetchPageWithBrowser(requested) : await fetchPageWithRetry(requested);
  const start = page.ok && page.finalUrl ? normaliseUrl(page.finalUrl) : requested;
  const origin = new URL(start).origin;
  const disallow = await robotsDisallow(origin);
  const found = new Set<string>([start]);
  let fromSitemap = 0;

  for (const url of await sitemapUrls(origin)) {
    if (url.startsWith(origin) && !SKIP_EXT.test(url)) {
      found.add(url);
      fromSitemap++;
    }
  }

  const sameSiteLinks = (p: FetchResult) => (p.ok ? p.links.filter((l) => l.startsWith(origin) && !SKIP_EXT.test(l)) : []);
  // A start page built with JavaScript has few or no links in the download: ask the browser instead.
  if (mode === "auto" && fromSitemap === 0 && (sameSiteLinks(page).length < 3 || (!page.ok && page.code === "http_403"))) {
    const rendered = await fetchPageWithBrowser(start);
    if (rendered.ok && sameSiteLinks(rendered).length > sameSiteLinks(page).length) page = rendered;
  }
  if (!page.ok && found.size === 1) throw new PipelineError(page.code, `Couldn't load ${start}: ${page.error}`, page.retryable);
  for (const link of sameSiteLinks(page)) found.add(link);

  const allowed = [...found].filter((u) => !disallow.some((p) => new URL(u).pathname.startsWith(p)));
  const ranked = rankUrls(allowed, start);
  // The runner keeps separate budgets for info pages, listing pages and property pages, and skips dead
  // links without counting them, so hand it a generous candidate list rather than exactly maxPages.
  // Keep results and info pages; a sitemap of 1,700 property pages must not push them out (Cardwells).
  const limit = Math.max(maxPages * 6, 150);
  let details = 0;
  const urls = ranked.filter((u) => {
    const url = new URL(u);
    return !isListingDetailPath(url.pathname + url.search) || ++details <= MAX_DETAIL_CANDIDATES;
  }).slice(0, limit);
  return { urls, start, fromSitemap, blocked: found.size - allowed.length, startPageVia: page.ok ? page.via : "http" };
}

const MAX_CHILD_SITEMAPS = 6;
const MAX_DETAIL_CANDIDATES = 40;

function absolute(u: string, origin: string): string | null {
  try {
    return normaliseUrl(new URL(u, origin).toString());
  } catch {
    return null;
  }
}

/** Page URLs from /sitemap.xml, following a sitemap index into its child sitemaps (WordPress, Yoast, Rank Math). */
export async function sitemapUrls(origin: string): Promise<string[]> {
  const out: string[] = [];
  const read = async (url: string) => {
    try {
      const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(10000) });
      return res.ok ? await res.text() : "";
    } catch {
      return "";
    }
  };
  const root = await read(`${origin}/sitemap.xml`) || await read(`${origin}/sitemap_index.xml`);
  // Some sitemaps list relative addresses ("/stanley-street-salford/28349358/"): resolve them, and skip anything
  // that still isn't a URL instead of failing the whole crawl (VitalSpace, 18 Dec 2026).
  const push = (u: string) => {
    const abs = absolute(u, origin);
    if (abs) out.push(abs);
  };
  const locs = (xml: string) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
  if (/<sitemapindex/i.test(root)) {
    // Child sitemaps: pages and properties first, posts and tags last.
    const children = locs(root).sort((a, b) => Number(/post|tag|categor|author|news|blog/i.test(a)) - Number(/post|tag|categor|author|news|blog/i.test(b)));
    for (const child of children.slice(0, MAX_CHILD_SITEMAPS)) {
      const childUrl = absolute(child, origin);
      if (childUrl) for (const u of locs(await read(childUrl))) push(u);
    }
  } else {
    for (const u of locs(root)) push(u);
  }
  return out;
}

// Crawl the pages that matter first: the start page, listings, then key info; careers and blogs last.
const KEY_PAGE = /(about|contact|fee|charges|faq|questions|tenant|landlord|renting|lettings?|terms|complaint|opening|hours|deposit|referenc|applic|maintenance|repair|areas?)/i;
const LOW_VALUE = /(careers?|jobs|vacanc|blog|news|privacy|cookie|sitemap|useful-links|links|testimonial|review|login|register|account|cart|basket|tag\/|category\/|author\/)/i;

/**
 * Pages never worth a crawl slot or a knowledge-base document: legal boilerplate, jobs, logins, translated copies,
 * a property's photo/floorplan/map sub-pages, and SEO pages generated per postcode or town
 * ("/estate-agents-in-bl9", "/property-for-sale-in-whitefield"), which used up the whole budget on some sites.
 */
const JUNK_PATH = /(privacy|cookie|gdpr|careers?|\/author\/|\/category\/|\/tag\/|sample-page|track-?order|checkout|wishlist|my-?orders|google-?reviews?|saved-?(properties|searches)|shortlist|favourites|calculators?|\/jobs?\b|vacanc|login|log-in|sign-?in|register|my-?account|\/cart|basket|wp-json|feed\/?$|\/(photos?|gallery|floor-?plans?|map|street-?view|virtual-tour|epc|print|share|enquir(e|y)|book-a-viewing|arrange-viewing)\/?$)/i;
const TRANSLATION = /^\/(fr|es|de|it|pt|pl|ro|ru|ar|ur|hi|zh|zh-cn|zh-hans|zh-hant|ja|ko|tr|nl)(\/|$)/i;
const SEO_AREA_PAGE = /\/[a-z-]*(agents?|lettings?|letting|propert(y|ies)|homes?|houses?|flats?|apartments?|rent(als?)?|sale)[a-z-]*-(in|near|around)-[a-z0-9-]+\/?$|\/[a-z-]+-[a-z]{1,2}\d{1,2}[a-z]?\/?$/i;

/** Page titles that give junk away when the URL doesn't (WordPress "?page_id=3", "?taxonomy=…"). */
export const JUNK_TITLE = /^(privacy|cookie|gdpr|terms of (use|website)|website terms|careers?|jobs|vacancies|log ?in|sign ?in|my account|anti.money laundering)\b|\b(privacy (policy|notice)|cookie (policy|notice))\b/i;

/** Spam injected into hacked sites and shown to crawlers (one agency's site served a slot-gambling page). */
export function looksLikeSpam(text: string): boolean {
  const hits = text.match(/\b(slot ?gacor|gacor|togel|judi|maxwin|situs|casino online|slot online|bandar|sbobet|pragmatic play|viagra|cialis)\b/gi);
  return (hits?.length ?? 0) >= 3;
}

/** Is this a page to leave out of the crawl entirely? */
export function isJunkPage(url: string): boolean {
  const u = new URL(url);
  return JUNK_PATH.test(u.pathname) || TRANSLATION.test(u.pathname) || /[?&](taxonomy|tag|cat|author|feed|replytocom|s)=/i.test(u.search);
}

/** SEO landing page generated per area or postcode, or a faceted results page ("/properties/bungalow-for-sale/in-ince"). */
export const isSeoAreaPage = (url: string) => {
  const path = new URL(url).pathname;
  return SEO_AREA_PAGE.test(path) || /\/(in|near|around)-[a-z0-9-]+\/?$/i.test(path);
};

/** A further page of the same listing results: ?page=2, /page/2, &pg=3, &start=20, /p2. */
const PAGE_PARAM = /^(page|paged|pg|p|pagenum|pageno|page_?number|currentpage|start|offset|from)$/i;
export function isPaginationOf(candidate: string, indexUrl: string): boolean {
  let a: URL, b: URL;
  try { a = new URL(candidate); b = new URL(indexUrl); } catch { return false; }
  if (a.origin !== b.origin || a.toString() === b.toString()) return false;
  const pathPage = /\/(page|p)\/?\d+\/?$/i;
  const basePath = (p: string) => p.replace(pathPage, "").replace(/\/$/, "");
  // Property Jungle and similar: /search/2.html, /lettings/3/ (a results path ending in a small page number).
  const numbered = /^(.*\/(search|results|properties|property-search|lettings|sales|to-?let|for-?sale|rent|buy))\/(\d{1,3})(\.html?)?\/?$/i;
  const ma = a.pathname.match(numbered), mb = b.pathname.match(numbered);
  const baseB = mb ? mb[1]! : b.pathname.replace(/(\.html?)?\/?$/, "");
  if (ma && ma[1]!.toLowerCase() === baseB.toLowerCase() && a.search === b.search) return true;
  if (basePath(a.pathname) !== basePath(b.pathname)) return false;
  // /page/2 under the home page or a blog is an archive of posts, not more listings (PropertyONE).
  if (!isListingPath(basePath(a.pathname) + a.search) && !isListingPath(basePath(b.pathname) + b.search)) return false;
  if (pathPage.test(a.pathname)) return true;

  const changed = [...a.searchParams.keys()].filter((k) => a.searchParams.get(k) !== b.searchParams.get(k));
  return changed.length > 0 && changed.every((k) => PAGE_PARAM.test(k) && /^\d+$/.test(a.searchParams.get(k) ?? ""));
}

export function urlPriority(url: string, start: string): number {
  if (url === start) return 0;
  const path = new URL(url).pathname + new URL(url).search;
  if (LOW_VALUE.test(path) || isJunkPage(url)) return 9;                  // blogs etc., even "/blog/rental-prices"
  if (isSeoAreaPage(url)) return 8;
  if (isListingDetailPath(path)) return 1;                                // one property
  if (isListingPath(path)) return 2;                                      // listing indexes
  if (KEY_PAGE.test(path)) return 3;
  return 5;
}

// One property's page: /property/12-high-st, /properties/the-residence-m1, /homes/1256, /to-let/123-flat-2.
// Not an index (/property-search, /properties?page=2). Sales pages count too (since 17 Dec 2026).
const DETAIL_SEGMENT = /\/(property-for-sale|property-to-(rent|let)|property|properties|homes?|listings?|to-?let|to-?rent|rentals?|lettings?|for-?sale|sales?|buy|flats?|apartments?)\/[^/?#]+/i;
const NOT_DETAIL = /(search|results|area-guide|guide|page\/\d|valuation|(photos?|gallery|floor-?plans?|map|epc|print)\/?$)/i;
export function isListingDetailPath(path: string): boolean {
  if (LOW_VALUE.test(path) || NOT_LISTING.test(path)) return false;
  if (DETAIL_SEGMENT.test(path) && !NOT_DETAIL.test(path)) return true;
  return isListingPath(path) && /\d/.test(path.split("?")[0]!); // older pattern: listing path with an id
}

/** Same-site links on a page that look like individual property pages, in page order. */
export function listingDetailLinks(links: string[], start: string): string[] {
  const origin = new URL(start).origin;
  const out: string[] = [];
  for (const raw of links) {
    let u: URL;
    try { u = new URL(raw); } catch { continue; }
    if (u.origin !== origin || SKIP_EXT.test(u.pathname)) continue;
    u.hash = "";
    const url = normaliseUrl(u.toString());
    if (isListingDetailPath(u.pathname + u.search) && !out.includes(url)) out.push(url);
  }
  return out;
}

export function rankUrls(urls: string[], start: string): string[] {
  return urls
    .map((u, i) => ({ u, i, p: urlPriority(u, start) }))
    .sort((a, b) => a.p - b.p || a.i - b.i)
    .map((x) => x.u);
}

export type FetchResult =
  | { ok: true; title: string; text: string; links: string[]; via: "http" | "browser"; finalUrl?: string; pager?: Pager; dataResponses?: number; renderMs?: number; extraPages?: number }
  | { ok: false; error: string; code: string; retryable: boolean };

export async function fetchPage(url: string, timeoutMs = 15000): Promise<FetchResult> {
  if (!isPublicHttpUrl(url)) return { ok: false, code: "blocked_url", retryable: false, error: "Not a public web address" };
  let res: Response;
  try {
    res = await fetch(url, { headers: { "user-agent": USER_AGENT }, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timedOut = (err as Error).name === "TimeoutError";
    return { ok: false, code: timedOut ? "timeout" : "network_error", retryable: true, error: timedOut ? "The page took too long to respond" : `Network error: ${(err as Error).message}` };
  }
  if (!res.ok) {
    const retryable = res.status === 429 || res.status >= 500;
    const reason = res.status === 404 ? "Page not found (it may have been removed)" : res.status === 403 ? "The site blocked our crawler" : res.statusText;
    return { ok: false, code: `http_${res.status}`, retryable, error: `HTTP ${res.status}: ${reason}` };
  }
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return { ok: false, code: "not_html", retryable: false, error: `Not an HTML page (${type || "unknown type"})` };

  // Resolve links against where we actually landed: a redirect to "/lettings/" changes what "page-2" means.
  return { ...parseHtml(await res.text(), res.url || url), via: "http", finalUrl: res.url || url };
}

/** fetchPage with one retry, after a pause, for errors worth retrying (timeouts, 429, 5xx). */
export async function fetchPageWithRetry(url: string, pauseMs = 3000): Promise<FetchResult> {
  const first = await fetchPage(url);
  if (first.ok || !first.retryable) return first;
  // Rate limited: wait longer before the one retry. Slow site: give it more time.
  await new Promise((r) => setTimeout(r, first.code === "http_429" ? pauseMs * 5 : pauseMs));
  return fetchPage(url, first.code === "timeout" ? 30000 : 15000);
}

/** Results that need a click to see more: a "Load more" button, or ASP.NET postback page links (no real href). */
export type Pager = "load_more" | "postback" | null;

const STATUS_WORDS = /\b(let agreed|let stc|let subject to contract|agreement signed|under offer|sold stc|sold subject to contract|sale agreed|sold|reserved|withdrawn|let)\b/i;
const STATUS_ONLY = new RegExp(`^\\s*${STATUS_WORDS.source}\\s*!?\\s*$`, "i");
const STATUS_CLASS = /(status-let\b|let-?agreed|let-?stc|under-?offer|sold-?stc|sstc|sale-?agreed|\bsold\b|reserved|withdrawn)/i;

/** Cloudflare "email protection" replaces addresses with a hex blob; decode it back. */
export function decodeCfEmail(hex: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out) ? out : null;
}

/** Title, readable text (markdown-ish) and absolute links from an HTML document. */
export function parseHtml(html: string, url: string): { ok: true; title: string; text: string; links: string[]; pager: Pager } {
  const root = parse(html);
  const title = (root.querySelector("title")?.text ?? url).replace(/\s+/g, " ").trim().slice(0, 200);
  // <base href> changes what relative links point at (one site's links all resolved to the wrong folder).
  let base = url;
  const baseHref = root.querySelector("base[href]")?.getAttribute("href");
  if (baseHref) try { base = new URL(baseHref, url).toString(); } catch { /* keep the page URL */ }

  // Cloudflare-protected emails: put the real address back before reading text and links.
  for (const el of root.querySelectorAll("[data-cfemail]")) {
    const email = decodeCfEmail(el.getAttribute("data-cfemail") ?? "");
    if (email) el.set_content(email);
  }
  for (const a of root.querySelectorAll('a[href*="/cdn-cgi/l/email-protection"]')) {
    const email = decodeCfEmail((a.getAttribute("href") ?? "").split("#")[1] ?? "");
    if (email) {
      a.setAttribute("href", `mailto:${email}`);
      if (!a.text.includes("@")) a.set_content(email);
    }
  }

  const links = root
    .querySelectorAll("a[href]")
    .map((a) => {
      const href = a.getAttribute("href")!;
      if (/^(javascript|mailto|tel):/i.test(href)) return null;
      try {
        return normaliseUrl(new URL(href, base).toString());
      } catch {
        return null;
      }
    })
    .filter((l): l is string => !!l);

  const pager: Pager = root.querySelectorAll("a[href*='__doPostBack']").some((a) =>
    /^(next|›|»|>|\d+)$/i.test(a.text.trim()) || /next/i.test(`${a.getAttribute("rel") ?? ""} ${a.getAttribute("id") ?? ""} ${a.getAttribute("class") ?? ""} ${a.getAttribute("aria-label") ?? ""} ${a.getAttribute("title") ?? ""}`))
    ? "postback"
    : root.querySelectorAll("button, a, input[type=button], input[type=submit]").some((b) =>
        /^(load|show|view|see) more( properties| results| listings)?$/i.test((b.text || b.getAttribute("value") || "").trim()))
      ? "load_more"
      : null;

  // Status badges drawn with a CSS class or an image ("ribbon let-agreed", <img alt="Sold STC">): write them as text
  // so extraction sees them. Without this, every listing came through as available.
  for (const img of root.querySelectorAll("img")) {
    const alt = img.getAttribute("alt") ?? "";
    const src = img.getAttribute("src") ?? "";
    const fromSrc = src.match(/(?:status|badge|banner|ribbon)[-_]?((?:let|sold|under)[-_]?(?:agreed|stc|offer)?|sstc|reserved)\b/i)?.[1];
    if (!STATUS_ONLY.test(alt) && fromSrc) img.replaceWith(`<span>[Status: ${fromSrc.replace(/[-_]/g, " ")}]</span>`);
    else if (STATUS_ONLY.test(alt)) img.replaceWith(`<span>[Status: ${alt.trim()}]</span>`);
  }
  for (const el of root.querySelectorAll("[class]")) {
    const cls = el.getAttribute("class") ?? "";
    if (STATUS_CLASS.test(cls) && !el.text.trim() && !/^(html|body|main|section|article)$/i.test(el.tagName)) {
      el.set_content(`[Status: ${cls.match(STATUS_CLASS)![1]!.replace(/-/g, " ")}]`);
    }
  }

  // Drop chrome and form controls, but never whole <form>s: ASP.NET sites wrap the entire page in one.
  root.querySelectorAll("script, style, noscript, svg, iframe, nav, footer, header, input, select, textarea, button, option").forEach((el) => el.remove());
  const main = root.querySelector("main") ?? root.querySelector("article") ?? root.querySelector("body") ?? root;
  return { ok: true, title, text: toMarkdown(main), links, pager };
}

// ------------------------------------------------------------------ browser fallback

const MAX_DATA_TEXT = 15_000;

/** Open the page in the headless browser; the JSON it loaded is appended so extraction can read it. */
export async function fetchPageWithBrowser(url: string): Promise<FetchResult> {
  const r = await renderPage(url);
  if (!r.ok) return r;
  const parsed = parseHtml(r.html, r.finalUrl || url);
  let text = parsed.text;
  const links = [...parsed.links];
  // Further result pages the browser reached by clicking "Next" (ASP.NET postbacks) or "Load more".
  for (const [i, html] of (r.extraHtml ?? []).entries()) {
    const more = parseHtml(html, r.finalUrl || url);
    text += `\n\n## Results page ${i + 2}\n\n${more.text}`;
    links.push(...more.links.filter((l) => !links.includes(l)));
  }
  if (r.data.length) {
    const parts: string[] = [];
    let used = 0;
    for (const d of r.data) {
      const json = JSON.stringify(d.json);
      const room = MAX_DATA_TEXT - used;
      if (room < 200) break;
      const chunk = json.length > room ? `${json.slice(0, room)}…` : json;
      parts.push(`Source: ${d.url}\n${chunk}`);
      used += chunk.length;
    }
    text += `\n\n## Data the page loaded (JSON from the site's own requests)\n\n${parts.join("\n\n")}`;
  }
  return { ...parsed, text, links, via: "browser", finalUrl: r.finalUrl || url, dataResponses: r.data.length, renderMs: r.ms, extraPages: r.extraHtml?.length ?? 0 };
}

export type CrawlRenderMode = "auto" | "always" | "never";

const LISTING_URL = /(to-?let|to-?rent|lettings?|rentals?|for-?sale|sales|buy|propert(y|ies)|listings?|search|available|homes|flats|apartments)/i;
// Service pages that mention "property" but aren't listings
const NOT_LISTING = /(management|maintenance|services?|landlords?|valuation|guide|development|inventory|relocation|furniture|insurance)/i;
const isListingPath = (path: string) => LISTING_URL.test(path) && !NOT_LISTING.test(path);
const PRICE = /£\s?\d[\d,]{2,}/;
const BEDS = /\b(\d+\s*(bed|bedroom|br)s?|studio|bed(room)?s?\s*[:\-]?\s*\d+)\b/i;

export const looksLikeListingUrl = (url: string) => {
  const u = new URL(url);
  return isListingPath(u.pathname + u.search);
};
export const hasPropertySignals = (text: string) => PRICE.test(text) && BEDS.test(text);

/**
 * Should this page be rendered in the browser? Returns a reason, or null to keep the plain download.
 * `siteNeedsBrowser`: an earlier page on this site only showed its listings in the browser.
 */
export function needsBrowser(url: string, plain: FetchResult | null, mode: CrawlRenderMode, siteNeedsBrowser: boolean): string | null {
  if (mode === "never") return null;
  if (mode === "always") return "Set to always use the browser for this agency";
  if (siteNeedsBrowser && looksLikeListingUrl(url)) return "Listings on this site only appear in the browser";
  if (!plain) return null;
  if (!plain.ok) return plain.code === "http_403" ? "The plain download was blocked (403); trying a real browser" : null;
  if (plain.text.length < 200) return "The downloaded page was almost empty (likely built with JavaScript)";
  if (looksLikeListingUrl(url) && !hasPropertySignals(plain.text)) return "Looks like a listings page, but no prices or bedrooms in the download";
  if (plain.pager === "postback" && hasPropertySignals(plain.text)) return "Results continue on pages reached by a postback link; the browser clicks through them";
  if (plain.pager === "load_more" && hasPropertySignals(plain.text)) return "Results continue behind a Load more button; the browser clicks it";
  return null;
}

const KEEP_SHORT = /£|\d|^(let|sold|new|reduced)!?$|\b(let agreed|let stc|agreement signed|under offer|sold|stc|sale agreed|reserved|available|withdrawn|studio|bed|bath|pcm|pw|ppw|pppw|per (person|week|month)|furnished|freehold|leasehold|bed(room)?s?|bath(room)?s?|receptions?)\b|\[Status:/i;
const BLOCK_TAGS = new Set(["p", "li", "td", "dd", "dt", "blockquote"]);

/** Minimal HTML → markdown: headings, paragraphs and list items; loose text kept as paragraphs. */
export function toMarkdown(el: HTMLElement): string {
  const out: string[] = [];
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = child.text.replace(/\s+/g, " ").trim();
        // Short loose text is usually menu or button chrome, but prices, bedroom counts and status badges are short
        // too ("£1,250 pcm", "3 bed", "Let Agreed") and losing them dropped or mislabelled whole listings.
        if (text.length > 30 || (text.length > 1 && KEEP_SHORT.test(text))) out.push(text);
        continue;
      }
      if (child.nodeType !== 1) continue;
      const elc = child as HTMLElement;
      const tag = elc.tagName?.toLowerCase() ?? "";
      const text = elc.text.replace(/\s+/g, " ").trim();
      if (/^h[1-6]$/.test(tag)) {
        if (text) out.push(`${"#".repeat(Number(tag[1]))} ${text}`);
      } else if (BLOCK_TAGS.has(tag)) {
        if (text) out.push(tag === "li" ? `- ${text}` : text);
      } else {
        walk(elc);
      }
    }
  };
  walk(el);
  return out.join("\n\n");
}
