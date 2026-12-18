// Headless-browser fetch for pages that build their content with JavaScript (typically listings loaded
// from the agency's property software). Used two ways:
//   - production: the cas-browser Cloud Run service runs renderWithBrowser() (see apps/api/src/renderer-server.ts),
//     and the crawler calls it over HTTP (renderPage() below), so Chromium never runs next to live calls;
//   - local dev / tests: with no RENDERER_URL, renderPage() runs Chromium in-process.

export type RenderedPage =
  | { ok: true; html: string; finalUrl: string; data: { url: string; json: unknown }[]; ms: number; note?: string; extraHtml?: string[] }
  | { ok: false; error: string; code: string; retryable: boolean };

const USER_AGENT = "Mozilla/5.0 (compatible; CleverAIBot/0.1; +knowledge-base import for a client of Clever AI Solutions) Chrome/131";
const MAX_DATA_RESPONSES = 15;
const MAX_JSON_BYTES = 1_000_000;

// ------------------------------------------------------------------ address safety (no internal targets)
const BLOCKED_HOSTS = /^(localhost|metadata\.google\.internal|metadata|.*\.internal|.*\.local)$/i;
const PRIVATE_IP = /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:|\[?fe80:)/i;

/** True for http(s) URLs on public hosts. Blocks the cloud metadata server, localhost and private ranges. */
export function isPublicHttpUrl(raw: string, allowLocal = process.env.CRAWL_ALLOW_LOCAL === "true"): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (allowLocal) return true;
  return !BLOCKED_HOSTS.test(u.hostname) && !PRIVATE_IP.test(u.hostname);
}

// ------------------------------------------------------------------ in-process Chromium
type Browser = { newContext(o: unknown): Promise<any>; close(): Promise<void>; isConnected(): boolean };
let browserPromise: Promise<Browser> | null = null;
// Some sites (Brentwood Lettings, Reside, Dec 2026) drop Chromium's HTTP/2 connection
// (net::ERR_HTTP2_PROTOCOL_ERROR) while plain downloads work. A second browser with HTTP/2 off is used for those.
let http1Promise: Promise<Browser> | null = null;

async function launch(http1: boolean): Promise<Browser> {
  const { chromium } = await import("playwright");
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--disable-dev-shm-usage", "--no-sandbox", ...(http1 ? ["--disable-http2"] : [])],
  }) as unknown as Browser;
}

async function browser(http1 = false): Promise<Browser> {
  const current = http1 ? http1Promise : browserPromise;
  if (current) {
    const b = await current.catch(() => null);
    if (b?.isConnected()) return b;
  }
  const next = launch(http1);
  if (http1) http1Promise = next;
  else browserPromise = next;
  return next;
}

/** Render, retrying once over HTTP/1.1 when the site rejects Chromium's HTTP/2. */
export async function renderWithBrowser(url: string, timeoutMs = 30_000): Promise<RenderedPage> {
  const first = await renderOnce(url, timeoutMs, false);
  if (first.ok || !/ERR_HTTP2_PROTOCOL_ERROR|ERR_SPDY/i.test(first.error)) return first;
  const retry = await renderOnce(url, timeoutMs, true);
  return retry.ok ? { ...retry, note: "HTTP/2 refused by the site; rendered over HTTP/1.1" } : retry;
}

const looksLikeData = (text: string) => /(price|rent|pcm|bed(room)?s?|propert|listing|address|postcode|available)/i.test(text);

const LOAD_MORE = /^\s*(load|show|view|see) more( properties| results| listings| homes)?\s*$/i;
const MAX_LOAD_MORE = 15;
const MAX_POSTBACK_PAGES = 12;
const RESULTS_BUDGET_MS = 55_000; // the whole render must finish inside the API's 75s renderer timeout

