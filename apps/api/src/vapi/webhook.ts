// Vapi server URL: assistant-request (pick the business by the number called), tool-calls, end-of-call-report.
import { sendCallRecap } from "../portal/recap";
import { endDetail, getBusiness, recordCallEvent, recordCallStart, recordNumberCall, resolveBusinessForCall, upsertCall, withCallScope, type NewCallEvent } from "@cas/db";
import type { Business, ToolName } from "@cas/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "../config";
import { VERTICAL_MODULES } from "../verticals";
import { buildAssistant } from "./assistant";
import { checkCallLimits, LIMIT_MESSAGE } from "./limits";

type VapiMessage = {
  type: string;
  call?: { id?: string; phoneNumberId?: string; phoneNumber?: { number?: string }; customer?: { number?: string } };
  phoneNumber?: { id?: string; number?: string };
  customer?: { number?: string };
  assistant?: { metadata?: { businessId?: string } };
  toolCallList?: { id: string; type?: string; function: { name: string; arguments: unknown } }[];
  artifact?: { transcript?: string; recordingUrl?: string };
  analysis?: { summary?: string };
  endedReason?: string;
  startedAt?: string;
  endedAt?: string;
  cost?: number;
};

// callId → businessId, so tool calls don't have to re-resolve the number. Falls back to lookup.
const callBusiness = new Map<string, { businessId: string; at: number }>();
const CACHE_MS = 2 * 3600_000;

function remember(callId: string | undefined, businessId: string) {
  if (!callId) return;
  callBusiness.set(callId, { businessId, at: Date.now() });
  if (callBusiness.size > 5000) {
    for (const [k, v] of callBusiness) if (Date.now() - v.at > CACHE_MS) callBusiness.delete(k);
  }
}

const calledNumber = (m: VapiMessage) => m.phoneNumber?.number ?? m.call?.phoneNumber?.number ?? null;
const phoneNumberId = (m: VapiMessage) => m.call?.phoneNumberId ?? m.phoneNumber?.id ?? null;
const customerNumber = (m: VapiMessage) => m.customer?.number ?? m.call?.customer?.number ?? null;

async function businessFor(m: VapiMessage): Promise<Business | null> {
  const cached = m.call?.id ? callBusiness.get(m.call.id) : undefined;
  const fromMetadata = m.assistant?.metadata?.businessId;
  const id = cached?.businessId ?? fromMetadata;
  if (id) return getBusiness(id);
  return resolveBusinessForCall(calledNumber(m), phoneNumberId(m), config.publicDemoSlug);
}

function authorised(req: FastifyRequest): boolean {
  if (!config.vapiWebhookToken) return !config.isProduction;
  const auth = req.headers.authorization;
  const secret = req.headers["x-vapi-secret"];
  return auth === `Bearer ${config.vapiWebhookToken}` || secret === config.vapiWebhookToken;
}

/** Record what happened during a call without holding the call up: failures are only logged. */
function logEvent(e: NewCallEvent, log: FastifyInstance["log"]) {
  recordCallEvent(e).catch((err) => log.warn({ event: "call_event", callId: e.call_id, err }, "couldn't record call event"));
}

const TOOL_LABEL: Record<string, string> = {
  search_properties: "Searched listings",
  get_property_details: "Looked up a property",
  check_viewing_availability: "Checked viewing slots",
  book_viewing: "Booked a viewing",
  report_maintenance: "Logged a repair",
  register_landlord: "Captured a landlord lead",
  take_message: "Took a message",
  search_knowledge_base: "Searched the knowledge base",
};
const toolLabel = (name: string) => TOOL_LABEL[name] ?? name.replace(/_/g, " ");

/** A short, readable line for the event list: the arguments, then what the tool told the agent to say. */
function toolDetail(args: Record<string, unknown>, result: string): string {
  const a = Object.entries(args).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(", ");
  let r = result;
  try {
    const parsed = JSON.parse(result) as Record<string, unknown>;
    if (typeof parsed.say === "string") r = parsed.say;
    else if (Array.isArray(parsed.properties)) r = `${parsed.properties.length} listing${parsed.properties.length === 1 ? "" : "s"} found`;
    else if (Array.isArray(parsed.slots)) r = `${parsed.slots.length} slot${parsed.slots.length === 1 ? "" : "s"} offered`;
    else if (typeof parsed.status === "string") r = `status: ${parsed.status}`;
  } catch { /* plain text result */ }
  return [a, r.length > 200 ? `${r.slice(0, 199)}…` : r].filter(Boolean).join(" → ");
}

