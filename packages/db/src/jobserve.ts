// JobServe applications: runs, jobs, questions, CVs and the service's own event log.
import { DEFAULT_JOBSERVE_SETTINGS, JOBSERVE_SETTING_KEY, PROBLEM_STATUSES, type JobserveJob, type JobserveJobStatus, type JobserveQuestion, type JobserveRun, type JobserveSettings, type JobserveSkill } from "@cas/shared";
import { db } from "./client";
import { getSetting } from "./settings";

export async function getJobserveSettings(): Promise<JobserveSettings> {
  const saved = await getSetting<Partial<JobserveSettings>>(JOBSERVE_SETTING_KEY);
  return { ...DEFAULT_JOBSERVE_SETTINGS, ...saved, profile: { ...DEFAULT_JOBSERVE_SETTINGS.profile, ...saved?.profile } };
}

// ------------------------------------------------------------------ runs
/** Queue a run. A slot can only be queued once, so two API instances can't both start the 5pm run. */
export async function queueRun(mode: "test" | "live", slot: string | null, onlyJob: string | null = null): Promise<string | null> {
  const rows = await db()<{ id: string }[]>`insert into jobserve_runs (mode, slot, only_job) values (${mode}, ${slot}, ${onlyJob}) on conflict (slot) do nothing returning id`;
  return rows[0]?.id ?? null;
}

export async function claimRun(): Promise<{ id: string; mode: "test" | "live"; only_job: string | null } | null> {
  const rows = await db()<{ id: string; mode: "test" | "live"; only_job: string | null }[]>`
    update jobserve_runs set status = 'running', started_at = now()
    where id = (select id from jobserve_runs where status = 'queued' order by created_at limit 1 for update skip locked)
    returning id, mode, only_job`;
  return rows[0] ?? null;
}

export async function finishRun(id: string, status: "done" | "blocked" | "failed", counts: Record<string, number>, error: string | null = null) {
  await db()`update jobserve_runs set status = ${status}, counts = ${db().json(counts)}, error = ${error}, finished_at = now() where id = ${id} and status in ('queued', 'running')`;
}

export async function activeRun(): Promise<boolean> {
  return (await db()`select 1 from jobserve_runs where status in ('queued', 'running') limit 1`).length > 0;
}

/** Runs that never started or were cut off, so they stop blocking new ones. */
export async function failStaleRuns(): Promise<number> {
  const r = await db()`
    update jobserve_runs set status = 'failed', finished_at = now(),
      error = case when status = 'queued' then 'The service never started' else 'The service stopped before finishing' end
    where (status = 'queued' and created_at < now() - interval '20 minutes') or (status = 'running' and started_at < now() - interval '130 minutes')`;
  return r.count;
}

export async function listRuns(limit = 20): Promise<JobserveRun[]> {
  return db()<JobserveRun[]>`select id, slot, mode, only_job, status, counts, error, created_at, started_at, finished_at from jobserve_runs order by created_at desc limit ${limit}`;
}

/** Claim one finished run whose summary email hasn't gone out. */
export async function claimRunToEmail(): Promise<JobserveRun | null> {
  const rows = await db()<JobserveRun[]>`
    update jobserve_runs set emailed_at = now()
    where id = (select id from jobserve_runs where finished_at is not null and emailed_at is null order by finished_at limit 1 for update skip locked)
    returning id, slot, mode, only_job, status, counts, error, created_at, started_at, finished_at`;
  return rows[0] ?? null;
}

// ------------------------------------------------------------------ events
export async function logEvent(e: { runId?: string | null; jobId?: string | null; level?: "info" | "warn" | "error"; event: string; message: string; data?: unknown }) {
  await db()`insert into jobserve_events (run_id, jobserve_id, level, event, message, data)
    values (${e.runId ?? null}, ${e.jobId ?? null}, ${e.level ?? "info"}, ${e.event}, ${e.message.slice(0, 2000)}, ${e.data === undefined ? null : db().json(e.data as never)})`;
}

