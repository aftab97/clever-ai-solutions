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
): Promise<{ urls: string[]; fromSitemap: number; blocked: number; startPageVia: "http" | "browser" }> {
  const start = normaliseUrl(startUrl);
  const origin = new URL(start).origin;
  const disallow = await robotsDisallow(origin);
  const found = new Set<string>([start]);
  let fromSitemap = 0;

  try {
    const res = await fetch(`${origin}/sitemap.xml`, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      for (const m of (await res.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
        const url = normaliseUrl(m[1]!);
        if (url.startsWith(origin) && !SKIP_EXT.test(url)) {
          found.add(url);
          fromSitemap++;
        }
      }
    }
  } catch {
    // no sitemap: fall back to links on the start page
  }

  let page = mode === "always" ? await fetchPageWithBrowser(start) : await fetchPage(start);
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
  return { urls: ranked.slice(0, maxPages), fromSitemap, blocked: found.size - allowed.length, startPageVia: page.ok ? page.via : "http" };
}

// Crawl the pages that matter first: the start page, listings, then key info; careers and blogs last.
const KEY_PAGE = /(about|contact|fee|charges|faq|questions|tenant|landlord|renting|lettings?|terms|complaint|opening|hours|deposit|referenc|applic|maintenance|repair|areas?)/i;
const LOW_VALUE = /(careers?|jobs|vacanc|blog|news|privacy|cookie|sitemap|useful-links|links|testimonial|review|login|register|account|cart|basket|tag\/|category\/|author\/|page\/\d)/i;

export function urlPriority(url: string, start: string): number {
  if (url === start) return 0;
  const path = new URL(url).pathname + new URL(url).search;
  if (LOW_VALUE.test(path)) return 9;                                     // blogs etc., even "/blog/rental-prices"
  if (isListingDetailPath(path)) return 1;                                // one property
  if (isListingPath(path)) return 2;                                      // listing indexes
  if (KEY_PAGE.test(path)) return 3;
  return 5;
}

// One property's page: /property/12-high-st, /properties/the-residence-m1, /homes/1256, /to-let/123-flat-2.
// Not an index (/property-search, /properties?page=2). Sales pages count too (since 17 Dec 2026).
const DETAIL_SEGMENT = /\/(property|properties|homes?|listings?|to-?let|to-?rent|rentals?|lettings?|for-?sale|sales?|buy|flats?|apartments?)\/[^/?#]+/i;
const NOT_DETAIL = /(search|results|area-guide|guide|page\/\d|valuation)/i;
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
  | { ok: true; title: string; text: string; links: string[]; via: "http" | "browser"; dataResponses?: number; renderMs?: number }
  | { ok: false; error: string; code: string; retryable: boolean };

export async function fetchPage(url: string): Promise<FetchResult> {
  if (!isPublicHttpUrl(url)) return { ok: false, code: "blocked_url", retryable: false, error: "Not a public web address" };
  let res: Response;
  try {
    res = await fetch(url, { headers: { "user-agent": USER_AGENT }, redirect: "follow", signal: AbortSignal.timeout(15000) });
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

  return { ...parseHtml(await res.text(), url), via: "http" };
}

/** Title, readable text (markdown-ish) and absolute links from an HTML document. */
export function parseHtml(html: string, url: string): { ok: true; title: string; text: string; links: string[] } {
  const root = parse(html);
  const title = (root.querySelector("title")?.text ?? url).replace(/\s+/g, " ").trim().slice(0, 200);
  const links = root
    .querySelectorAll("a[href]")
    .map((a) => {
      try {
        return normaliseUrl(new URL(a.getAttribute("href")!, url).toString());
      } catch {
        return null;
      }
    })
    .filter((l): l is string => !!l);
  // Drop chrome and form controls, but never whole <form>s: ASP.NET sites wrap the entire page in one.
  root.querySelectorAll("script, style, noscript, svg, iframe, nav, footer, header, input, select, textarea, button, option").forEach((el) => el.remove());
  const main = root.querySelector("main") ?? root.querySelector("article") ?? root.querySelector("body") ?? root;
  return { ok: true, title, text: toMarkdown(main), links };
}

// ------------------------------------------------------------------ browser fallback

const MAX_DATA_TEXT = 15_000;

/** Open the page in the headless browser; the JSON it loaded is appended so extraction can read it. */
export async function fetchPageWithBrowser(url: string): Promise<FetchResult> {
  const r = await renderPage(url);
  if (!r.ok) return r;
  const parsed = parseHtml(r.html, r.finalUrl || url);
  let text = parsed.text;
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
  return { ...parsed, text, via: "browser", dataResponses: r.data.length, renderMs: r.ms };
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
  return null;
}

const BLOCK_TAGS = new Set(["p", "li", "td", "dd", "dt", "blockquote"]);

/** Minimal HTML → markdown: headings, paragraphs and list items; loose text kept as paragraphs. */
export function toMarkdown(el: HTMLElement): string {
  const out: string[] = [];
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = child.text.replace(/\s+/g, " ").trim();
        if (text.length > 30) out.push(text);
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
