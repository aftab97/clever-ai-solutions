// Admin API for the internal console. Bearer ADMIN_TOKEN on every route.
import { jobserveAdminRoutes } from "../jobserve/routes";
import { portalLink } from "../portal/link";
import { adminCalendarViewing } from "../viewings";
import { checklistStatus } from "../checklist";
import { testEmail } from "../email-templates";
import { bearerAllowed } from "../auth";
import {
  addPhoneNumber, purgeCallerData, regeneratePortalToken, extendPortal, failedSteps, getStep, listAccountRuns, assignPhoneNumber, createBusiness, createDocument, deleteDocument,
  deletePhoneNumber, getBusiness, getCoreActivity, getDocument, getRun, getSetting, lettings, listBusinesses,
  listChunks, listDocuments, listDraftIds, listExtracted, listPhoneNumbers, listRuns, listSteps, searchChunks,
  setSetting, updateBusiness, updateDocument, businessSpend, getSpendLimits, LIMITS_SETTING_KEY, type SpendLimits,
  spendTimeline, callEvents,
} from "@cas/db";
import {
  applyExtracted, currentExtractionChoice, EXTRACTION_SETTING_KEY, embedQuery, providerConfigured, rejectExtracted,
  retryFailed, retryStep, startCrawl, startEmbed, startRefresh,
} from "@cas/ingest";
import {
  AGENT_MODELS, checklistFor, isDemoBusiness, EXTRACTION_MODELS, isVerticalId, PROVIDER_KEY_ENV, VERTICAL_LIST,
  type Business, type BusinessInput, type ChecklistItem, type ChecklistStatus, type ModelChoice, type ModelProvider,
  type ModelSettings, type PhoneNumberPurpose, type PropertyInput,
  DEMO_DAYS, DEMO_EXTEND_DAYS,
} from "@cas/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config";
import { emailConfig, sendEmail } from "../email";
import { buyUkNumber, retryProvisionSteps, startProvision } from "../telephony/provision";
import { AGENT_MODEL_SETTING_KEY, agentModelFor, buildAssistant } from "../vapi/assistant";
import { baseUrl, runTool } from "../vapi/webhook";

type Params = { id: string };

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function businessOr404(id: string): Promise<Business> {
  const b = await getBusiness(id);
  if (!b) throw new HttpError(404, "Business not found");
  return b;
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);