export async function listEvents(f: { minutes: number; limit: number; level?: string; runId?: string; jobId?: string }) {
  const sql = db();
  const levels = f.level === "error" ? ["error"] : f.level === "warn" ? ["warn", "error"] : ["info", "warn", "error"];
  return sql`select at, level, event, message, data, run_id, jobserve_id from jobserve_events
    where at > now() - make_interval(mins => ${f.minutes}) and level = any(${levels})
      ${f.runId ? sql`and run_id = ${f.runId}` : sql``} ${f.jobId ? sql`and jobserve_id = ${f.jobId}` : sql``}
    order by id desc limit ${f.limit}`;
}

export interface PageSnapshot { url: string; title: string; text: string; screenshot: Buffer | null }

export async function saveSnapshot(s: { runId: string; jobId?: string | null; event: string } & PageSnapshot) {
  await db()`insert into jobserve_snapshots (run_id, jobserve_id, event, url, title, text, screenshot)
    values (${s.runId}, ${s.jobId ?? null}, ${s.event}, ${s.url}, ${s.title}, ${s.text}, ${s.screenshot})`;
}

/** Screenshots are only for debugging recent runs; the page text and the log are kept for good. */
export async function clearOldScreenshots() {
  await db()`update jobserve_snapshots set screenshot = null where screenshot is not null and at < now() - interval '30 days'`;
}

export async function listSnapshots(f: { limit: number; runId?: string; jobId?: string }) {
  const sql = db();
  return sql`select id, at, event, url, title, text, screenshot is not null as has_screenshot, run_id, jobserve_id from jobserve_snapshots
    where true ${f.runId ? sql`and run_id = ${f.runId}` : sql``} ${f.jobId ? sql`and jobserve_id = ${f.jobId}` : sql``} order by id desc limit ${f.limit}`;
}

export async function screenshot(id: number): Promise<Buffer | null> {
  return (await db()<{ screenshot: Buffer | null }[]>`select screenshot from jobserve_snapshots where id = ${id}`)[0]?.screenshot ?? null;
}

/** Everything known about one job: its record (answers and CV edits included), its whole log across runs, and page captures. */
export async function jobHistory(id: string) {
  const sql = db();
  const [job] = await sql`select j.jobserve_id, j.title, j.agency, j.location_salary, j.job_type, j.posted, j.keywords, j.apply_mode, j.status, j.reason, j.fit, c.name as cv_name,
      j.cv_changes, j.skills, j.cover_letter, j.form, j.answers, j.result_text, j.attempts, j.run_id, j.applied_at, j.created_at, j.updated_at
    from jobserve_jobs j left join jobserve_cvs c on c.id = j.cv_id where j.jobserve_id = ${id}`;
  if (!job) return null;
  return {
    job,
    events: await sql`select at, level, event, message, data, run_id from jobserve_events where jobserve_id = ${id} order by id`,
    snapshots: await listSnapshots({ limit: 50, jobId: id }),
  };
}

// ------------------------------------------------------------------ jobs
/** Jobs already dealt with: applied for, being applied for, skipped, or failed three times. */
export async function settledJobs(ids: string[], mode: "test" | "live", pickedByHand = false): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db()<{ jobserve_id: string }[]>`
    select jobserve_id from jobserve_jobs where jobserve_id = any(${ids})
      and (status in ('submitting', 'submitted', 'to_finish', 'unconfirmed') or not ${pickedByHand} and ((status = 'skipped' and apply_mode = 'external')
        or (status in ('error', 'rejected') and attempts >= 3) or (${mode} = 'test' and status = 'test_ready')))`;
  return new Set(rows.map((r) => r.jobserve_id));
}

/** The same job reposted under a new id: same title and company, applied for in the last 30 days. Returns the earlier id. */
export async function appliedToSameJob(id: string, title: string, agency: string | null): Promise<string | null> {
  const rows = await db()<{ jobserve_id: string }[]>`
    select jobserve_id from jobserve_jobs where jobserve_id <> ${id} and lower(title) = lower(${title}) and lower(coalesce(agency, '')) = lower(${agency ?? ""})
      and status in ('submitting', 'submitted', 'to_finish', 'unconfirmed') and applied_at > now() - interval '30 days' limit 1`;
  return rows[0]?.jobserve_id ?? null;
}

