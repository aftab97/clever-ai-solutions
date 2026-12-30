// Starts JobServe runs. The API is always on (min 1 instance), so it checks the London clock once a minute instead of
// using Cloud Scheduler, which the deploy account has no rights to create. The database makes each slot run only once.
import { jobserve as store } from "@cas/db";
import { londonToday, LONDON_TZ, type JobserveRun, type JobserveSettings } from "@cas/shared";
import type { FastifyBaseLogger } from "fastify";
import { emailConfig, sendEmail } from "../email";
import { jobserveRunEmail } from "./email";

const METADATA = "http://metadata.google.internal/computeMetadata/v1";
/** Don't start a slot more than this long after its time (e.g. switched on at 23:00 for a 17:00 run). */
const LATE_LIMIT_MIN = 180;

const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h! * 60 + m!; };
const londonTime = (now: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: LONDON_TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);

/** The slot that should be running now, e.g. "2027-01-04 17:00", or null. */
export function dueSlot(s: Pick<JobserveSettings, "enabled" | "run_times">, now = new Date()): string | null {
  if (!s.enabled) return null;
  const at = minutesOf(londonTime(now));
  const due = s.run_times.filter((t) => at >= minutesOf(t) && at - minutesOf(t) <= LATE_LIMIT_MIN).sort();
  return due.length ? `${londonToday(now)} ${due[due.length - 1]}` : null;
}

async function startCloudRunJob(): Promise<void> {
  const job = process.env.JOBSERVE_JOB; // projects/P/locations/L/jobs/cas-jobserve
  if (!job) throw new Error("JOBSERVE_JOB isn't set, so the service can't be started here");
  const res = await fetch(`${METADATA}/instance/service-accounts/default/token`, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3000) });
  const { access_token } = (await res.json()) as { access_token: string };
  const started = await fetch(`https://run.googleapis.com/v2/${job}:run`, { method: "POST", headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(20_000) });
  if (!started.ok) throw new Error(`Cloud Run wouldn't start the service (${started.status}): ${(await started.text()).slice(0, 300)}`);
}

/** Queue a run and start the service. Returns the run id, or null if that slot has already run. */
export async function startRun(settings: JobserveSettings, slot: string | null, start = startCloudRunJob, onlyJob: string | null = null): Promise<string | null> {
  const id = await store.queueRun(settings.mode, slot, onlyJob);
  if (!id) return null;
  await store.logEvent({ runId: id, event: "queued", message: slot ? `Scheduled run for ${slot}` : onlyJob ? `Started by hand for one job: ${onlyJob}` : "Started by hand" });
  try {
    await start();
  } catch (err) {
    const message = (err as Error).message;
    await store.finishRun(id, "failed", {}, message);
    await store.logEvent({ runId: id, level: "error", event: "start_failed", message });
  }
  return id;
}

async function emailSummary(run: JobserveRun, to: string) {
  const [jobs, questions, events, skills] = await Promise.all([store.listJobs({ limit: 500, runId: run.id }), store.listQuestions(), store.listEvents({ minutes: 1440, limit: 2000, level: "warn", runId: run.id }), store.listSkills()]);
  const formChanges = [...new Set(events.filter((e) => e.event === "form_changed").map((e) => String(e.message)))].slice(0, 20);
  const mail = jobserveRunEmail(run, jobs, questions.filter((q) => q.required && !q.known && !q.answer), formChanges,
    skills.filter((s) => s.has === null).slice(0, 30).map((s) => `${s.skill} (${s.times_asked})`));
  const r = await sendEmail({ to, ...mail });
  await store.logEvent({ runId: run.id, level: r.ok ? "info" : "error", event: "email", message: r.ok ? "Summary emailed" : `Summary email failed: ${r.reason}` });
}

export async function tick(log: Pick<FastifyBaseLogger, "error" | "warn">, now = new Date(), start = startCloudRunJob) {
  const stale = await store.failStaleRuns();
  if (stale) log.warn({ event: "jobserve_stale", runs: stale }, "jobserve: runs that didn't finish were marked failed");
  const settings = await store.getJobserveSettings();
  const slot = dueSlot(settings, now);
  if (slot && !(await store.activeRun())) await startRun(settings, slot, start);
  const finished = await store.claimRunToEmail();
  const to = emailConfig().senderUser;
  if (finished && to) await emailSummary(finished, to);
}

export function startJobserveScheduler(log: FastifyBaseLogger): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(log); } catch (err) { log.error({ err, event: "jobserve_tick" }, "jobserve scheduler failed"); } finally { busy = false; }
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
