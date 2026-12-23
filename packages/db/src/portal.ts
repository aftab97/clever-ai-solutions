// Client portal access: one unguessable token per business. Expiry only removes access; no data is ever deleted here.
import { DEMO_EXTEND_DAYS, type Business } from "@cas/shared";
import { db } from "./client";
import { getBusiness, updateBusiness } from "./businesses";

export type PortalAccess =
  | { ok: true; business: Business; expiresAt: string | null }
  | { ok: false; reason: "invalid" | "expired"; businessName?: string };

/** True when the business has a client number, so its link never expires. */
export async function hasClientNumber(businessId: string): Promise<boolean> {
  const rows = await db()<{ n: number }[]>`
    select count(*)::int as n from phone_numbers where business_id = ${businessId} and purpose = 'client'`;
  return (rows[0]?.n ?? 0) > 0;
}

/** True when a demo number is assigned to the business right now. */
export async function hasDemoNumber(businessId: string): Promise<boolean> {
  const rows = await db()<{ n: number }[]>`
    select count(*)::int as n from phone_numbers where business_id = ${businessId} and purpose = 'demo'`;
  return (rows[0]?.n ?? 0) > 0;
}

type ExpiryFields = Pick<Business, "id"> & {
  portal_expires_at?: string | Date | null;
  demo_expires_at?: string | Date | null;
};

/**
 * When the portal link stops working, or null if it doesn't expire. One date per demo:
 * - Client number: never.
 * - Demo number assigned: when the demo ends (demo_expires_at), the same date the number stops answering.
 * - No number: the link's own date (portal_expires_at).
 */
export async function portalExpiry(b: ExpiryFields): Promise<string | null> {
  if (await hasClientNumber(b.id)) return null;
  if (b.demo_expires_at && (await hasDemoNumber(b.id))) return new Date(b.demo_expires_at).toISOString();
  return b.portal_expires_at ? new Date(b.portal_expires_at).toISOString() : null;
}

export async function resolvePortalToken(token: string, now = new Date()): Promise<PortalAccess> {
  if (!/^[a-f0-9]{64}$/.test(token)) return { ok: false, reason: "invalid" };
  const rows = await db()<(Business & { portal_expires_at: Date })[]>`select * from businesses where portal_token = ${token}`;
  const business = rows[0];
  if (!business) return { ok: false, reason: "invalid" };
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
 * More time on the SAME link, so links in emails already sent keep working. With a demo number this extends the
 * demo itself (calls, the number's own date and the link move together); without one, only the link's date moves.
 * Counts from the current end date, or from now if that has passed.
 */
export async function extendPortal(businessId: string, days = DEMO_EXTEND_DAYS): Promise<Business | null> {
  const b = await getBusiness(businessId);
  if (!b) return null;
  if (await hasClientNumber(b.id)) return b;
  const from = (d?: string | Date | null) => Math.max(Date.now(), d ? new Date(d).getTime() : 0);
  if (b.demo_expires_at && (await hasDemoNumber(b.id))) {
    const next = new Date(from(b.demo_expires_at) + days * 86400_000).toISOString();
    await updateBusiness(b.id, { demo_expires_at: next });
    await db()`update businesses set portal_expires_at = greatest(portal_expires_at, ${next}::timestamptz) where id = ${b.id}`;
  } else {
    const next = new Date(from((b as ExpiryFields).portal_expires_at) + days * 86400_000).toISOString();
    await db()`update businesses set portal_expires_at = ${next}::timestamptz where id = ${b.id}`;
  }
  return getBusiness(b.id);
}

/** Claims the recap for a call; true only for the first caller, so a recap is never sent twice. */
export async function claimCallRecap(callId: string): Promise<boolean> {
  const rows = await db()`update calls set recap_sent_at = now() where id = ${callId} and recap_sent_at is null returning id`;
  return rows.length > 0;
}
