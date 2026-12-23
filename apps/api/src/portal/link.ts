// Portal links. PUBLIC_BASE_URL (Terraform public_base_url) decides the host, so moving to
// portal.cleveraisolutions.co.uk later is one setting.
import { portalAvailable, portalExpiry } from "@cas/db";
import type { Business } from "@cas/shared";
import { config } from "../config";

export type PortalLink = { url: string; issuedAt: string | null; expiresAt: string | null };

export function portalUrl(token: string, fallbackBase?: string): string {
  const base = config.portalBaseUrl ?? config.publicBaseUrl ?? fallbackBase ?? "";
  return `${base}/portal/${token}`;
}

export async function portalLink(b: Business, fallbackBase?: string): Promise<PortalLink | null> {
  // No number, no dashboard: the link only appears once a number is assigned.
  if (!b.portal_token || !(await portalAvailable(b.id))) return null;
  return {
    url: portalUrl(b.portal_token, fallbackBase),
    issuedAt: b.portal_issued_at ? new Date(b.portal_issued_at).toISOString() : null,
    expiresAt: await portalExpiry(b),
  };
}
