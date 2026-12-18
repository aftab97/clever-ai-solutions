// Everything the ops endpoints return passes through scrub().
// - "raw" (OPS_REDACT=false): data returned as-is, except secrets (keys, tokens, DB URLs), which are always masked.
// - "redacted" (OPS_REDACT=true): also drops call content and masks personal data (numbers, emails, postcodes).

export type ScrubMode = "raw" | "redacted";

/** Always dropped: credentials, never needed to debug. */
const SECRET_KEYS = new Set(["authorization", "cookie", "password", "token", "apiKey", "authToken", "x-vapi-secret"]);

/** Dropped in redacted mode: call content and anything a caller said or typed. */
const PERSONAL_KEYS = new Set([
  "transcript", "messages", "messagesOpenAIFormatted", "artifact", "analysis", "summary",
  "recordingUrl", "stereoRecordingUrl", "recording_url", "customer", "customer_number",
  "arguments", "args", "result", "results", "resultPreview", "body", "requestBody", "responseBody",
  "request_variables", "response_body", "response_headers", "remoteIp", "serverIp", "headers",
]);

type Rule = [RegExp, string | ((m: string, ...g: string[]) => string)];

const SECRET_RULES: Rule[] = [
  [/postgres(?:ql)?:\/\/\S+/gi, "[redacted-db-url]"],
  [/Bearer\s+\S+/gi, "Bearer [redacted]"],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, "[redacted-key]"],
  [/\b[a-f0-9]{32,}\b/g, "[redacted-token]"],
  // Twilio account / API key SIDs (AC… / SK… + 32 hex): \b above doesn't match inside them. Keep a short prefix.
  [/\b(AC|SK)([a-f0-9]{4})[a-f0-9]{28}\b/g, "$1$2…"],
];

const PERSONAL_RULES: Rule[] = [
  [/[\w.+-]+@([\w-]+\.[\w.-]+)/g, (_m, domain: string) => `•••@${domain}`],
  // International numbers (+447700900123) and UK national ones (020 7946 0123, 07700 900123)
  [/\+\d[\d ]{8,15}\d/g, (m) => `•••${m.replace(/\D/g, "").slice(-3)}`],
  [/\b0\d{2,4}[ -]?\d{3,4}[ -]?\d{3,4}\b/g, (m) => `•••${m.replace(/\D/g, "").slice(-3)}`],
  // UK postcodes: keep the area, mask the rest
  [/\b([A-Z]{1,2}\d[A-Z\d]?)\s?\d[A-Z]{2}\b/g, (_m, area: string) => `${area} •••`],
];

export function scrubText(text: string, mode: ScrubMode = "redacted"): string {
  let out = text;
  for (const [re, rep] of mode === "raw" ? SECRET_RULES : [...SECRET_RULES, ...PERSONAL_RULES]) out = out.replace(re, rep as never);
  return out;
}

/** Deep copy: secrets always removed; in redacted mode personal fields dropped and strings masked too. */
export function scrub<T>(value: T, mode: ScrubMode = "redacted", depth = 0): T {
  if (depth > 12) return "[truncated]" as T;
  if (typeof value === "string") return scrubText(value, mode) as T;
  if (value instanceof Date) return value.toISOString() as T;
  if (Array.isArray(value)) return value.map((v) => scrub(v, mode, depth + 1)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.has(k)) continue;
      if (mode === "redacted" && PERSONAL_KEYS.has(k)) continue;
      out[k] = scrub(v, mode, depth + 1);
    }
    return out as T;
  }
  return value;
}

/** Phone number → "•••123". */
export const maskNumber = (n: string | null | undefined) => (n ? `•••${n.replace(/\D/g, "").slice(-3)}` : null);
