import { emailConfig } from "../email";
// Read-only diagnostics from every part of the call path: Cloud Run logs, Vapi, Twilio, the database.
// Each source returns { ok, ... } and never throws, so one broken source doesn't hide the others.
import { db } from "@cas/db";
import { config } from "../config";
import { scrub, scrubText, type ScrubMode } from "./redact";

const mode = (): ScrubMode => (config.opsRedact ? "redacted" : "raw");

const TIMEOUT_MS = 10_000;
export type SourceResult<T> = { ok: true; items: T[] } | { ok: false; error: string };

async function fetchJson(url: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${scrubText(text.slice(0, 300), mode())}`);
  return text ? JSON.parse(text) : null;
}

const fail = (err: unknown): { ok: false; error: string } => ({ ok: false, error: scrubText(err instanceof Error ? err.message : String(err), mode()) });

// ------------------------------------------------------------------ GCP (Cloud Logging)
const METADATA = "http://metadata.google.internal/computeMetadata/v1";
let cachedToken: { value: string; expires: number } | null = null;
let cachedProject: string | null = process.env.GOOGLE_CLOUD_PROJECT ?? null;

async function metadata(path: string): Promise<string> {
  const res = await fetch(`${METADATA}/${path}`, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3000) })
    .catch((err: Error) => { throw new Error(`metadata ${path}: ${err.message}`); });
  if (!res.ok) throw new Error(`metadata ${path}: ${res.status}`);
  return res.text();
}

async function gcpToken(): Promise<string> {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
  const t = JSON.parse(await metadata("instance/service-accounts/default/token")) as { access_token: string; expires_in: number };
  cachedToken = { value: t.access_token, expires: Date.now() + t.expires_in * 1000 };
  return t.access_token;
}

async function gcpProject(): Promise<string> {
  cachedProject ??= (await metadata("project/project-id")).trim();
  return cachedProject;
}

export type LogQuery = { minutes: number; severity: string; limit: number; q?: string; callId?: string };
export type LogItem = {
  time: string; severity: string; source: "app" | "request" | "system"; message: string;
  http?: { method?: string; path?: string; query?: string; status?: number; latency?: string; userAgent?: string; remoteIp?: string };
  data?: Record<string, unknown>; revision?: string; service?: string;
};

const SEVERITIES = ["DEFAULT", "DEBUG", "INFO", "NOTICE", "WARNING", "ERROR", "CRITICAL", "ALERT", "EMERGENCY"];
const quote = (s: string) => `"${s.replace(/["\\]/g, "")}"`;
const OMIT_FROM_DATA = new Set(["message", "msg", "severity", "level", "time", "pid", "hostname", "v"]);

type RawEntry = {
  timestamp: string; severity?: string; logName?: string; textPayload?: string;
  jsonPayload?: Record<string, unknown>; resource?: { labels?: Record<string, string> };
  httpRequest?: { requestMethod?: string; requestUrl?: string; status?: number; latency?: string; userAgent?: string; remoteIp?: string };
};

