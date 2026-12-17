import type { KbChunk, KbDocument } from "@cas/shared";
import { db, toVector } from "./client";

export async function listDocuments(businessId: string): Promise<KbDocument[]> {
  return db()<KbDocument[]>`
    select d.*, (select count(*)::int from kb_chunks c where c.document_id = d.id) as chunk_count
    from kb_documents d where d.business_id = ${businessId}
    order by d.status, d.title`;
}

export async function getDocument(id: string): Promise<KbDocument | null> {
  const rows = await db()<KbDocument[]>`select * from kb_documents where id = ${id}`;
  return rows[0] ?? null;
}

export async function createDocument(input: {
  businessId: string;
  title: string;
  topic?: string | null;
  content: string;
  source: KbDocument["source"];
  sourceUrl?: string | null;
  status?: KbDocument["status"];
}): Promise<KbDocument> {
  const rows = await db()<KbDocument[]>`
    insert into kb_documents (business_id, title, topic, content, source, source_url, status)
    values (${input.businessId}, ${input.title}, ${input.topic ?? null}, ${input.content}, ${input.source}, ${input.sourceUrl ?? null}, ${input.status ?? "draft"})
    returning *`;
  return rows[0]!;
}

/** Edit a document. Content changes drop its chunks and return it to draft until re-approved. */
export async function updateDocument(id: string, patch: { title?: string; content?: string; topic?: string | null }): Promise<KbDocument | null> {
  const current = await getDocument(id);
  if (!current) return null;
  const contentChanged = patch.content !== undefined && patch.content !== current.content;
  return db().begin(async (tx) => {
    if (contentChanged) await tx`delete from kb_chunks where document_id = ${id}`;
    const rows = await tx<KbDocument[]>`
      update kb_documents set title = ${patch.title ?? current.title}, content = ${patch.content ?? current.content},
        topic = ${patch.topic !== undefined ? patch.topic : current.topic},
        status = ${contentChanged ? "draft" : current.status}, updated_at = now()
      where id = ${id} returning *`;
    return rows[0] ?? null;
  });
}

export async function deleteDocument(id: string): Promise<void> {
  await db()`delete from kb_documents where id = ${id}`;
}

export async function deleteDocumentsBySource(businessId: string, source: KbDocument["source"]): Promise<void> {
  await db()`delete from kb_documents where business_id = ${businessId} and source = ${source}`;
}

/** Replace a document's chunks and mark it approved, atomically. */
export async function replaceChunks(
  documentId: string,
  businessId: string,
  chunks: { content: string; tokenEstimate: number; embedding: number[] }[],
  embeddingModel: string,
): Promise<void> {
  await db().begin(async (tx) => {
    await tx`delete from kb_chunks where document_id = ${documentId}`;
    for (const [i, c] of chunks.entries()) {
      await tx`
        insert into kb_chunks (document_id, business_id, chunk_index, content, token_estimate, embedding, embedding_model)
        values (${documentId}, ${businessId}, ${i}, ${c.content}, ${c.tokenEstimate}, ${toVector(c.embedding)}::vector, ${embeddingModel})`;
    }
    await tx`update kb_documents set status = 'approved', updated_at = now() where id = ${documentId}`;
  });
}

export async function listChunks(documentId: string): Promise<KbChunk[]> {
  return db()<KbChunk[]>`
    select id, document_id, chunk_index, content, token_estimate, embedding_model
    from kb_chunks where document_id = ${documentId} order by chunk_index`;
}

/** Nearest chunks for one business by cosine similarity (approved documents only). */
export async function searchChunks(businessId: string, embedding: number[], limit = 3): Promise<KbChunk[]> {
  return db()<KbChunk[]>`
    select c.id, c.document_id, c.chunk_index, c.content, c.token_estimate, c.embedding_model,
      1 - (c.embedding <=> ${toVector(embedding)}::vector) as similarity
    from kb_chunks c
    join kb_documents d on d.id = c.document_id and d.status = 'approved'
    where c.business_id = ${businessId}
    order by c.embedding <=> ${toVector(embedding)}::vector
    limit ${limit}`;
}

/** Approved document counts per checklist topic, for the data checklist. */
export async function approvedTopicCounts(businessId: string): Promise<Map<string, number>> {
  const rows = await db()<{ topic: string; n: number }[]>`
    select topic, count(*)::int as n from kb_documents
    where business_id = ${businessId} and status = 'approved' and topic is not null
    group by topic`;
  return new Map(rows.map((r) => [r.topic, r.n]));
}

export async function getDocumentBySourceUrl(businessId: string, url: string): Promise<KbDocument | null> {
  const rows = await db()<KbDocument[]>`select * from kb_documents where business_id = ${businessId} and source_url = ${url} limit 1`;
  return rows[0] ?? null;
}

export async function listDraftIds(businessId: string): Promise<string[]> {
  const rows = await db()<{ id: string }[]>`select id from kb_documents where business_id = ${businessId} and status = 'draft' order by created_at`;
  return rows.map((r) => r.id);
}

/** Another document of this business with exactly the same text (sites often serve one page under several URLs). */
export async function getDocumentByContent(businessId: string, content: string): Promise<{ id: string; source_url: string | null } | null> {
  const rows = await db()<{ id: string; source_url: string | null }[]>`
    select id, source_url from kb_documents where business_id = ${businessId} and md5(content) = md5(${content}) limit 1`;
  return rows[0] ?? null;
}
