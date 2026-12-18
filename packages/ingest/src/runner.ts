// Pipeline runner. Each run is a list of steps; each step records status, attempts, error and output
// so the admin UI can show progress live and retry what failed.
//
//   crawl / refresh:  discover → (fetch → extract → map) per page
//                     fetch saves the page as a draft knowledge document; extract runs the LLM to pull
//                     profile facts and vertical datasets (listings) into the review queue; map tags the
//                     page with the checklist item it covers. Listing pages are dropped from the
//                     knowledge base because listings live in their own table.
//   embed:            embed per approved document              [chunk + embed into pgvector]
//
// Runs execute in-process in the background. On Cloud Run that needs CPU always allocated
// (set in infra/terraform). At larger scale, move step execution to Cloud Tasks; the data model stays.
import {
  addStep, createDocument, createRun, deleteDocument, failedSteps, finaliseRun, finishStep, getBusiness, getDocument,
  getDocumentByContent, getDocumentBySourceUrl, getRun, getStep, lastCrawlUrl, setRunStatus, startStep, stepsForTarget, updateDocument,
  upsertExtracted,
} from "@cas/db";
import { classifyError, PipelineError } from "./errors";
import { extractFromPage, profileHasData } from "./extract";
import { extractionNotConfiguredReason } from "./llm";
import { checklistFor, type PipelineRun, type PipelineStep } from "@cas/shared";
import { mapToChecklist } from "./mapper";
import { approveDocument } from "./pipeline";
import {
  type CrawlRenderMode, discoverUrls, fetchPageWithBrowser, fetchPageWithRetry, hasPropertySignals, isJunkPage, isListingDetailPath,
  isPaginationOf, isSeoAreaPage, JUNK_TITLE, looksLikeSpam, listingDetailLinks, looksLikeListingUrl, needsBrowser, normaliseUrl,
} from "./web";

/** Per crawl run: how many times the site answered 429 (too many requests). */
const rateLimited = new Map<string, number>();
const MAX_RATE_LIMITED = 5;

/** Per crawl run: once a listings page only shows its listings in the browser, render the site's other listing pages directly. */
const siteNeedsBrowser = new Map<string, boolean>();

async function renderModeFor(businessId: string): Promise<CrawlRenderMode> {
  const m = (await getBusiness(businessId))?.settings?.crawl_render;
  return m === "always" || m === "never" ? m : "auto";
}

type Logger = { error: (obj: unknown, msg?: string) => void; info?: (obj: unknown, msg?: string) => void; warn?: (obj: unknown, msg?: string) => void };
let log: Logger = console;
export function setPipelineLogger(l: Logger) {
  log = l;
}

const MIN_TEXT = 150;
const NOT_FOUND_TITLE = /(page not found|\b404\b|not found|no longer available|error)/i;

type StepOutput = Record<string, unknown>;
export type StepResult = { status?: "succeeded" | "skipped"; output: StepOutput };

/** Run a step body with status bookkeeping. Returns the output, or null if the step failed. */
export async function runStep(step: PipelineStep, body: () => Promise<StepResult>): Promise<StepOutput | null> {
  await startStep(step.id);
  const t0 = Date.now();
  const base = { event: "pipeline_step", runId: step.run_id, businessId: step.business_id, stage: step.stage, target: step.target };
  try {
    const { status = "succeeded", output } = await body();
    await finishStep(step.id, status, output);
    // One line per step: what happened, how (download or browser), and why it was skipped, if it was.
    const o = output as Record<string, unknown>;
    log.info?.(
      { ...base, status, ms: Date.now() - t0, fetchedWith: o.fetchedWith, browserReason: o.browserReason, dataResponses: o.dataResponses,
        pages: o.pages, extraPages: o.extraPages, startPageVia: o.startPageVia, pageType: o.pageType, extracted: o.extracted, reason: o.reason, action: o.action, topic: o.topic },
      `${step.stage} ${status}: ${step.target ?? ""}`,
    );
    return output;
  } catch (err) {
    const c = classifyError(err);
    await finishStep(step.id, "failed", { errorCode: c.code, retryable: c.retryable, ...(c.details ? { errorDetails: c.details } : {}) }, c.message);
    log.warn?.({ ...base, status: "failed", ms: Date.now() - t0, errorCode: c.code, retryable: c.retryable, error: c.message }, `${step.stage} failed: ${step.target ?? ""}`);
    return null;
  }
}

