// Model selection for ingestion, through the Vercel AI SDK so providers swap without code changes.
// The model is chosen in the admin UI (Settings → Models, stored in app_settings), falling back to
// EXTRACTION_PROVIDER / EXTRACTION_MODEL env vars. API keys always come from env.
import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { getSetting } from "@cas/db";
import { PROVIDER_KEY_ENV, type ModelChoice, type ModelProvider } from "@cas/shared";
import type { LanguageModel } from "ai";

export const EXTRACTION_SETTING_KEY = "extraction_model";

export interface ExtractionModelConfig extends ModelChoice {
  languageModel: LanguageModel;
}

export function providerConfigured(provider: ModelProvider): boolean {
  return !!process.env[PROVIDER_KEY_ENV[provider]];
}

export async function currentExtractionChoice(): Promise<ModelChoice | null> {
  const saved = await getSetting<ModelChoice>(EXTRACTION_SETTING_KEY);
  if (saved?.provider && saved.model) return saved;
  const provider = (process.env.EXTRACTION_PROVIDER ?? "").toLowerCase() as ModelProvider;
  const model = process.env.EXTRACTION_MODEL ?? "";
  return provider && model && provider in PROVIDER_KEY_ENV ? { provider, model } : null;
}

/** The configured extraction model, or null if none is set or its API key is missing (stage is skipped). */
export async function extractionModel(): Promise<ExtractionModelConfig | null> {
  const choice = await currentExtractionChoice();
  if (!choice || !providerConfigured(choice.provider)) return null;
  const languageModel =
    choice.provider === "openai" ? openai(choice.model) : choice.provider === "google" ? google(choice.model) : anthropic(choice.model);
  return { ...choice, languageModel };
}

export async function extractionNotConfiguredReason(): Promise<string> {
  const choice = await currentExtractionChoice();
  if (!choice) return "No extraction model selected: choose one in Settings → Models";
  return `${PROVIDER_KEY_ENV[choice.provider]} is not set on the server, so ${choice.provider}/${choice.model} can't run`;
}
