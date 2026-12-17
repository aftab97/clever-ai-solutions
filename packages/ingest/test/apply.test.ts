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

  // Sales: applied with price and tenure; the same flat to let and for sale stays two listings.
  await add({ listing_type: "sale", address: "Flat 2, 14 Albion Road, London N16", bedrooms: 2, price: 450000, price_qualifier: "Guide price", tenure: "Share of freehold", status: "under_offer" }, "http://x/sale-albion-2");
  await add({ address: "Old row with no type", bedrooms: 1, rent_pcm: 900 }, "http://x/old");
  await add({ listing_type: "rent", address: "5 Quay Street, Salford", bedrooms: 1, rent_pcm: 1000, status: "under_offer" }, "http://x/quay");
  const after = await lettings.listProperties(b.id);
  const sale = after.find((p) => p.listing_type === "sale");
  assert.ok(sale, after.map((p) => p.address).join(" | "));
  assert.equal(sale.price, 450000);
  assert.equal(sale.rent_pcm, null);
  assert.equal(sale.tenure, "Share of freehold");
  assert.equal(sale.status, "under_offer");
  assert.match(sale.ref, /^WEBS-/);
  assert.equal(after.filter((p) => p.address === "Flat 2, 14 Albion Road, London N16").length, 2, "to let and for sale stay separate");
  assert.equal(after.find((p) => p.address === "Old row with no type")?.listing_type, "rent", "rows from before sales default to rent");
  assert.equal(after.find((p) => p.address === "5 Quay Street, Salford")?.status, "let_agreed", "a rental 'under offer' is let agreed, never available");
  console.log("✓ sale listings apply with price, qualifier and tenure; a flat to let and for sale stay separate");
} finally {
  await db()`delete from businesses where id = ${b.id}`;
  await closeDb();
}
