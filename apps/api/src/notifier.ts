// Outbound texts and alert calls. NOTIFIER=console records them without sending (dev, demos);
// NOTIFIER=twilio sends via Twilio's REST API. Every attempt is stored in `notifications`.
// sms()/call() return true only when the message actually went out, so callers never tell a caller
// "a text is on its way" (or "the on-call manager has been alerted") when it hasn't.
import { insertNotification, numbersForBusiness } from "@cas/db";
import { config } from "./config";

/** Normalise UK numbers ("07700 900123", "447700900123") to E.164 ("+447700900123"). */
export function toE164(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  if (digits.startsWith("44")) return `+${digits}`;
  if (digits.startsWith("0")) return `+44${digits.slice(1)}`;
  return digits;
}

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

async function twilio(path: string, form: Record<string, string>): Promise<string> {
  const { accountSid, authToken } = config.twilio;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/${path}`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form),
  });
  const body = (await res.json()) as { sid?: string; message?: string };
  if (!res.ok) throw new Error(body.message ?? `Twilio ${res.status}`);
  return body.sid ?? "";
}

/** Voice calls can come from any of our Twilio numbers: the configured sender, else the business's own line. */
async function voiceFrom(businessId: string | null): Promise<string> {
  if (config.twilio.fromNumber) return config.twilio.fromNumber;
  if (!businessId) return "";
  const own = (await numbersForBusiness(businessId)).find((n) => n.twilio_sid);
  return own?.number ?? "";
}

async function deliver(
  businessId: string | null,
  channel: "sms" | "voice",
  rawTo: string | null | undefined,
  body: string,
  from: string,
  send: (to: string, from: string) => Promise<string>,
): Promise<boolean> {
  if (!rawTo) return false;
  const to = toE164(rawTo);
  if (config.notifier !== "twilio") {
    await insertNotification({ business_id: businessId, channel, to_number: to, body, status: "logged", provider_id: null, error: null });
    return false; // recorded for the admin console, but nothing was sent
  }
  if (!from) {
    await insertNotification({
      business_id: businessId, channel, to_number: to, body, status: "failed", provider_id: null,
      error: channel === "sms"
        ? "No TWILIO_FROM_NUMBER set (London 020 numbers can't send texts): not sent"
        : "No Twilio number to call from: not sent",
    });
    return false;
  }
  try {
    const sid = await send(to, from);
    await insertNotification({ business_id: businessId, channel, to_number: to, body, status: "sent", provider_id: sid, error: null });
    return true;
  } catch (err) {
    await insertNotification({ business_id: businessId, channel, to_number: to, body, status: "failed", provider_id: null, error: (err as Error).message });
    return false;
  }
}

export const notifier = {
  sms(businessId: string | null, to: string | null | undefined, body: string) {
    return deliver(businessId, "sms", to, body, config.twilio.fromNumber, (dest, from) => twilio("Messages.json", { To: dest, From: from, Body: body }));
  },
  /** Automated alert call that reads a message out (used for emergency escalation). */
  call(businessId: string | null, to: string | null | undefined, spoken: string) {
    const twiml = `<Response><Say language="en-GB">${escapeXml(spoken)}</Say><Pause length="1"/><Say language="en-GB">${escapeXml(spoken)}</Say></Response>`;
    return (async () => deliver(businessId, "voice", to, spoken, await voiceFrom(businessId), (dest, from) => twilio("Calls.json", { To: dest, From: from, Twiml: twiml })))();
  },
};
