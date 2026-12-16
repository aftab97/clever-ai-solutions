# Ingestion pipeline

Everything a business's agent knows comes through one pipeline, visible step by step in the admin UI.

```
crawl / refresh:   discover ──► per page: fetch ──► extract (LLM) ──► map
embed:             per approved document: chunk + embed
provision:         sync Twilio numbers ──► register with Vapi ──► assign number
```

## Stages

| Stage | What it does | Writes |
|---|---|---|
| discover | robots.txt, `sitemap.xml` and links on the start page (same site only, up to *max pages*) | step output: URL list |
| fetch | Downloads the page, strips navigation/scripts, converts to markdown | `kb_documents` (draft). Refresh updates in place by URL; changed approved pages go back to draft |
| extract | One structured-output LLM call per page: page type, business profile, vertical datasets (listings) | `extracted_records` (pending review). Listing pages are removed from the knowledge base |
| map | Tags the page with the checklist item it covers (keyword scoring on item labels/hints) | `kb_documents.topic` (only if not already set) |
| embed | Chunks a document (~250 tokens, by heading) and embeds the chunks | `kb_chunks`; marks the document approved |

Nothing reaches callers until a person approves knowledge documents and applies extracted records.

## Errors and retries

Every failed step stores:

- `errorCode`: stable code, e.g. `http_404`, `timeout`, `network_error`, `not_html`, `rate_limited`,
  `auth_failed`, `provider_error`, `provider_rejected`, `invalid_output`, `not_configured`, `pool_empty`, `interrupted`
- `error`: a plain-English message
- `retryable`: whether retrying is likely to help

Built-in protection:

- **LLM calls** go through the Vercel AI SDK: retries with exponential backoff on 429/5xx (`maxRetries: 3`),
  schema validation of the output, and a 90-second timeout.
- **Fetches** time out after 15 seconds; 429 and 5xx are marked retryable.
- **Crash recovery:** on startup, steps left `running` are marked failed with `interrupted` so they can be retried.
- **Idempotent writes:** pages update by URL; extracted listings merge by reference/address; applying a listing
  upserts by reference or address. Retrying is always safe.

Retry a single step, or *Retry all failed* on a run. Retrying `fetch` re-fetches and re-runs that page's
`extract` and `map`.

## Refresh

*Refresh* re-crawls the last crawled URL. Unchanged pages skip extraction (no LLM cost); changed pages are
updated and re-extracted. Listings found again merge into pending review records.

## Where runs execute

In-process on the Cloud Run service, with `min instances = 1` and CPU always allocated so background work
isn't throttled. At higher volume, move step execution to Cloud Tasks (or Cloud Run Jobs); the tables and
UI stay the same.

## Costs (approximate)

- Extraction: ~4k input + ~0.5k output tokens per page. On a small model (GPT-5 nano, Gemini Flash-Lite,
  Claude Haiku) that's a fraction of a penny per page, about 1–2p per site.
- Embeddings: text-embedding-3-small at $0.02 per million tokens. A whole agency's knowledge base costs
  well under a penny.
- pgvector storage: ~15 KB per chunk; hundreds of businesses fit in Supabase Pro.
