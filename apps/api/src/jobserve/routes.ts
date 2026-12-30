// Admin API for JobServe, used by the JobServe GitHub workflow. Registered inside adminRoutes, so it has the same token check.
import { jobserve as store, setSetting } from "@cas/db";
import { readCv } from "@cas/jobserve";
import { DEFAULT_JOBSERVE_SETTINGS, JOBSERVE_SETTING_KEY, missingProfile, type JobserveProfile, type JobserveSettings } from "@cas/shared";
import type { FastifyInstance } from "fastify";
import { startRun } from "./scheduler";

const bad = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
const UUID = /^[0-9a-f-]{36}$/i;

export function cleanSettings(input: Partial<JobserveSettings>, current: JobserveSettings): JobserveSettings {
  const p: JobserveProfile = { ...current.profile };
  for (const k of Object.keys(DEFAULT_JOBSERVE_SETTINGS.profile) as (keyof JobserveProfile)[]) {
    const v = input.profile?.[k];
    if (v === undefined) continue;
    if (k === "salary" || k === "hourly_rate" || k === "travel_miles") {
      const n = v === null || v === "" ? null : Number(v);
      if (n !== null && (!Number.isFinite(n) || n < 0)) throw bad(`${k.replace("_", " ")} must be a number`);
      p[k] = n;
    } else p[k] = String(v ?? "").trim().slice(0, 500);
  }
  if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) throw bad("That email address doesn't look right");
  const times = input.run_times ?? current.run_times;
  if (!Array.isArray(times) || !times.length || !times.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw bad("Run times must look like 17:00");
  const keywords = (input.keywords ?? current.keywords).map((k) => String(k).trim()).filter(Boolean);
  if (!keywords.length || keywords.length > 20) throw bad("Give between 1 and 20 keywords");
  const cv_prefix = String(input.cv_prefix ?? current.cv_prefix).trim();
  if (cv_prefix.length < 3) throw bad("Say how your CV file names start");
  const confirmed_focus = [...new Set((input.confirmed_focus ?? current.confirmed_focus).map((f) => String(f).trim()).filter(Boolean))].slice(0, 30);
  const recent_employers = (input.recent_employers ?? current.recent_employers).map((e) => String(e).trim()).filter(Boolean).slice(0, 5);
  const max_per_run = input.max_per_run === undefined ? current.max_per_run : input.max_per_run === null ? null : Math.round(Number(input.max_per_run));
  if (max_per_run !== null && !(max_per_run >= 1 && max_per_run <= 500)) throw bad("The most jobs per run must be 1 to 500, or null for no limit");
  const mode = input.mode ?? current.mode, apply_to = input.apply_to ?? current.apply_to;
  const min_fit = Math.round(Number(input.min_fit ?? current.min_fit));
  if (!(min_fit >= 0 && min_fit <= 100)) throw bad("The lowest fit must be 0 to 100");
  const always_apply = [...new Set((input.always_apply ?? current.always_apply).map((k) => String(k).trim()).filter(Boolean))].slice(0, 30);
  if (mode !== "test" && mode !== "live") throw bad("Mode must be test or live");
  if (apply_to !== "all" && apply_to !== "good_fit") throw bad("Choose all jobs or good fits");
  return { enabled: Boolean(input.enabled ?? current.enabled), mode, apply_to, min_fit, always_apply, contracts_only: Boolean(input.contracts_only ?? current.contracts_only), cv_prefix, max_per_run, confirmed_focus, recent_employers, run_times: [...new Set(times)].sort(), keywords: [...new Set(keywords)], profile: p };
}

const gaps = (s: JobserveSettings) => missingProfile(s.profile); // CVs come from the CV bucket when a run starts

export async function jobserveAdminRoutes(app: FastifyInstance) {
  app.get("/", async () => {
    const settings = await store.getJobserveSettings();
    const [cvs, runs, jobs, questions, skills] = await Promise.all([store.listCvs(), store.listRuns(10), store.listJobs({ limit: 200 }), store.listQuestions(), store.listSkills()]);
    return { settings, missing: gaps(settings), cvs, runs, jobs, questions, skills, cv_bucket: process.env.JOBSERVE_CV_BUCKET ?? null };
  });

  app.put<{ Body: Partial<JobserveSettings> }>("/settings", async (req) => {
    const next = cleanSettings(req.body ?? {}, await store.getJobserveSettings());
    if (next.enabled || next.mode === "live") {
      const missing = gaps(next);
      if (missing.length) throw bad(`Fill these in first: ${missing.join(", ")}`);
    }
    await setSetting(JOBSERVE_SETTING_KEY, next);
    return next;
  });

  app.post<{ Body: { name?: string; base64?: string } }>("/cvs", async (req) => {
    const name = req.body?.name?.replace(/\.docx$/i, "").trim().slice(0, 100);
    if (!name || !req.body.base64) throw bad("Choose a Word .docx file");
    const docx = Buffer.from(req.body.base64, "base64");
    if (docx.length > 2 * 1024 * 1024) throw bad("JobServe's limit is 2 MB per CV"); // stated on the form
    const { text } = await readCv(docx).catch(() => { throw bad("That isn't a Word .docx file"); });
    if (text.length < 200) throw bad("There's almost no text in that file");
    return { id: await store.addCv(name, docx, text) };
  });

  app.delete<{ Params: { id: string } }>("/cvs/:id", async (req, reply) => {
    if (!UUID.test(req.params.id) || !(await store.deleteCv(req.params.id))) return reply.code(404).send({ error: "CV not found" });
    return { ok: true };
  });

  // {} = a normal run. {"job": "<link>"} = just that job, as a test unless "mode": "live" is given.
  app.post<{ Body: { job?: string; mode?: string } | undefined }>("/run", async (req) => {
    const job = req.body?.job?.trim().slice(0, 500) || null;
    if (req.body?.mode && !(job && ["test", "live"].includes(req.body.mode))) throw bad("mode is only for a single job, and must be test or live");
    const settings = await store.getJobserveSettings();
    const missing = gaps(settings);
    if (missing.length) throw bad(`Fill these in first: ${missing.join(", ")}`);
    if (await store.activeRun()) throw bad("A run is already going");
    const mode = !job ? settings.mode : req.body?.mode === "live" ? "live" : "test";
    return { id: await startRun({ ...settings, mode }, null, undefined, job), mode, job };
  });

  app.put<{ Body: { code?: string; label?: string; answer?: string } }>("/questions", async (req, reply) => {
    const { code, label, answer } = req.body ?? {};
    if (!code || !label || !(await store.answerQuestion(code, label, answer?.trim() || null))) return reply.code(404).send({ error: "Question not found" });
    return { ok: true };
  });

  app.put<{ Body: { key?: string; has?: boolean | null; where_used?: string } }>("/skills", async (req, reply) => {
    const { key, has = null } = req.body ?? {};
    const where = req.body?.where_used?.trim().slice(0, 300) || null;
    if (has && !where) throw bad("Say where you used it, so it goes in the right place on your CV");
    if (!key || !(await store.answerSkill(key, has, where))) return reply.code(404).send({ error: "Skill not found" });
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/jobs/:id/cv", async (req, reply) => {
    const cv = await store.jobCv(req.params.id);
    if (!cv) return reply.code(404).send({ error: "No CV for this job" });
    return { filename: `CV - ${cv.title.replace(/[^\w .-]/g, "").slice(0, 60)}.docx`, base64: cv.docx.toString("base64") };
  });
}
