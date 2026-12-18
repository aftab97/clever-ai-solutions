// Builds the transient assistant returned to Vapi on `assistant-request`: one shared template,
// filled in per business, with only that vertical's tools.
import type { CallContext } from "../verticals/types";
import { getSetting } from "@cas/db";
import { TOOL_DEFINITIONS, VERTICALS, type Business, type ModelChoice } from "@cas/shared";
import { config } from "../config";
import { VERTICAL_MODULES } from "../verticals";

export const AGENT_MODEL_SETTING_KEY = "agent_model";

/** Voice-agent model: business override → global setting (admin UI) → env. */
export async function agentModelFor(business: Business): Promise<ModelChoice> {
  const override = business.settings.agent_model as ModelChoice | undefined;
  if (override?.provider && override.model) return override;
  const global = await getSetting<ModelChoice>(AGENT_MODEL_SETTING_KEY);
  if (global?.provider && global.model) return global;
  return { provider: config.agent.llmProvider as ModelChoice["provider"], model: config.agent.llmModel };
}

/** Call length limits: demo lines are kept short (abuse/spend protection); client lines get room for real calls. */
export const CALL_LIMITS = {
  demo: { maxDurationSeconds: 360, silenceTimeoutSeconds: 30 },
  client: { maxDurationSeconds: 1800, silenceTimeoutSeconds: 60 },
} as const;

export async function buildAssistant(business: Business, webhookUrl: string, now = new Date(), call: CallContext = {}) {
  const vertical = VERTICALS[business.vertical];
  const module = VERTICAL_MODULES[business.vertical];
  const tools = TOOL_DEFINITIONS.filter((t) => vertical.tools.includes(t.function.name));
  const model = await agentModelFor(business);

  return {
    name: `${business.name} receptionist`.slice(0, 40),
    firstMessage: module.firstMessage(business),
    model: {
      provider: model.provider,
      model: model.model,
      temperature: 0.3,
      messages: [{ role: "system", content: module.buildPrompt(business, now, call) }],
      tools,
    },
    ...(config.agent.voiceId ? { voice: { provider: config.agent.voiceProvider, voiceId: config.agent.voiceId } } : {}),
    transcriber: {
      provider: config.agent.transcriberProvider,
      model: config.agent.transcriberModel,
      language: config.agent.transcriberLanguage,
    },
    // Tool calls and the end-of-call report come back to us. Because this server URL is set in the
    // response (a transient assistant), Vapi won't attach the org credential: send the token as a header.
    server: {
      url: webhookUrl,
      ...(config.vapiWebhookToken ? { headers: { Authorization: `Bearer ${config.vapiWebhookToken}` } } : {}),
    },
    serverMessages: ["tool-calls", "end-of-call-report"],
    ...CALL_LIMITS[call.line ?? "demo"],
    metadata: { businessId: business.id, vertical: business.vertical },
  };
}
