// Run: pnpm --filter @cas/ingest test   (needs DATABASE_URL for the apply part)
import assert from "node:assert/strict";
import { MockLanguageModelV4 } from "ai/test";
import { closeDb, createBusiness, db, getBusiness, lettings, listExtracted, upsertExtracted } from "@cas/db";
import { loadEnv } from "@cas/shared";
import { applyExtracted } from "../src/apply";
import { extractFromPage } from "../src/extract";
import { mapToChecklist } from "../src/mapper";
import { chunkMarkdown } from "../src/chunker";
import { CORE_CHECKLIST, VERTICALS } from "@cas/shared";

loadEnv();

const modelOutput = {
  page_type: "listing_index",
  profile: { description: null, address: "12 Mare Street, London E8 4RP", phone: "020 7946 0000", email: null, areas: ["Hackney"],
    opening_hours: { mon: { open: "09:00", close: "18:00" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null } },
  listings: [
    { listing_type: "rent", price: null, price_qualifier: null, tenure: null, ref: null, address: "Amhurst Road, Hackney E8", area: "Hackney", postcode: "E8", bedrooms: 2, rent_amount: 2300, rent_period: "month", rent_per_person: false, furnished: "unfurnished",
      available_from: "2027-01-10", pets_policy: null, council_tax_band: null, epc: null, features: null, status: "available" },
    { listing_type: "rent", price: null, price_qualifier: null, tenure: null, ref: null, address: "Kingsland Road E2", area: "Dalston", postcode: "E2", bedrooms: 0, rent_amount: 1450, rent_period: "month", rent_per_person: false, furnished: "furnished",
      available_from: null, pets_policy: null, council_tax_band: null, epc: null, features: null, status: "let_agreed" },
  ],
};

const mock = new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [{ type: "text", text: JSON.stringify(modelOutput) }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: { inputTokens: { total: 1200, noCache: 1200, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 300, text: 300, reasoning: 0 } },
    warnings: [],
  }) as never,
});

// 1. Extraction parses and validates the model's structured output.
const result = await extractFromPage({
  vertical: "letting_agent", businessName: "Test Agency", url: "http://x/properties", title: "Properties", text: "two flats", customItems: [], languageModel: mock,
});
assert.ok(result);
assert.equal(result.pageType, "listing_index");
assert.equal(result.datasets.listings?.length, 2);
console.log("✓ extraction returns typed page type, profile and listings");

// 2. Chunker and mapper behave.
const chunks = chunkMarkdown("## Holding deposit\n\nOne week's rent.\n\n## Security deposit\n\nFive weeks' rent.", "Fees");
assert.equal(chunks.length, 2);
assert.match(chunks[0]!.content, /Fees › Holding deposit/);
const mapped = mapToChecklist("Tenant fees and deposits", "holding deposit security deposit rent in advance", [...CORE_CHECKLIST, ...VERTICALS.letting_agent.checklist]);
assert.equal(mapped.topic, "fees_deposits");
console.log("✓ chunker splits by heading; mapper tags fees page");

// 3. Review queue: duplicates merge, apply writes listings and profile.
if (process.env.DATABASE_URL) {
  const b = await createBusiness({ name: "Extraction Test", slug: `extract-test-${Date.now()}`, vertical: "letting_agent" });
  for (const row of result.datasets.listings!) await upsertExtracted({ businessId: b.id, runId: null, stepId: null, dataset: "listings", sourceUrl: "http://x/properties", data: row });
  // Same listing seen on its detail page with more fields → merged, not duplicated.
  await upsertExtracted({ businessId: b.id, runId: null, stepId: null, dataset: "listings", sourceUrl: "http://x/amhurst", data: { address: "Amhurst Road, Hackney E8", epc: "C", pets_policy: "No pets" } });
  await upsertExtracted({ businessId: b.id, runId: null, stepId: null, dataset: "profile", sourceUrl: "http://x/contact", data: result.profile });
  const pending = await listExtracted(b.id, "pending");
  assert.equal(pending.filter((r) => r.dataset === "listings").length, 2);
  const amhurst = pending.find((r) => r.data.address === "Amhurst Road, Hackney E8")!;
  assert.equal(amhurst.data.epc, "C");
  for (const r of pending) await applyExtracted(r.id);
  const props = await lettings.listProperties(b.id);
  assert.equal(props.length, 2);
  assert.ok(props.every((p) => p.ref.startsWith("WEB-")));
  assert.equal(props.find((p) => p.status === "let_agreed")?.rent_pcm, 1450);
  const updated = await getBusiness(b.id);
  assert.equal(updated?.address, "12 Mare Street, London E8 4RP");
  assert.deepEqual(updated?.office_hours.mon, ["09:00", "18:00"]);
  console.log("✓ review queue merges duplicates; apply writes listings and profile");
  await db()`delete from businesses where id = ${b.id}`;
}
await closeDb();
