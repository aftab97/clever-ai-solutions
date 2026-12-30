// JobServe: scheduling, settings checks, a whole run with a stand-in browser, and the separate logs endpoint.
// Needs DATABASE_URL, like the other tests.
import assert from "node:assert/strict";

process.env.ADMIN_TOKEN = "a".repeat(40);
process.env.VAPI_WEBHOOK_TOKEN = "b".repeat(40);
process.env.OPS_REDACT = "false";
delete process.env.OPS_PUBLIC;

const { db, closeDb, jobserve: store } = await import("@cas/db");
const { BlockedError, runJobserve } = await import("@cas/jobserve");
const { DEFAULT_JOBSERVE_SETTINGS } = await import("@cas/shared");
const { dueSlot, startRun, tick } = await import("../src/jobserve/scheduler");
const { jobserveRunEmail } = await import("../src/jobserve/email");
const { buildApp } = await import("../src/app");

const on = { enabled: true, run_times: ["09:00", "17:00"] };
assert.equal(dueSlot(on, new Date("2027-01-04T16:59:00Z")), null);
assert.equal(dueSlot(on, new Date("2027-01-04T17:00:00Z")), "2027-01-04 17:00");
assert.equal(dueSlot(on, new Date("2027-07-05T16:00:00Z")), "2027-07-05 17:00", "London time, so BST is an hour earlier in UTC");
assert.equal(dueSlot(on, new Date("2027-01-04T21:00:00Z")), null, "too late for that day");
assert.equal(dueSlot({ ...on, enabled: false }, new Date("2027-01-04T17:00:00Z")), null);
console.log("✓ schedule");

const sql = db();
await sql`truncate jobserve_runs, jobserve_jobs, jobserve_questions, jobserve_events, jobserve_cvs, jobserve_snapshots, jobserve_skills cascade`;
await sql`delete from app_settings where key = 'jobserve'`;
const app = await buildApp();
const headers = { authorization: `Bearer ${"a".repeat(40)}` };
const call = async (method: "GET" | "PUT" | "POST", url: string, payload?: object) => { const r = await app.inject({ method, url, headers, payload }); return { status: r.statusCode, body: r.json() }; };

assert.equal((await app.inject({ method: "GET", url: "/api/admin/jobserve" })).statusCode, 401);
assert.match((await call("PUT", "/api/admin/jobserve/settings", { mode: "live" })).body.error, /Fill these in first/);
assert.match((await call("POST", "/api/admin/jobserve/run")).body.error, /First name/);
assert.equal((await call("PUT", "/api/admin/jobserve/settings", { run_times: ["5pm"] })).status, 400);
assert.equal((await call("POST", "/api/admin/jobserve/cvs", { name: "x.docx", base64: "aGVsbG8=" })).status, 400);
const profile = { ...DEFAULT_JOBSERVE_SETTINGS.profile, first_name: "Sam", last_name: "Example", email: "sam@example.com", work_status: "UK Citizen" };
const history = "Lead Feb 2025 - Present\nCapgemini\nBuilt things\nLead June 2024 - Feb 2025\nFlexera";
await store.addCv("React", Buffer.from("cv"), history);
await store.addCv("Old React", Buffer.from("cv"), `Travelling Jan 2025 - Present\nEurope\n${history}`);
assert.equal((await call("PUT", "/api/admin/jobserve/settings", { profile, keywords: ["React"], enabled: true })).status, 200);
console.log("✓ settings");

// ---- one run per slot, started once
let starts = 0;
const quiet = { error: () => {}, warn: () => {} } as never;
const fiveOclock = new Date("2027-01-04T17:01:00Z");
await tick(quiet, fiveOclock, async () => { starts++; });
await tick(quiet, fiveOclock, async () => { starts++; });
assert.equal(starts, 1);
const run = (await store.claimRun())!;
assert.equal(run.mode, "test");
assert.equal(await store.claimRun(), null);

