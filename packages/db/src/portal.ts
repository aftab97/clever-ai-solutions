// Client portal access: one unguessable token per business. Expiry only removes access; no data is ever deleted here.
import { DEMO_PORTAL_DAYS, type Business } from "@cas/shared";
import { db } from "./client";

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
 * When the portal link stops working, or null if it doesn't expire.
 * - Client number: never.
 * - Demo number assigned: stays open as long as the demo does (demo_expires_at), so extending a demo
 *   extends the dashboard too. A regenerated link's own window still counts if it runs later.
 * - No number: the link's own window (portal_expires_at).
 */
export async function portalExpiry(b: ExpiryFields): Promise<string | null> {
  if (await hasClientNumber(b.id)) return null;
  const own = b.portal_expires_at ? new Date(b.portal_expires_at) : null;
  const demo = b.demo_expires_at ? new Date(b.demo_expires_at) : null;
  if (demo && (await hasDemoNumber(b.id))) return new Date(Math.max(demo.getTime(), own?.getTime() ?? 0)).toISOString();
  return own ? own.toISOString() : null;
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

/** Issues a new link (the old one stops working at once) with a fresh 7-day window. */
export async function regeneratePortalToken(businessId: string): Promise<Business | null> {
  const rows = await db()<Business[]>`
    update businesses set
      portal_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      portal_issued_at = now(),
      portal_expires_at = now() + make_interval(days => ${DEMO_PORTAL_DAYS})
    where id = ${businessId} returning *`;
  return rows[0] ?? null;
}

/** Claims the recap for a call; true only for the first caller, so a recap is never sent twice. */
export async function claimCallRecap(callId: string): Promise<boolean> {
  const rows = await db()`update calls set recap_sent_at = now() where id = ${callId} and recap_sent_at is null returning id`;
  return rows.length > 0;
}
