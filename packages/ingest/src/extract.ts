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
  bedrooms: z.number().int().nullable().describe("Number of bedrooms. 0 only for a studio. null if the page doesn't say: never guess 0"),
  rent_amount: z.number().nullable().describe("Rentals only: the rent figure exactly as shown, e.g. 1250 for '£1,250 pcm' or 125 for '£125 pppw'. null for sales or if no rent is shown"),
  rent_period: z.enum(["month", "week"]).nullable().describe("Rentals only: what rent_amount covers: 'month' for pcm/per month, 'week' for pw/per week"),
  rent_per_person: z.boolean().nullable().describe("Rentals only: true if the rent is quoted per person/per room (pppw, pppm, 'per person', student houses priced per tenant). If the page also states a whole-property figure (e.g. '£145 pppw – £3,140 pcm'), use that whole-property figure as rent_amount and set this false"),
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
    .describe("Read the badge or label next to this property, including '[Status: …]' markers. Rentals: let_agreed if marked let agreed / let STC / agreement signed / application pending / holding deposit taken / reserved / let. Sales: under_offer if under offer, sold_stc if sold STC / sale agreed. withdrawn if withdrawn, or if it is a completed sale shown as just 'Sold' (no STC) in a sold-properties section or archive. available only if nothing says otherwise"),
});

export type DroppedListing = { address: string; reason: string };

/**
 * A listing the agent could quote must have an address and a real price: a monthly rent (to let) or an asking price (for sale). Without this, pages that
 * show cards without prices produced "£0 a month" listings, and for-sale prices came through as rent.
 */
/**
 * Whole-property monthly rent from what the page shows. Done in code, not by the model: student houses quoted
 * "£125 pppw" came through as about £540 a month for a 5-bed house (per person, not × 5).
 */
export function monthlyRent(r: Record<string, unknown>): { rent_pcm: number | null; note: string | null } {
  if (typeof r.rent_pcm === "number") return { rent_pcm: r.rent_pcm, note: null }; // older records / tests
  const amount = typeof r.rent_amount === "number" ? r.rent_amount : null;
  if (amount === null || amount <= 0) return { rent_pcm: null, note: null };
  const weekly = r.rent_period === "week";
  const perPerson = r.rent_per_person === true;
  const people = typeof r.bedrooms === "number" && r.bedrooms > 0 ? r.bedrooms : null;
  if (perPerson && !people) return { rent_pcm: null, note: `£${amount} per person per ${weekly ? "week" : "month"} (bedrooms unknown)` };
  const pcm = Math.round(amount * (weekly ? 52 / 12 : 1) * (perPerson ? people! : 1));
  const note = perPerson ? `Quoted £${amount} per person per ${weekly ? "week" : "month"}` : weekly ? `Quoted £${amount} per week` : null;
  return { rent_pcm: pcm, note };
}

