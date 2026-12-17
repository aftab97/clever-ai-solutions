// Applying reviewed extraction results: profile → business, listings → la_properties.
import { createHash } from "node:crypto";
import { getBusiness, getExtracted, lettings, setExtractedStatus, updateBusiness } from "@cas/db";
import type { OfficeHours, PropertyInput, WeekdayKey } from "@cas/shared";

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
async function sameProperty(businessId: string, address: string) {
  // Compare both ways: one address must fit entirely inside the other, and the other mostly (postcode, town added).
  // House and flat numbers must agree, so "Flat 2" and "Flat 3" in one building stay separate.
  for (const m of await lettings.matchProperties(businessId, address)) {
    const back = lettings.addressScore(m.property.address, { address, area: "", postcode: null });
    if (Math.max(m.score, back) === 1 && Math.min(m.score, back) >= 0.7) return m.property;
  }
  return null;
}

async function applyListing(businessId: string, d: Record<string, unknown>, sourceUrl: string | null): Promise<string> {
  const address = String(d.address ?? "").trim();
  const bedrooms = Number(d.bedrooms);
  const rent = Number(d.rent_pcm);
  if (!address) throw new Error("Listing has no address");
  if (!Number.isFinite(bedrooms) || !Number.isFinite(rent) || rent <= 0) throw new Error("Listing needs bedrooms and a monthly rent");

  // The same flat often appears on the listings page and on its own page, worded slightly differently
  // ("Spectrum, Block 1, Blackfriars Road, Salford" vs "…, Salford, M3 7BJ"): update it rather than add a twin.
  const existing = (await lettings.findByAddress(businessId, address)) ?? (await sameProperty(businessId, address));
  const ref =
    existing?.ref ||
    (typeof d.ref === "string" && d.ref.trim()) ||
    `WEB-${createHash("sha1").update(address.toLowerCase()).digest("hex").slice(0, 6).toUpperCase()}`;

  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const input: PropertyInput = {
    ref,
    address,
    area: str(d.area) ?? existing?.area ?? "",
    postcode: str(d.postcode),
    bedrooms,
    rent_pcm: Math.round(rent),
    furnished: (["furnished", "unfurnished", "part-furnished"] as const).find((f) => f === d.furnished) ?? null,
    available_from: str(d.available_from)?.match(/^\d{4}-\d{2}-\d{2}$/) ? str(d.available_from) : null,
    pets_policy: str(d.pets_policy),
    council_tax_band: str(d.council_tax_band),
    epc: str(d.epc),
    features: str(d.features),
    status: d.status === "let_agreed" || d.status === "withdrawn" ? d.status : "available",
    source_url: sourceUrl,
  };
  await lettings.upsertProperty(businessId, input);
  return ref;
}
