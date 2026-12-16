# Architecture

## Multi-tenancy

A **business** is one customer (e.g. one letting agency branch). Every table that holds a
business's data has `business_id`, and every query filters on it. Calls find their business through
`phone_numbers`: the number called (or Vapi's phone number id) maps to one business. The agent's tools
receive the resolved business and can only touch its rows.

Numbers that are unassigned, expired, or belong to an inactive business fall back to the public demo
business (`PUBLIC_DEMO_TENANT_SLUG`, default `hartwell-demo`, a fictional agency), so no caller ever
reaches a dead line.

## Verticals

A vertical is a kind of business. Each one has two halves:

| Where | What |
|---|---|
| `packages/shared/src/verticals.ts` | Label, admin sections, which tools it uses, its **data checklist** |
| `apps/api/src/verticals/<vertical>.ts` | System prompt, first message, tool handlers |

Plus any tables it needs (letting agents use `la_properties`, `la_viewings`, `la_maintenance_tickets`)
and, for crawling, its extraction datasets in `packages/ingest/src/extract.ts`.

### Data checklist

Each business's checklist is `CORE_CHECKLIST` + the vertical's items + the business's custom items.
Each item says where its data lives:

- `profile`: a column on `businesses` (e.g. opening hours)
- `setting`: a key in `businesses.settings` (e.g. viewing schedule)
- `structured`: rows in a vertical table (e.g. listings)
- `knowledge`: approved knowledge-base documents tagged with the item's key

Item hints are shown to reviewers, used by the page mapper, and given to the extraction model.

### Adding a vertical (e.g. dental clinic)

1. Add the id and definition to `VERTICALS` in `packages/shared/src/verticals.ts` (tools, sections, checklist).
2. Add any tool definitions to `packages/shared/src/tools.ts`.
3. Add a migration for its tables (`packages/db/migrations/00X_dental.sql`) and data access in `packages/db`.
4. Add `apps/api/src/verticals/dental.ts` (prompt + handlers) and register it in `verticals/index.ts`.
5. Add its extraction datasets in `packages/ingest/src/extract.ts` and an apply handler in `apply.ts`.
6. Add admin tabs for its sections in `apps/admin/src/pages/business/`.

## Data model (core)

| Table | Purpose |
|---|---|
| `businesses` | Profile, hours, alert numbers, vertical, status (demo/active/inactive), settings, custom checklist items |
| `phone_numbers` | Number → business, purpose (client/demo/public_demo), Twilio SID, Vapi id, expiry, last called, call count |
| `kb_documents`, `kb_chunks` | Knowledge base; chunks carry a 1536-dim pgvector embedding and the model that made it |
| `pipeline_runs`, `pipeline_steps` | Every crawl/refresh/embed/provision run and its steps, statuses, attempts, errors, outputs |
| `extracted_records` | LLM-extracted profile and dataset rows waiting for review |
| `calls`, `leads`, `messages`, `notifications` | Call activity, generic leads (kind + details), messages, every text/alert call sent |
| `app_settings` | Admin-editable settings such as the extraction and default agent models (never secrets) |

## Models

- **Voice agent:** chosen per business (override) → global setting → env. Sent to Vapi in the assistant
  config; the provider key lives in Vapi.
- **Extraction:** chosen in Settings → Models (global) → env fallback. Runs through the Vercel AI SDK;
  provider keys come from env.
- **Embeddings:** `EMBEDDINGS_PROVIDER=openai` (text-embedding-3-small, 1536 dims) or `fake` for local dev.
  Vectors from different models can't be mixed: after switching, re-approve documents to re-embed.

## Data retention

Releasing, reassigning or expiring a number never deletes business data: calls and leads belong to the
business. The only deletion is the manual **Delete caller data** action on a business (calls, transcripts,
leads, messages, viewings, repairs, text logs), which requires typing the business name to confirm.
