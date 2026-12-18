// Post-call recap for demo calls where a viewing was booked and the caller confirmed an email:
// the call summary, the booking and the view-only dashboard link. Sent once per call (claimCallRecap).
import type { FastifyBaseLogger } from "fastify";
import { claimCallRecap, lettings } from "@cas/db";
import { isDemoBusiness, spokenLondon, type Business } from "@cas/shared";
import { config } from "../config";
import { emailConfig } from "../email";
import { callRecapEmail } from "../email-templates";
import { notifier } from "../notifier";
import { portalLink } from "./link";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" });

export async function sendCallRecap(business: Business, callId: string, summary: string | null, log: FastifyBaseLogger): Promise<boolean> {
  if (!isDemoBusiness(business, config.publicDemoSlug)) return false;
  const viewings = await lettings.viewingsForCall(callId);
  const to = viewings.find((v) => v.email)?.email;
  if (!to) return false;
  if (!(await claimCallRecap(callId))) return false;

  const link = await portalLink(business);
  const live = link && (!link.expiresAt || new Date(link.expiresAt) > new Date());
  const message = callRecapEmail({
    agency: business.name,
    fullName: viewings[0]!.full_name,
    summary,
    viewings: viewings.map((v) => ({ address: v.property_address ?? "", when: spokenLondon(new Date(v.slot_start)) })),
    portal: live ? { url: link.url, expiresOn: link.expiresAt ? day(link.expiresAt) : null } : null,
  });
  const sent = await notifier.email(business.id, { to, ...message, fromName: "Clever AI Solutions", replyTo: emailConfig().fromAddress || undefined });
  log.info({ event: "call_recap", callId, business: business.slug, sent, withPortal: !!live }, sent ? "recap email sent" : "recap email failed");
  return sent;
}
