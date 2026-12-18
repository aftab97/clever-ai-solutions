// Data access for the letting_agent vertical (la_* tables).
import type { CallRecord, ListingType, MaintenanceTicket, Property, PropertyInput, PropertyStatus, Viewing } from "@cas/shared";
import { db } from "./client";

export interface PropertySearch {
  /** 'rent' (default) or 'sale'. maxRent applies to rentals, minPrice/maxPrice to sales. */
  listingType?: "rent" | "sale";
  minPrice?: number;
  maxPrice?: number;
  area?: string;
  maxRent?: number;
  minBedrooms?: number;
  moveInBy?: string;
  pets?: boolean;
  furnished?: "furnished" | "unfurnished" | "either";
}

// Callers say areas loosely ("Manchester M11 3UA", "near Angel", "N1"). We match the postcode district
// (outward code) or any meaningful word against the listing's area, address and postcode, rather than the
// whole phrase, which almost never appears verbatim.
const AREA_IGNORED = new Set([
  "near", "around", "close", "to", "the", "area", "areas", "in", "of", "and", "or", "city", "centre", "center",
  "greater", "uk", "england", "postcode", "district", "somewhere", "anywhere", "nearby",
]);
const POSTCODE = /\b([a-z]{1,2}\d[a-z\d]?)(?:\s*(\d[a-z]{2}))?\b/i;

export function parseArea(area?: string): { outward?: string; words: string[] } {
  if (!area?.trim()) return { words: [] };
  const text = area.toLowerCase().replace(/[^a-z0-9 ]+/g, " ");
  const pc = text.match(POSTCODE);
  const outward = pc?.[1] ? pc[1].toUpperCase() : undefined;
  const rest = pc ? text.replace(pc[0], " ") : text;
  const words = rest.split(/\s+/).filter((w) => w.length >= 3 && !/\d/.test(w) && !AREA_IGNORED.has(w));
  return { outward, words: [...new Set(words)] };
}

export async function searchProperties(businessId: string, q: PropertySearch, limit = 3): Promise<Property[]> {
  const sql = db();
  const type = q.listingType ?? "rent";
  const { outward, words } = parseArea(q.area);
  const anyArea = !outward && !words.length;
  // Postcode district: "M11 3UA", "M11" or an address ending in it. "M1" must not match "M11".
  const pcPatterns = outward ? [`${outward}`, `${outward} %`] : [];
  const addrPcPatterns = outward ? [`%${outward} %`, `%${outward}`, `%${outward},%`] : [];
  const wordPatterns = words.map((w) => `%${w}%`);
  return sql<Property[]>`
    select * from la_properties
    where business_id = ${businessId} and status = 'available' and listing_type = ${type}
      and (${anyArea}::boolean
        or coalesce(postcode, '') ilike any(${pcPatterns}::text[])
        or address ilike any(${addrPcPatterns}::text[])
        or coalesce(area, '') ilike any(${wordPatterns}::text[])
        or address ilike any(${wordPatterns}::text[]))
      and (${type === "rent" ? q.maxRent ?? null : null}::int is null or rent_pcm <= ${q.maxRent ?? null})
      and (${type === "sale" ? q.maxPrice ?? null : null}::int is null or price <= ${q.maxPrice ?? null})
      and (${type === "sale" ? q.minPrice ?? null : null}::int is null or price >= ${q.minPrice ?? null})
      and (${q.minBedrooms ?? null}::int is null or bedrooms >= ${q.minBedrooms ?? null})
      and (${q.moveInBy ?? null}::date is null or available_from is null or available_from <= ${q.moveInBy ?? null})
      and (${type === "rent" ? q.pets ?? null : null}::boolean is not true or coalesce(pets_policy, '') not ilike 'no%')
      and (${type === "rent" && q.furnished && q.furnished !== "either" ? q.furnished : null}::text is null or furnished = ${q.furnished ?? null})
    order by coalesce(rent_pcm, price)
    limit ${limit}`;
}

/** Find one property by reference, or by part of its address. Includes let-agreed ones so the agent can say so. */
// ------------------------------------------------------------------ address matching
// Callers' addresses arrive through speech-to-text: "Cannonbury Rd flat 3" must find "Flat 3, 12 Canonbury Road".
// Words are compared loosely (abbreviations, doubled letters, one typo); house and flat numbers must match exactly.

const ABBREVIATIONS: Record<string, string> = {
  rd: "road", st: "street", str: "street", ave: "avenue", av: "avenue", ln: "lane", sq: "square", gdns: "gardens",
  pl: "place", cres: "crescent", ct: "court", dr: "drive", gr: "grove", tce: "terrace", ter: "terrace", hse: "house", mt: "mount",
};
const IGNORED = new Set(["flat", "apartment", "apt", "unit", "the", "no", "number", "london", "uk", "of", "at", "in", "on", "and"]);

const squash = (w: string) => w.replace(/(.)\1+/g, "$1");