export function runInBackground(runId: string, work: () => Promise<void>) {
  void (async () => {
    try {
      await setRunStatus(runId, "running");
      await work();
      await finaliseRun(runId);
    } catch (err) {
      log.error({ err, runId }, "pipeline run crashed");
      await setRunStatus(runId, "failed", (err as Error).message).catch(() => undefined);
    }
  })();
}

// ------------------------------------------------------------------ crawl / refresh

export async function startCrawl(businessId: string, startUrl: string, maxPages = 25, kind: "crawl" | "refresh" = "crawl"): Promise<PipelineRun> {
  const run = await createRun(businessId, kind, { startUrl, maxPages });
  runInBackground(run.id, async () => {
    const discover = await addStep(run.id, businessId, "discover", startUrl);
    const mode = await renderModeFor(businessId);
    const found = await runStep(discover, async (): Promise<StepResult> => {
      const result = await discoverUrls(startUrl, maxPages, mode);
      return {
        output: {
          pages: result.urls.length, fromSitemap: result.fromSitemap, blockedByRobots: result.blocked, urls: result.urls,
          startPageVia: result.startPageVia, renderMode: mode, ...(result.start !== startUrl.replace(/\/$/, "") ? { landedOn: result.start } : {}),
        },
      };
    });
    if (!found) return;
    try {
      await crawlPages(run.id, businessId, String(found.landedOn ?? startUrl), found.urls as string[], maxPages, kind === "refresh");
    } finally {
      siteNeedsBrowser.delete(run.id);
    }
  });
  return run;
}

// Separate budgets, so property pages can't crowd out the about/fees/FAQ pages the knowledge base needs
// (on several sites the 25 pages all went on listings and the knowledge base came back empty).
const MAX_INDEX_PAGES = 20;     // listing results pages, including page 2, 3… of the same search
const EXTRA_DETAIL_PAGES = 30;  // individual property pages (rentals and sales share this)
const MAX_SEO_PAGES = 3;        // per-postcode landing pages, only if the budget allows
type PageKind = "info" | "index" | "detail";
type Department = "rent" | "sale" | "any";

/** Which department a results page belongs to, from its address. */
export function department(url: string): Department {
  const u = new URL(url);
  const s = `${u.pathname} ${u.search}`.toLowerCase();
  const sale = /(for-?sale|\bsales?\b|buy|buying|=sale|department=residential-sales)/.test(s);
  const rent = /(to-?let|to-?rent|lettings?|rentals?|\brent\b|=rent|=let|department=residential-lettings)/.test(s);
  return sale && !rent ? "sale" : rent && !sale ? "rent" : "any";
}

export function pageKind(url: string): PageKind {
  const u = new URL(url);
  const path = u.pathname + u.search;
  if (isListingDetailPath(path)) return "detail";
  if (looksLikeListingUrl(url)) return "index";
  return "info";
}

/**
 * Crawl order: start page, listing results (following their pagination), info pages, then property pages.
 * Only pages that load count against a budget: dead sitemap links (404) and junk pages don't use a slot.
 */
