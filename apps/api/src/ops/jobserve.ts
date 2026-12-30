// /api/ops/jobserve: the JobServe service's own diagnostics, kept apart from the receptionist's logs.
// Same access rules as the rest of /api/ops. ?redact=1 also masks personal data (used by the jobserve-logs workflow).
import { jobserve as store } from "@cas/db";
import type { FastifyInstance } from "fastify";
import { config } from "../config";
import { scrub } from "./redact";

type Q = { minutes?: string; limit?: string; level?: string; runId?: string; jobId?: string; status?: string; redact?: string };
const clamp = (v: unknown, max: number, dflt: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(max, n) : dflt; };
const uuid = (v?: string) => v?.match(/^[0-9a-f-]{36}$/i)?.[0];
const jobId = (v?: string) => v?.match(/^[0-9A-F]{6,40}$/)?.[0];
const PERSONAL = new Set(["answers", "cover_letter", "cv_changes", "profile"]);

function drop(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(drop);
  if (v && typeof v === "object" && !(v instanceof Date)) return Object.fromEntries(Object.entries(v).filter(([k]) => !PERSONAL.has(k)).map(([k, x]) => [k, drop(x)]));
  return v;
}

export async function jobserveOpsRoutes(app: FastifyInstance) {
  const out = (q: Q, v: unknown) => (config.opsRedact || q.redact === "1" ? scrub(drop(v), "redacted") : scrub(v, "raw"));

  app.get<{ Querystring: Q }>("/", { logLevel: "warn" }, async (req) => {
    const q = req.query, runId = uuid(q.runId), id = jobId(q.jobId);
    const settings = await store.getJobserveSettings();
    const [runs, jobs, events, questions, cvs] = await Promise.all([
      store.listRuns(20),
      store.listJobs({ limit: clamp(q.limit, 500, 100), runId, status: q.status?.match(/^[a-z_]{1,20}$/)?.[0] }),
      store.listEvents({ minutes: clamp(q.minutes, 527_040, 1440), limit: clamp(q.limit, 2000, 300), level: q.level, runId, jobId: id }),
      store.listQuestions(),
      store.listCvs(),
    ]);
    return out(q, {
      note: "Times are UTC, newest first. One job's whole story: /api/ops/jobserve/jobs/<jobserve_id>. Filters: minutes, level=warn|error, runId, jobId, status (status=problems for every job not applied for), limit.",
      settings: { ...settings, profile: Object.fromEntries(Object.entries(settings.profile).map(([k, v]) => [k, v === null || v === "" ? "missing" : "set"])), cvs: cvs.map((c) => c.name) },
      runs, events, jobs, unknownQuestions: questions.filter((x) => !x.known),
    });
  });

  app.get<{ Params: { id: string }; Querystring: Q }>("/jobs/:id", { logLevel: "warn" }, async (req, reply) => {
    const id = jobId(req.params.id);
    const h = id ? await store.jobHistory(id) : null;
    return h ? out(req.query, h) : reply.code(404).send({ error: "job not found" });
  });

  app.get<{ Querystring: Q }>("/snapshots", { logLevel: "warn" }, async (req) =>
    out(req.query, await store.listSnapshots({ limit: clamp(req.query.limit, 100, 20), runId: uuid(req.query.runId), jobId: jobId(req.query.jobId) })));

  app.get<{ Params: { id: string } }>("/snapshots/:id/image", { logLevel: "warn" }, async (req, reply) => {
    const img = config.opsRedact || !/^\d{1,15}$/.test(req.params.id) ? null : await store.screenshot(Number(req.params.id));
    return img ? reply.type("image/jpeg").send(img) : reply.code(404).send({ error: "no screenshot" });
  });
}
