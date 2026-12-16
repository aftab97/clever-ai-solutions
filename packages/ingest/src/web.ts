// Fetching and cleaning web pages for the knowledge base.
// Plain HTML over fetch. Sites that render content with JavaScript need a Playwright fetcher
// (see docs/ingestion.md); it would implement the same fetchPage signature.
import { parse, type HTMLElement, type Node } from "node-html-parser";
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
export async function discoverUrls(startUrl: string, maxPages: number): Promise<{ urls: string[]; fromSitemap: number; blocked: number }> {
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

  const page = await fetchPage(start);
  if (!page.ok && found.size === 1) throw new PipelineError(page.code, `Couldn't load ${start}: ${page.error}`, page.retryable);
  if (page.ok) for (const link of page.links) if (link.startsWith(origin) && !SKIP_EXT.test(link)) found.add(link);

  const allowed = [...found].filter((u) => !disallow.some((p) => new URL(u).pathname.startsWith(p)));
  return { urls: allowed.slice(0, maxPages), fromSitemap, blocked: found.size - allowed.length };
}

export type FetchResult =
  | { ok: true; title: string; text: string; links: string[] }
  | { ok: false; error: string; code: string; retryable: boolean };

export async function fetchPage(url: string): Promise<FetchResult> {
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

  const root = parse(await res.text());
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
  root.querySelectorAll("script, style, noscript, svg, iframe, nav, footer, header, form").forEach((el) => el.remove());
  const main = root.querySelector("main") ?? root.querySelector("article") ?? root.querySelector("body") ?? root;
  return { ok: true, title, text: toMarkdown(main), links };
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