// ---- a whole run
const field = (code: string, label: string, required: boolean, options: string[] | null = null) => ({ code, name: code, label, required, options, type: options ? "select" as const : "text" as const, maxLength: null });
const base = [field("Q0006", "Email Address", true), field("Q0133", "Select your working status in the UK", true, ["UK Citizen"]), { ...field("CV", "CV", true), type: "file" as const }];
const J = { good: "AAAAAAAAAAAAAAAA01", ext: "AAAAAAAAAAAAAAAA02", ask: "AAAAAAAAAAAAAAAA03", bad: "AAAAAAAAAAAAAAAA04" };
let presses = 0, outcome: "submitted" | "to_finish" | "unconfirmed" | "rejected" = "submitted";
let blank: string[] = [];
const client = {
  open: async () => {}, close: async () => {},
  resolve: async (link: string) => link,
  search: async () => ({ ids: Object.values(J), total: 4 }),
  detail: async (id: string) => { if (id === J.bad) throw new Error("Job details: HTTP 500"); return { id, title: `Job ${id.slice(-2)}`, agency: "Example Ltd", locationSalary: "London", jobType: "Contract", posted: null, description: "React", applyMode: id === J.ext ? "external" as const : "onsite" as const }; },
  openForm: async (id: string) => (id === J.ask ? [...base, field("Q9999", "Do you own a van?", true, ["Yes", "No"])] : base),
  fill: async () => [], check: async () => ({ blank, unrecognised: blank }), submit: async () => { presses++; return { outcome, text: "Thank you for your application", link: "https://recruiter.example/form" }; },
  snapshot: async (image: boolean) => ({ url: "https://www.jobserve.com/x", title: "JobServe", text: "page text", screenshot: image ? Buffer.from("jpg") : null }),
};
const cvId = (await store.listCvs()).find((c) => c.name === "React")!.id;
const tailor = async () => ({ cvId, fit: 70, fitReason: "ok", docx: Buffer.from("tailored"), changes: [], rejected: [], headline: null, skills: { covered: ["React"], dropped: [], missing: ["Kubernetes"] } });
const settings = await store.getJobserveSettings();
const log = console.log; console.log = () => {};
const counts = await runJobserve(run, settings, { client, tailor });
console.log = log;
assert.deepEqual([counts.found, counts.onsite, counts.external, counts.test_ready, counts.needs_answer, counts.errors, counts.submitted], [4, 2, 1, 1, 1, 1, 0]);
assert.equal(presses, 0, "test mode never presses Apply");
assert.equal((await store.listEvents({ minutes: 60, limit: 50, level: "warn" })).filter((e) => e.event === "cv_ignored").length, 1, "the out-of-date CV isn't used");
console.log("✓ test-mode run");

// Answer the new question, switch to live: both on-site jobs are applied for, once.
const qs = (await call("GET", "/api/admin/jobserve")).body.questions as { code: string; known: boolean }[];
assert.deepEqual(qs.filter((x) => !x.known).map((x) => x.code), ["Q9999"]);
assert.equal((await call("PUT", "/api/admin/jobserve/questions", { code: "Q9999", label: "Do you own a van?", answer: "No" })).status, 200);
const go = async () => { await startRun({ ...settings, mode: "live" }, null, async () => {}); const r = (await store.claimRun())!; console.log = () => {}; try { return await runJobserve(r, settings, { client, tailor }); } finally { console.log = log; } };
assert.equal((await go()).submitted, 2);
assert.equal(presses, 2);
assert.equal((await go()).submitted, 0);
assert.equal(presses, 2, "never applies twice");
const J5 = "AAAAAAAAAAAAAAAA05", detail = client.detail;
client.search = async () => ({ ids: [J5], total: 1 });
client.detail = async () => ({ ...(await detail(J.good)), id: J5 });
assert.equal((await go()).submitted, 0);
assert.equal(presses, 2, "the same job reposted under a new id isn't applied for again");
client.detail = detail;
console.log("✓ live run, no double applications");