export async function adminRoutes(app: FastifyInstance) {
  app.addHook("onRequest", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!config.adminToken && !config.isProduction) return;
    if (config.adminPublic) return; // only if Terraform admin_public = true
    if (!bearerAllowed(req.headers.authorization)) return reply.code(401).send({ error: "unauthorised" });
  });
  app.setErrorHandler((err: Error, _req, reply) => {
    const status = err instanceof HttpError ? err.status : (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    reply.code(status).send({ error: err.message });
  });

  await app.register(jobserveAdminRoutes, { prefix: "/jobserve" });

  // ---------------------------------------------------------------- meta & settings
  app.get("/verticals", async () => VERTICAL_LIST);

  app.get("/settings/models", async (): Promise<ModelSettings & { options: { extraction: typeof EXTRACTION_MODELS; agent: typeof AGENT_MODELS }; keyEnv: typeof PROVIDER_KEY_ENV }> => {
    const providers = Object.keys(PROVIDER_KEY_ENV) as ModelProvider[];
    const agentGlobal = await getSetting<ModelChoice>(AGENT_MODEL_SETTING_KEY);
    return {
      extraction: await currentExtractionChoice(),
      agent: agentGlobal ?? { provider: config.agent.llmProvider as ModelProvider, model: config.agent.llmModel },
      providersConfigured: Object.fromEntries(providers.map((p) => [p, providerConfigured(p)])) as Record<ModelProvider, boolean>,
      options: { extraction: EXTRACTION_MODELS, agent: AGENT_MODELS },
      keyEnv: PROVIDER_KEY_ENV,
    };
  });

  app.put<{ Body: { extraction?: ModelChoice; agent?: ModelChoice } }>("/settings/models", async (req) => {
    const valid = (c?: ModelChoice) => c && c.provider in PROVIDER_KEY_ENV && typeof c.model === "string" && c.model.trim();
    if (req.body.extraction) {
      if (!valid(req.body.extraction)) throw new HttpError(400, "Invalid extraction model");
      await setSetting(EXTRACTION_SETTING_KEY, { provider: req.body.extraction.provider, model: req.body.extraction.model.trim() });
    }
    if (req.body.agent) {
      if (!valid(req.body.agent)) throw new HttpError(400, "Invalid agent model");
      await setSetting(AGENT_MODEL_SETTING_KEY, { provider: req.body.agent.provider, model: req.body.agent.model.trim() });
    }
    return { ok: true };
  });

  // Spend/abuse limits for demo lines (per-business caps live on each business).
  app.get("/settings/limits", async () => getSpendLimits());

  app.put<{ Body: Partial<SpendLimits> }>("/settings/limits", async (req) => {
    const current = await getSpendLimits();
    const parse = (v: unknown, label: string, max: number) => {
      if (v === null || v === "" || v === 0) return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `${label} must be a number from 0 to ${max} (blank = no limit)`);
      return n;
    };
    const next: SpendLimits = {
      daily_demo_cap_usd: "daily_demo_cap_usd" in req.body ? parse(req.body.daily_demo_cap_usd, "Daily cap", 100000) : current.daily_demo_cap_usd,
      caller_calls_per_hour: "caller_calls_per_hour" in req.body ? (() => { const n = parse(req.body.caller_calls_per_hour, "Calls per caller", 1000); return n == null ? null : Math.round(n); })() : current.caller_calls_per_hour,
    };
    await setSetting(LIMITS_SETTING_KEY, next);
    return next;
  });

  // ---------------------------------------------------------------- businesses
  app.get("/businesses", async () => listBusinesses());

  app.post<{ Body: Partial<BusinessInput> & { assign_number?: boolean; crawl_website?: boolean } }>("/businesses", async (req) => {
    const { name, vertical, assign_number, crawl_website, ...rest } = req.body;
    if (!name?.trim()) throw new HttpError(400, "Name is required");
    if (!vertical || !isVerticalId(vertical)) throw new HttpError(400, "Choose a valid vertical");
    const status = rest.status ?? "demo";
    const business = await createBusiness({
      ...rest, name: name.trim(), vertical, status, slug: rest.slug?.trim() || slugify(name),
      demo_expires_at: rest.demo_expires_at ?? (status === "demo" ? new Date(Date.now() + DEMO_DAYS * 86400_000).toISOString() : null),
    });
    // Onboarding automation: provision a number and/or crawl the website, both as watchable pipeline runs.
    if (assign_number) await startProvision(business.id, `${baseUrl(req)}/vapi/webhook`, { assign: true });
    if (crawl_website && business.website) await startCrawl(business.id, business.website, 25);
    return business;
  });

  app.get<{ Params: Params }>("/businesses/:id", async (req) => businessOr404(req.params.id));

  app.patch<{ Params: Params; Body: Partial<BusinessInput> }>("/businesses/:id", async (req) => {
    await businessOr404(req.params.id);
    if ("voice_cap_usd" in req.body) {
      const raw = req.body.voice_cap_usd;
      if (raw === null || raw === "") req.body.voice_cap_usd = null;
      else {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0 || n > 10000) throw new HttpError(400, "The spend cap must be a dollar amount (or blank for no cap)");
        req.body.voice_cap_usd = Math.round(n * 100) / 100;
      }
    }
    return updateBusiness(req.params.id, req.body);
  });

  /** Demo spend since the current demo number was assigned, against the business's cap. */
  app.get<{ Params: Params }>("/businesses/:id/spend", async (req) => {
    await businessOr404(req.params.id);
    return businessSpend(req.params.id);
  });

  app.get<{ Params: Params }>("/businesses/:id/portal", async (req) => portalLink(await businessOr404(req.params.id), baseUrl(req)));
  /** Replace the link (old one stops at once, end date unchanged). Only for a link that reached the wrong person. */
  app.post<{ Params: Params }>("/businesses/:id/portal/regenerate", async (req) => {
    const b = await regeneratePortalToken(req.params.id);
    if (!b) throw new HttpError(404, "Business not found");
    return portalLink(b, baseUrl(req));
  });
  /** More time on the same link: the whole demo (calls, number, link) moves together. Needs a demo number. */
  app.post<{ Params: Params; Body: { days?: number } }>("/businesses/:id/portal/extend", async (req) => {
    const days = req.body?.days ?? DEMO_EXTEND_DAYS;
    if (!Number.isInteger(days) || days < 1 || days > 60) throw new HttpError(400, "days must be a whole number from 1 to 60");
    const b = await extendPortal(req.params.id, days);
    if (!b) throw new HttpError(404, "Business not found");
    if (b === "no_demo_number") throw new HttpError(400, "Only a demo with a demo number can be extended. Assign a number first.");
    return portalLink(b, baseUrl(req));
  });

  app.get<{ Params: Params }>("/businesses/:id/checklist", async (req) => checklistStatus(await businessOr404(req.params.id)));

  app.post<{ Params: Params; Body: ChecklistItem }>("/businesses/:id/checklist", async (req) => {
    const b = await businessOr404(req.params.id);
    const item = req.body;
    if (!item.label?.trim()) throw new HttpError(400, "Label is required");
    const key = slugify(item.key || item.label).replace(/-/g, "_");
    if (checklistFor(b.vertical, b.custom_items).some((i) => i.key === key)) throw new HttpError(409, "An item with that name already exists");
    const custom: ChecklistItem = { key, label: item.label.trim(), kind: "knowledge", required: !!item.required, hint: item.hint?.trim() || item.label.trim() };
    await updateBusiness(b.id, { custom_items: [...b.custom_items, custom] });
    return checklistStatus((await getBusiness(b.id))!);
  });

  app.delete<{ Params: Params & { key: string } }>("/businesses/:id/checklist/:key", async (req) => {
    const b = await businessOr404(req.params.id);
    await updateBusiness(b.id, { custom_items: b.custom_items.filter((i) => i.key !== req.params.key) });
    return checklistStatus((await getBusiness(b.id))!);
  });

  app.get<{ Params: Params }>("/businesses/:id/assistant-preview", async (req) => {
    const b = await businessOr404(req.params.id);
    return { model: await agentModelFor(b), assistant: await buildAssistant(b, `${baseUrl(req)}/vapi/webhook`) };
  });

  /** Run an agent tool as if during a call: test the agent's data without a phone. */
  app.post<{ Params: Params; Body: { tool: string; args: Record<string, unknown> } }>("/businesses/:id/test-tool", async (req) => {
    const b = await businessOr404(req.params.id);
    const result = await runTool(b, req.body.tool, req.body.args ?? {}, `admin-test-${Date.now()}`, null, app.log);
    try {
      return { result: JSON.parse(result) };
    } catch {
      return { result };
    }
  });

  // ---------------------------------------------------------------- phone numbers
  /** Send a test email from the booking address, to check Workspace delegation end to end. */
  app.post<{ Body: { to?: string } }>("/email/test", async (req) => {
    const to = req.body?.to?.trim();
    if (!to) throw new HttpError(400, "to is required");
    const cfg = emailConfig();
    const result = await sendEmail({ to, ...testEmail(cfg.fromAddress) });
    return { ...result, from: cfg.fromAddress, sender: cfg.senderUser || null };
  });

  app.get("/phone-numbers", async () => listPhoneNumbers());

  app.post<{ Body: { number: string; purpose: PhoneNumberPurpose; vapi_phone_number_id?: string; label?: string } }>("/phone-numbers", async (req) => {
    const number = req.body.number?.replace(/\s+/g, "");
    if (!/^\+\d{8,15}$/.test(number ?? "")) throw new HttpError(400, "Use E.164 format, e.g. +442071234567");
    if (!["client", "demo", "public_demo"].includes(req.body.purpose)) throw new HttpError(400, "Invalid purpose");
    return addPhoneNumber({ ...req.body, number: number! });
  });

  app.post<{ Params: { number: string }; Body: { business_id: string | null; expires_at?: string | null; purpose?: PhoneNumberPurpose } }>("/phone-numbers/:number/assign", async (req) => {
    if (req.body.business_id) await businessOr404(req.body.business_id);
    const purpose = req.body.purpose;
    if (purpose && !["client", "demo", "public_demo"].includes(purpose)) throw new HttpError(400, "purpose must be client, demo or public_demo");
    const target = req.body.business_id ? await businessOr404(req.body.business_id) : null;
    // A demo line on a demo business: one end date for the demo, its number and its dashboard link. The chosen
    // length wins; with none given, the demo runs DEMO_DAYS from now.
    const isDemoLine = (purpose ?? "demo") === "demo" && target?.status === "demo";
    const expiresAt = isDemoLine ? (req.body.expires_at ?? new Date(Date.now() + DEMO_DAYS * 86400_000).toISOString()) : (req.body.expires_at ?? null);
    const n = await assignPhoneNumber(decodeURIComponent(req.params.number), req.body.business_id, expiresAt, purpose);
    if (!n) throw new HttpError(404, "Number not found");
    if (isDemoLine && target) await updateBusiness(target.id, { demo_expires_at: expiresAt });
    return (await listPhoneNumbers()).find((p) => p.number === n.number) ?? n;
  });

  /** Provision run: sync Twilio numbers, register them with Vapi, and optionally assign one to the business. */
  app.post<{ Params: Params; Body: { assign?: boolean } }>("/businesses/:id/pipeline/provision", async (req) => {
    await businessOr404(req.params.id);
    return startProvision(req.params.id, `${baseUrl(req)}/vapi/webhook`, { assign: req.body?.assign ?? true });
  });

  /** Account-wide: sync Twilio numbers into the pool and register them with Vapi (no assignment). */
  app.post("/phone-numbers/sync", async (req) => startProvision(null, `${baseUrl(req)}/vapi/webhook`, { assign: false }));
  app.get("/pipeline/account-runs", async () => listAccountRuns());

  /** Buys a number on Twilio (costs money). The admin UI asks for confirmation before calling this. */
  app.post<{ Body: { areaCode?: string; confirm?: boolean } }>("/phone-numbers/buy", async (req) => {
    if (!req.body?.confirm) throw new HttpError(400, "Confirmation required to buy a number");
    try {
      return await buyUkNumber(req.body.areaCode?.trim() || undefined);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });

  app.delete<{ Params: { number: string } }>("/phone-numbers/:number", async (req) => {
    const removed = await deletePhoneNumber(decodeURIComponent(req.params.number));
    if (!removed) throw new HttpError(400, "Only placeholder numbers (not on Twilio) can be removed. Release a Twilio number instead.");
    return { ok: true };
  });

  // ---------------------------------------------------------------- knowledge base
  app.get<{ Params: Params }>("/businesses/:id/kb", async (req) => listDocuments(req.params.id));

  app.post<{ Params: Params; Body: { title: string; content: string; topic?: string | null } }>("/businesses/:id/kb", async (req) => {
    await businessOr404(req.params.id);
    if (!req.body.title?.trim() || !req.body.content?.trim()) throw new HttpError(400, "Title and content are required");
    return createDocument({ businessId: req.params.id, title: req.body.title.trim(), content: req.body.content, topic: req.body.topic ?? null, source: "manual" });
  });

  app.patch<{ Params: { docId: string }; Body: { title?: string; content?: string; topic?: string | null } }>("/kb/:docId", async (req) => {
    const doc = await updateDocument(req.params.docId, req.body);
    if (!doc) throw new HttpError(404, "Document not found");
    return doc;
  });

  app.delete<{ Params: { docId: string } }>("/kb/:docId", async (req) => {
    await deleteDocument(req.params.docId);
    return { ok: true };
  });

  app.get<{ Params: { docId: string } }>("/kb/:docId", async (req) => {
    const doc = await getDocument(req.params.docId);
    if (!doc) throw new HttpError(404, "Document not found");
    return { ...doc, chunks: await listChunks(doc.id) };
  });

  /** Approve = chunk + embed, as a pipeline run you can watch and retry. */
  app.post<{ Params: Params; Body: { documentIds?: string[]; allDrafts?: boolean } }>("/businesses/:id/kb/approve", async (req) => {
    await businessOr404(req.params.id);
    const ids = req.body.allDrafts ? await listDraftIds(req.params.id) : req.body.documentIds ?? [];
    if (!ids.length) throw new HttpError(400, "Nothing to approve");
    return startEmbed(req.params.id, ids);
  });

  /** Try retrieval: what would the agent find for this question? */
  app.post<{ Params: Params; Body: { query: string } }>("/businesses/:id/kb/search", async (req) => {
    if (!req.body.query?.trim()) throw new HttpError(400, "Query is required");
    return searchChunks(req.params.id, await embedQuery(req.body.query), 5);
  });

  // ---------------------------------------------------------------- pipeline
  app.get<{ Params: Params }>("/businesses/:id/pipeline/runs", async (req) => listRuns(req.params.id));

  app.get<{ Params: { runId: string } }>("/pipeline/runs/:runId", async (req) => {
    const run = await getRun(req.params.runId);
    if (!run) throw new HttpError(404, "Run not found");
    return { run, steps: await listSteps(run.id) };
  });

  app.post<{ Params: Params; Body: { url: string; maxPages?: number } }>("/businesses/:id/pipeline/crawl", async (req) => {
    await businessOr404(req.params.id);
    let url: URL;
    try {
      url = new URL(req.body.url);
      if (!/^https?:$/.test(url.protocol)) throw new Error();
    } catch {
      throw new HttpError(400, "Enter a full website address, e.g. https://www.example.co.uk");
    }
    const maxPages = Math.min(Math.max(Number(req.body.maxPages ?? 25), 1), 100);
    return startCrawl(req.params.id, url.toString(), maxPages);
  });

  app.post<{ Params: Params }>("/businesses/:id/pipeline/refresh", async (req) => {
    await businessOr404(req.params.id);
    try {
      return await startRefresh(req.params.id);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });

  app.post<{ Params: { stepId: string } }>("/pipeline/steps/:stepId/retry", async (req) => {
    const step = await getStep(req.params.stepId);
    if (!step) throw new HttpError(404, "Step not found");
    if (["sync", "register", "assign"].includes(step.stage)) {
      await retryProvisionSteps(step.run_id, [step], `${baseUrl(req)}/vapi/webhook`);
      return getRun(step.run_id);
    }
    return retryStep(req.params.stepId);
  });
  app.post<{ Params: { runId: string } }>("/pipeline/runs/:runId/retry-failed", async (req) => {
    const run = await getRun(req.params.runId);
    if (!run) throw new HttpError(404, "Run not found");
    if (run.kind === "provision") {
      await retryProvisionSteps(run.id, await failedSteps(run.id), `${baseUrl(req)}/vapi/webhook`);
      return getRun(run.id);
    }
    return retryFailed(req.params.runId);
  });

  // ---------------------------------------------------------------- extraction review queue
  app.get<{ Params: Params; Querystring: { status?: "pending" | "applied" | "rejected" } }>("/businesses/:id/extracted", async (req) =>
    listExtracted(req.params.id, req.query.status),
  );

  app.post<{ Params: { recordId: string }; Body: { data?: Record<string, unknown> } }>("/extracted/:recordId/apply", async (req) => {
    try {
      return await applyExtracted(req.params.recordId, req.body?.data);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });

  app.post<{ Params: { recordId: string } }>("/extracted/:recordId/reject", async (req) => {
    await rejectExtracted(req.params.recordId);
    return { ok: true };
  });

  /** Destructive: delete caller personal data for one business. The UI confirms first. */
  app.post<{ Params: Params; Body: { confirm?: boolean } }>("/businesses/:id/purge-caller-data", async (req) => {
    if (!req.body?.confirm) throw new HttpError(400, "Confirmation required");
    await businessOr404(req.params.id);
    return purgeCallerData(req.params.id);
  });

  // ---------------------------------------------------------------- activity
  app.get<{ Params: Params }>("/businesses/:id/activity", async (req) => getCoreActivity(req.params.id));

  /**
   * A playable link for a call recording. Vapi keeps recordings in private storage, so the stored recording_url
   * can't be played directly; Vapi's authenticated endpoint answers with a 302 to a short-lived signed URL.
   */
  /** Calls with cost and a running total, for the Spend page. business = a business id or "all"; from/to = ISO dates
   * (from=demo: since the business's current demo number was assigned). */
  app.get<{ Querystring: { business?: string; from?: string; to?: string } }>("/spend", async (req) => {
    const { business, from, to } = req.query;
    const businessId = business && business !== "all" ? business : null;
    if (businessId && !/^[0-9a-f-]{36}$/i.test(businessId)) throw new HttpError(400, "business must be a business id or 'all'");
    if (businessId) await businessOr404(businessId);
    const date = (v: string | undefined, name: string) => {
      if (!v) return null;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, `${name} must be a date`);
      return d;
    };
    if (from === "demo") {
      if (!businessId) throw new HttpError(400, "Pick a business to see its demo period");
      const since = (await businessSpend(businessId)).since;
      return spendTimeline({ businessId, from: since ? new Date(since) : null, to: date(to, "to") });
    }
    return spendTimeline({ businessId, from: date(from, "from"), to: date(to, "to") });
  });

  /** One call (transcript included) with what happened during it, for the call slideout. */
  app.get<{ Params: { callId: string } }>("/calls/:callId/events", async (req) => {
    const result = await callEvents(req.params.callId);
    if (!result) throw new HttpError(404, "Call not found");
    return result;
  });

  app.get<{ Params: { callId: string } }>("/calls/:callId/recording", async (req) => {
    const key = process.env.VAPI_API_KEY;
    if (!key) throw new HttpError(503, "VAPI_API_KEY isn't set on the server");
    const id = encodeURIComponent(req.params.callId);
    for (const kind of ["mono-recording", "stereo-recording"]) {
      const res = await fetch(`https://api.vapi.ai/call/${id}/${kind}`, {
        headers: { authorization: `Bearer ${key}` },
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) return { url: location };
      if (res.ok) return { url: res.url };
      if (res.status !== 404) throw new HttpError(502, `Vapi couldn't provide the recording (${res.status})`);
    }
    throw new HttpError(404, "No recording for this call");
  });

  // ---------------------------------------------------------------- vertical: letting_agent
  app.get<{ Params: Params }>("/businesses/:id/lettings/properties", async (req) => lettings.listProperties(req.params.id));
  app.put<{ Params: Params; Body: PropertyInput }>("/businesses/:id/lettings/properties", async (req) => {
    const p = req.body;
    if (!p.ref || !p.address || !p.area || p.bedrooms == null) throw new HttpError(400, "Ref, address, area and bedrooms are required");
    if ((p.listing_type ?? "rent") === "sale" ? !p.price : !p.rent_pcm) {
      throw new HttpError(400, p.listing_type === "sale" ? "An asking price is required for a sale" : "Monthly rent is required for a rental");
    }
    return lettings.upsertProperty(req.params.id, p);
  });
  app.delete<{ Params: Params & { propertyId: string } }>("/businesses/:id/lettings/properties/:propertyId", async (req) => {
    await lettings.deleteProperty(req.params.id, req.params.propertyId);
    return { ok: true };
  });
  app.get<{ Params: Params }>("/businesses/:id/lettings/viewings", async (req) => lettings.listViewings(req.params.id));
  /** Calendar: every viewing with its property and the call it was booked on. */
  app.get<{ Params: Params }>("/businesses/:id/lettings/viewings/calendar", async (req) =>
    (await lettings.listViewingDetails(req.params.id)).map(adminCalendarViewing));

  app.patch<{ Params: Params & { viewingId: string }; Body: lettings.ViewingPatch }>("/businesses/:id/lettings/viewings/:viewingId", async (req) => {
    const b = req.body ?? {};
    const VIEWING_STATUSES = ["booked", "cancelled", "completed", "no_show"];
    if (b.status && !VIEWING_STATUSES.includes(b.status)) throw new HttpError(400, `status must be one of ${VIEWING_STATUSES.join(", ")}`);
    if (b.slot_start && Number.isNaN(Date.parse(b.slot_start))) throw new HttpError(400, "slot_start must be a date and time");
    if (b.full_name !== undefined && !String(b.full_name).trim()) throw new HttpError(400, "Name can't be empty");
    if (b.mobile !== undefined && !String(b.mobile).trim()) throw new HttpError(400, "Mobile can't be empty");
    const updated = await lettings.updateViewing(req.params.id, req.params.viewingId, {
      ...b,
      ...(b.slot_start ? { slot_start: new Date(b.slot_start).toISOString() } : {}),
      ...(b.email !== undefined ? { email: b.email?.trim() || null } : {}),
      ...(b.notes !== undefined ? { notes: b.notes?.trim() || null } : {}),
    });
    if (!updated) throw new HttpError(404, "Viewing not found");
    return updated;
  });
  app.get<{ Params: Params }>("/businesses/:id/lettings/tickets", async (req) => lettings.listTickets(req.params.id));
}
