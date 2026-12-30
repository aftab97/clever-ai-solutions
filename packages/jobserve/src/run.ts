// One run: search → details → does it suit his CVs? → read form → tailor CV → fill in → (live mode only) Apply.
// Each job's outcome is saved as it happens, so a crash loses nothing and no job is ever applied for twice.
import { jobserve as store } from "@cas/db";
import { missingProfile, type JobserveSettings } from "@cas/shared";
import { BlockedError, type JobDetail, type JobserveClient } from "./client";
import { outOfDate, readCv, tailorCv, type BaseCv, type ConfirmedSkill, type Tailored } from "./cv";
import type { StoredCv, saveTailoredCv } from "./bucket";
import { isKnown, planForm } from "./form";
import { alwaysApply, screenJob, searchTerms, type Screening } from "./screen";

export interface RunDeps {
  client: Pick<JobserveClient, "open" | "close" | "resolve" | "search" | "detail" | "openForm" | "fill" | "submit" | "snapshot" | "check">;
  /** Reads the base CVs from the CV bucket. Left out in tests: the copies in the database are used. */
  loadCvs?: (prefix: string) => Promise<StoredCv[]>;
  /** Keeps the CV used for a job in the CV bucket, so Aftab can check it. */
  saveCv?: (cv: Parameters<typeof saveTailoredCv>[0]) => Promise<string>;
  tailor?: (job: JobDetail, cvs: BaseCv[], name: string, confirmed: ConfirmedSkill[], focus: string[]) => Promise<Tailored>;
  screen?: (job: JobDetail, cvs: BaseCv[], clearance: string, confirmed: ConfirmedSkill[], focus: string[]) => Promise<Screening>;
}

/** Stop if this many applications in a row end without a clear confirmation: something about the site has changed. */
const MAX_UNCLEAR = 3;
const MAX_CV_FAILURES = 3;