export async function cloudRunLogs(q: LogQuery): Promise<SourceResult<LogItem>> {
  try {
    const severity = SEVERITIES.includes(q.severity.toUpperCase()) ? q.severity.toUpperCase() : "DEFAULT";
    const since = new Date(Date.now() - q.minutes * 60_000).toISOString();
    const filter = [
      'resource.type="cloud_run_revision"',
      '(resource.labels.service_name="cas-api" OR resource.labels.service_name="cas-browser")',
      `timestamp>=${quote(since)}`,
      `severity>=${severity}`,
      'NOT httpRequest.requestUrl:"/api/ops"',
      'NOT httpRequest.requestUrl:"/assets/"',
      q.callId ? `jsonPayload.callId=${quote(q.callId)}` : "",
      q.q ? `(textPayload:${quote(q.q)} OR jsonPayload.message:${quote(q.q)} OR httpRequest.requestUrl:${quote(q.q)})` : "",
    ].filter(Boolean).join(" AND ");

    const body = { resourceNames: [`projects/${await gcpProject()}`], filter, orderBy: "timestamp desc", pageSize: q.limit };
    const data = (await fetchJson("https://logging.googleapis.com/v2/entries:list", {
      method: "POST",
      headers: { Authorization: `Bearer ${await gcpToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })) as { entries?: RawEntry[] };

    const items = (data?.entries ?? []).map((e): LogItem => {
      const isRequest = !!e.httpRequest;
      const payload = e.jsonPayload ?? {};
      const message = String(payload.message ?? payload.msg ?? e.textPayload ?? (isRequest ? "request" : ""));
      const extra = Object.fromEntries(Object.entries(payload).filter(([k]) => !OMIT_FROM_DATA.has(k)));
      let path: string | undefined;
      let query: string | undefined;
      if (e.httpRequest?.requestUrl) {
        try {
          const u = new URL(e.httpRequest.requestUrl);
          path = u.pathname;
          query = u.search || undefined;
        } catch { path = e.httpRequest.requestUrl.split("?")[0]; }
      }
      const h = e.httpRequest;
      return {
        time: e.timestamp,
        severity: e.severity ?? "DEFAULT",
        source: isRequest ? "request" : e.logName?.includes("varlog%2Fsystem") ? "system" : "app",
        message: scrubText(message, mode()).slice(0, 4000),
        http: h ? scrub({ method: h.requestMethod, path, query, status: h.status, latency: h.latency, userAgent: h.userAgent, remoteIp: h.remoteIp }, mode()) : undefined,
        data: Object.keys(extra).length ? scrub(extra, mode()) : undefined,
        revision: e.resource?.labels?.revision_name,
        service: e.resource?.labels?.service_name,
      };
    });
    return { ok: true, items };
  } catch (err) {
    const f = fail(err);
    if (/metadata/.test(f.error)) f.error = "Not running on Cloud Run (no metadata server), so Cloud Logging isn't reachable from here.";
    else if (/403|PERMISSION_DENIED/.test(f.error)) f.error = "The cas-api service account can't read logs yet: grant it roles/logging.viewer (see docs/deployment.md).";
    return f;
  }
}

// ------------------------------------------------------------------ Vapi
export type VapiCallItem = {
  id: string; createdAt?: string; startedAt?: string; endedAt?: string; status?: string; endedReason?: string;
  type?: string; phoneNumberId?: string; durationSeconds?: number | null; costUsd?: number; businessId?: string;
  customer?: string; summary?: string; transcript?: string; recordingUrl?: string;
};

export async function vapiCalls(limit: number): Promise<SourceResult<VapiCallItem>> {
  const key = process.env.VAPI_API_KEY;
  if (!key) return { ok: false, error: "VAPI_API_KEY isn't set" };
  try {
    const data = (await fetchJson(`https://api.vapi.ai/call?limit=${limit}`, { headers: { Authorization: `Bearer ${key}` } })) as Record<string, unknown>[];
    const items = (Array.isArray(data) ? data : []).map((c): VapiCallItem => {
      const started = c.startedAt ? Date.parse(String(c.startedAt)) : NaN;
      const ended = c.endedAt ? Date.parse(String(c.endedAt)) : NaN;
      const assistant = (c.assistant ?? {}) as { metadata?: { businessId?: string } };
      return {
        id: String(c.id), createdAt: c.createdAt as string, startedAt: c.startedAt as string, endedAt: c.endedAt as string,
        status: c.status as string, endedReason: c.endedReason as string, type: c.type as string,
        phoneNumberId: c.phoneNumberId as string,
        durationSeconds: Number.isFinite(started) && Number.isFinite(ended) ? Math.round((ended - started) / 1000) : null,
        costUsd: typeof c.cost === "number" ? c.cost : undefined,
        businessId: assistant.metadata?.businessId,
        customer: (c.customer as { number?: string } | undefined)?.number,
        summary: ((c.analysis as { summary?: string } | undefined)?.summary) ?? (c.summary as string | undefined),
        transcript: ((c.artifact as { transcript?: string } | undefined)?.transcript) ?? (c.transcript as string | undefined),
        recordingUrl: ((c.artifact as { recordingUrl?: string } | undefined)?.recordingUrl) ?? (c.recordingUrl as string | undefined),
      };
    });
    return { ok: true, items: items.map((i) => scrub(i, mode())) };
  } catch (err) {
    return fail(err);
  }
}

// ------------------------------------------------------------------ Twilio
export type TwilioItem = { kind: "alert" | "call"; time: string; [k: string]: unknown };

export async function twilioActivity(minutes: number, limit: number): Promise<SourceResult<TwilioItem>> {
  const { accountSid, authToken } = config.twilio;
  if (!accountSid || !authToken) return { ok: false, error: "Twilio credentials aren't set" };
  const auth = { Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}` };
  const since = new Date(Date.now() - minutes * 60_000);
  try {
    const [alerts, calls] = await Promise.all([
      fetchJson(`https://monitor.twilio.com/v1/Alerts?PageSize=${limit}&StartDate=${since.toISOString()}`, { headers: auth }) as Promise<{ alerts?: Record<string, unknown>[] }>,
      fetchJson(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls.json?PageSize=${limit}&StartTime%3E=${since.toISOString().slice(0, 10)}`, { headers: auth }) as Promise<{ calls?: Record<string, unknown>[] }>,
    ]);
    const items: TwilioItem[] = [
      ...(alerts?.alerts ?? []).map((a) => scrub({
        kind: "alert" as const, time: String(a.date_created), level: a.log_level, errorCode: a.error_code,
        text: a.alert_text, resourceSid: a.resource_sid, requestUrl: a.request_url, moreInfo: a.more_info,
      }, mode())),
      ...(calls?.calls ?? []).filter((c) => Date.parse(String(c.date_created)) >= since.getTime()).map((c) => scrub({
        kind: "call" as const, time: new Date(String(c.date_created)).toISOString(), sid: c.sid, status: c.status,
        direction: c.direction, from: c.from, to: c.to, durationSeconds: c.duration ? Number(c.duration) : null,
      }, mode())),
    ].sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
    return { ok: true, items: items.slice(0, limit) };
  } catch (err) {
    return fail(err);
  }
}

// ------------------------------------------------------------------ Notifications (texts, alert calls, emails)
export type NotificationItem = {
  time: string; channel: string; status: string; to: string; business: string | null; summary: string; error: string | null; providerId: string | null;
};

export async function recentNotifications(minutes: number, limit: number): Promise<SourceResult<NotificationItem>> {
  try {
    const rows = await db()<{ created_at: string; channel: string; status: string; to_number: string; body: string; error: string | null; provider_id: string | null; business: string | null }[]>`
      select n.created_at, n.channel, n.status, n.to_number, n.body, n.error, n.provider_id, b.slug as business
      from notifications n left join businesses b on b.id = n.business_id
      where n.created_at > now() - make_interval(mins => ${minutes})
      order by n.created_at desc limit ${limit}`;
    return {
      ok: true,
      items: rows.map((r) => scrub({
        time: new Date(r.created_at).toISOString(), channel: r.channel, status: r.status, to: r.to_number, business: r.business,
        summary: r.body.slice(0, 300), error: r.error, providerId: r.provider_id,
      }, mode())),
    };
  } catch (err) {
    return fail(err);
  }
}

// ------------------------------------------------------------------ Pipeline runs (crawls, embeds, provisioning)
export async function pipelineRuns(minutes: number, limit: number, runId?: string): Promise<SourceResult<Record<string, unknown>>> {
  try {
    const runs = await db()<Record<string, unknown>[]>`
      select r.id, r.kind, r.status, r.error, r.params, r.summary, r.created_at, r.started_at, r.finished_at, b.name as business, b.slug
      from pipeline_runs r left join businesses b on b.id = r.business_id
      where ${runId ? db()`r.id = ${runId}` : db()`r.created_at > now() - make_interval(mins => ${minutes})`}
      order by r.created_at desc limit ${limit}`;
    const items = [];
    for (const r of runs) {
      const steps = await db()<{ stage: string; target: string | null; status: string; attempts: number; error: string | null; output: Record<string, unknown>; started_at: string | null; finished_at: string | null }[]>`
        select stage, target, status, attempts, error, output, started_at, finished_at from pipeline_steps where run_id = ${r.id as string} order by seq`;
      const counts: Record<string, number> = {};
      for (const st of steps) counts[`${st.stage}:${st.status}`] = (counts[`${st.stage}:${st.status}`] ?? 0) + 1;
      items.push(scrub({
        ...r,
        counts,
        browserPages: steps.filter((st) => st.output?.fetchedWith === "browser").length,
        steps: steps.map((st) => ({
          stage: st.stage, target: st.target, status: st.status, attempts: st.attempts, error: st.error,
          ms: st.started_at && st.finished_at ? Date.parse(st.finished_at) - Date.parse(st.started_at) : null,
          output: Object.fromEntries(Object.entries(st.output ?? {}).filter(([k]) => k !== "urls")),
        })),
      }, mode()));
    }
    return { ok: true, items };
  } catch (err) {
    return fail(err);
  }
}

// ------------------------------------------------------------------ Listings (public website data, for reviewing calls)
export async function listings(slug: string, limit: number): Promise<SourceResult<Record<string, unknown>>> {
  try {
    const rows = await db()<Record<string, unknown>[]>`
      select p.ref, p.listing_type, p.address, p.area, p.postcode, p.bedrooms, p.rent_pcm, p.price, p.price_qualifier, p.tenure,
        p.status, p.furnished, p.pets_policy, p.available_from, p.source_url
      from la_properties p join businesses b on b.id = p.business_id
      where b.slug = ${slug}
      order by p.listing_type, p.status, coalesce(p.rent_pcm, p.price) limit ${limit}`;
    return { ok: true, items: rows.map((r) => scrub(r, mode()) as Record<string, unknown>) };
  } catch (err) {
    return fail(err);
  }
}

// ------------------------------------------------------------------ Status
export async function status() {
  let database: Record<string, unknown>;
  try {
    const t = Date.now();
    await db()`select 1`;
    const [row] = await db()`
      select
        (select count(*) from businesses)::int as businesses,
        (select count(*) from phone_numbers)::int as phone_numbers,
        (select count(*) from phone_numbers where business_id is not null)::int as assigned_numbers,
        (select count(*) from calls where started_at > now() - interval '24 hours')::int as calls_24h,
        (select count(*) from pipeline_steps where status = 'failed' and finished_at > now() - interval '24 hours')::int as failed_pipeline_steps_24h`;
    database = { ok: true, latencyMs: Date.now() - t, ...row };
  } catch (err) {
    database = fail(err);
  }
  return {
    service: {
      revision: process.env.K_REVISION ?? null,
      uptimeSeconds: Math.round(process.uptime()),
      publicBaseUrl: config.publicBaseUrl,
      node: process.version,
    },
    configured: {
      vapi: !!process.env.VAPI_API_KEY,
      openai: !!process.env.OPENAI_API_KEY,
      google: !!process.env.GOOGLE_GENERATIVE_AI_API_KEY,
      anthropic: !!process.env.ANTHROPIC_API_KEY,
      twilio: !!(config.twilio.accountSid && config.twilio.authToken),
      twilioFromNumber: !!config.twilio.fromNumber,
      twilioBundle: !!process.env.TWILIO_BUNDLE_SID,
      twilioAddress: !!process.env.TWILIO_ADDRESS_SID,
      notifier: config.notifier,
      emailSender: emailConfig().senderUser || null,
      emailProblem: emailConfig().senderProblem ?? null,
      emailFrom: process.env.EMAIL_FROM ?? null,
    },
    ops: { public: config.opsPublic, redacted: config.opsRedact },
    database,
  };
}