export async function saveJob(j: { id: string; runId: string; title: string; agency: string | null; locationSalary: string | null; jobType: string | null; posted: string | null; description: string; applyMode: string; keywords: string[] }) {
  await db()`
    insert into jobserve_jobs (jobserve_id, run_id, title, agency, location_salary, job_type, posted, description, apply_mode, keywords)
    values (${j.id}, ${j.runId}, ${j.title}, ${j.agency}, ${j.locationSalary}, ${j.jobType}, ${j.posted}, ${j.description}, ${j.applyMode}, ${j.keywords})
    on conflict (jobserve_id) do update set run_id = excluded.run_id, title = excluded.title, agency = excluded.agency, location_salary = excluded.location_salary,
      job_type = excluded.job_type, posted = excluded.posted, description = excluded.description, apply_mode = excluded.apply_mode, keywords = excluded.keywords, updated_at = now()`;
}

export async function setJob(id: string, status: JobserveJobStatus, f: { reason?: string | null; resultText?: string; addAttempt?: boolean; fit?: number } = {}) {
  await db()`update jobserve_jobs set status = ${status}, reason = ${f.reason ?? null}, result_text = coalesce(${f.resultText ?? null}, result_text), fit = coalesce(${f.fit ?? null}, fit),
    attempts = attempts + ${f.addAttempt ? 1 : 0}, applied_at = case when ${status} = 'submitting' then now() else applied_at end, updated_at = now() where jobserve_id = ${id}`;
}

export async function saveApplication(id: string, a: { cvId: string; fit: number; docx: Buffer; changes: unknown; skills: unknown; form: unknown; answers: unknown }) {
  const sql = db();
  await sql`update jobserve_jobs set cv_id = ${a.cvId}, fit = ${a.fit}, cv_docx = ${a.docx}, cv_changes = ${sql.json(a.changes as never)}, skills = ${sql.json(a.skills as never)}, cover_letter = null,
    form = ${sql.json(a.form as never)}, answers = ${sql.json(a.answers as never)}, updated_at = now() where jobserve_id = ${id}`;
}

export async function listJobs(f: { limit: number; runId?: string; status?: string }): Promise<JobserveJob[]> {
  const sql = db();
  return sql<JobserveJob[]>`
    select j.jobserve_id, j.title, j.agency, j.location_salary, j.job_type, j.posted, j.keywords, j.apply_mode, j.status, j.reason, j.fit, j.skills, c.name as cv_name,
      j.cv_docx is not null as has_cv, j.cover_letter, j.result_text, j.applied_at, j.updated_at
    from jobserve_jobs j left join jobserve_cvs c on c.id = j.cv_id
    where true ${f.runId ? sql`and j.run_id = ${f.runId}` : sql``} ${f.status === "problems" ? sql`and j.status = any(${PROBLEM_STATUSES})` : f.status ? sql`and j.status = ${f.status}` : sql``}
    order by j.updated_at desc limit ${f.limit}`;
}

export async function jobCv(id: string): Promise<{ title: string; docx: Buffer } | null> {
  const rows = await db()<{ title: string; docx: Buffer }[]>`select title, cv_docx as docx from jobserve_jobs where jobserve_id = ${id} and cv_docx is not null`;
  return rows[0] ?? null;
}

// ------------------------------------------------------------------ questions
export interface FormChange { code: string; label: string; what: "new question" | "options changed" }