export function baseUrl(req: FastifyRequest): string {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const proto = (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0] ?? req.protocol;
  const host = (req.headers["x-forwarded-host"] as string | undefined) ?? req.headers.host;
  return `${proto}://${host}`;
}

/** Run one tool call; always returns a string for the model, never throws. */
export async function runTool(business: Business, name: string, rawArgs: unknown, callId: string | null, customer: string | null, log: FastifyInstance["log"]): Promise<string> {
  const handler = VERTICAL_MODULES[business.vertical].handlers[name as ToolName];
  if (!handler) {
    log.warn({ event: "tool", callId, business: business.slug, tool: name, ok: false }, `tool ${name} not available for ${business.vertical}`);
    return `Tool ${name} isn't available. Take a message instead.`;
  }
  let args: Record<string, unknown> = {};
  try {
    args = typeof rawArgs === "string" ? JSON.parse(rawArgs || "{}") : ((rawArgs ?? {}) as Record<string, unknown>);
  } catch {
    log.warn({ event: "tool", callId, business: business.slug, tool: name, ok: false }, `tool ${name}: invalid arguments`);
    return "The tool arguments weren't valid. Try again.";
  }
  const t0 = Date.now();
  try {
    // Inside the call's scope, so any text or email the tool sends is tied to this call.
    const result = await withCallScope(callId, business.id, () => handler({ business, callId, customerNumber: customer }, args));
    const text = typeof result === "string" ? result : JSON.stringify(result);
    log.info({ event: "tool", callId, business: business.slug, tool: name, ms: Date.now() - t0, ok: true, args, resultPreview: text.slice(0, 1000) }, `tool ${name} ok`);
    if (callId) logEvent({ call_id: callId, business_id: business.id, kind: "tool", label: toolLabel(name), detail: toolDetail(args, text), ok: true, data: { tool: name, ms: Date.now() - t0, args, result: text.slice(0, 1000) } }, log);
    return text;
  } catch (err) {
    log.error({ event: "tool", callId, business: business.slug, tool: name, ms: Date.now() - t0, ok: false, args, err }, `tool ${name} failed`);
    if (callId) logEvent({ call_id: callId, business_id: business.id, kind: "tool", label: `${toolLabel(name)} (failed)`, detail: (err as Error).message, ok: false, data: { tool: name, args } }, log);
    return "Something went wrong on our side. Apologise and take a message so the team can call back.";
  }
}

