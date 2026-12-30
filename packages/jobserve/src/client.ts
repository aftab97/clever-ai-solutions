// Talks to JobServe in headless Chromium (plain HTTP requests get a blank page).
//   search   → the site's own search form, "Within 1 day"; results page carries the job ids
//   details  → JobServe's internal JSON endpoint (RetrieveSingleJobDetail)
//   form     → ApplicationForm.aspx, a server-rendered page; there is no JSON for the fields, so we read them off it
// It uses Chromium's normal identity and doesn't disguise itself. If JobServe refuses us or shows a CAPTCHA, it stops
// (BlockedError): never add anything here to get past a check.
import { parse } from "node-html-parser";
import type { Browser, BrowserContext, Page } from "playwright";
import type { FormField, FormPlan } from "./form";

export class BlockedError extends Error {}

export interface JobDetail {
  id: string; title: string; agency: string | null; locationSalary: string | null; jobType: string | null; posted: string | null;
  description: string; applyMode: "onsite" | "external" | "unknown";
}
export interface SearchResult { ids: string[]; total: number }
export interface SubmitResult { outcome: "submitted" | "to_finish" | "unconfirmed" | "rejected"; text: string; blank?: string[]; /** Where to finish the application, when the recruiter has a second form. */ link?: string }
/** A last look at the filled-in form: required fields still empty, and fields our form reader didn't pick up. */
export interface FormCheck { blank: string[]; unrecognised: string[] }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const JOB_ID = /[0-9A-F]{18}/g;
const CONFIRMED = /thank you for (your application|applying)|application (has been|was|is) (successfully )?(sent|submitted|received)|successfully (applied|submitted|sent)|you have (successfully )?applied/i;
/** JobServe took its part, but the recruiter wants a second form filled in on their own site. */
const SECOND_FORM = /first step complete|need to finish your job application/i;
const CAPTCHA = "iframe[src*='captcha' i], iframe[src*='challenges.cloudflare' i], .g-recaptcha, .h-captcha, .cf-turnstile, #challenge-form";

/** Some adverts put a label in the title itself: "Job Title: Senior Engineer". */
export const cleanTitle = (t: string) => t.replace(/^\s*(job\s*title|job\s*role|position|role|title)\s*[:–-]\s*/i, "").trim() || t;

export function parseDetail(id: string, html: string): JobDetail {
  const root = parse(html);
  const t = (sel: string) => root.querySelector(sel)?.text.replace(/\s+/g, " ").trim() || null;
  const href = root.querySelector("#apply_btn a")?.getAttribute("href") ?? "";
  const skills = root.querySelector("#md_skills");
  const description = (skills?.structuredText ?? "").replace(/\n{3,}/g, "\n\n").trim();
  return {
    id,
    title: cleanTitle(t("#td_jobpositionlink") ?? t("#positiontitle") ?? ""),
    agency: t("#td_posted_by")?.replace(/^Posted by:\s*/i, "") ?? null,
    locationSalary: t("#td_location_salary"),
    jobType: t("#td_job_type"),
    posted: t("#td_posted_date")?.replace(/^Posted:\s*/i, "") ?? null,
    description,
    // On-site applications open a dialog (javascript:); the rest link out through /gb/en/W<id>.jsap.
    applyMode: /^javascript:/i.test(href) ? "onsite" : href ? "external" : "unknown",
  };
}

export class JobserveClient {
  private browser: Browser | null = null;
  private page!: Page;
  private lastDialog = "";

  constructor(private readonly opts: { base?: string; paceMs?: number; timeoutMs?: number } = {}) {}
  private get base() { return this.opts.base ?? "https://www.jobserve.com"; }
  private get timeout() { return this.opts.timeoutMs ?? 45_000; }
  private pace() { return sleep(this.opts.paceMs ?? 1500); }

  async open() {
    const { chromium } = await import("playwright");
    this.browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--disable-dev-shm-usage", "--no-sandbox"] });
    this.page = await (await this.newContext()).newPage();
    this.page.on("dialog", (d) => { this.lastDialog = d.message(); void d.accept().catch(() => {}); });
    await this.allowEssentialCookies();
  }

  /** The application forms are used with JobServe's essential cookies, like any visitor; the rest are declined. */
  private async allowEssentialCookies() {
    await this.goto("/gb/en/Job-Search/");
    const link = this.page.locator("a", { hasText: "Allow essential cookies" }).first();
    const href = (await link.count()) ? await link.getAttribute("href") : null;
    if (!href) return;
    // Some of JobServe's servers don't save the choice, so follow the button's link until one does.
    for (let attempt = 0; attempt < 8; attempt++) {
      await this.page.goto(new URL(href, this.page.url()).toString(), { waitUntil: "load", timeout: this.timeout });
      if ((await this.page.context().cookies(this.base)).length) return;
      await this.pace();
    }
    throw new Error("JobServe didn't record the cookie choice");
  }

