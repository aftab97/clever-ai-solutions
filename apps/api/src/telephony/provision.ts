// Telephony provisioning: Twilio numbers → our pool → registered in Vapi → assigned to a business.
// Runs as a "provision" pipeline run so each step's status, errors and retries show in the admin UI.
import {
  addStep, claimFreeNumber, createRun, getBusiness, listPhoneNumbers, numbersForBusiness, setVapiPhoneNumberId,
  updateBusiness, upsertSyncedNumber,
} from "@cas/db";
import { PipelineError, runInBackground, runStep, type StepResult } from "@cas/ingest";
import type { PipelineRun, PipelineStep } from "@cas/shared";
import { DEMO_DAYS, INACTIVE_DAYS } from "@cas/shared";
import { config } from "../config";

const twilioAuth = () =>
  `Basic ${Buffer.from(`${config.twilio.accountSid}:${config.twilio.authToken}`).toString("base64")}`;

function requireTwilio() {
  if (!config.twilio.accountSid || !config.twilio.authToken) {
    throw new PipelineError("not_configured", "TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN aren't set on the server", false);
  }
}

type TwilioErrorBody = { code?: number; message?: string; more_info?: string };

/** Account SIDs in Twilio messages → "AC35a1…" (they end up in the UI and logs). */
const maskSids = (s: string) => s.replace(/\b(AC|PN)([a-f0-9]{4})[a-f0-9]{28}\b/g, "$1$2…");

/**
 * Turn a Twilio error response into a PipelineError with a message that says what to do.
 * `context` says whether money could have been spent, so the UI never leaves that in doubt.
 */
export function twilioError(status: number, body: TwilioErrorBody, context: "search" | "purchase" | "other" = "other"): PipelineError {
  const raw = maskSids(body.message ?? `HTTP ${status}`);
  const nothingBought = context === "search" ? " No number was bought." : context === "purchase" ? " Twilio refused the purchase, so nothing was bought." : "";
  const details = { httpStatus: status, twilioCode: body.code, twilioMessage: raw };
  if (body.code === 20003 && /not active|suspended|closed/i.test(body.message ?? "")) {
    // Twilio answers every request this way once the account is suspended (e.g. the balance ran out) or closed.
    return new PipelineError("twilio_account_inactive",
      `Twilio account is suspended or not active (usually the balance ran out). Top up or reactivate it at console.twilio.com/billing, then try again.${nothingBought}`,
      false, details);
  }
  if (status === 401 || body.code === 20003) {
    return new PipelineError("auth_failed", `Twilio rejected the Account SID / Auth Token on the server (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN).${nothingBought}`, false, details);
  }
  return new PipelineError(`twilio_${status}`, `Twilio: ${raw}${body.code ? ` (error ${body.code})` : ""}.${nothingBought}`,
    context !== "purchase" && (status >= 500 || status === 429), details);
}

