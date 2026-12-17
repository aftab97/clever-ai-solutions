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
  { provider: "openai", id: "gpt-6-luna", label: "GPT-6 Luna", price: [0.1, 0.5], note: "Cheapest OpenAI; default" },
  { provider: "openai", id: "gpt-6.1-terra", label: "GPT-6.1 Terra", price: [1, 5] },
  { provider: "openai", id: "gpt-4.1-mini", label: "GPT-4.1 mini", note: "Shuts down 14 Jan 2027" },
  { provider: "google", id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", price: [0.1, 0.4] },
  { provider: "google", id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", price: [0.3, 2.5] },
  { provider: "anthropic", id: "claude-haiku-5-5", label: "Claude Haiku 5.5", price: [0.1, 0.5] },
];

/** Used for live calls; sent to Vapi in the assistant config. The id must be one Vapi supports. */
export const AGENT_MODELS: ModelOption[] = [
  { provider: "openai", id: "gpt-4.1-mini", label: "GPT-4.1 mini", note: "Default; OpenAI shuts it down 14 Jan 2027" },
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

/**
 * Models the provider has shut down, and OpenAI's recommended replacement. A saved choice or env default
 * naming one of these is swapped for its replacement rather than failing every call.
 */
export const RETIRED_MODELS: Record<string, string> = {
  "gpt-5-nano": "gpt-6-luna",
  "gpt-5-nano-2025-08-07": "gpt-6-luna",
  "gpt-5-mini": "gpt-6.1-terra",
  "gpt-5-mini-2025-08-07": "gpt-6.1-terra",
  "gpt-4.1-nano": "gpt-5.6-luna",
};
