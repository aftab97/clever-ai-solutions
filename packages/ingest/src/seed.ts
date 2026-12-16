// Seeds and embeds the demo agency's knowledge base from packages/ingest/seed/hartwell/*.md.
// Re-running replaces previous seed documents. Run `pnpm db:seed` first.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, createDocument, deleteDocumentsBySource, getBusinessBySlug } from "@cas/db";
import { loadEnv } from "@cas/shared";
import { approveDocument } from "./pipeline";

loadEnv();

const seedDir = join(dirname(fileURLToPath(import.meta.url)), "..", "seed", "hartwell");

async function main() {
  const slug = process.env.PUBLIC_DEMO_TENANT_SLUG ?? "hartwell-demo";
  const business = await getBusinessBySlug(slug);
  if (!business) throw new Error(`Business ${slug} not found. Run pnpm db:seed first.`);

  await deleteDocumentsBySource(business.id, "seed");
  for (const file of readdirSync(seedDir).filter((f) => f.endsWith(".md")).sort()) {
    const raw = readFileSync(join(seedDir, file), "utf8");
    const topic = raw.match(/<!--\s*topic:\s*([a-z_]+)\s*-->/)?.[1] ?? null;
    const body = raw.replace(/<!--[\s\S]*?-->\s*/g, "");
    const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? file.replace(/\.md$/, "");
    const content = body.replace(/^#\s+.+\n+/, "").trim();
    const doc = await createDocument({ businessId: business.id, title, topic, content, source: "seed", status: "draft" });
    const { chunks, model } = await approveDocument(doc.id);
    console.log(`embedded "${title}" [${topic ?? "no topic"}] → ${chunks} chunks (${model})`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