/** Remember what a form asked. Returns what's different from every form before it, so a change on JobServe is noticed. */
export async function recordQuestions(jobId: string, qs: { code: string; label: string; type: string; options: string[] | null; required: boolean; known: boolean }[]): Promise<FormChange[]> {
  const sql = db();
  const changes: FormChange[] = [];
  for (const q of qs) {
    const [before] = await sql<{ options: string[] | null }[]>`select options from jobserve_questions where code = ${q.code} and label = ${q.label}`;
    if (!before && !q.known) changes.push({ code: q.code, label: q.label, what: "new question" });
    if (before && JSON.stringify(before.options ?? null) !== JSON.stringify(q.options)) changes.push({ code: q.code, label: q.label, what: "options changed" });
    await sql`insert into jobserve_questions (code, label, type, options, required, known, example_job)
      values (${q.code}, ${q.label}, ${q.type}, ${q.options ? sql.json(q.options) : null}, ${q.required}, ${q.known}, ${jobId})
      on conflict (code, label) do update set type = excluded.type, options = excluded.options, required = jobserve_questions.required or excluded.required,
        known = excluded.known, times_seen = jobserve_questions.times_seen + 1, example_job = excluded.example_job, last_seen = now()`;
  }
  return changes;
}

export async function listQuestions(): Promise<JobserveQuestion[]> {
  return db()<JobserveQuestion[]>`select code, label, type, options, required, known, answer, times_seen from jobserve_questions order by known, required desc, times_seen desc, code`;
}

export async function customAnswers(): Promise<Record<string, string>> {
  const rows = await db()<{ code: string; label: string; answer: string }[]>`select code, label, answer from jobserve_questions where answer is not null and answer <> ''`;
  return Object.fromEntries(rows.map((r) => [`${r.code}|${r.label}`, r.answer]));
}

export async function answerQuestion(code: string, label: string, answer: string | null): Promise<boolean> {
  return (await db()`update jobserve_questions set answer = ${answer} where code = ${code} and label = ${label}`).count > 0;
}

// ------------------------------------------------------------------ skills
export async function recordMissingSkills(jobId: string, skills: string[]) {
  for (const skill of new Set(skills.map((x) => x.trim().slice(0, 80)).filter(Boolean))) {
    await db()`insert into jobserve_skills (key, skill, example_job) values (${skill.toLowerCase()}, ${skill}, ${jobId})
      on conflict (key) do update set times_asked = jobserve_skills.times_asked + 1, last_seen = now()`;
  }
}
export async function listSkills(): Promise<JobserveSkill[]> {
  return db()<JobserveSkill[]>`select key, skill, times_asked, has, where_used from jobserve_skills order by has is not null, times_asked desc, skill limit 300`;
}
export async function confirmedSkills(): Promise<{ skill: string; where_used: string }[]> {
  return db()`select skill, where_used from jobserve_skills where has and where_used <> '' order by skill`;
}
export async function answerSkill(key: string, has: boolean | null, whereUsed: string | null): Promise<boolean> {
  return (await db()`update jobserve_skills set has = ${has}, where_used = ${whereUsed} where key = ${key}`).count > 0;
}

// ------------------------------------------------------------------ CVs
/** Make the stored copies match the CV bucket. The originals are never written to. */
export async function syncCvs(cvs: { sourceId: string; name: string; modified: string; docx: Buffer; text: string }[]) {
  await db()`update jobserve_cvs set active = false where source_id is not null and not (source_id = any(${cvs.map((c) => c.sourceId)}))`;
  for (const c of cvs) {
    await db()`insert into jobserve_cvs (source_id, name, modified, docx, text) values (${c.sourceId}, ${c.name}, ${c.modified}, ${c.docx}, ${c.text})
      on conflict (source_id) do update set name = excluded.name, modified = excluded.modified, docx = excluded.docx, text = excluded.text, active = true`;
  }
}
export async function listCvs(): Promise<{ id: string; name: string; from_bucket: boolean; modified: string | null }[]> {
  return db()`select id, name, source_id is not null as from_bucket, modified from jobserve_cvs where active order by name`;
}
export async function loadCvs(): Promise<{ id: string; name: string; docx: Buffer; text: string }[]> {
  return db()`select id, name, docx, text from jobserve_cvs where active order by name`;
}
export async function addCv(name: string, docx: Buffer, text: string): Promise<string> {
  const rows = await db()<{ id: string }[]>`insert into jobserve_cvs (name, docx, text) values (${name}, ${docx}, ${text}) returning id`;
  return rows[0]!.id;
}
export async function deleteCv(id: string): Promise<boolean> {
  return (await db()`delete from jobserve_cvs where id = ${id} and source_id is null`).count > 0;
}