  private newContext(): Promise<BrowserContext> {
    return this.browser!.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-GB", timezoneId: "Europe/London" });
  }

  async close() { await this.browser?.close().catch(() => {}); this.browser = null; }

  private async goto(path: string, page = this.page) {
    const res = await page.goto(this.base + path, { waitUntil: "load", timeout: this.timeout });
    const status = res?.status() ?? 0;
    if (status === 403 || status === 429) throw new BlockedError(`JobServe refused the page (HTTP ${status})`);
    if (status >= 400) throw new Error(`JobServe answered HTTP ${status}`);
    await this.checkNotBlocked(page);
  }

  private async checkNotBlocked(page = this.page) {
    if (await page.locator(CAPTCHA).count()) throw new BlockedError("JobServe showed a CAPTCHA");
    if ((await page.content()).length < 500) throw new BlockedError("JobServe returned a blank page");
  }

  /** Jobs posted within the last day for one keyword. JobServe lists 100 at most, so bigger results are split by job type. */
  async search(keyword: string, contractsOnly = false): Promise<SearchResult> {
    if (contractsOnly) return this.searchOnce(keyword, "2");
    const all = await this.searchOnce(keyword, "15");
    if (all.total <= all.ids.length) return all;
    const ids = new Set(all.ids);
    for (const type of ["1", "2", "3", "8"]) for (const id of (await this.searchOnce(keyword, type)).ids) ids.add(id);
    return { ids: [...ids], total: all.total };
  }

  private async searchOnce(keyword: string, jobType: string): Promise<SearchResult> {
    for (let attempt = 1; attempt <= 4; attempt++) {
      await this.pace();
      // JobServe's servers don't share searches: a results link shows the right jobs on one server and every job on
      // another. A fresh session per search nearly always lands right; if not, reopen the link, then search again.
      const context = await this.newContext();
      const page = await context.newPage();
      try {
        await this.goto("/gb/en/Job-Search/", page);
        await sleep(this.opts.paceMs ?? 1500); // the page's own scripts reset the form just after load
        await page.fill("#txtKey", keyword);
        await page.selectOption("#selAge", "1");
        await page.selectOption("#selJType", jobType);
        await page.evaluate("document.getElementById('currentView').value = 'QuickSearch'"); // blank = keyword ignored
        await Promise.all([page.waitForURL(/JobSearch\.aspx/i, { timeout: this.timeout, waitUntil: "load" }), page.click("#btnSearch")]);
        const link = page.url().slice(new URL(page.url()).origin.length);
        for (let look = 0; look < 3; look++) {
          if (look) { await this.pace(); await this.goto(link, page); }
          else await this.checkNotBlocked(page);
          await page.waitForFunction("/jobs? (for|found)|no jobs/i.test(document.body.innerText)", undefined, { timeout: 15_000 }).catch(() => {});
          const body = await page.innerText("body");
          const m = body.match(/([\d,]+) jobs? for ([^\n]*)/i);
          if (m && m[2]!.toLowerCase().includes(keyword.toLowerCase())) {
            const raw = String(await page.evaluate("(document.getElementById('jobIDs') || {}).value || ''"));
            const ids = [...new Set(raw.match(JOB_ID) ?? [])], total = Number(m[1]!.replace(/,/g, ""));
            // The heading can be right while the list or the job type isn't: more jobs than it counted means unfiltered results.
            const type = await page.evaluate("(document.querySelector('input[name=RDOJOBTYPE]:checked') || {}).value");
            if (ids.length <= total && (type == null || type === jobType)) return { ids, total };
          }
          if (/no jobs (were )?(found|match)|\b0 jobs\b/i.test(body)) return { ids: [], total: 0 };
        }
        if (attempt === 4) this.page = page; // so the page capture shows the wrong results
      } finally {
        if (this.page !== page) await context.close().catch(() => {});
      }
    }
    throw new Error(`JobServe didn't apply the keyword "${keyword}"`);
  }

