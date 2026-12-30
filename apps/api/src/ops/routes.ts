// /api/ops: read-only diagnostics across the whole call path (Cloud Run logs, Vapi, Twilio, DB).
// Private by default (Terraform ops_public = false): Bearer ADMIN_TOKEN or Claude's agent token. OPS_PUBLIC=true opens it.
// Output is redacted (see redact.ts): no transcripts, no caller numbers, no secrets.
import { bearerAllowed } from "../auth";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config";
import { jobserveOpsRoutes } from "./jobserve";
import { cloudRunLogs, listings, pipelineRuns, recentNotifications, status, twilioActivity, vapiCalls } from "./sources";

const clamp = (v: unknown, min: number, max: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : dflt;
};

// Simple per-IP limit: 60 requests a minute is plenty for debugging and stops casual scraping.
const hits = new Map<string, { n: number; reset: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    hits.set(ip, { n: 1, reset: now + 60_000 });
    if (hits.size > 10_000) hits.clear();
    return false;
  }
  return ++h.n > 60;
}

type Query = { minutes?: string; severity?: string; limit?: string; q?: string; callId?: string; runId?: string };

export async function opsRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "no-store").header("X-Robots-Tag", "noindex, nofollow");
    if (limited(req.ip)) return reply.code(429).send({ error: "too many requests, try again in a minute" });
    if (config.opsPublic) return;
    if (!config.adminToken && !config.isProduction) return;
    if (!bearerAllowed(req.headers.authorization)) return reply.code(401).send({ error: "unauthorised" });
  });

  app.get("/", async () => ({
    note: "Read-only, redacted diagnostics. Times are UTC.",
    endpoints: {
      "/api/ops/all?minutes=30": "everything below in one response",
      "/api/ops/status": "service revision, configured providers, database health and counts",
      "/api/ops/logs?minutes=60&severity=INFO&limit=200&q=text&callId=": "Cloud Run logs (app events, requests, errors), newest first",
      "/api/ops/vapi/calls?limit=20": "Vapi's record of recent calls (status, endedReason, duration, cost)",
      "/api/ops/twilio?minutes=60&limit=50": "Twilio error alerts and recent calls",
      "/api/ops/notifications?minutes=60&limit=50": "texts, alert calls and emails we tried to send, with status and error",
      "/api/ops/pipeline?minutes=180&limit=5&runId=": "recent pipeline runs (crawls, embeds, provisioning) with every step, status, timing and error",
      "/api/ops/listings?business=<slug>&limit=200": "a business's listings (ref, address, area, postcode, beds, rent, status), to check what the agent could have offered",
      "/api/ops/jobserve?minutes=1440&level=&runId=&jobId=&status=": "JobServe applications (a separate service): runs, log, jobs, unknown questions. Not included in /all",
      "/api/ops/jobserve/jobs/<jobserve_id>": "one job's whole history: form, answers, CV edits, log and page captures",
      "/api/ops/jobserve/snapshots?runId=": "page captures; add /<id>/image for the screenshot",
    },
  }));

  await app.register(jobserveOpsRoutes, { prefix: "/jobserve" });

  app.get("/status", { logLevel: "warn" }, async () => status());

  app.get<{ Querystring: Query }>("/logs", { logLevel: "warn" }, async (req) =>
    cloudRunLogs({
      minutes: clamp(req.query.minutes, 1, 1440, 60),
      severity: req.query.severity ?? "DEFAULT",
      limit: clamp(req.query.limit, 1, 500, 200),
      q: req.query.q?.slice(0, 100),
      callId: req.query.callId?.slice(0, 100),
    }));

  app.get<{ Querystring: Query }>("/vapi/calls", { logLevel: "warn" }, async (req) => vapiCalls(clamp(req.query.limit, 1, 100, 20)));

  app.get<{ Querystring: Query }>("/twilio", { logLevel: "warn" }, async (req) =>
    twilioActivity(clamp(req.query.minutes, 1, 1440, 60), clamp(req.query.limit, 1, 200, 50)));

  app.get<{ Querystring: Query }>("/pipeline", { logLevel: "warn" }, async (req) =>
    pipelineRuns(clamp(req.query.minutes, 1, 10080, 180), clamp(req.query.limit, 1, 20, 5), req.query.runId?.match(/^[0-9a-f-]{36}$/i)?.[0]));

  app.get<{ Querystring: Query & { business?: string } }>("/listings", { logLevel: "warn" }, async (req, reply) => {
    const slug = req.query.business?.match(/^[a-z0-9-]{1,80}$/)?.[0];
    if (!slug) return reply.code(400).send({ error: "business=<slug> is required" });
    return listings(slug, clamp(req.query.limit, 1, 500, 200));
  });

  app.get<{ Querystring: Query }>("/notifications", { logLevel: "warn" }, async (req) =>
    recentNotifications(clamp(req.query.minutes, 1, 10080, 60), clamp(req.query.limit, 1, 200, 50)));

  app.get<{ Querystring: Query }>("/all", { logLevel: "warn" }, async (req) => {
    const minutes = clamp(req.query.minutes, 1, 1440, 30);
    const [s, logs, vapi, twilio, notifications] = await Promise.all([
      status(),
      cloudRunLogs({ minutes, severity: req.query.severity ?? "DEFAULT", limit: clamp(req.query.limit, 1, 500, 150) }),
      vapiCalls(10),
      twilioActivity(minutes, 30),
      recentNotifications(minutes, 30),
    ]);
    return { generatedAt: new Date().toISOString(), minutes, status: s, logs, vapi, twilio, notifications };
  });
}
