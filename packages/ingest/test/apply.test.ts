// The same flat from the listings page and from its own page becomes one listing (Granite: Spectrum, Block 1).
import assert from "node:assert/strict";
import { closeDb, createBusiness, db, lettings, listExtracted, upsertExtracted } from "@cas/db";
import { applyExtracted } from "../src/apply";

const b = await createBusiness({ name: "Apply Test", slug: `apply-test-${Date.now()}`, vertical: "letting_agent" });
try {
  const add = async (data: Record<string, unknown>, url: string) => {
    await upsertExtracted({ businessId: b.id, runId: null, stepId: null, dataset: "listings", sourceUrl: url, data });
    const rows = await listExtracted(b.id, "pending");
    const row = rows.find((r) => r.source_url === url)!;
    return applyExtracted(row.id);
  };
  await add({ address: "Spectrum, Block 1, Blackfriars Road, Salford", bedrooms: 1, rent_pcm: 1100 }, "http://x/properties");
  await add({ ref: "1668", address: "Spectrum, Block 1, Blackfriars Road, Salford, M3 7BJ", bedrooms: 1, rent_pcm: 1100, postcode: "M3 7BJ" }, "http://x/property-1668");
  await add({ address: "Flat 2, 14 Albion Road, London N16", bedrooms: 2, rent_pcm: 2350 }, "http://x/albion-2");
  await add({ address: "Flat 3, 14 Albion Road, London N16", bedrooms: 2, rent_pcm: 2400 }, "http://x/albion-3");
  const all = await lettings.listProperties(b.id);
  assert.equal(all.filter((p) => p.address.startsWith("Spectrum")).length, 1, all.map((p) => p.address).join(" | "));
  assert.equal(all.find((p) => p.address.startsWith("Spectrum"))?.postcode, "M3 7BJ", "second version's details applied to the same listing");
  assert.equal(all.filter((p) => p.address.includes("Albion")).length, 2, "different flats in one building stay separate");
  console.log("✓ the same flat from two pages becomes one listing; different flats stay separate");
} finally {
  await db()`delete from businesses where id = ${b.id}`;
  await closeDb();
}
