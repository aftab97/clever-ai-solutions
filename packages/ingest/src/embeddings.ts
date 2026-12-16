// Embedding providers behind one interface, chosen with EMBEDDINGS_PROVIDER (openai | fake).
// Vectors from different models can't be mixed: switching model means re-embedding documents
// (re-approve them, or start an embed run from the admin UI). Cost is negligible either way.
import { openai } from "@ai-sdk/openai";
import { embedMany } from "ai";

export const EMBEDDING_DIMENSIONS = 1536; // must match vector(1536) in the migration

export interface EmbeddingProvider {
  readonly model: string;
  embed(texts: string[]): Promise<number[][]>;
}

class OpenAIEmbeddings implements EmbeddingProvider {
  constructor(readonly model: string) {}

  async embed(texts: string[]): Promise<number[][]> {
    const { embeddings } = await embedMany({
      model: openai.embeddingModel(this.model),
      values: texts,
      dimensions: EMBEDDING_DIMENSIONS,
      maxRetries: 2,
    });
    return embeddings;
  }
}

/**
 * Deterministic local vectors from hashed word features. No API key, no cost. Good enough for
 * keyword-ish retrieval in dev and tests; not a substitute for real embeddings in production.
 */
class FakeEmbeddings implements EmbeddingProvider {
  readonly model = "fake-hash-1536";

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
      for (const w of text.toLowerCase().match(/[a-z0-9£]+/g) ?? []) {
        let h = 2166136261;
        for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619);
        const idx = Math.abs(h) % EMBEDDING_DIMENSIONS;
        v[idx] = (v[idx] ?? 0) + 1;
      }
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return v.map((x) => x / norm);
    });
  }
}

let cached: EmbeddingProvider | undefined;

export function embeddingProvider(): EmbeddingProvider {
  if (cached) return cached;
  const kind = process.env.EMBEDDINGS_PROVIDER ?? "fake";
  if (kind === "openai") {
    if (!process.env.OPENAI_API_KEY) throw new Error("EMBEDDINGS_PROVIDER=openai needs OPENAI_API_KEY");
    cached = new OpenAIEmbeddings(process.env.EMBEDDINGS_MODEL ?? "text-embedding-3-small");
  } else {
    cached = new FakeEmbeddings();
  }
  return cached;
}
