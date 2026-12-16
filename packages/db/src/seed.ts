// Seeds the fictional public demo agency "Hartwell & Co Lettings" (Islington).
// Safe to re-run: upserts the business, its demo number and its listings.
// Knowledge-base documents are seeded and embedded by `pnpm ingest:seed`.
import { addDays, loadEnv, londonToday, type OfficeHours, type PropertyInput } from "@cas/shared";
import { createBusiness, getBusinessBySlug, updateBusiness } from "./businesses";
import { closeDb, db } from "./client";
import { upsertProperty } from "./lettings";

loadEnv();

const SLUG = process.env.PUBLIC_DEMO_TENANT_SLUG ?? "hartwell-demo";
// 07700 900xxx is Ofcom's range reserved for drama, so this placeholder can never ring a real person.
const DEMO_NUMBER = process.env.PUBLIC_DEMO_NUMBER ?? "+447700900000";

async function main() {
  const today = londonToday();
  const profile = {
    name: "Hartwell & Co Lettings",
    branch_name: "Islington",
    address: "214 Upper Street, Islington, London N1",
    areas: ["Islington", "Highbury", "Canonbury", "Angel", "Holloway", "Hackney"],
    website: null,
    description: "Independent letting and property management agency in Islington, London (fictional demo agency).",
    phone: null,
    email: null,
    office_hours: {
      mon: ["09:00", "18:00"], tue: ["09:00", "18:00"], wed: ["09:00", "18:00"], thu: ["09:00", "18:00"],
      fri: ["09:00", "18:00"], sat: ["10:00", "16:00"], sun: null,
    } as OfficeHours,
    on_call_mobile: process.env.DEMO_ALERT_MOBILE ?? "+447700900001",
    alert_mobile: process.env.DEMO_ALERT_MOBILE ?? "+447700900001",
    alert_email: null,
    settings: {
      viewing_schedule: {
        mon: ["10:00", "12:00", "17:30"], tue: ["10:00", "12:00", "17:30"], wed: ["10:00", "12:00", "17:30"],
        thu: ["10:00", "12:00", "17:30"], fri: ["10:00", "12:00", "17:30"], sat: ["10:00", "11:00", "12:00", "14:00"],
      },
      viewing_capacity: 2,
    },
    status: "active" as const,
  };

  const existing = await getBusinessBySlug(SLUG);
  const business = existing
    ? (await updateBusiness(existing.id, profile))!
    : await createBusiness({ slug: SLUG, vertical: "letting_agent", ...profile });

  await db()`
    insert into phone_numbers (number, business_id, purpose, label, assigned_at)
    values (${DEMO_NUMBER}, ${business.id}, 'public_demo', 'Website demo line', now())
    on conflict (number) do update set business_id = excluded.business_id, purpose = 'public_demo'`;

  const listings: PropertyInput[] = [
    {
      ref: "HW-1023", address: "Flat 3, 12 Canonbury Road, London N1", area: "Canonbury", postcode: "N1",
      bedrooms: 1, rent_pcm: 1950, furnished: "furnished", available_from: addDays(today, 20),
      pets_policy: "Considered case by case", council_tax_band: "C", epc: "C",
      features: "Second floor of a period conversion, 6 minutes' walk to Highbury & Islington", status: "available",
    },
    {
      ref: "HW-1031", address: "48 Mildmay Grove South, London N1", area: "Newington Green", postcode: "N1",
      bedrooms: 2, rent_pcm: 2650, furnished: "unfurnished", available_from: addDays(today, 27),
      pets_policy: "Considered case by case", council_tax_band: "D", epc: "C",
      features: "Ground floor flat with private garden", status: "available",
    },
    {
      ref: "HW-1040", address: "Flat 9, Arlington House, London N1", area: "Angel", postcode: "N1",
      bedrooms: 0, rent_pcm: 1550, furnished: "furnished", available_from: today,
      pets_policy: "No pets (building lease restriction)", council_tax_band: "B", epc: "B",
      features: "Studio with concierge and gym, 4 minutes to Angel station", status: "available",
    },
    {
      ref: "HW-1047", address: "7 Hornsey Road, London N7", area: "Holloway", postcode: "N7",
      bedrooms: 3, rent_pcm: 3100, furnished: "unfurnished", available_from: addDays(today, 47),
      pets_policy: "Considered case by case", council_tax_band: "D", epc: "D",
      features: "House with two bathrooms, suits sharers", status: "available",
    },
    {
      ref: "HW-1052", address: "Flat 21, Dalston Works, London E8", area: "Dalston", postcode: "E8",
      bedrooms: 2, rent_pcm: 2400, furnished: "part-furnished", available_from: addDays(today, 34),
      pets_policy: "Considered case by case", council_tax_band: "C", epc: "B",
      features: "New build with balcony, near Dalston Junction Overground", status: "available",
    },
    {
      ref: "HW-0998", address: "Flat 5, 30 Highbury Hill, London N5", area: "Highbury", postcode: "N5",
      bedrooms: 2, rent_pcm: 2300, furnished: "unfurnished", available_from: null,
      pets_policy: null, council_tax_band: "C", epc: "C",
      features: "Let agreed: kept so the agent can say it's no longer available", status: "let_agreed",
    },
  ];
  for (const p of listings) await upsertProperty(business.id, p);

  console.log(`seeded ${business.name} (${business.id}) with ${listings.length} listings; demo number ${DEMO_NUMBER}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