/** Open the page in Chromium, wait for its data to load, return the rendered HTML and any JSON it fetched. */
async function renderOnce(url: string, timeoutMs: number, http1: boolean): Promise<RenderedPage> {
  if (!isPublicHttpUrl(url)) return { ok: false, code: "blocked_url", retryable: false, error: "Not a public web address" };
  const t0 = Date.now();
  let context: any;
  try {
    context = await (await browser(http1)).newContext({ userAgent: USER_AGENT, viewport: { width: 1366, height: 900 }, javaScriptEnabled: true });
  } catch (err) {
    if (http1) http1Promise = null;
    else browserPromise = null;
    return { ok: false, code: "renderer_unavailable", retryable: true, error: `Couldn't start the browser: ${(err as Error).message.split("\n")[0]}` };
  }
  const data: { url: string; json: unknown }[] = [];
  try {
    // Skip heavy assets, and never let page scripts reach internal addresses.
    await context.route("**/*", (route: any) => {
      const req = route.request();
      if (!isPublicHttpUrl(req.url()) || ["image", "media", "font"].includes(req.resourceType())) return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    page.on("response", async (res: any) => {
      try {
        if (data.length >= MAX_DATA_RESPONSES) return;
        const type = String(res.headers()["content-type"] ?? "");
        if (!type.includes("json") || res.status() >= 400) return;
        const body = await res.text();
        if (body.length > MAX_JSON_BYTES || !looksLikeData(body)) return;
        data.push({ url: res.url(), json: JSON.parse(body) });
      } catch {
        // response body unavailable or not JSON: ignore
      }
    });

    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    if (res && res.status() >= 400) {
      const status = res.status();
      return { ok: false, code: `http_${status}`, retryable: status === 429 || status >= 500, error: `HTTP ${status} in the browser` };
    }
    // Let the page fetch its data; then scroll once to trigger lazy-loaded results.
    await page.waitForLoadState("networkidle", { timeout: 12_000 }).catch(() => {});
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight)").catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    // Results behind a "Load more" button: click it until it goes away (the page grows in place).
    for (let i = 0; i < MAX_LOAD_MORE && Date.now() - t0 < RESULTS_BUDGET_MS; i++) {
      const more = page.locator("button, a, input[type=button], input[type=submit]").filter({ hasText: LOAD_MORE }).first();
      if (!(await more.isVisible().catch(() => false))) break;
      await more.click({ timeout: 5_000 }).catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    }
    const html = await page.content();
    // Results split over ASP.NET postback pages ("Next" runs __doPostBack, there is no URL to queue):
    // click through and keep each page's HTML.
    const extraHtml: string[] = [];
    for (let i = 0; i < MAX_POSTBACK_PAGES && Date.now() - t0 < RESULTS_BUDGET_MS; i++) {
      // "Next" as text, or an icon-only link marked by rel/id/class/aria-label/title.
      const next = page.locator([
        "a[href*='__doPostBack'][rel=next]", "a[href*='__doPostBack'][id*='next' i]", "a[href*='__doPostBack'][class*='next' i]",
        "a[href*='__doPostBack'][aria-label*='next' i]", "a[href*='__doPostBack'][title*='next' i]",
      ].join(", ")).or(page.locator("a[href*='__doPostBack']").filter({ hasText: /^\s*(next|›|»|>)\s*$/i })).first();
      if (!(await next.isVisible().catch(() => false))) break;
      const before = await page.content();
      await Promise.all([page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {}), next.click({ timeout: 5_000 })]).catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
      const after = await page.content();
      if (after === before || extraHtml.includes(after)) break;
      extraHtml.push(after);
    }
    return { ok: true, html, finalUrl: page.url(), data, ms: Date.now() - t0, ...(extraHtml.length ? { extraHtml } : {}) };
  } catch (err) {
    const msg = (err as Error).message.split("\n")[0] ?? "unknown error";
    const timedOut = /timeout/i.test(msg);
    return { ok: false, code: timedOut ? "timeout" : "render_failed", retryable: true, error: timedOut ? "The page took too long to load in the browser" : `Browser error: ${msg}` };
  } finally {
    await context.close().catch(() => {});
  }
}

export async function closeBrowser() {
  for (const p of [browserPromise, http1Promise]) {
    const b = await p?.catch(() => null);
    await b?.close().catch(() => {});
  }
  browserPromise = null;
  http1Promise = null;
}

// ------------------------------------------------------------------ remote renderer (production)
let idToken: { value: string; expires: number } | null = null;

async function rendererToken(audience: string): Promise<string | null> {
  if (idToken && idToken.expires > Date.now() + 60_000) return idToken.value;
  try {
    const res = await fetch(
      `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`,
      { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3000) },
    );
    if (!res.ok) return null;
    const token = await res.text();
    idToken = { value: token, expires: Date.now() + 50 * 60_000 };
    return token;
  } catch {
    return null; // not on GCP (local dev): call without a token
  }
}

/** Render via the cas-browser service when RENDERER_URL is set, otherwise in-process. */
export async function renderPage(url: string): Promise<RenderedPage> {
  const base = process.env.RENDERER_URL?.replace(/\/$/, "");
  if (!base) return renderWithBrowser(url);
  try {
    const token = await rendererToken(base);
    const res = await fetch(`${base}/render`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(75_000), // includes a cold start of the renderer
    });
    if (!res.ok) {
      const retryable = res.status === 429 || res.status >= 500;
      return { ok: false, code: `renderer_${res.status}`, retryable, error: `Renderer service answered HTTP ${res.status}` };
    }
    return (await res.json()) as RenderedPage;
  } catch (err) {
    const timedOut = (err as Error).name === "TimeoutError";
    return { ok: false, code: timedOut ? "timeout" : "renderer_unavailable", retryable: true, error: timedOut ? "The renderer took too long" : `Couldn't reach the renderer: ${(err as Error).message}` };
  }
}
