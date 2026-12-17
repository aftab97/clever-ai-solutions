import { loadEnv } from "@cas/shared";

loadEnv();

const isProduction = process.env.NODE_ENV === "production";

function secret(name: string, minLength = 0): string {
  const value = process.env[name];
  if (!value && isProduction) throw new Error(`${name} must be set in production`);
  if (value && isProduction && value.length < minLength) {
    throw new Error(`${name} is too short (${value.length} characters; needs ${minLength}+). Generate one: openssl rand -hex 32`);
  }
  return value ?? "";
}

export const config = {
  isProduction,
  port: Number(process.env.PORT ?? 8080),
  publicBaseUrl: process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") || null,
  vapiWebhookToken: secret("VAPI_WEBHOOK_TOKEN", 32),
  adminToken: secret("ADMIN_TOKEN", 32),
  // /api/ops diagnostics without a token (redacted output). Off unless explicitly "true".
  opsPublic: process.env.OPS_PUBLIC === "true",
  // TEMPORARY (17 Dec 2026, Aftab's call): the whole admin API works without a token, including buying
  // numbers and deleting data. Turn off with Terraform var admin_public = false.
  adminPublic: process.env.ADMIN_PUBLIC === "true",
  // Mask personal data in /api/ops output. Secrets are masked either way. Default on; set OPS_REDACT=false for raw.
  opsRedact: process.env.OPS_REDACT !== "false",
  publicDemoSlug: process.env.PUBLIC_DEMO_TENANT_SLUG ?? "hartwell-demo",
  adminDist: process.env.ADMIN_DIST ?? null,
  agent: {
    llmProvider: process.env.LLM_PROVIDER ?? "openai",
    llmModel: process.env.LLM_MODEL ?? "gpt-4.1-mini",
    voiceProvider: process.env.VOICE_PROVIDER ?? "11labs",
    voiceId: process.env.VOICE_ID || null,
    transcriberProvider: process.env.TRANSCRIBER_PROVIDER ?? "deepgram",
    transcriberModel: process.env.TRANSCRIBER_MODEL ?? "nova-3",
    transcriberLanguage: process.env.TRANSCRIBER_LANGUAGE ?? "en-GB",
  },
  notifier: (process.env.NOTIFIER ?? "console") as "console" | "twilio",
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID ?? "",
    authToken: process.env.TWILIO_AUTH_TOKEN ?? "",
    fromNumber: process.env.TWILIO_FROM_NUMBER ?? "",
  },
};
