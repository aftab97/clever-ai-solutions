// Token and summary for the current portal, so tabs don't pass them around.
import { createContext, useContext } from "react";
import type { PortalSummary } from "@cas/shared/browser";
import { usePortalResource, type PortalResources } from "./api";

type Ctx = { token: string; summary: PortalSummary };
export const PortalContext = createContext<Ctx | null>(null);

export function usePortal(): Ctx {
  const ctx = useContext(PortalContext);
  if (!ctx) throw new Error("usePortal outside PortalContext");
  return ctx;
}

/** Fetch a resource for the current portal. */
export function useResource<K extends keyof PortalResources>(resource: K) {
  return usePortalResource(usePortal().token, resource);
}
