// LLM extraction: one structured-output call per crawled page.
// Pulls the core business profile plus the vertical's datasets (e.g. listings for letting agents),
// guided by the data-checklist hints. Results go to extracted_records for human review.
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { CORE_CHECKLIST, VERTICALS, type ChecklistItem, type VerticalId } from "@cas/shared";
import { extractionModel, extractionProviderOptions } from "./llm";

const MAX_PAGE_CHARS = 30000; // ~7,500 tokens per call: page text plus any JSON the page loaded (browser fallback)

const weekday = z.object({ open: z.string().describe("HH:MM, 24-hour"), close: z.string().describe("HH:MM, 24-hour") }).nullable();

const profileSchema = z.object({
  description: z.string().nullable().describe("What the business does, 1-2 sentences, only if the page says so"),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  areas: z.array(z.string()).describe("Areas, towns or postcodes served; empty if not stated"),
  opening_hours: z
    .object({ mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: weekday, sun: weekday })
    .nullable()
    .describe("Only if the page states opening hours; null for a day means closed or not stated"),
});

const listingSchema = z.object({
  listing_type: z.enum(["rent", "sale"]).describe("rent if it is to let (price per month/week), sale if it is for sale (one asking price)"),
  ref: z.string().nullable().describe("The agency's own reference/ID for the property, if shown"),
  address: z.string().describe("Address as shown on the page"),
  area: z.string().describe("Neighbourhood or area name"),
  postcode: z.string().nullable(),
  bedrooms: z.number().int().describe("0 for a studio"),
  rent_pcm: z.number().int().nullable().describe("Rentals only: monthly rent in GBP; convert weekly rent with × 52 ÷ 12. null for sales or if no rent is shown"),
  price: z.number().int().nullable().describe("Sales only: asking price in GBP. null for rentals or if no price is shown (e.g. 'POA')"),
  price_qualifier: z.string().nullable().describe("Sales only, as written: 'Guide price', 'Offers over', 'Offers in the region of', 'Fixed price'..."),
  tenure: z.string().nullable().describe("Sales only: Freehold, Leasehold, Share of freehold... as stated"),
  furnished: z.enum(["furnished", "unfurnished", "part-furnished"]).nullable(),
  available_from: z.string().nullable().describe("YYYY-MM-DD if a date is given"),
  pets_policy: z.string().nullable(),
  council_tax_band: z.string().nullable(),
  epc: z.string().nullable().describe("EPC rating letter"),
  features: z.string().nullable().describe("Key features in one short sentence"),
  status: z
    .enum(["available", "let_agreed", "under_offer", "sold_stc", "withdrawn"])
    .describe("Rentals: let_agreed if marked let agreed / let. Sales: under_offer if under offer, sold_stc if sold STC / sale agreed / sold. withdrawn if withdrawn"),
});

export type DroppedListing = { address: string; reason: string };

/**
 * A listing the agent could quote must have an address and a real price: a monthly rent (to let) or an asking price (for sale). Without this, pages that
 * show cards without prices produced "£0 a month" listings, and for-sale prices came through as rent.
 */
export function cleanListings(rows: Record<string, unknown>[]): { kept: Record<string, unknown>[]; dropped: DroppedListing[] } {
  const kept: Record<string, unknown>[] = [];
  const dropped: DroppedListing[] = [];
  for (const r of rows) {
    const address = String(r.address ?? "").trim();
    const type = r.listing_type === "sale" ? "sale" : "rent";
    const rent = typeof r.rent_pcm === "number" ? r.rent_pcm : null;
    const price = typeof r.price === "number" ? r.price : null;
    const reason = !address ? "no address"
      : type === "sale"
        ? price === null || price <= 0 ? "no asking price shown"
          : price < 10000 ? "price too low for a sale (rent marked as a sale?)"
          : null
        : rent === null || rent <= 0
          ? price !== null && price >= 10000 ? "price looks like a sale price, not monthly rent" : "no rent shown"
          : rent > 25000 ? "price looks like a sale price, not monthly rent"
          : rent < 100 ? "rent too low to be monthly (weekly or per person?)"
          : null;
    if (reason) dropped.push({ address: address || "(none)", reason });
    else kept.push({ ...r, address, listing_type: type, ...(type === "sale" ? { rent_pcm: null } : { price: null, price_qualifier: null, tenure: null }) });
  }
  return { kept, dropped };
}

