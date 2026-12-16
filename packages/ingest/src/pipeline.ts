// Knowledge-base pipeline: document (draft) → review → approve → chunk → embed → pgvector.
import { getDocument, replaceChunks } from "@cas/db";
import { chunkMarkdown } from "./chunker";
import { embeddingProvider } from "./embeddings";

/** Chunk and embed a document, replacing any previous chunks, and mark it approved. */
export async function approveDocument(documentId: string): Promise<{ chunks: number; model: string }> {
  const doc = await getDocument(documentId);
  if (!doc) throw new Error(`Document ${documentId} not found`);
  const chunks = chunkMarkdown(doc.content, doc.title);
  if (!chunks.length) throw new Error("Document has no content to embed");
  const provider = embeddingProvider();
  const vectors = await provider.embed(chunks.map((c) => c.content));
  await replaceChunks(
    doc.id,
    doc.business_id,
    chunks.map((c, i) => ({ content: c.content, tokenEstimate: c.tokenEstimate, embedding: vectors[i]! })),
    provider.model,
  );
  return { chunks: chunks.length, model: provider.model };
}

/** Embed a caller's question for retrieval. */
export async function embedQuery(text: string): Promise<number[]> {
  const [vector] = await embeddingProvider().embed([text]);
  return vector!;
}