// One job by its link: tested as often as he likes, sent once, whatever the usual mode is.
const saved: string[] = [];
let bucketDown = false;
const saveCv = async (cv: { folder: string; jobId: string; docx: Buffer }) => { if (bucketDown) throw new Error("bucket down"); assert.equal(cv.docx.toString(), "tailored"); saved.push(`${cv.folder}/${cv.jobId}`); return "x"; };
const one = async (mode: "test" | "live", job: string) => { await startRun({ ...settings, mode }, null, async () => {}, job); const r = (await store.claimRun())!; console.log = () => {}; try { return await runJobserve(r, settings, { client, tailor, saveCv }); } finally { console.log = log; } };
const P1 = "CCCCCCCCCCCCCCCC01"; presses = 0;
client.detail = async (id: string) => ({ ...(await detail(J.good)), id, title: `Picked ${id}` });
assert.deepEqual([(await one("test", P1)).test_ready, (await one("test", P1)).test_ready, presses], [1, 1, 0]);
assert.deepEqual([(await one("live", P1)).submitted, (await one("live", P1)).submitted, presses], [1, 0, 1]);
assert.deepEqual(saved, [`tested/${P1}`, `tested/${P1}`, `applied/${P1}`], "the CV used is kept under the job's id");
bucketDown = true;
assert.deepEqual([(await one("live", "CCCCCCCCCCCCCCCC02")).submitted, (await store.listRuns(1))[0]!.status], [1, "done"], "a CV that can't be saved doesn't undo an application");
assert.equal((await call("POST", "/api/admin/jobserve/run", { mode: "live" })).status, 400, "live needs a job");

// A limit per run, and stopping early when the AI service won't answer.
const batch = Array.from({ length: 5 }, (_, i) => `DDDDDDDDDDDDDDDD0${i}`);
client.search = async () => ({ ids: batch, total: 5 });
const runWith = async (extra: object, t: typeof tailor) => { await startRun({ ...settings, mode: "test" }, null, async () => {}); const r = (await store.claimRun())!; console.log = () => {}; try { return await runJobserve(r, { ...settings, ...extra }, { client, tailor: t }); } finally { console.log = log; } };
const capped = await runWith({ max_per_run: 2 }, tailor);
assert.deepEqual([capped.test_ready, capped.left_for_next_run], [2, 3]);
const limited = await runWith({}, async () => { throw new Error("Rate limit reached"); });
assert.equal(limited.errors, 3);
const last = (await store.listRuns(1))[0]!;
assert.deepEqual([last.status, /3 times in a row.*Rate limit/.test(last.error!)], ["failed", true]);
// Contracts only: anything else is skipped, unless he picked it himself or turns the setting off.
await sql`delete from jobserve_jobs`;
client.detail = async (id: string) => ({ ...(await detail(J.good)), id, title: `Type ${id}`, jobType: id === batch[0] ? "Contract" : id === batch[1] ? "Contract/Permanent" : "Permanent" });
const contracts = await runWith({}, tailor);
assert.deepEqual([contracts.test_ready, contracts.not_contract], [1, 4]);
assert.equal((await one("test", batch[2]!)).test_ready, 1, "a job picked by link is done whatever its type");
assert.equal((await call("PUT", "/api/admin/jobserve/settings", { contracts_only: false })).body.contracts_only, false);
await sql`delete from jobserve_jobs`;
assert.equal((await runWith({ contracts_only: false }, tailor)).test_ready, 5);
client.detail = detail;
console.log("✓ single job, run limit, AI limit, contracts only");

