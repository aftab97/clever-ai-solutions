// Client portal access: one unguessable token per business. Expiry only removes access; no data is ever deleted here.
import { DEMO_EXTEND_DAYS, type Business } from "@cas/shared";
import { db } from "./client";
import { getBusiness, updateBusiness } from "./businesses";

export type PortalAccess =
  | { ok: true; business: Business; expiresAt: string | null }
  | { ok: false; reason: "invalid" | "expired"; businessName?: string };

type NumberPurposeRow = { purpose: "client" | "demo" | "public_demo" };

/** The purposes of the numbers assigned to the business right now (none until a number is assigned). */
export async function assignedNumberPurposes(businessId: string): Promise<Set<NumberPurposeRow["purpose"]>> {
  const rows = await db()<NumberPurposeRow[]>`select distinct purpose from phone_numbers where business_id = ${businessId}`;
  return new Set(rows.map((r) => r.purpose));
}

/** True when a client number is assigned to the business (its link never expires). */
export async function hasClientNumber(businessId: string): Promise<boolean> {
  return (await assignedNumberPurposes(businessId)).has("client");
}

/** True when a demo number is assigned to the business right now. */
export async function hasDemoNumber(businessId: string): Promise<boolean> {
  return (await assignedNumberPurposes(businessId)).has("demo");
}

type ExpiryFields = Pick<Business, "id"> & {
  portal_expires_at?: string | Date | null;
  demo_expires_at?: string | Date | null;
};

/** The portal link exists only while the business has a number: no number, no dashboard. */
export async function portalAvailable(businessId: string): Promise<boolean> {
  return (await assignedNumberPurposes(businessId)).size > 0;
}

/**
 * When the portal link stops working, or null if it doesn't expire. One date per demo:
 * - Client or website-demo number: never.
 * - Demo number: when the demo ends (demo_expires_at), the same moment the number stops answering.
 * - No number: there is no working link at all (see portalAvailable); this returns the stored date for display only.
 */
export async function portalExpiry(b: ExpiryFields): Promise<string | null> {
  const purposes = await assignedNumberPurposes(b.id);
  if (purposes.has("client") || purposes.has("public_demo")) return null;
  if (purposes.has("demo") && b.demo_expires_at) return new Date(b.demo_expires_at).toISOString();
  return b.portal_expires_at ? new Date(b.portal_expires_at).toISOString() : null;
}

export async function resolvePortalToken(token: string, now = new Date()): Promise<PortalAccess> {
  if (!/^[a-f0-9]{64}$/.test(token)) return { ok: false, reason: "invalid" };
  const rows = await db()<(Business & { portal_expires_at: Date })[]>`select * from businesses where portal_token = ${token}`;
  const business = rows[0];
  if (!business) return { ok: false, reason: "invalid" };
  // No number assigned (not yet, or taken back): the link doesn't work. No data is touched.
  if (!(await portalAvailable(business.id))) return { ok: false, reason: "expired", businessName: business.name };
  const expiresAt = await portalExpiry(business);
  if (expiresAt && new Date(expiresAt) <= now) return { ok: false, reason: "expired", businessName: business.name };
  return { ok: true, business, expiresAt };
}

/**
 * Replaces the link (the old one stops working at once, including in emails already sent). Only for a link that
 * reached the wrong person: the end date doesn't change. To give more time, use extendPortal (same link).
 */
export async function regeneratePortalToken(businessId: string): Promise<Business | null> {
  const rows = await db()<Business[]>`
    update businesses set
      portal_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      portal_issued_at = now()
    where id = ${businessId} returning *`;
  return rows[0] ?? null;
}

/**
 * More time on the SAME link, so links in emails already sent keep working. Extends the demo itself: calls, the
 * number's own date and the link move together. Counts from the current end date, or from now if that has passed.
 * Returns "no_demo_number" when there is nothing to extend (no number yet, or a client / website-demo line).
 */
export async function extendPortal(businessId: string, days = DEMO_EXTEND_DAYS): Promise<Business | "no_demo_number" | null> {
  const b = await getBusiness(businessId);
  if (!b) return null;
  if (!(await hasDemoNumber(b.id))) return "no_demo_number";
  const from = Math.max(Date.now(), b.demo_expires_at ? new Date(b.demo_expires_at).getTime() : 0);
  const next = new Date(from + days * 86400_000).toISOString();
  await updateBusiness(b.id, { demo_expires_at: next });
  return getBusiness(b.id);
}

/** Claims the recap for a call; true only for the first caller, so a recap is never sent twice. */
export async function claimCallRecap(callId: string): Promise<boolean> {
  const rows = await db()`update calls set recap_sent_at = now() where id = ${callId} and recap_sent_at is null returning id`;
  return rows.length > 0;
}