export function addressTokens(text: string): { words: string[]; numbers: string[] } {
  const raw = text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  const words: string[] = [];
  const numbers: string[] = [];
  for (const t of raw) {
    if (/^\d+[a-z]?$/.test(t)) numbers.push(t);
    else {
      const w = ABBREVIATIONS[t] ?? t;
      if (!IGNORED.has(w)) words.push(squash(w));
    }
  }
  return { words, numbers };
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const wordMatches = (hint: string, candidates: string[]) =>
  candidates.some((c) => c === hint || (hint.length >= 4 && editDistanceAtMostOne(hint, c)) || (hint.length >= 3 && c.startsWith(hint)));

/** 0..1: share of the hint's words and numbers found in the property. Any number in the hint must be in the address. */
export function addressScore(hint: string, p: Pick<Property, "address" | "area" | "postcode">): number {
  const h = addressTokens(hint);
  const t = addressTokens([p.address, p.area, p.postcode].filter(Boolean).join(" "));
  if (!h.words.length && !h.numbers.length) return 0;
  if (h.numbers.some((n) => !t.numbers.includes(n))) return 0;
  const words = h.words.filter((w) => wordMatches(w, t.words)).length;
  return (words + h.numbers.length) / (h.words.length + h.numbers.length);
}

export type PropertyMatch = { property: Property; score: number };

/** Properties matching a spoken address, best first (score >= 0.6). */
export async function matchProperties(businessId: string, hint: string): Promise<PropertyMatch[]> {
  const all = await db()<Property[]>`select * from la_properties where business_id = ${businessId}`;
  return all
    .map((property) => ({ property, score: addressScore(hint, property) }))
    .filter((m) => m.score >= 0.6)
    .sort((a, b) => b.score - a.score || Number(b.property.status === "available") - Number(a.property.status === "available"));
}

/** One clear match, or null (none, or several equally good: ask the caller which). */
export function clearBest(matches: PropertyMatch[]): Property | null {
  const [best, second] = matches;
  if (!best || best.score < 0.75) return null;
  if (second && second.score >= best.score - 0.1) return null;
  return best.property;
}

export async function findProperty(businessId: string, ref?: string, addressHint?: string): Promise<Property | null> {
  if (ref) {
    const rows = await db()<Property[]>`select * from la_properties where business_id = ${businessId} and upper(ref) = upper(${ref})`;
    if (rows[0]) return rows[0];
  }
  if (addressHint) return clearBest(await matchProperties(businessId, addressHint));
  return null;
}

export async function listProperties(businessId: string): Promise<Property[]> {
  return db()<Property[]>`select * from la_properties where business_id = ${businessId} order by status, ref`;
}

export async function upsertProperty(businessId: string, p: PropertyInput): Promise<Property> {
  const rows = await db()<Property[]>`
    insert into la_properties (business_id, ref, address, area, postcode, bedrooms, listing_type, rent_pcm, price, price_qualifier,
      tenure, furnished, available_from, pets_policy, council_tax_band, epc, features, status, source_url)
    values (${businessId}, ${p.ref}, ${p.address}, ${p.area}, ${p.postcode}, ${p.bedrooms}, ${p.listing_type ?? "rent"},
      ${p.rent_pcm ?? null}, ${p.price ?? null}, ${p.price_qualifier ?? null}, ${p.tenure ?? null}, ${p.furnished},
      ${p.available_from}, ${p.pets_policy}, ${p.council_tax_band}, ${p.epc}, ${p.features}, ${p.status}, ${p.source_url ?? null})
    on conflict (business_id, ref) do update set
      address = excluded.address, area = excluded.area, postcode = excluded.postcode, bedrooms = excluded.bedrooms,
      listing_type = excluded.listing_type, price = excluded.price, price_qualifier = excluded.price_qualifier, tenure = excluded.tenure,
      rent_pcm = excluded.rent_pcm, furnished = excluded.furnished, available_from = excluded.available_from,
      pets_policy = excluded.pets_policy, council_tax_band = excluded.council_tax_band, epc = excluded.epc,
      features = excluded.features, status = excluded.status,
      source_url = coalesce(excluded.source_url, la_properties.source_url), updated_at = now()
    returning *`;
  return rows[0]!;
}

export async function deleteProperty(businessId: string, id: string): Promise<void> {
  await db()`delete from la_properties where business_id = ${businessId} and id = ${id}`;
}

/** Bookings per slot start (ISO) for a property between two instants. */
export async function viewingCounts(propertyId: string, from: Date, to: Date): Promise<Map<string, number>> {
  const rows = await db()<{ slot_start: Date; n: number }[]>`
    select slot_start, count(*)::int as n from la_viewings
    where property_id = ${propertyId} and status = 'booked' and slot_start >= ${from} and slot_start < ${to}
    group by slot_start`;
  return new Map(rows.map((r) => [new Date(r.slot_start).toISOString(), r.n]));
}

export async function insertViewing(v: Omit<Viewing, "id" | "created_at" | "status">): Promise<Viewing> {
  const rows = await db()<Viewing[]>`
    insert into la_viewings (business_id, property_id, call_id, slot_start, full_name, mobile, email, notes)
    values (${v.business_id}, ${v.property_id}, ${v.call_id}, ${v.slot_start}, ${v.full_name}, ${v.mobile}, ${v.email}, ${v.notes})
    returning *`;
  return rows[0]!;
}

export type ViewingPatch = Partial<Pick<Viewing, "slot_start" | "full_name" | "mobile" | "email" | "notes" | "status">>;

export async function updateViewing(businessId: string, id: string, patch: ViewingPatch): Promise<Viewing | null> {
  const sql = db();
  const rows = await sql<Viewing[]>`
    update la_viewings set
      slot_start = coalesce(${patch.slot_start ?? null}::timestamptz, slot_start),
      full_name = coalesce(${patch.full_name ?? null}, full_name),
      mobile = coalesce(${patch.mobile ?? null}, mobile),
      email = ${patch.email === undefined ? sql`email` : patch.email},
      notes = ${patch.notes === undefined ? sql`notes` : patch.notes},
      status = coalesce(${patch.status ?? null}, status)
    where id = ${id} and business_id = ${businessId}
    returning *`;
  return rows[0] ?? null;
}

export async function listViewings(businessId: string, limit = 100): Promise<Viewing[]> {
  return db()<Viewing[]>`
    select v.*, p.ref as property_ref, p.address as property_address
    from la_viewings v join la_properties p on p.id = v.property_id
    where v.business_id = ${businessId}
    order by v.slot_start desc limit ${limit}`;
}

/** A viewing with its property's details and the call it was booked on (null if added by hand). */
export type ViewingDetail = Viewing & {
  listing_type: ListingType | null;
  rent_pcm: number | null;
  price: number | null;
  price_qualifier: string | null;
  bedrooms: number | null;
  property_status: PropertyStatus | null;
  furnished: string | null;
  area: string | null;
  features: string | null;
  call: CallRecord | null;
};

/** Viewings for the calendar: the most recent `limit`, newest first, each with property and booking call. */
export async function listViewingDetails(businessId: string, limit = 1000): Promise<ViewingDetail[]> {
  return db()<ViewingDetail[]>`
    select v.*, p.ref as property_ref, p.address as property_address, p.listing_type, p.rent_pcm, p.price,
      p.price_qualifier, p.bedrooms, p.status as property_status, p.furnished, p.area, p.features,
      case when c.id is null then null else to_jsonb(c) end as call
    from la_viewings v
    join la_properties p on p.id = v.property_id
    left join calls c on c.id = v.call_id
    where v.business_id = ${businessId}
    order by v.slot_start desc limit ${limit}`;
}

export async function insertTicket(t: Omit<MaintenanceTicket, "id" | "created_at" | "status" | "escalated_at">): Promise<MaintenanceTicket> {
  const rows = await db()<MaintenanceTicket[]>`
    insert into la_maintenance_tickets (business_id, ref, call_id, tenant_name, mobile, property_address, category,
      description, urgency, vulnerable_occupants, access_notes)
    values (${t.business_id}, ${t.ref}, ${t.call_id}, ${t.tenant_name}, ${t.mobile}, ${t.property_address}, ${t.category},
      ${t.description}, ${t.urgency}, ${t.vulnerable_occupants}, ${t.access_notes})
    returning *`;
  return rows[0]!;
}

export async function markTicketEscalated(id: string): Promise<void> {
  await db()`update la_maintenance_tickets set escalated_at = now() where id = ${id}`;
}

export async function listTickets(businessId: string, limit = 100): Promise<MaintenanceTicket[]> {
  return db()<MaintenanceTicket[]>`
    select * from la_maintenance_tickets where business_id = ${businessId} order by created_at desc limit ${limit}`;
}

export async function countAvailable(businessId: string): Promise<number> {
  const rows = await db()<{ n: number }[]>`select count(*)::int as n from la_properties where business_id = ${businessId} and status = 'available'`;
  return rows[0]?.n ?? 0;
}

/** Existing listing with the same address (case-insensitive), to update rather than duplicate. */
export async function findByAddress(businessId: string, address: string): Promise<Property | null> {
  const rows = await db()<Property[]>`
    select * from la_properties where business_id = ${businessId} and lower(address) = lower(${address}) limit 1`;
  return rows[0] ?? null;
}

/** Viewings booked on one call that have a confirmed email (for the post-call recap). */
export async function viewingsForCall(callId: string): Promise<Viewing[]> {
  return db()<Viewing[]>`
    select v.*, p.ref as property_ref, p.address as property_address
    from la_viewings v join la_properties p on p.id = v.property_id
    where v.call_id = ${callId} and v.email is not null
    order by v.slot_start`;
}