// Good fits only: judged before the form is opened, and one failed search doesn't lose the rest.
await sql`delete from jobserve_jobs`;
{
  const { search, openForm } = client, opened: string[] = [];
  client.search = (async (k: string) => { if (k === "Broken") throw new Error("JobServe didn't apply the keyword"); return { ids: batch, total: 5 }; }) as typeof search;
  client.openForm = async (id: string) => { opened.push(id); return base; };
  client.detail = async (id: string) => ({ ...(await detail(J.good)), id, title: `Fit ${id}` });
  const screen = async (j: { id: string }) => ({ fit: j.id === batch[0] ? 85 : j.id === batch[1] ? 60 : 20, reason: "Different kind of role", role: "x", blocker: null, direct: [], transferable: [], missing: [] });
  const picky = async (extra: object, link: string | null = null) => { await startRun({ ...settings, mode: "test" }, null, async () => {}, link); const r = (await store.claimRun())!; console.log = () => {}; try { return await runJobserve(r, { ...settings, apply_to: "good_fit", always_apply: [], ...extra }, { client, tailor, screen }); } finally { console.log = log; } };
  const r = await picky({ keywords: ["Broken", "React"] });
  assert.deepEqual([r.test_ready, r.poor_fit, opened], [2, 3, batch.slice(0, 2)]);
  const jobs = await store.listJobs({ limit: 10 });
  assert.deepEqual([jobs.find((j) => j.jobserve_id === batch[0])!.fit, jobs.find((j) => j.jobserve_id === batch[4])!.reason], [85, "Fit 20: Different kind of role"]);
  assert.match(jobserveRunEmail((await store.listRuns(1))[0]!, jobs, []).text, /not a close match[\s\S]*Fit 20/i);
  assert.equal((await picky({}, batch[4]!)).test_ready, 1, "a job he picks himself isn't judged");
  // A title naming one of his must-apply skills goes ahead without being scored, and those words are searched for too.
  await sql`delete from jobserve_jobs`;
  const searched: string[] = [];
  client.search = (async (k: string) => { searched.push(k); return { ids: batch, total: 5 }; }) as typeof search;
  client.detail = async (id: string) => ({ ...(await detail(J.good)), id, title: id === batch[3] ? "AWS Developer" : id === batch[4] ? "Azure Project Manager" : `Fit ${id}` });
  const w = await picky({ keywords: ["AI", "aws"], always_apply: ["AWS", "Azure"] });
  assert.deepEqual([w.test_ready, w.title_match, w.poor_fit, searched], [3, 1, 2, ["AI", "aws", "Azure"]]);
  client.search = (async () => { throw new Error("JobServe didn't apply the keyword"); }) as typeof search;
  await picky({ keywords: ["Broken"] });
  assert.equal((await store.listRuns(1))[0]!.status, "failed", "but if no search works, the run says so");
  Object.assign(client, { search, openForm, detail });
}
assert.equal((await call("PUT", "/api/admin/jobserve/settings", { min_fit: 101 })).status, 400);
assert.equal((await call("PUT", "/api/admin/jobserve/settings", { min_fit: 55 })).body.min_fit, 55);
console.log("✓ good fits only");

// Skills he doesn't have on paper are listed, and only usable once he says where he used them.
assert.equal((await call("PUT", "/api/admin/jobserve/skills", { key: "kubernetes", has: true })).status, 400);
assert.equal((await call("PUT", "/api/admin/jobserve/skills", { key: "kubernetes", has: true, where_used: "Example Ltd" })).status, 200);
assert.deepEqual((await store.confirmedSkills()).map((x) => ({ ...x })), [{ skill: "Kubernetes", where_used: "Example Ltd" }]);
console.log("✓ skills need confirming");