export function cleanListings(rows: Record<string, unknown>[]): { kept: Record<string, unknown>[]; dropped: DroppedListing[] } {
  const kept: Record<string, unknown>[] = [];
  const dropped: DroppedListing[] = [];
  for (const raw of rows) {
    const { rent_amount: _a, rent_period: _p, rent_per_person: _pp, ...rest } = raw;
    const type0 = raw.listing_type === "sale" ? "sale" : "rent";
    const rentCalc = type0 === "rent" ? monthlyRent(raw) : { rent_pcm: null, note: null };
    const r: Record<string, unknown> = {
      ...rest,
      rent_pcm: rentCalc.rent_pcm,
      ...(rentCalc.note ? { features: [rentCalc.note, raw.features].filter(Boolean).join(". ") } : {}),
    };
    const address = String(r.address ?? "").trim();
    const type = r.listing_type === "sale" ? "sale" : "rent";
    const rent = typeof r.rent_pcm === "number" ? r.rent_pcm : null;
    const price = typeof r.price === "number" ? r.price : null;
    const reason = !address || /^(address )?(not (stated|shown|available)|unknown|n\/?a|tbc|-+)$/i.test(address) ? "no address"
      : type === "sale"
        ? price === null || price <= 0 ? "no asking price shown"
          : price < 10000 ? "price too low for a sale (rent marked as a sale?)"
          : null
        : rent === null || rent <= 0
          ? price !== null && price >= 10000 ? "price looks like a sale price, not monthly rent" : rentCalc.note ?? "no rent shown"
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
      instruction: "Every residential property listed on the page, to rent or for sale, each with its listing_type. Not commercial units (shops, offices, industrial), land or parking. Not properties in 'similar properties' / 'you may also like' panels on a property's own page. Empty if the page lists none.",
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
  /** Long listing pages are read in several calls. */
  windows?: number;
}

/**
 * Split a long listings page (all results pages, or a page grown by "Load more") into windows the model can read
 * whole, cutting at results-page or paragraph boundaries. Other pages are read as one window, truncated.
 */
export function extractionWindows(text: string, max = MAX_PAGE_CHARS, maxWindows = MAX_WINDOWS): string[] {
  if (text.length <= max || !/£\s?\d/.test(text)) return [text.slice(0, max)];
  const windows: string[] = [];
  let current = "";
  for (const part of text.split(/\n\n(?=## Results page )|\n\n/)) {
    if (current && current.length + part.length + 2 > max) {
      windows.push(current);
      if (windows.length >= maxWindows) return windows;
      current = "";
    }
    current = current ? `${current}\n\n${part.slice(0, max)}` : part.slice(0, max);
  }
  if (current) windows.push(current);
  return windows.slice(0, maxWindows);
}
const MAX_WINDOWS = 10;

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
  const system = [
    `You extract facts from one web page of "${params.businessName}", a UK ${VERTICALS[params.vertical].label.toLowerCase()}.`,
    "Only use information stated on the page. Never guess or fill gaps: use null or empty arrays instead.",
    "Keep wording close to the page. Prices in GBP as integers.",
    "What we need to know about this business:",
    checklistGuide(items),
  ].join("\n");
  const windows = extractionWindows(params.text);
  let pageType = "other";
  let profile: Record<string, unknown> = {};
  const datasets: Record<string, Record<string, unknown>[]> = {};
  let inputTokens = 0;
  let outputTokens = 0;
  for (const [i, text] of windows.entries()) {
    const part = windows.length > 1 ? ` (part ${i + 1} of ${windows.length})` : "";
    const { output: object, usage } = await generateText({
      model: cfg.languageModel,
      output: Output.object({ schema: buildExtractionSchema(params.vertical), name: "page_extraction" }),
      system,
      prompt: `URL: ${params.url}\nTitle: ${params.title}${part}\n\nPage content (markdown):\n${text}`,
      providerOptions: cfg.provider === "test" ? undefined : extractionProviderOptions(cfg),
      maxRetries: 3, // exponential backoff on 429 / 5xx, built into the AI SDK
      abortSignal: AbortSignal.timeout(90_000),
    });
    const { page_type, profile: p, ...rest } = object as Record<string, unknown> & { page_type: string; profile: Record<string, unknown> };
    if (i === 0) { pageType = page_type; profile = p; }
    for (const [k, rows] of Object.entries(rest as Record<string, Record<string, unknown>[]>)) datasets[k] = [...(datasets[k] ?? []), ...(rows ?? [])];
    inputTokens += usage?.inputTokens ?? 0;
    outputTokens += usage?.outputTokens ?? 0;
  }
  let dropped: DroppedListing[] = [];
  if (datasets.listings) ({ kept: datasets.listings, dropped } = cleanListings(datasets.listings));
  return {
    pageType,
    profile,
    datasets,
    dropped,
    model: `${cfg.provider}/${cfg.model}`,
    inputTokens,
    outputTokens,
    ...(windows.length > 1 ? { windows: windows.length } : {}),
  };
}

/** True if the extracted profile has at least one non-empty value worth reviewing. */
export function profileHasData(profile: Record<string, unknown>): boolean {
  return Object.values(profile).some((v) =>
    Array.isArray(v) ? v.length > 0 : v && typeof v === "object" ? Object.values(v).some(Boolean) : v !== null && v !== "",
  );
}
