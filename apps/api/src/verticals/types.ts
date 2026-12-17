import type { Business, ToolName } from "@cas/shared";

export interface ToolContext {
  business: Business;
  callId: string | null;
  customerNumber: string | null;
}

/** A tool returns text or a JSON-able object; the webhook stringifies it for the model. */
export type ToolHandler = (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;

/** What we know about the incoming call when the assistant is built. */
export type CallContext = { callerNumber?: string | null };

export interface VerticalModule {
  /** System prompt for this business, built at the start of each call. */
  buildPrompt(business: Business, now: Date, call?: CallContext): string;
  firstMessage(business: Business): string;
  handlers: Partial<Record<ToolName, ToolHandler>>;
}

// --- small argument helpers for tool handlers (the model sends loosely typed JSON) ---
export const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
export const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[£,\s]/g, "")) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
export const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : undefined);
