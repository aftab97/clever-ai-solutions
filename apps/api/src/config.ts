import { loadEnv } from "@cas/shared";

loadEnv();

const isProduction = process.env.NODE_ENV === "production";

function secret(name: string): string {
  const value = process.env[name];
  if (!value && isProduction) throw new Error(`${name} must be set in production`);
  return value ?? "";
}

export const config = {
  isProduction,
  port: Number(process.env.PORT ?? 8080),
  publicBaseUrl: process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") || null,
  vapiWebhookToken: secret("VAPI_WEBHOOK_TOKEN"),
  adminToken: secret("ADMIN_TOKEN"),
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
