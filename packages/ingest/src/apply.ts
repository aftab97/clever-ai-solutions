// Applying reviewed extraction results: profile → business, listings → la_properties.
import { createHash } from "node:crypto";
import { getBusiness, getExtracted, lettings, setExtractedStatus, updateBusiness } from "@cas/db";
import type { ListingType, OfficeHours, Property, PropertyInput, WeekdayKey } from "@cas/shared";

const DAYS: WeekdayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export async function applyExtracted(id: string, editedData?: Record<string, unknown>): Promise<{ appliedRef: string }> {
  const record = await getExtracted(id);
  if (!record) throw new Error("Extracted record not found");
  if (record.status === "applied") throw new Error("Already applied");
  const data = editedData ?? record.data;

  try {
    const appliedRef =
      record.dataset === "profile"
        ? await applyProfile(record.business_id, data)
        : record.dataset === "listings"
          ? await applyListing(record.business_id, data, record.source_url)
          : (() => {
              throw new Error(`No handler for dataset "${record.dataset}"`);
            })();
    await setExtractedStatus(id, "applied", { appliedRef, data: editedData });
    return { appliedRef };
  } catch (err) {
    await setExtractedStatus(id, "pending", { error: (err as Error).message, data: editedData });
    throw err;
  }
}

export async function rejectExtracted(id: string): Promise<void> {
  await setExtractedStatus(id, "rejected");
}

/** Fill the business profile from extracted values. Only non-empty values are written. */
async function applyProfile(businessId: string, data: Record<string, unknown>): Promise<string> {
  const business = await getBusiness(businessId);
  if (!business) throw new Error("Business not found");
  const patch: Record<string, unknown> = {};
  for (const key of ["description", "address", "phone", "email"] as const) {
    if (typeof data[key] === "string" && data[key]) patch[key] = data[key];
  }
  if (Array.isArray(data.areas) && data.areas.length) {
    patch.areas = [...new Set([...business.areas, ...(data.areas as string[])])];
  }
  const hours = data.opening_hours as Record<string, { open: string; close: string } | null> | null;
  if (hours && DAYS.some((d) => hours[d])) {
    const office: OfficeHours = {};
    for (const d of DAYS) {
      const h = hours[d];
      office[d] = h?.open && h?.close ? [h.open, h.close] : null;
    }
    patch.office_hours = office;
  }
  if (!Object.keys(patch).length) throw new Error("Nothing to apply: every field is empty");
  await updateBusiness(businessId, patch);
  return `profile: ${Object.keys(patch).join(", ")}`;
}

/** An existing listing with the same address, allowing for wording differences (postcode added, "Rd"/"Road"). */
async function sameProperty(businessId: string, address: string, type: ListingType) {
  // Compare both ways: one address must fit entirely inside the other, and the other mostly (postcode, town added).
  // House and flat numbers must agree, so "Flat 2" and "Flat 3" in one building stay separate.
  for (const m of await lettings.matchProperties(businessId, address)) {
    if ((m.property.listing_type ?? "rent") !== type) continue;
    const back = lettings.addressScore(m.property.address, { address, area: "", postcode: null });
    if (Math.max(m.score, back) === 1 && Math.min(m.score, back) >= 0.7) return m.property;
  }
  return null;
}

const HOUSE_NUMBER = /\b\d+[a-z]?\b/i;
const withoutPostcode = (a: string) => a.replace(/\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}\b/gi, " ").replace(/\b[a-z]{1,2}\d{1,2}[a-z]?\b/gi, " ");

/** False when two street-level addresses (no house or flat number) carry different bedrooms or prices. */
export function sameStreetLevelListing(p: Pick<Property, "address" | "bedrooms" | "rent_pcm" | "price" | "listing_type">, address: string, bedrooms: number, price: number): boolean {
  const numbered = HOUSE_NUMBER.test(withoutPostcode(address)) || HOUSE_NUMBER.test(withoutPostcode(p.address));
  if (numbered) return true;
  const theirs = (p.listing_type === "sale" ? p.price : p.rent_pcm) ?? null;
  if (p.bedrooms !== bedrooms) return false;
  return theirs === null || !Number.isFinite(price) || Math.abs(theirs - price) <= Math.max(theirs, price) * 0.02;
}

