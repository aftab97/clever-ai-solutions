import type { Business, ToolName } from "@cas/shared";

export interface ToolContext {
  business: Business;
  callId: string | null;
  customerNumber: string | null;
}

/** A tool returns text or a JSON-able object; the webhook stringifies it for the model. */
export type ToolHandler = (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;

/** What we know about the incoming call when the assistant is built. */
export type CallContext = { callerNumber?: string | null; line?: "client" | "demo" };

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

/** Tools that store a contact number refuse it until the caller has confirmed it (see the prompt's contact-number steps). */
export const UNCONFIRMED_MOBILE =
  "The contact number isn't confirmed. Ask if the caller ID is the best number to reach them on (or ask for their number), read it back in groups, and call again with mobile_confirmed true.";
