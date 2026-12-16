// Data access for the letting_agent vertical (la_* tables).
import type { MaintenanceTicket, Property, PropertyInput, Viewing } from "@cas/shared";
import { db } from "./client";

export interface PropertySearch {
  area?: string;
  maxRent?: number;
  minBedrooms?: number;
  moveInBy?: string;
  pets?: boolean;
  furnished?: "furnished" | "unfurnished" | "either";
}

export async function searchProperties(businessId: string, q: PropertySearch, limit = 3): Promise<Property[]> {
  const sql = db();
  const areaLike = q.area ? `%${q.area.trim()}%` : null;
  return sql<Property[]>`
    select * from la_properties
    where business_id = ${businessId} and status = 'available'
      and (${areaLike}::text is null or area ilike ${areaLike} or address ilike ${areaLike} or postcode ilike ${areaLike})
      and (${q.maxRent ?? null}::int is null or rent_pcm <= ${q.maxRent ?? null})
      and (${q.minBedrooms ?? null}::int is null or bedrooms >= ${q.minBedrooms ?? null})
      and (${q.moveInBy ?? null}::date is null or available_from is null or available_from <= ${q.moveInBy ?? null})
      and (${q.pets ?? null}::boolean is not true or coalesce(pets_policy, '') not ilike 'no%')
      and (${q.furnished && q.furnished !== "either" ? q.furnished : null}::text is null or furnished = ${q.furnished ?? null})
    order by rent_pcm
    limit ${limit}`;
}

/** Find one property by reference, or by part of its address. Includes let-agreed ones so the agent can say so. */
export async function findProperty(businessId: string, ref?: string, addressHint?: string): Promise<Property | null> {
  const sql = db();
  if (ref) {
    const rows = await sql<Property[]>`select * from la_properties where business_id = ${businessId} and upper(ref) = upper(${ref})`;
    if (rows[0]) return rows[0];
  }
  if (addressHint) {
    const like = `%${addressHint.trim()}%`;
    const rows = await sql<Property[]>`
      select * from la_properties where business_id = ${businessId} and (address ilike ${like} or area ilike ${like})
      order by status = 'available' desc limit 1`;
    if (rows[0]) return rows[0];
  }
  return null;
}

export async function listProperties(businessId: string): Promise<Property[]> {
  return db()<Property[]>`select * from la_properties where business_id = ${businessId} order by status, ref`;
}

export async function upsertProperty(businessId: string, p: PropertyInput): Promise<Property> {
  const rows = await db()<Property[]>`
    insert into la_properties (business_id, ref, address, area, postcode, bedrooms, rent_pcm, furnished, available_from,
      pets_policy, council_tax_band, epc, features, status, source_url)
    values (${businessId}, ${p.ref}, ${p.address}, ${p.area}, ${p.postcode}, ${p.bedrooms}, ${p.rent_pcm}, ${p.furnished},
      ${p.available_from}, ${p.pets_policy}, ${p.council_tax_band}, ${p.epc}, ${p.features}, ${p.status}, ${p.source_url ?? null})
    on conflict (business_id, ref) do update set
      address = excluded.address, area = excluded.area, postcode = excluded.postcode, bedrooms = excluded.bedrooms,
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

export async function listViewings(businessId: string, limit = 100): Promise<Viewing[]> {
  return db()<Viewing[]>`
    select v.*, p.ref as property_ref, p.address as property_address
    from la_viewings v join la_properties p on p.id = v.property_id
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