/** Vertical datasets: what to extract beyond the core profile. */
const VERTICAL_DATASETS: Record<VerticalId, { key: string; schema: z.ZodTypeAny; instruction: string }[]> = {
  letting_agent: [
    {
      key: "listings",
      schema: z.array(listingSchema),
      instruction: "Every property listed on the page, to rent or for sale, each with its listing_type. Not commercial units or land. Empty if the page lists none.",
    },
  ],
};

export const PAGE_TYPES = ["listing_detail", "listing_index", "about", "contact", "services", "fees", "policies", "faq", "other"] as const;

export function buildExtractionSchema(vertical: VerticalId) {
  const datasets = Object.fromEntries(VERTICAL_DATASETS[vertical].map((d) => [d.key, d.schema.describe(d.instruction)]));
  return z.object({
    page_type: z.enum(PAGE_TYPES).describe("What kind of page this is"),
    profile: profileSchema,
    ...datasets,
  });
}

function checklistGuide(items: ChecklistItem[]): string {
  return items
    .filter((i) => i.kind !== "knowledge")
    .map((i) => `- ${i.label}: ${i.hint}`)
    .join("\n");
}

export interface ExtractionOutput {
  pageType: string;
  profile: Record<string, unknown>;
  datasets: Record<string, Record<string, unknown>[]>;
  /** Listings removed by cleanListings, with the reason, so the run shows what was left out. */
  dropped?: DroppedListing[];
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

export async function extractFromPage(params: {
  vertical: VerticalId;
  businessName: string;
  url: string;
  title: string;
  text: string;
  customItems: ChecklistItem[];
  /** For tests: use this model instead of the configured one. */
  languageModel?: LanguageModel;
}): Promise<ExtractionOutput | null> {
  const cfg = params.languageModel
    ? { provider: "test" as const, model: "mock", languageModel: params.languageModel }
    : await extractionModel();
  if (!cfg) return null;
  const items = [...CORE_CHECKLIST, ...VERTICALS[params.vertical].checklist, ...params.customItems];
  const { output: object, usage } = await generateText({
    model: cfg.languageModel,
    output: Output.object({ schema: buildExtractionSchema(params.vertical), name: "page_extraction" }),
    system: [
      `You extract facts from one web page of "${params.businessName}", a UK ${VERTICALS[params.vertical].label.toLowerCase()}.`,
      "Only use information stated on the page. Never guess or fill gaps: use null or empty arrays instead.",
      "Keep wording close to the page. Prices in GBP as integers.",
      "What we need to know about this business:",
      checklistGuide(items),
    ].join("\n"),
    prompt: `URL: ${params.url}\nTitle: ${params.title}\n\nPage content (markdown):\n${params.text.slice(0, MAX_PAGE_CHARS)}`,
    providerOptions: cfg.provider === "test" ? undefined : extractionProviderOptions(cfg),
    maxRetries: 3, // exponential backoff on 429 / 5xx, built into the AI SDK
    abortSignal: AbortSignal.timeout(90_000),
  });

  const { page_type, profile, ...rest } = object as Record<string, unknown> & { page_type: string; profile: Record<string, unknown> };
  const datasets = rest as Record<string, Record<string, unknown>[]>;
  let dropped: DroppedListing[] = [];
  if (datasets.listings) ({ kept: datasets.listings, dropped } = cleanListings(datasets.listings));
  return {
    pageType: page_type,
    profile,
    datasets,
    dropped,
    model: `${cfg.provider}/${cfg.model}`,
    inputTokens: usage?.inputTokens,
    outputTokens: usage?.outputTokens,
  };
}

/** True if the extracted profile has at least one non-empty value worth reviewing. */
export function profileHasData(profile: Record<string, unknown>): boolean {
  return Object.values(profile).some((v) =>
    Array.isArray(v) ? v.length > 0 : v && typeof v === "object" ? Object.values(v).some(Boolean) : v !== null && v !== "",
  );
}