async function crawlPages(runId: string, businessId: string, startUrl: string, candidates: string[], maxPages: number, isRefresh: boolean) {
  const start = normaliseUrl(startUrl);
  const queues: Record<PageKind, string[]> = { info: [], index: [], detail: [] };
  const seen = new Set<string>();
  let seo = 0;
  const enqueue = (url: string, kind = pageKind(url), front = false) => {
    if (seen.has(url) || isJunkPage(url)) return;
    // Per-area SEO pages and faceted results ("bungalows for sale in Ince") get a few slots, never the whole budget.
    if (kind !== "detail" && isSeoAreaPage(url) && ++seo > MAX_SEO_PAGES * 2) return;
    seen.add(url);
    if (front) queues[kind].unshift(url);
    else queues[kind].push(url);
  };
  for (const url of candidates) if (url !== start) enqueue(url);
  seen.add(start);

  // Results pages: each department (to let, for sale, unspecified) gets its own allowance, so a long for-sale list
  // can't use up the slots the lettings pages need (one agency: 107 of 142 sales but 38 of 120 lets).
  const budget: Record<PageKind, number> = { info: maxPages, index: MAX_INDEX_PAGES * 3, detail: EXTRA_DETAIL_PAGES };
  const deptUsed: Record<Department, number> = { rent: 0, sale: 0, any: 0 };
  const used: Record<PageKind, number> = { info: 0, index: 0, detail: 0 };
  const maxAttempts = (maxPages + MAX_INDEX_PAGES * 3 + EXTRA_DETAIL_PAGES) * 2;
  let attempts = 0;
  let next: { url: string; kind: PageKind } | null = { url: start, kind: "info" };

  while (next && attempts++ < maxAttempts) {
    const { url, kind } = next;
    const page = await fetchAndMap(runId, businessId, url, isRefresh);
    if (page?.loaded) {
      used[kind]++;
      if (kind === "index") deptUsed[department(url)]++;
    }
    const listingish = page?.pageType === "listing_index" || page?.pageType === "listing_detail" || kind !== "info" || looksLikeListingUrl(url);
    if (page?.links && listingish) {
      // Page 2, 3… of these results: straight after the current results page.
      const pages = page.links.filter((l) => isPaginationOf(l, url));
      for (const l of pages.reverse()) enqueue(l, "index", true);
      for (const l of listingDetailLinks(page.links, startUrl)) enqueue(l, "detail");
      // The other department's results ("Also 27 for sale" → /search?buyorrent=buy) are often only linked from here.
      const here = department(url);
      for (const l of page.links) {
        if (!l.startsWith(new URL(startUrl).origin) || pageKind(l) !== "index") continue;
        const d = department(l);
        if (d !== "any" && d !== here) enqueue(l, "index");
      }
    }
    // Be polite; slow right down if the site says we're sending too many requests, and stop if it keeps saying so
    // (one site was asked ~150 times while refusing).
    const limited = rateLimited.get(runId) ?? 0;
    if (limited >= MAX_RATE_LIMITED) {
      log.warn?.({ event: "crawl_rate_limited", runId, businessId, limited }, "site keeps refusing (429): crawl stopped early");
      break;
    }
    await new Promise((r) => setTimeout(r, 400 + limited * 5000));
    next = null;
    for (const k of ["index", "info", "detail"] as const) {
      if (used[k] >= budget[k] || !queues[k].length) continue;
      const i = k === "index" ? queues.index.findIndex((u) => deptUsed[department(u)] < MAX_INDEX_PAGES) : 0;
      if (i === -1) continue;
      next = { url: queues[k].splice(i, 1)[0]!, kind: k };
      break;
    }
  }
  rateLimited.delete(runId);
  log.info?.({ event: "crawl_budget", runId, businessId, used, left: { info: queues.info.length, index: queues.index.length, detail: queues.detail.length } }, "crawl finished");
}

/** Re-crawl the most recent start URL. Existing pages are updated in place, not duplicated. */
export async function startRefresh(businessId: string): Promise<PipelineRun> {
  const business = await getBusiness(businessId);
  // The website itself, not the last crawl's start page: a targeted crawl of one sub-page made later refreshes
  // start there and miss the results pages.
  const url = business?.website ?? (await lastCrawlUrl(businessId));
  if (!url) throw new Error("No website or previous crawl to refresh. Start a crawl first.");
  return startCrawl(businessId, url, 25, "refresh");
}

