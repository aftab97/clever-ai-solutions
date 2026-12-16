// Outbound texts and alert calls. NOTIFIER=console records them without sending (dev, demos);
// NOTIFIER=twilio sends via Twilio's REST API. Every attempt is stored in `notifications`.
import { insertNotification } from "@cas/db";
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

async function deliver(
  businessId: string | null,
  channel: "sms" | "voice",
  rawTo: string | null | undefined,
  body: string,
  send: (to: string) => Promise<string>,
): Promise<boolean> {
  if (!rawTo) return false;
  const to = toE164(rawTo);
  if (config.notifier !== "twilio") {
    await insertNotification({ business_id: businessId, channel, to_number: to, body, status: "logged", provider_id: null, error: null });
    return true;
  }
  try {
    const sid = await send(to);
    await insertNotification({ business_id: businessId, channel, to_number: to, body, status: "sent", provider_id: sid, error: null });
    return true;
  } catch (err) {
    await insertNotification({ business_id: businessId, channel, to_number: to, body, status: "failed", provider_id: null, error: (err as Error).message });
    return false;
  }
}

export const notifier = {
  sms(businessId: string | null, to: string | null | undefined, body: string) {
    return deliver(businessId, "sms", to, body, (dest) => twilio("Messages.json", { To: dest, From: config.twilio.fromNumber, Body: body }));
  },
  /** Automated alert call that reads a message out (used for emergency escalation). */
  call(businessId: string | null, to: string | null | undefined, spoken: string) {
    const twiml = `<Response><Say language="en-GB">${escapeXml(spoken)}</Say><Pause length="1"/><Say language="en-GB">${escapeXml(spoken)}</Say></Response>`;
    return deliver(businessId, "voice", to, spoken, (dest) => twilio("Calls.json", { To: dest, From: config.twilio.fromNumber, Twiml: twiml }));
  },
};
