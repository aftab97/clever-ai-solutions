// Model catalogue for the admin "Models" dropdowns. Prices are approximate list prices per million
// tokens (input / output) at the time of writing; always check the provider's pricing page.
// "custom" lets you type any model id the provider (or Vapi, for the voice agent) supports.

export type ModelProvider = "openai" | "google" | "anthropic";

export interface ModelOption {
  provider: ModelProvider;
  id: string;
  label: string;
  /** Approximate USD per 1M tokens, input / output, if known. */
  price?: [number, number];
  note?: string;
}

export interface ModelChoice {
  provider: ModelProvider;
  model: string;
}

/** Used by the ingestion pipeline (LLM extraction), via the Vercel AI SDK. */
export const EXTRACTION_MODELS: ModelOption[] = [
  { provider: "openai", id: "gpt-5-nano", label: "GPT-5 nano", price: [0.05, 0.4], note: "Cheapest; default" },
  { provider: "openai", id: "gpt-5-mini", label: "GPT-5 mini" },
  { provider: "openai", id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
  { provider: "google", id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", price: [0.1, 0.4] },
  { provider: "google", id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", price: [0.3, 2.5] },
  { provider: "anthropic", id: "claude-haiku-5-5", label: "Claude Haiku 5.5", price: [0.1, 0.5] },
];

/** Used for live calls; sent to Vapi in the assistant config. The id must be one Vapi supports. */
export const AGENT_MODELS: ModelOption[] = [
  { provider: "openai", id: "gpt-4.1-mini", label: "GPT-4.1 mini", note: "Default" },
  { provider: "openai", id: "gpt-5-nano", label: "GPT-5 nano", price: [0.05, 0.4] },
  { provider: "openai", id: "gpt-5-mini", label: "GPT-5 mini" },
  { provider: "google", id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", price: [0.1, 0.4] },
  { provider: "anthropic", id: "claude-haiku-5-5", label: "Claude Haiku 5.5", price: [0.1, 0.5] },
];

export const PROVIDER_LABELS: Record<ModelProvider, string> = {
  openai: "OpenAI",
  google: "Google Gemini",
  anthropic: "Anthropic",
};

/** Environment variable each provider's API key lives in (keys are never stored in the database). */
export const PROVIDER_KEY_ENV: Record<ModelProvider, string> = {
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

export interface ModelSettings {
  extraction: ModelChoice | null;
  agent: ModelChoice | null;
  /** Which providers have an API key configured on the server (for extraction). */
  providersConfigured: Record<ModelProvider, boolean>;
}