async function twilioGet<T>(path: string, context: "search" | "other" = "other"): Promise<T> {
  requireTwilio();
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilio.accountSid}/${path}`, {
    headers: { authorization: twilioAuth() },
    signal: AbortSignal.timeout(20000),
  });
  const body = (await res.json().catch(() => ({}))) as T & TwilioErrorBody;
  if (!res.ok) throw twilioError(res.status, body, context);
  return body;
}

/** All numbers owned on the Twilio account. */
export async function listTwilioNumbers(): Promise<{ sid: string; phone_number: string; friendly_name: string }[]> {
  const out: { sid: string; phone_number: string; friendly_name: string }[] = [];
  let path: string | null = "IncomingPhoneNumbers.json?PageSize=100";
  while (path) {
    const page: { incoming_phone_numbers: typeof out; next_page_uri: string | null } = await twilioGet(path);
    out.push(...page.incoming_phone_numbers);
    path = page.next_page_uri ? page.next_page_uri.replace(/^.*\/Accounts\/[^/]+\//, "") : null;
  }
  return out;
}

/** Import a Twilio number into Vapi with no fixed assistant, so every call triggers assistant-request to us. */
async function registerWithVapi(number: string, label: string, webhookUrl: string): Promise<string> {
  const key = process.env.VAPI_API_KEY;
  if (!key) throw new PipelineError("not_configured", "VAPI_API_KEY isn't set on the server", false);
  requireTwilio();
  const res = await fetch("https://api.vapi.ai/phone-number", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      provider: "twilio",
      number,
      twilioAccountSid: config.twilio.accountSid,
      twilioAuthToken: config.twilio.authToken,
      name: label.slice(0, 40),
      server: {
        url: webhookUrl,
        ...(config.vapiWebhookToken ? { headers: { Authorization: `Bearer ${config.vapiWebhookToken}` } } : {}),
      },
    }),
    signal: AbortSignal.timeout(20000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string | string[] };
  if (!res.ok || !body.id) {
    const msg = Array.isArray(body.message) ? body.message.join("; ") : body.message;
    throw new PipelineError(`vapi_${res.status}`, `Vapi: ${msg ?? res.statusText}`, res.status >= 500 || res.status === 429);
  }
  return body.id;
}

/**
 * Provision run: sync Twilio numbers into the pool, register unregistered ones with Vapi,
 * then (if a business is given) assign it a free number.
 */
export async function startProvision(businessId: string | null, webhookUrl: string, opts: { assign: boolean }): Promise<PipelineRun> {
  const run = await createRun(businessId, "provision", { webhookUrl, assign: opts.assign });
  runInBackground(run.id, async () => {
    const sync = await addStep(run.id, businessId, "sync", "twilio");
    await runStep(sync, async (): Promise<StepResult> => {
      const numbers = await listTwilioNumbers();
      let added = 0;
      for (const n of numbers) if ((await upsertSyncedNumber(n.phone_number, n.sid, n.friendly_name)) === "added") added++;
      return { output: { onTwilio: numbers.length, addedToPool: added } };
    });

    for (const n of (await listPhoneNumbers()).filter((p) => !p.vapi_phone_number_id && p.twilio_sid)) {
      await registerStep(run.id, businessId, n.number, n.label ?? `CAS ${n.number}`, webhookUrl);
    }

    if (opts.assign && businessId) await assignStep(run.id, businessId);
  });
  return run;
}

async function registerStep(runId: string, businessId: string | null, number: string, label: string, webhookUrl: string, existing?: PipelineStep) {
  const step = existing ?? (await addStep(runId, businessId, "register", number));
  await runStep(step, async (): Promise<StepResult> => {
    const id = await registerWithVapi(number, label, webhookUrl);
    await setVapiPhoneNumberId(number, id);
    return { output: { vapiPhoneNumberId: id } };
  });
}

async function assignStep(runId: string, businessId: string, existing?: PipelineStep) {
  const step = existing ?? (await addStep(runId, businessId, "assign", businessId));
  await runStep(step, async (): Promise<StepResult> => {
    const business = await getBusiness(businessId);
    if (!business) throw new PipelineError("not_found", "Business no longer exists", false);
    const existing = await numbersForBusiness(businessId);
    if (existing.length) return { status: "skipped", output: { reason: "Business already has a number", numbers: existing.map((n) => n.number) } };

    const isDemo = business.status === "demo";
    // The demo's 14 days start when it gets its number (that's when it can take calls and its dashboard link appears).
    // Never shortens a date someone already set further out.
    const fresh = Date.now() + DEMO_DAYS * 86400_000;
    const expiresAt = isDemo
      ? new Date(Math.max(fresh, business.demo_expires_at ? new Date(business.demo_expires_at).getTime() : 0)).toISOString()
      : null;
    const claimed = await claimFreeNumber(businessId, isDemo ? "demo" : "client", expiresAt);
    if (!claimed) {
      throw new PipelineError("pool_empty", `No free numbers: none unused, expired or inactive for ${INACTIVE_DAYS}+ days. Buy a number (Numbers → Buy UK number), then retry this step.`, true);
    }
    // One end date per demo: the business's demo date (calls, dashboard) matches the number's.
    if (isDemo && expiresAt) await updateBusiness(businessId, { demo_expires_at: expiresAt });
    return {
      output: {
        number: claimed.number, purpose: claimed.purpose, expiresAt, picked: claimed.reason,
        ...(claimed.reclaimed_from ? { reclaimedFrom: claimed.reclaimed_from } : {}),
      },
    };
  });
}

/** Retry failed provision steps in place (sync re-runs the whole provision without assigning). */
export async function retryProvisionSteps(runId: string, steps: PipelineStep[], webhookUrl: string) {
  runInBackground(runId, async () => {
    for (const step of steps) {
      if (step.stage === "assign" && step.business_id) await assignStep(runId, step.business_id, step);
      else if (step.stage === "register") await registerStep(runId, step.business_id, step.target, `CAS ${step.target}`, webhookUrl, step);
      else if (step.stage === "sync") {
        await runStep(step, async (): Promise<StepResult> => {
          const numbers = await listTwilioNumbers();
          let added = 0;
          for (const n of numbers) if ((await upsertSyncedNumber(n.phone_number, n.sid, n.friendly_name)) === "added") added++;
          return { output: { onTwilio: numbers.length, addedToPool: added } };
        });
      }
    }
  });
}

/** Search and buy a UK local number on Twilio. Spends money: only called from an explicit, confirmed admin action. */
export async function buyUkNumber(areaCode?: string): Promise<{ number: string; sid: string }> {
  requireTwilio();
  const bundleSid = process.env.TWILIO_BUNDLE_SID;
  const addressSid = process.env.TWILIO_ADDRESS_SID;
  if (!bundleSid || !addressSid) {
    throw new PipelineError("not_configured", "TWILIO_BUNDLE_SID and TWILIO_ADDRESS_SID are needed to buy UK numbers (from your approved regulatory bundle)", false);
  }
  // Twilio's Contains matches anywhere in the number, so ask for a batch and keep only numbers that really
  // start with the area code (20 → +4420…, London). "020" and "+4420" are accepted too.
  const code = areaCode?.replace(/\D/g, "").replace(/^44/, "").replace(/^0/, "") ?? "";
  const query = new URLSearchParams({ VoiceEnabled: "true", PageSize: "50", ...(code ? { Contains: code } : {}) });
  const available = await twilioGet<{ available_phone_numbers: { phone_number: string }[] }>(`AvailablePhoneNumbers/GB/Local.json?${query}`, "search");
  const pick = available.available_phone_numbers.map((n) => n.phone_number).find((n) => !code || n.startsWith(`+44${code}`));
  if (!pick) throw new PipelineError("none_available", code ? `No UK local numbers starting 0${code} available right now. Try again later or another area code.` : "No UK local numbers available", true);

  // The purchase is never retried automatically. If we can't read Twilio's answer, the number may or may not have
  // been bought, so say so rather than inviting a second (double-charging) attempt.
  let res: Response;
  let body: { sid?: string; phone_number?: string } & TwilioErrorBody;
  try {
    res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilio.accountSid}/IncomingPhoneNumbers.json`, {
      method: "POST",
      headers: { authorization: twilioAuth(), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ PhoneNumber: pick, BundleSid: bundleSid, AddressSid: addressSid }),
      signal: AbortSignal.timeout(60000),
    });
    body = (await res.json().catch(() => ({}))) as typeof body;
  } catch {
    throw new PipelineError("purchase_unknown",
      `No answer from Twilio while buying ${pick}; it may or may not have been bought. Click Sync from Twilio (or check console.twilio.com) before buying again.`, false);
  }
  if (!res.ok) throw twilioError(res.status, body, "purchase");
  if (!body.sid || !body.phone_number) {
    throw new PipelineError("purchase_unknown", `Twilio accepted the purchase of ${pick} but returned no number details. Click Sync from Twilio before buying again.`, false);
  }
  await upsertSyncedNumber(body.phone_number, body.sid, null);
  return { number: body.phone_number, sid: body.sid };
}