async function fetchAndMap(
  runId: string, businessId: string, url: string, isRefresh: boolean, existingFetch?: PipelineStep,
): Promise<{ links: string[]; pageType?: string; loaded: boolean } | undefined> {
  const fetchStep = existingFetch ?? (await addStep(runId, businessId, "fetch", url));
  let links: string[] = [];
  const fetched = await runStep(fetchStep, async (): Promise<StepResult> => {
    const mode = await renderModeFor(businessId);
    const known = siteNeedsBrowser.get(runId) ?? false;
    // Plain download first, unless we already know this page needs the browser.
    const direct = needsBrowser(url, null, mode, known);
    const plain = direct ? null : await fetchPageWithRetry(url);
    const reason = direct ?? needsBrowser(url, plain, mode, known);
    let page = plain;
    let renderNote: string | undefined;
    if (reason) {
      const rendered = await fetchPageWithBrowser(url);
      if (rendered.ok) {
        page = rendered;
        if (looksLikeListingUrl(url) && hasPropertySignals(rendered.text) && !(plain?.ok && hasPropertySignals(plain.text))) siteNeedsBrowser.set(runId, true);
      } else if (plain?.ok) {
        renderNote = `Browser fallback failed (${rendered.error}); kept the plain download`;
      } else {
        page = rendered;
      }
    }
    if (!page) throw new Error("Nothing fetched");
    if (!page.ok && (page.code === "http_404" || page.code === "http_410")) {
      // A dead link (old review page, removed property) isn't a failure of the crawl.
      return { status: "skipped" as const, output: { reason: "Dead link: page not found", code: page.code } };
    }
    if (!page.ok) {
      if (page.code === "http_429") rateLimited.set(runId, (rateLimited.get(runId) ?? 0) + 1);
      throw new PipelineError(page.code, page.error, page.retryable);
    }
    links = page.links;
    const how = {
      fetchedWith: page.via,
      ...(reason ? { browserReason: reason } : {}),
      ...(page.via === "browser" ? { dataResponses: page.dataResponses ?? 0, renderMs: page.renderMs, extraPages: page.extraPages ?? 0 } : {}),
      ...(renderNote ? { note: renderNote } : {}),
    };
    if (page.text.length < MIN_TEXT) return { status: "skipped" as const, output: { reason: "Too little text on the page", chars: page.text.length, ...how } };
    if (JUNK_TITLE.test(page.title)) return { status: "skipped" as const, output: { reason: "Privacy, cookie, careers or login page", title: page.title, ...how } };
    if (looksLikeSpam(page.text)) return { status: "skipped" as const, output: { reason: "Looks like spam injected into the site (it may be hacked): not saved", title: page.title, ...how } };
    if (NOT_FOUND_TITLE.test(page.title)) return { status: "skipped" as const, output: { reason: "The site shows a 'page not found' page here", title: page.title, ...how } };

    const existing = await getDocumentBySourceUrl(businessId, url);
    if (existing) {
      if (existing.content === page.text) return { output: { documentId: existing.id, action: "unchanged", title: existing.title, ...how } };
      const updated = await updateDocument(existing.id, { content: page.text, title: page.title });
      return {
        output: {
          documentId: existing.id,
          action: existing.status === "approved" ? "changed: back to draft for review" : "updated draft",
          title: updated?.title ?? page.title,
          ...how,
        },
      };
    }
    const duplicate = await getDocumentByContent(businessId, page.text);
    if (duplicate) return { status: "skipped" as const, output: { reason: `Same content as ${duplicate.source_url ?? "another page"}`, duplicateOf: duplicate.source_url, ...how } };
    const doc = await createDocument({ businessId, title: page.title, content: page.text, source: "crawl", sourceUrl: url, status: "draft" });
    return { output: { documentId: doc.id, action: isRefresh ? "new page: saved as draft" : "saved as draft", title: doc.title, chars: page.text.length, ...how } };
  });
  const loaded = !!fetched && !String(fetched.reason ?? "").includes("page not found");
  if (!fetched?.documentId) return { links, loaded };
  const documentId = String(fetched.documentId);
  const extracted = await extractDocument(runId, businessId, url, documentId, fetched.action === "unchanged");
  const pageType = typeof extracted?.pageType === "string" ? extracted.pageType : undefined;
  if (extracted?.droppedFromKnowledgeBase) return { links, pageType, loaded };
  await mapDocument(runId, businessId, url, documentId);
  return { links, pageType, loaded };
}

const LISTING_PAGES = new Set(["listing_detail", "listing_index"]);

async function extractDocument(
  runId: string,
  businessId: string,
  url: string,
  documentId: string,
  unchanged: boolean,
  existingStep?: PipelineStep,
): Promise<Record<string, unknown> | null> {
  const step = existingStep ?? (await addStep(runId, businessId, "extract", url));
  return runStep(step, async (): Promise<StepResult> => {
    if (unchanged && !existingStep) return { status: "skipped" as const, output: { reason: "Page unchanged since the last crawl" } };
    const [doc, business] = await Promise.all([getDocument(documentId), getBusiness(businessId)]);
    if (!doc || !business) throw new Error("Document or business no longer exists");

    const result = await extractFromPage({
      vertical: business.vertical, businessName: business.name, url, title: doc.title, text: doc.content,
      customItems: business.custom_items,
    });
    if (!result) return { status: "skipped" as const, output: { reason: await extractionNotConfiguredReason() } };

    const counts: Record<string, number> = {};
    if (profileHasData(result.profile)) {
      await upsertExtracted({ businessId, runId, stepId: step.id, dataset: "profile", sourceUrl: url, data: result.profile });
      counts.profile = 1;
    }
    for (const [dataset, rows] of Object.entries(result.datasets)) {
      for (const row of rows ?? []) {
        await upsertExtracted({ businessId, runId, stepId: step.id, dataset, sourceUrl: url, data: row });
        counts[dataset] = (counts[dataset] ?? 0) + 1;
      }
    }

    // Listing pages feed the listings table, not the knowledge base.
    let droppedFromKnowledgeBase = false;
    if (LISTING_PAGES.has(result.pageType) && doc.status === "draft" && doc.source === "crawl") {
      await deleteDocument(doc.id);
      droppedFromKnowledgeBase = true;
    }
    return {
      output: {
        pageType: result.pageType, extracted: counts, model: result.model,
        ...(result.dropped?.length ? { droppedListings: result.dropped } : {}),
        ...(result.windows ? { windows: result.windows } : {}),
        tokens: { input: result.inputTokens ?? null, output: result.outputTokens ?? null },
        droppedFromKnowledgeBase,
        ...(droppedFromKnowledgeBase ? { note: "Listing page: data goes to the review queue, not the knowledge base" } : {}),
      },
    };
  });
}

