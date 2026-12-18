import type { ExtractedRecord } from "@cas/shared";
import { db } from "./client";

const keyOf = (dataset: string, data: Record<string, unknown>) =>
  dataset === "profile" ? "profile" : String(data.ref ?? data.address ?? "").trim().toLowerCase();

const ABBREV: Record<string, string> = { rd: "road", st: "street", ave: "avenue", av: "avenue", ln: "lane", dr: "drive", cl: "close", ct: "court", pl: "place", sq: "square", cres: "crescent", gdns: "gardens", apt: "apartment", no: "" };
const POSTCODE = /\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b|\b[a-z]{1,2}\d{1,2}[a-z]?\b$/i;

/** Address as comparable words: lower case, no punctuation or postcode, common abbreviations spelled out. */
export function addressWords(address: unknown): string[] {
  return String(address ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(",")
    .map((part) => part.replace(POSTCODE, " "))
    .join(" ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ABBREV[w] ?? w)
    .filter(Boolean);
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Same property? A listing is often seen twice: on the results page ("14 High Street") and on its own page
 * ("14 High Street, Prestwich, M25 1AB"), sometimes with the agency's reference only on one of them.
 * Matching on the exact ref-or-address string made duplicates; matching on postcode alone merged neighbours.
 */
export function sameListing(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if ((a.listing_type ?? "rent") !== (b.listing_type ?? "rent")) return false;
  const refA = String(a.ref ?? "").trim().toLowerCase();
  const refB = String(b.ref ?? "").trim().toLowerCase();
  if (refA && refB) return refA === refB;
  const bedsA = num(a.bedrooms), bedsB = num(b.bedrooms);
  if (bedsA !== null && bedsB !== null && bedsA !== bedsB) return false;
  const priceA = num(a.rent_pcm) ?? num(a.price), priceB = num(b.rent_pcm) ?? num(b.price);
  if (priceA !== null && priceB !== null && Math.abs(priceA - priceB) > Math.max(priceA, priceB) * 0.02) return false;
  const wa = addressWords(a.address), wb = addressWords(b.address);
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  if (short.length < 2) return false;
  // A street name alone ("Dane Road") only identifies a home when the price and bedrooms match too.
  if (short.length < 3 && !short.some((w) => /\d/.test(w)) && !(priceA !== null && priceB !== null && bedsA !== null && bedsB !== null)) return false;
  return short.every((w, i) => long[i] === w);
}

const STATUS_RANK: Record<string, number> = { available: 0, under_offer: 1, let_agreed: 2, sold_stc: 2, withdrawn: 3 };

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
  const match = !key ? undefined
    : input.dataset === "listings" ? pending.find((r) => sameListing(r.data, input.data))
    : pending.find((r) => keyOf(r.dataset, r.data) === key);

  if (match) {
    const merged: Record<string, unknown> = { ...match.data };
    for (const [k, v] of Object.entries(input.data)) if (!filled(merged[k]) && filled(v)) merged[k] = v;
    if (input.dataset === "listings") {
      // A "let agreed"/"sold STC" badge seen anywhere beats a default "available" seen elsewhere.
      const now = String(merged.status ?? "available"), seen = String(input.data.status ?? "available");
      if ((STATUS_RANK[seen] ?? 0) > (STATUS_RANK[now] ?? 0)) merged.status = seen;
      // The longer address (with town and postcode) is the more useful one.
      if (String(input.data.address ?? "").length > String(merged.address ?? "").length) merged.address = input.data.address;
    }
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