  /** The job a link, short code (hWHnI) or JobServe id points to. Advert reference numbers won't do: many just say "JS". */
  async resolve(input: string): Promise<string> {
    const given = input.trim(), id = given.toUpperCase().match(/(?<![0-9A-F])[0-9A-F]{18}(?![0-9A-F])/)?.[0];
    if (id) return id;
    const code = given.match(/^(?:https?:\/\/(?:www\.)?jobserve\.com)?\/?(h[A-Za-z0-9]{3,7})\/?(?:[?#].*)?$/)?.[1];
    if (!code) throw new Error("That isn't a JobServe job link. Open the job on JobServe and copy its web address");
    await this.goto(`/${code}`);
    const found = String(await this.page.evaluate("(document.getElementById('jidval') || {}).value || ''"));
    if (!/^[0-9A-F]{18}$/.test(found)) throw new Error("That JobServe link doesn't lead to a job. It may have expired");
    return found;
  }

  async detail(id: string): Promise<JobDetail> {
    await this.pace();
    const [status, body] = (await this.page.evaluate(
      `(async () => { const r = await fetch('/WebServices/JobSearch.asmx/RetrieveSingleJobDetail', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ id: ${JSON.stringify(id)} }) }); return [r.status, await r.text()]; })()`,
    )) as [number, string];
    if (status === 403 || status === 429) throw new BlockedError(`JobServe refused the job details (HTTP ${status})`);
    if (status !== 200) throw new Error(`Job details: HTTP ${status}`);
    const html = (JSON.parse(body) as { d?: { JobDetailHtml?: string } }).d?.JobDetailHtml;
    if (!html) throw new Error("Job details were empty");
    return parseDetail(id, html);
  }

  /** Open a job's form and list the questions a person would see. Only labelled question blocks count, never hidden inputs. */
  async openForm(id: string): Promise<FormField[]> {
    await this.pace();
    await this.goto(`/gb/en/ApplicationForm.aspx?id=${encodeURIComponent(id)}`);
    if (!(await this.page.locator("#appForm").count())) throw new Error("The application form didn't load");
    return (await this.page.evaluate(READ_FORM)) as FormField[];
  }

  /** Fill in the open form and attach the CV. Doesn't submit. Returns any field that didn't take its value. */
  async fill(plan: FormPlan, cv: { filename: string; docx: Buffer }): Promise<string[]> {
    const wrong: string[] = [];
    for (const { field, value } of plan.fills) {
      const el = this.page.locator(`[name="${field.name}"]`).first();
      if (field.type === "select") await el.selectOption({ label: value });
      else await el.fill(value);
      const got = field.type === "select" ? await el.evaluate((e: any) => e.options[e.selectedIndex].text) : await el.inputValue();
      if (String(got).trim().replace(/\r\n/g, "\n") !== value.trim().replace(/\r\n/g, "\n")) wrong.push(field.label);
    }
    await this.page.locator("#filCV").setInputFiles({
      name: cv.filename, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: cv.docx,
    });
    if (!(await this.page.locator("#filCV").evaluate((e: any) => e.files.length))) wrong.push("CV");
    return wrong;
  }

  /** Compare the form as a person sees it with what we understood, to catch anything JobServe has added or changed. */
  async check(): Promise<FormCheck> {
    return (await this.page.evaluate(CHECK_FORM)) as FormCheck;
  }

  /** The page as it is now, for the log. Never throws: it's called while handling other errors. */
  async snapshot(withImage: boolean): Promise<{ url: string; title: string; text: string; screenshot: Buffer | null }> {
    if (!this.page) return { url: "", title: "", text: "", screenshot: null };
    return {
      url: this.page.url(),
      title: await this.page.title().catch(() => ""),
      text: (await this.page.innerText("body").catch(() => "")).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 4000),
      screenshot: withImage ? await this.page.screenshot({ type: "jpeg", quality: 45, timeout: 10_000 }).catch(() => null) : null,
    };
  }

  /** Press Apply once and read what JobServe says. Never retried: a second press could apply twice. */
  async submit(): Promise<SubmitResult> {
    const before = this.page.url();
    // The form has two Apply buttons that send the same fields, but JobServe is told which was pressed. The lower one comes
    // after the optional answers (name, phone, notice), so use it; the upper one only if a form has no other.
    const lower = this.page.locator("#btn2");
    const apply = (await lower.count()) && (await lower.isVisible()) ? lower : this.page.locator("#btn1");
    this.lastDialog = "";
    await Promise.all([this.page.waitForLoadState("load").catch(() => {}), apply.click()]);
    await this.page.waitForFunction(`location.href !== ${JSON.stringify(before)} || !document.getElementById('btn1')`, undefined, { timeout: 30_000 }).catch(() => {});
    await this.page.waitForLoadState("load").catch(() => {});
    if (await this.page.locator(CAPTCHA).count()) throw new BlockedError("JobServe showed a CAPTCHA after Apply");
    const text = (await this.page.innerText("body").catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 1500);
    if (SECOND_FORM.test(text)) {
      const hrefs = (await this.page.evaluate("[...document.querySelectorAll('a')].filter((a) => /^\\s*(clicking )?here\\s*$/i.test(a.innerText)).map((a) => a.href)").catch(() => [])) as string[];
      return { outcome: "to_finish", text, link: hrefs.find((h) => /^https?:/i.test(h)) ?? this.page.url() };
    }
    if (CONFIRMED.test(text)) return { outcome: "submitted", text };
    const error = (await this.page.locator("#customerror:visible, .error:visible, #val:visible").allInnerTexts().catch(() => [])).join(" ").trim() || this.lastDialog;
    // The form came back, so nothing was sent: say what it complained about and what's still blank.
    if (await this.page.locator("#appForm #btn1").count()) {
      const { blank } = await this.check().catch(() => ({ blank: [] as string[] }));
      return { outcome: "rejected", text: (error || "JobServe gave the form back without saying why").slice(0, 1500), blank };
    }
    return { outcome: "unconfirmed", text: error || text };
  }
}

// Runs in the page. A question block is .questionblock/.questionblock2 with a visible .questionText label.
const READ_FORM = `(() => {
  const shown = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && r.right > 0 && r.bottom + scrollY > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (q) => (q ? q.innerText : '').replace(/\\s+/g, ' ').trim();
  const out = [];
  for (const block of document.querySelectorAll('#appQs .questionblock, #appQs .questionblock2, #cpApp2 .questionblock, #cpApp2 .questionblock2')) {
    const l = label(block.querySelector('.questionText'));
    const inputs = [...block.querySelectorAll('.questionInput input, .questionInput select, .questionInput textarea')].filter((e) => e.type !== 'hidden' && shown(e));
    for (const e of inputs) {
      const code = (e.id.match(/^(Q\\d+)/) || e.name.match(/(Q\\d+)_/) || [])[1];
      if (!code || out.some((f) => f.name === e.name)) continue;
      const type = e.tagName === 'SELECT' ? 'select' : e.tagName === 'TEXTAREA' ? 'textarea' : ['checkbox', 'radio', 'file'].includes(e.type) ? e.type : 'text';
      out.push({ code, name: e.name, type, label: l.replace(/\\s*\\*$/, ''), required: /\\*$/.test(l),
        options: e.tagName === 'SELECT' ? [...e.options].map((o) => o.text.trim()).filter(Boolean) : null, maxLength: e.maxLength > 0 ? e.maxLength : null });
    }
  }
  const cv = document.getElementById('filCV');
  if (cv) out.push({ code: 'CV', name: cv.name, type: 'file', label: 'CV', required: true, options: null, maxLength: null });
  const cov = document.getElementById('txtCov');
  if (cov && shown(cov)) out.push({ code: 'COVER_TEXT', name: cov.name, type: 'textarea', label: 'Covering letter', required: /\\*/.test(label(document.getElementById('qcover'))), options: null, maxLength: cov.maxLength > 0 ? cov.maxLength : null });
  return out;
})()`;

// Every visible field in the form, whether or not it follows the usual layout.
const CHECK_FORM = `(() => {
  const shown = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && r.right > 0 && r.bottom + scrollY > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const expected = /^(filCV|filCover|txtCov)$/;
  const blank = [], unrecognised = [];
  for (const e of document.querySelectorAll('#appForm input, #appForm select, #appForm textarea')) {
    if (['hidden', 'submit', 'button', 'image'].includes(e.type) || !shown(e) || e.closest('.emailacknowledge')) continue;
    const block = e.closest('.questionblock, .questionblock2, .cvPanel, .coverPanel') || e.parentElement;
    const q = block.querySelector('.questionText, .cvQuestion, .coverQuestion, label');
    const label = ((q ? q.innerText : block.innerText) || e.name || e.id).replace(/\\s+/g, ' ').trim().slice(0, 120);
    const usual = expected.test(e.id) || (/^Q\\d+/.test(e.id) && e.closest('.questionInput'));
    if (!usual) unrecognised.push(label.replace(/\\s*\\*$/, ''));
    const empty = e.type === 'file' ? !e.files.length : e.type === 'checkbox' || e.type === 'radio' ? !document.querySelector('[name="' + e.name + '"]:checked') : !e.value.trim();
    if (empty && (e.required || (/\\*$/.test(label) && e.id !== 'filCover'))) blank.push(label.replace(/\\s*\\*$/, ''));
  }
  return { blank: [...new Set(blank)], unrecognised: [...new Set(unrecognised)] };
})()`;
