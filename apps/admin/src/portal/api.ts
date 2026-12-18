// The portal's only data access: GET /api/portal/:token/*. Read-only; no tokens, no admin client.
import { useQuery } from "@tanstack/react-query";
import type {
  PortalActivity, PortalArticle, PortalChecklistItem, PortalListing, PortalRepair, PortalSummary, PortalViewing,
} from "@cas/shared/browser";

export class PortalError extends Error {
  constructor(readonly kind: "invalid" | "expired" | "error", readonly businessName?: string) {
    super(kind);
  }
}

async function get<T>(token: string, resource = ""): Promise<T> {
  const res = await fetch(`/api/portal/${encodeURIComponent(token)}${resource ? `/${resource}` : ""}`, { headers: { accept: "application/json" } });
  const body = await res.json().catch(() => null);
  if (res.status === 404) throw new PortalError("invalid");
  if (res.status === 410) throw new PortalError("expired", (body as { businessName?: string } | null)?.businessName);
  if (!res.ok) throw new PortalError("error");
  return body as T;
}

/** Resource name → what it returns. One table, so every tab fetches the same way. */
export type PortalResources = {
  activity: PortalActivity;
  knowledge: PortalArticle[];
  listings: PortalListing[];
  viewings: PortalViewing[];
  repairs: PortalRepair[];
  checklist: PortalChecklistItem[];
};

const retry = (n: number, err: unknown) => !(err instanceof PortalError && err.kind !== "error") && n < 2;

export const usePortalSummary = (token: string) =>
  useQuery({ queryKey: ["portal", token], queryFn: () => get<PortalSummary>(token), retry, staleTime: 30_000 });

export function usePortalResource<K extends keyof PortalResources>(token: string, resource: K) {
  return useQuery({ queryKey: ["portal", token, resource], queryFn: () => get<PortalResources[K]>(token, resource), retry, staleTime: 30_000 });
}