export async function vapiRoutes(app: FastifyInstance) {
  app.post("/vapi/webhook", async (req, reply) => {
    if (!authorised(req)) {
      req.log.warn({ event: "vapi", ok: false }, "webhook rejected: wrong or missing token (check the server URL auth in Vapi)");
      return reply.code(401).send({ error: "unauthorised" });
    }
    const message = (req.body as { message?: VapiMessage })?.message;
    if (!message?.type) return reply.code(400).send({ error: "missing message" });
    const callId = message.call?.id ?? null;

    switch (message.type) {
      case "assistant-request": {
        const t0 = Date.now();
        const business = await resolveBusinessForCall(calledNumber(message), phoneNumberId(message), config.publicDemoSlug);
        if (!business) {
          req.log.warn({ event: "call_start", callId, called: calledNumber(message), customer: customerNumber(message), phoneNumberId: phoneNumberId(message), ok: false }, "no business for the number called");
          return { error: "This number isn't set up yet. Please try again later." };
        }
        remember(message.call?.id, business.id);
        recordNumberCall(calledNumber(message), phoneNumberId(message)).catch((err) => req.log.warn({ err }, "couldn't record call on number"));
        // Record the call now so per-caller limits count it, then check spend/abuse limits.
        if (callId) {
          await recordCallStart({ id: callId, business_id: business.id, called_number: calledNumber(message), customer_number: customerNumber(message) })
            .catch((err) => req.log.warn({ err }, "couldn't record call start"));
          logEvent({ call_id: callId, business_id: business.id, kind: "call_start", label: "Call started", detail: [customerNumber(message) && `From ${customerNumber(message)}`, calledNumber(message) && `to ${calledNumber(message)}`].filter(Boolean).join(" "), ok: null }, req.log);
        }
        let line: "client" | "demo" = "demo";
        try {
          const limit = await checkCallLimits({ business, calledNumber: calledNumber(message), phoneNumberId: phoneNumberId(message), customerNumber: customerNumber(message) });
          if (!limit.ok) {
            req.log.warn({ event: limit.event, callId, business: business.slug, called: calledNumber(message), customer: customerNumber(message), ...limit.detail }, `call refused: ${limit.event}`);
            if (callId) logEvent({ call_id: callId, business_id: business.id, kind: "limit", label: "Call refused: limit reached", detail: `${limit.event}${Object.keys(limit.detail ?? {}).length ? ` · ${JSON.stringify(limit.detail)}` : ""}`, ok: false }, req.log);
            if (callId) await upsertCall({ id: callId, business_id: business.id, called_number: calledNumber(message), customer_number: customerNumber(message), started_at: null, ended_at: new Date().toISOString(), duration_seconds: 0, ended_reason: `limit: ${limit.event}`, summary: null, transcript: null, recording_url: null, cost_usd: null }).catch(() => undefined);
            return { error: LIMIT_MESSAGE };
          }
          line = limit.line;
        } catch (err) {
          // Never block a call because the limit check itself failed.
          req.log.error({ event: "limits", callId, business: business.slug, err }, "limit check failed; allowing the call");
        }
        const assistant = await buildAssistant(business, `${baseUrl(req)}/vapi/webhook`, new Date(), { callerNumber: customerNumber(message), line });
        req.log.info({ event: "call_start", callId, business: business.slug, called: calledNumber(message), customer: customerNumber(message), phoneNumberId: phoneNumberId(message), ms: Date.now() - t0 }, `call started for ${business.slug}`);
        return { assistant };
      }

      case "tool-calls": {
        const business = await businessFor(message);
        const calls = message.toolCallList ?? [];
        if (!business) {
          req.log.warn({ event: "tool", callId, tools: calls.map((c) => c.function.name), ok: false }, "tool calls for an unknown call/business");
          return { results: calls.map((c) => ({ name: c.function.name, toolCallId: c.id, result: "Sorry, I can't access the agency's systems right now. Take a message." })) };
        }
        remember(message.call?.id, business.id);
        const results = [];
        for (const c of calls) {
          const result = await runTool(business, c.function.name, c.function.arguments, message.call?.id ?? null, customerNumber(message), req.log);
          results.push({ name: c.function.name, toolCallId: c.id, result });
        }
        return { results };
      }

      case "end-of-call-report": {
        const business = await businessFor(message);
        const started = message.startedAt ? new Date(message.startedAt) : null;
        const ended = message.endedAt ? new Date(message.endedAt) : null;
        if (message.call?.id) {
          await upsertCall({
            id: message.call.id,
            business_id: business?.id ?? null,
            called_number: calledNumber(message),
            customer_number: customerNumber(message),
            started_at: started?.toISOString() ?? null,
            ended_at: ended?.toISOString() ?? null,
            duration_seconds: started && ended ? Math.round((ended.getTime() - started.getTime()) / 1000) : null,
            ended_reason: message.endedReason ?? null,
            summary: message.analysis?.summary ?? null,
            transcript: message.artifact?.transcript ?? null,
            recording_url: message.artifact?.recordingUrl ?? null,
            cost_usd: message.cost != null ? String(message.cost) : null,
          });
          callBusiness.delete(message.call.id);
        }
        const duration = started && ended ? Math.round((ended.getTime() - started.getTime()) / 1000) : null;
        if (message.call?.id) logEvent({ call_id: message.call.id, business_id: business?.id ?? null, kind: "call_end", label: "Call ended", detail: endDetail(message.endedReason ?? null, duration, message.cost ?? 0), ok: null, at: ended ?? undefined, data: { endedReason: message.endedReason ?? null, durationSeconds: duration, costUsd: message.cost ?? null } }, req.log);
        req.log.info({ event: "call_end", callId, business: business?.slug ?? null, endedReason: message.endedReason ?? null, durationSeconds: duration, costUsd: message.cost ?? null }, `call ended: ${message.endedReason ?? "unknown"}`);
        if (message.analysis?.summary) req.log.info({ event: "call_summary", callId, business: business?.slug ?? null, summary: message.analysis.summary }, "call summary");
        if (business && message.call?.id) {
          const id = message.call.id;
          await withCallScope(id, business.id, () => sendCallRecap(business, id, message.analysis?.summary ?? null, req.log))
            .catch((err) => req.log.error({ event: "call_recap", callId, err }, "recap email failed"));
        }
        return { ok: true };
      }

      default:
        req.log.debug({ event: "vapi", type: message.type, callId }, `vapi ${message.type}`);
        return { ok: true };
    }
  });
}