export async function runJobserve(run: { id: string; mode: "test" | "live"; only_job?: string | null }, settings: JobserveSettings, deps: RunDeps) {
  const { client } = deps;
  const tailor = deps.tailor ?? tailorCv, screen = deps.screen ?? screenJob;
  const counts: Record<string, number> = { found: 0, onsite: 0, external: 0, already_done: 0, test_ready: 0, submitted: 0, to_finish: 0, unconfirmed: 0, rejected: 0, needs_answer: 0, form_changes: 0, skipped: 0, poor_fit: 0, errors: 0 };
  const add = (k: string) => { counts[k] = (counts[k] ?? 0) + 1; };
  const log = (event: string, message: string, extra: { level?: "info" | "warn" | "error"; jobId?: string; data?: unknown } = {}) => {
    console.log(JSON.stringify({ severity: extra.level === "error" ? "ERROR" : extra.level === "warn" ? "WARNING" : "INFO", message: `jobserve: ${message}`, event: `jobserve_${event}`, runId: run.id, jobId: extra.jobId }));
    return store.logEvent({ runId: run.id, event, message, ...extra });
  };

  /** Keep what the page showed, so a problem can be understood later. */
  const capture = async (event: string, jobId?: string, image = true) => {
    try { await store.saveSnapshot({ runId: run.id, jobId, event, ...(await client.snapshot(image)) }); } catch (e) { console.error("jobserve: couldn't save a page capture", e); }
  };
  /** Never throws: by now the application may have gone, and the database has a copy of the CV anyway. */
  const keepCv = async (folder: "applied" | "tested", job: JobDetail, docx: Buffer) => {
    if (!deps.saveCv) return;
    try {
      const path = await deps.saveCv({ folder, jobId: job.id, title: job.title, agency: job.agency, docx });
      await log("cv_saved", `${job.title}: CV saved as ${path}`, { jobId: job.id, data: { path } });
    } catch (e) {
      await log("cv_not_saved", `${job.title}: the CV couldn't be saved to the bucket: ${e instanceof Error ? e.message : e}`, { level: "warn", jobId: job.id });
    }
  };
  const since = (t: number) => Date.now() - t;

  try {
    await store.clearOldScreenshots();
    const gaps = missingProfile(settings.profile);
    if (gaps.length) throw new Error(`Set up isn't finished. Missing: ${gaps.join(", ")}`);
    if (deps.loadCvs) {
      const files = await deps.loadCvs(settings.cv_prefix);
      await store.syncCvs(await Promise.all(files.map(async (c) => ({ ...c, text: (await readCv(c.docx)).text }))));
      await log("cvs", `CV bucket: ${files.length} CVs starting "${settings.cv_prefix}"`, { level: files.length ? "info" : "warn", data: { cvs: files.map((c) => ({ name: c.name, modified: c.modified })) } });
    }
    const cvs: BaseCv[] = [];
    for (const cv of await store.loadCvs()) {
      const why = outOfDate(cv.text, settings.recent_employers);
      if (why) await log("cv_ignored", `"${cv.name}" isn't used: ${why}`, { level: "warn" });
      else cvs.push(cv);
    }
    if (!cvs.length) throw new Error(`No up-to-date CVs to work from. Upload your "${settings.cv_prefix}…" Word files to the CV bucket`);
    const confirmed = await store.confirmedSkills();
    const custom = await store.customAnswers();
    const name = `${settings.profile.first_name} ${settings.profile.last_name}`.trim();
    const filename = `${name.replace(/[^\p{L}\p{N} .-]/gu, "")} CV.docx`;

    await log("run_start", `Started in ${run.mode} mode`, { data: { keywords: settings.keywords, apply_to: settings.apply_to, contracts_only: settings.contracts_only, cvs: cvs.map((c) => c.name) } });
    await client.open();

    const jobs = new Map<string, string[]>();
    let failedSearches = 0;
    const terms = settings.apply_to === "good_fit" ? searchTerms(settings.keywords, settings.always_apply) : settings.keywords;
    if (run.only_job) {
      const id = await client.resolve(run.only_job);
      jobs.set(id, []);
      await log("single_job", `Just one job: ${run.only_job}`, { jobId: id });
    } else for (const keyword of terms) {
      const t0 = Date.now();
      let r;
      try { r = await client.search(keyword, settings.contracts_only); } catch (err) {
        // One keyword that won't search shouldn't lose the others. A refusal still stops the run.
        if (err instanceof BlockedError || ++failedSearches === terms.length) throw err;
        await log("search_failed", `${keyword}: ${(err as Error).message.split("\n")[0]}`, { level: "warn", data: { keyword, ms: since(t0) } });
        continue;
      }
      for (const id of r.ids) jobs.set(id, [...(jobs.get(id) ?? []), keyword]);
      const short = r.total > r.ids.length;
      await log("search", `${keyword}: ${r.total} ${settings.contracts_only ? "contracts" : "jobs"} in the last day${short ? `, only ${r.ids.length} listed` : ""}`, { level: short ? "warn" : "info", data: { keyword, total: r.total, listed: r.ids.length, ms: since(t0) } });
    }
    counts.found = jobs.size;
    // A job picked by hand can be tested again, but one already applied for is never sent twice.
    const settled = await store.settledJobs([...jobs.keys()], run.mode, Boolean(run.only_job));
    if (run.only_job && settled.size) await log("already_done", "Already applied for that job, so nothing was sent", { level: "warn", jobId: [...settled][0] });
    counts.already_done = settled.size;

    let unclear = 0, cvFailures = 0, handled = 0;
    for (const [id, keywords] of jobs) {
      if (settled.has(id)) continue;
      if (settings.max_per_run && !run.only_job && handled >= settings.max_per_run) { add("left_for_next_run"); continue; }
      let pressed = false;
      let step = "details"; // named in the log if this job fails
      const t0 = Date.now();
      try {
        const job = await client.detail(id);
        await store.saveJob({ ...job, runId: run.id, keywords });
        if (job.applyMode !== "onsite") {
          add("external");
          await store.setJob(id, "skipped", { reason: job.applyMode === "external" ? "Applies on another site" : "No Apply button found" });
          await log("skipped", `${job.title}: ${job.applyMode === "external" ? "applies on another site" : "no Apply button found"}`, { jobId: id });
          continue;
        }
        // JobServe's servers sometimes lose a search's filters, so each advert's own type is checked too.
        if (settings.contracts_only && !run.only_job && job.jobType && !/^contract$/i.test(job.jobType)) {
          add("not_contract");
          await store.setJob(id, "skipped", { reason: `Not a contract (${job.jobType})` });
          await log("skipped", `${job.title}: not a contract (${job.jobType})`, { jobId: id });
          continue;
        }
        add("onsite");
        const earlier = await store.appliedToSameJob(id, job.title, job.agency);
        if (earlier) {
          add("already_done");
          await store.setJob(id, "skipped", { reason: `Already applied for this job (${earlier})` });
          await log("skipped", `${job.title}: reposted, already applied for as ${earlier}`, { jobId: id });
          continue;
        }

        // Judged before the form is opened or a CV written. A job he picked by link is his own choice, so it isn't judged.
        let fit: Screening | null = null;
        const named = settings.apply_to === "good_fit" && !run.only_job ? alwaysApply(job.title, settings.always_apply) : null;
        if (named) {
          add("title_match");
          await log("title_match", `${job.title}: the title says ${named}, so it's always applied for`, { jobId: id, data: { keyword: named } });
        } else if (settings.apply_to === "good_fit" && !run.only_job) {
          step = "cv"; // the same AI service, so its failures count together
          fit = await screen(job, cvs, settings.profile.clearance, confirmed, settings.confirmed_focus);
          cvFailures = 0;
          const pass = fit.fit >= settings.min_fit;
          await log("screened", `${job.title}: fit ${fit.fit}, ${pass ? "suits his CVs" : `below ${settings.min_fit}, skipped`}. ${fit.reason}`, { jobId: id, data: { ...fit, min_fit: settings.min_fit } });
          if (!pass) {
            add("poor_fit");
            await store.setJob(id, "skipped", { reason: `Fit ${fit.fit}: ${fit.reason}`, fit: fit.fit });
            continue;
          }
        }
        handled++;

        step = "form";
        const fields = await client.openForm(id);
        await log("form", `${job.title}: form has ${fields.length} fields, ${fields.filter((f) => f.required).length} required`, { jobId: id, data: { fields: fields.map((f) => ({ code: f.code, label: f.label, type: f.type, required: f.required, known: isKnown(f) })) } });
        const changed = await store.recordQuestions(id, fields.filter((f) => /^Q\d/.test(f.code)).map((f) => ({ ...f, known: isKnown(f) })));
        if (changed.length) {
          counts.form_changes! += changed.length;
          await log("form_changed", `${job.title}: ${changed.map((c) => `${c.what}: "${c.label}"`).join("; ")}`, { level: "warn", jobId: id, data: { changes: changed } });
        }
        const { missing: unanswered } = planForm(fields, settings.profile, custom);
        if (unanswered.length) {
          add("needs_answer");
          const q = unanswered.map((f) => f.label).join("; ");
          await store.setJob(id, "needs_answer", { reason: `Needs your answer: ${q}` });
          await log("needs_answer", `${job.title}: needs an answer to "${q}"`, { level: "warn", jobId: id, data: { codes: unanswered.map((f) => f.code) } });
          continue;
        }

        step = "cv";
        const t = await tailor(job, cvs, name, confirmed, settings.confirmed_focus);
        cvFailures = 0;
        await store.recordMissingSkills(id, t.skills.missing);
        const plan = planForm(fields, settings.profile, custom);
        await store.saveApplication(id, { cvId: t.cvId, fit: fit?.fit ?? t.fit, docx: t.docx, changes: t.changes, skills: t.skills, form: fields, answers: Object.fromEntries(plan.fills.filter((f) => f.field.code !== "COVER_TEXT").map((f) => [f.field.code, f.value])) });
        await log("cv", `${job.title}: CV tailored, ${t.changes.length} paragraphs changed, ${t.rejected.length} rejected`, { jobId: id, data: { fit: fit?.fit ?? t.fit, fit_reason: fit?.reason ?? t.fitReason, base_cv: cvs.find((c) => c.id === t.cvId)?.name, headline: t.headline, skills: t.skills, rejected: t.rejected.map((r) => r.reason) } });

        step = "fill";
        const wrong = await client.fill(plan, { filename, docx: t.docx });
        if (wrong.length) throw new Error(`These fields didn't fill in properly: ${wrong.join(", ")}`);
        const check = await client.check();
        if (check.unrecognised.length) {
          add("form_changes");
          await log("form_changed", `${job.title}: the form has fields this service doesn't know: ${check.unrecognised.join("; ")}`, { level: "warn", jobId: id, data: check });
          await capture("form_changed", id);
        }
        if (check.blank.length) {
          add("needs_answer");
          await store.setJob(id, "needs_answer", { reason: `Required but still blank: ${check.blank.join("; ")}` });
          await log("needs_answer", `${job.title}: not sent, required fields still blank: ${check.blank.join("; ")}`, { level: "warn", jobId: id, data: check });
          continue;
        }
        if (run.mode === "test") {
          add("test_ready");
          await store.setJob(id, "test_ready", { reason: "Filled in, not submitted (test mode)" });
          await log("test_ready", `${job.title}: form filled in, not submitted (test mode)`, { jobId: id, data: { filled: plan.fills.map((f) => f.field.code), left_blank: plan.unknownOptional.map((f) => f.label), ms: since(t0) } });
          await keepCv("tested", job, t.docx);
          continue;
        }

        await store.setJob(id, "submitting", { addAttempt: true }); // saved first: whatever happens next, this job isn't tried again
        pressed = true;
        step = "apply";
        await log("applying", `${job.title}: pressing Apply`, { jobId: id, data: { filled: plan.fills.map((f) => f.field.code), left_blank: plan.unknownOptional.map((f) => f.label) } });
        const r = await client.submit();
        await capture(r.outcome, id, r.outcome !== "submitted");
        if (r.outcome === "submitted") {
          unclear = 0; add("submitted");
          await store.setJob(id, "submitted", { resultText: r.text });
          await log("submitted", `Applied: ${job.title}${job.agency ? ` (${job.agency})` : ""}`, { jobId: id, data: { ms: since(t0) } });
          await keepCv("applied", job, t.docx);
        } else if (r.outcome === "to_finish") {
          unclear = 0; add("to_finish"); // a clear answer, so it doesn't count towards stopping the run
          await store.setJob(id, "to_finish", { reason: `The recruiter has a second form for you to finish: ${r.link}`, resultText: r.text });
          await log("to_finish", `${job.title}: JobServe's part is done, the recruiter's own form is left for Aftab`, { level: "warn", jobId: id, data: { link: r.link, text: r.text } });
          await keepCv("applied", job, t.docx);
        } else if (r.outcome === "rejected") {
          unclear++; add("rejected");
          const why = `JobServe gave the form back: ${r.text.slice(0, 200)}${r.blank?.length ? ` (blank: ${r.blank.join("; ")})` : ""}`;
          await store.setJob(id, "rejected", { reason: why, resultText: r.text }); // not sent, so it's tried again next run
          await log("rejected", `${job.title}: ${why}`, { level: "warn", jobId: id, data: { text: r.text, blank: r.blank, filled: plan.fills.map((f) => f.field.code) } });
          if (unclear >= MAX_UNCLEAR) throw new BlockedError(`JobServe gave ${MAX_UNCLEAR} forms back in a row, so the run stopped: ${r.text.slice(0, 150)}`);
        } else {
          unclear++; add("unconfirmed");
          const why = "JobServe didn't show a clear confirmation";
          await store.setJob(id, "unconfirmed", { reason: why, resultText: r.text });
          await log("unconfirmed", `${job.title}: ${why}`, { level: "warn", jobId: id, data: { text: r.text } });
          await keepCv("applied", job, t.docx); // it may well have been sent
          if (unclear >= MAX_UNCLEAR) throw new BlockedError(`${MAX_UNCLEAR} applications in a row weren't confirmed, so the run stopped`);
        }
      } catch (err) {
        const message = (err as Error).message.split("\n")[0]!;
        if (unclear < MAX_UNCLEAR) await capture(err instanceof BlockedError ? "blocked" : "error", id);
        if (err instanceof BlockedError) {
          if (pressed && unclear < MAX_UNCLEAR) await store.setJob(id, "unconfirmed", { reason: message });
          throw err;
        }
        add("errors");
        if (step === "cv") cvFailures++;
        if (pressed) await store.setJob(id, "unconfirmed", { reason: `Something failed after Apply: ${message}` });
        else await store.setJob(id, "error", { reason: message, addAttempt: true });
        await log("job_error", `Job ${id} failed at step "${step}": ${message}`, { level: "error", jobId: id, data: { step, ms: since(t0), stack: (err as Error).stack?.split("\n").slice(0, 6) } });
        // The AI service already waits and retries when it's busy. Several failures running mean a limit or a billing problem.
        if (cvFailures >= MAX_CV_FAILURES) throw new Error(`CV tailoring failed ${MAX_CV_FAILURES} times in a row, so the run stopped. The rest will be tried next run. Last reason: ${message}`);
      }
    }
    await store.finishRun(run.id, "done", counts);
    await log("run_done", `Finished: ${counts.found} jobs found, ${run.mode === "live" ? `${counts.submitted} applied for` : `${counts.test_ready} forms filled in (test mode)`}`, { data: counts });
  } catch (err) {
    const message = (err as Error).message.split("\n")[0]!;
    const blocked = err instanceof BlockedError;
    if (counts.found === 0) await capture("run_stopped"); // failed before reaching any job
    await store.finishRun(run.id, blocked ? "blocked" : "failed", counts, message);
    await log(blocked ? "run_blocked" : "run_failed", message, { level: "error", data: counts });
  } finally {
    await client.close();
  }
  return counts;
}