async function mapDocument(runId: string, businessId: string, url: string, documentId: string, existingMap?: PipelineStep) {
  const step = existingMap ?? (await addStep(runId, businessId, "map", url));
  await runStep(step, async (): Promise<StepResult> => {
    const [doc, business] = await Promise.all([getDocument(documentId), getBusiness(businessId)]);
    if (!doc || !business) throw new Error("Document or business no longer exists");
    if (doc.topic) return { status: "skipped" as const, output: { documentId, topic: doc.topic, reason: "Topic already set; kept as is" } };
    const result = mapToChecklist(doc.title, doc.content, checklistFor(business.vertical, business.custom_items));
    if (result.topic) await updateDocument(doc.id, { topic: result.topic });
    return {
      output: result.topic
        ? { documentId, topic: result.topic, label: result.label, score: result.score }
        : { documentId, topic: null, note: "No confident match: choose a topic when reviewing", score: result.score },
    };
  });
}

// ------------------------------------------------------------------ embed

/** Chunk and embed the given documents, one step each. */
export async function startEmbed(businessId: string, documentIds: string[]): Promise<PipelineRun> {
  const run = await createRun(businessId, "embed", { documents: documentIds.length });
  runInBackground(run.id, async () => {
    for (const id of documentIds) await embedDocument(run.id, businessId, id);
  });
  return run;
}

async function embedDocument(runId: string, businessId: string, documentId: string, existing?: PipelineStep) {
  const step = existing ?? (await addStep(runId, businessId, "embed", documentId));
  await runStep(step, async (): Promise<StepResult> => {
    const doc = await getDocument(documentId);
    if (!doc) throw new Error("Document no longer exists");
    const { chunks, model } = await approveDocument(documentId);
    return { output: { documentId, title: doc.title, chunks, model } };
  });
}

// ------------------------------------------------------------------ retries

async function retryOne(run: PipelineRun, step: PipelineStep): Promise<void> {
  const businessId = run.business_id;
  if (!businessId) throw new Error("This run isn't linked to a business");
  switch (step.stage) {
    case "discover": {
      // Re-running discovery restarts the whole crawl as a new run.
      const url = String(run.params.startUrl ?? step.target);
      await startCrawl(businessId, url, Number(run.params.maxPages ?? 25), run.kind === "refresh" ? "refresh" : "crawl");
      return;
    }
    case "fetch": {
      // Re-fetch, then (re-)map: reuse this URL's existing map step if there is one.
      await fetchAndMap(run.id, businessId, step.target, run.kind === "refresh", step);
      return;
    }
    case "extract": {
      const fetchStep = (await stepsForTarget(run.id, step.target)).find((s) => s.stage === "fetch");
      const docId = fetchStep?.output.documentId;
      if (!docId) throw new Error("No document from the fetch step to extract from. Retry the fetch instead.");
      await extractDocument(run.id, businessId, step.target, String(docId), false, step);
      return;
    }
    case "map": {
      const fetchStep = (await stepsForTarget(run.id, step.target)).find((s) => s.stage === "fetch");
      const docId = fetchStep?.output.documentId;
      if (!docId) throw new Error("No document from the fetch step to map. Retry the fetch instead.");
      await mapDocument(run.id, businessId, step.target, String(docId), step);
      return;
    }
    case "embed":
      await embedDocument(run.id, businessId, step.target, step);
      return;
    default:
      throw new Error(`Retry not supported for stage ${step.stage}`);
  }
}

export async function retryStep(stepId: string): Promise<PipelineRun> {
  const step = await getStep(stepId);
  if (!step) throw new Error("Step not found");
  const run = await getRun(step.run_id);
  if (!run) throw new Error("Run not found");
  runInBackground(run.id, () => retryOne(run, step));
  return run;
}

export async function retryFailed(runId: string): Promise<PipelineRun> {
  const run = await getRun(runId);
  if (!run) throw new Error("Run not found");
  const steps = await failedSteps(runId);
  runInBackground(run.id, async () => {
    for (const s of steps) await retryOne(run, s);
  });
  return run;
}