async function applyListing(businessId: string, d: Record<string, unknown>, sourceUrl: string | null): Promise<string> {
  const address = String(d.address ?? "").trim();
  // Number(null) is 0: an unknown bedroom count must not turn into a studio.
  const bedrooms = d.bedrooms === null || d.bedrooms === undefined || d.bedrooms === "" ? NaN : Number(d.bedrooms);
  // Rows extracted before sales were supported have no listing_type: they are rentals.
  const type: ListingType = d.listing_type === "sale" ? "sale" : "rent";
  const rent = Number(d.rent_pcm);
  const price = Number(d.price);
  if (!address) throw new Error("Listing has no address");
  if (!Number.isFinite(bedrooms)) throw new Error("Listing needs the number of bedrooms (the page didn't say): add it before approving");
  if (type === "rent" && (!Number.isFinite(rent) || rent <= 0)) throw new Error("Rental listing needs a monthly rent");
  if (type === "sale" && (!Number.isFinite(price) || price <= 0)) throw new Error("Sale listing needs an asking price");

  // The same flat often appears on the listings page and on its own page, worded slightly differently
  // ("Spectrum, Block 1, Blackfriars Road, Salford" vs "…, Salford, M3 7BJ"): update it rather than add a twin.
  // A flat to let and the same flat for sale are separate listings.
  const sameType = (p: Property | null) => (p && (p.listing_type ?? "rent") === type ? p : null);
  const found = sameType(await lettings.findByAddress(businessId, address)) ?? (await sameProperty(businessId, address, type));
  // Street-only addresses ("Reed Close, Farnworth") are shared by several flats: only treat it as the same listing
  // when bedrooms and price agree too. Otherwise six different flats on one street became one listing (Bolton Properties).
  const existing = found && !sameStreetLevelListing(found, address, bedrooms, type === "sale" ? price : rent) ? null : found;
  const ref =
    existing?.ref ||
    (typeof d.ref === "string" && d.ref.trim()) ||
    `${type === "sale" ? "WEBS" : "WEB"}-${createHash("sha1").update(address.toLowerCase()).digest("hex").slice(0, 6).toUpperCase()}`;

  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  // ...and a sale marked "let agreed" by mistake is under offer, never available.
  const saleStatus = d.status === "let_agreed" ? "under_offer" as const
    : (["under_offer", "sold_stc", "withdrawn"] as const).find((x) => x === d.status);
  // Agencies often label a let property "under offer" or "let STC": for a rental that means let agreed.
  const rentStatus = d.status === "under_offer" || d.status === "sold_stc" ? "let_agreed" as const
    : (["let_agreed", "withdrawn"] as const).find((x) => x === d.status);
  const input: PropertyInput = {
    ref,
    address,
    area: str(d.area) ?? existing?.area ?? "",
    postcode: str(d.postcode),
    bedrooms,
    listing_type: type,
    rent_pcm: type === "rent" ? Math.round(rent) : null,
    price: type === "sale" ? Math.round(price) : null,
    price_qualifier: type === "sale" ? str(d.price_qualifier) : null,
    tenure: type === "sale" ? str(d.tenure) : null,
    furnished: (["furnished", "unfurnished", "part-furnished"] as const).find((f) => f === d.furnished) ?? null,
    available_from: str(d.available_from)?.match(/^\d{4}-\d{2}-\d{2}$/) ? str(d.available_from) : null,
    pets_policy: str(d.pets_policy),
    council_tax_band: str(d.council_tax_band),
    epc: str(d.epc),
    features: str(d.features),
    status: (type === "sale" ? saleStatus : rentStatus) ?? "available",
    source_url: sourceUrl,
  };
  await lettings.upsertProperty(businessId, input);
  return ref;
}
