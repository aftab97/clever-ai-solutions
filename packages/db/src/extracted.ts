import type { ExtractedRecord } from "@cas/shared";
import { db } from "./client";

const keyOf = (dataset: string, data: Record<string, unknown>) =>
  dataset === "profile" ? "profile" : String(data.ref ?? data.address ?? "").trim().toLowerCase();

const filled = (v: unknown) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);

/**
 * Save an extracted record for review. If a pending record for the same item already exists
 * (e.g. a listing seen on both the index page and its detail page), merge into it instead,
 * keeping existing values and filling gaps from the new one.
 */
export async function upsertExtracted(input: {
  businessId: string;
  runId: string | null;
  stepId: string | null;
  dataset: string;
  sourceUrl: string | null;
  data: Record<string, unknown>;
}): Promise<{ record: ExtractedRecord; merged: boolean }> {
  const key = keyOf(input.dataset, input.data);
  const pending = await db()<ExtractedRecord[]>`
    select * from extracted_records where business_id = ${input.businessId} and dataset = ${input.dataset} and status = 'pending'`;
  const match = key ? pending.find((r) => keyOf(r.dataset, r.data) === key) : undefined;

  if (match) {
    const merged: Record<string, unknown> = { ...match.data };
    for (const [k, v] of Object.entries(input.data)) if (!filled(merged[k]) && filled(v)) merged[k] = v;
    const rows = await db()<ExtractedRecord[]>`
      update extracted_records set data = ${db().json(merged as never)}, source_url = coalesce(source_url, ${input.sourceUrl})
      where id = ${match.id} returning *`;
    return { record: rows[0]!, merged: true };
  }
  const rows = await db()<ExtractedRecord[]>`
    insert into extracted_records (business_id, run_id, step_id, dataset, source_url, data)
    values (${input.businessId}, ${input.runId}, ${input.stepId}, ${input.dataset}, ${input.sourceUrl}, ${db().json(input.data as never)})
    returning *`;
  return { record: rows[0]!, merged: false };
}

export async function listExtracted(businessId: string, status?: ExtractedRecord["status"]): Promise<ExtractedRecord[]> {
  return db()<ExtractedRecord[]>`
    select * from extracted_records
    where business_id = ${businessId} and (${status ?? null}::text is null or status = ${status ?? null})
    order by status = 'pending' desc, dataset, created_at desc
    limit 500`;
}

export async function getExtracted(id: string): Promise<ExtractedRecord | null> {
  const rows = await db()<ExtractedRecord[]>`select * from extracted_records where id = ${id}`;
  return rows[0] ?? null;
}

export async function setExtractedStatus(
  id: string,
  status: ExtractedRecord["status"],
  extra: { appliedRef?: string | null; error?: string | null; data?: Record<string, unknown> } = {},
): Promise<void> {
  await db()`
    update extracted_records set status = ${status}, reviewed_at = now(),
      applied_ref = ${extra.appliedRef ?? null}, error = ${extra.error ?? null},
      data = coalesce(${extra.data ? db().json(extra.data as never) : null}, data)
    where id = ${id}`;
}