// A form that has changed: held before Apply, or tried again next run if JobServe hands it back.
await sql`delete from jobserve_jobs`;
client.search = async () => ({ ids: [J.good], total: 1 });
blank = ["Do you hold a driving licence?"]; presses = 0;
let c = await go();
assert.deepEqual([c.needs_answer, c.form_changes, presses], [1, 1, 0]);
blank = []; outcome = "rejected";
c = await go();
assert.deepEqual([c.rejected, presses], [1, 1]);
const problems = (await call("GET", "/api/ops/jobserve?status=problems")).body;
assert.equal(problems.jobs[0].status, "rejected");
assert.ok(problems.events.some((e: { event: string }) => e.event === "form_changed"));
outcome = "submitted";
assert.equal((await go()).submitted, 1, "a form that came back wasn't sent, so it's tried again");
assert.deepEqual((await store.recordQuestions(J.good, [{ ...field("Q0133", "Select your working status in the UK", true, ["UK Citizen", "Something new"]), known: true }])).map((x) => x.what), ["options changed"]);
console.log("✓ form changes and returned forms");

// The recruiter's own second form: his to finish, never retried, and no reason to stop the run.
await sql`delete from jobserve_jobs`;
outcome = "to_finish"; presses = 0;
client.search = async () => ({ ids: batch, total: 5 });
client.detail = async (id: string) => ({ ...(await detail(J.good)), id, title: `Finish ${id}` });
c = await go();
assert.deepEqual([c.to_finish, presses, (await store.listRuns(1))[0]!.status], [5, 5, "done"]);
assert.match(jobserveRunEmail((await store.listRuns(1))[0]!, await store.listJobs({ limit: 10 }), []).text, /Finish these yourself[\s\S]*https:\/\/recruiter\.example\/form/);
await go();
assert.equal(presses, 5, "never sent twice");
client.detail = detail;
console.log("✓ second forms are left for him");

// Unclear results stop the run after three in a row and aren't retried.
await sql`delete from jobserve_jobs`;
outcome = "unconfirmed"; presses = 0;
const many = Array.from({ length: 6 }, (_, i) => `BBBBBBBBBBBBBBBB0${i}`);
client.search = async () => ({ ids: many, total: 6 });
await go();
assert.equal(presses, 3);
assert.equal((await store.listRuns(1))[0]!.status, "blocked");
client.openForm = async () => { throw new BlockedError("JobServe showed a CAPTCHA"); };
await go();
assert.deepEqual([(await store.listRuns(1))[0]!.status, presses], ["blocked", 3]);
console.log("✓ stops when results are unclear or it's blocked");

// ---- logs endpoint, separate from the receptionist's
assert.equal((await app.inject({ method: "GET", url: "/api/ops/jobserve" })).statusCode, 401);
const ops = (await call("GET", "/api/ops/jobserve?level=warn&minutes=60")).body;
assert.ok(ops.events.length > 0 && ops.events.every((e: { level: string }) => e.level !== "info"));
assert.equal(ops.settings.profile.email, "set", "answers themselves aren't in the log");
const hist = (await call("GET", `/api/ops/jobserve/jobs/${many[0]}`)).body;
assert.equal(hist.job.answers.Q0006, "sam@example.com");
assert.deepEqual(hist.events.map((e: { event: string }) => e.event).filter((e: string) => e !== "form_changed").slice(0, 4), ["form", "cv", "applying", "unconfirmed"]);
assert.equal(hist.snapshots[0].has_screenshot, true);
const masked = await app.inject({ method: "GET", url: `/api/ops/jobserve/jobs/${many[0]}?redact=1`, headers });
assert.ok(!masked.body.includes("sam@example.com"));
assert.equal((await app.inject({ method: "GET", url: `/api/ops/jobserve/snapshots/${hist.snapshots[0].id}/image`, headers })).headers["content-type"], "image/jpeg");
console.log("✓ logs, job history and page captures");

const mail = jobserveRunEmail((await store.listRuns(1))[0]!, await store.listJobs({ limit: 10 }), []);
assert.match(mail.subject, /stopped early/);
assert.match(mail.text, /CAPTCHA/);
console.log("✓ summary email");

await sql`truncate jobserve_runs, jobserve_jobs, jobserve_questions, jobserve_events, jobserve_cvs, jobserve_snapshots, jobserve_skills cascade`;
await sql`delete from app_settings where key = 'jobserve'`;
await app.close();
await closeDb();
