# Clever AI Solutions: context for Claude Code

Owner: Aftab (UK, Europe/London). This file is the handoff from the planning/build chat. Read it fully before acting.

## What this is

A B2B **AI phone receptionist**, sold as a product (not custom AI work). First niche: **independent London letting agents**. Built multi-tenant and vertical-agnostic so other business types can be added later.

Sales motion: we create a personalised demo for a prospect agency (crawl their site, extract listings and info), assign them a **dedicated demo phone number**, and they call it. The demo greets honestly: "Hi, you've reached the demo AI receptionist set up for [Agency]…" and can answer about their real listings, book viewings, take maintenance reports, capture landlord leads and take messages.

## Key decisions (don't relitigate without asking Aftab)

- **One dedicated number per tenant** (not one shared multi-tenant number). Pool of Twilio numbers; demos default to 7 days.
- **Number reuse**: when assigning, pick in order: never-used → expired demo → demo quiet for 7+ days. Never take a client's number or the public demo number (`claimFreeNumber` in `packages/db/src/businesses.ts`).
- **Do NOT delete agency/business data** when a number is reassigned, expires or is removed. No automatic "purge expired demos" endpoint (explicitly declined for now). Manual purge of caller data exists in the admin UI and requires typing the business name.
- **Voice**: Vapi with transient assistants via `assistant-request` webhook. Telephony: Twilio numbers imported into Vapi (REST, no SDK).
- **LLMs via Vercel AI SDK v7**, selectable per task from dropdowns in the admin UI (stored in `app_settings`, business-level override for the agent model). Defaults chosen for cost: extraction `gpt-5-nano`; embeddings OpenAI `text-embedding-3-small` at 1536 dims. No local embeddings.
- **Ingestion is LLM extraction from crawled websites** (no JSON import). Pipeline must be bulletproof: classified errors, retries, per-step status, retry/refresh from the UI.
- **Hosting: GCP Cloud Run** (min 1 instance, cpu always allocated so background pipeline runs continue). No AWS Lambda. DB: **Supabase Postgres + pgvector**.
- Admin UI visually matches Aftab's reference React app's design system (Tailwind, primary blue scale, white sidebar, cards, slideouts). Style only; no code or branding copied from it.

## Stack and layout

pnpm monorepo (pnpm@10), TypeScript, Node 24.

- `apps/api`: Fastify 5. Vapi webhook (`/vapi/webhook`), admin API (`/api/admin/*`, Bearer `ADMIN_TOKEN`), health `/api/health`, serves the built admin SPA. Bundled by esbuild to `dist/server.mjs`.
  - `src/verticals/letting-agent.ts`: system prompt (incl. Renters' Rights Act 2025 + Tenant Fees Act rules, triage, gas emergency 0800 111 999) and tool handlers.
  - `src/vapi/`: assistant builder + webhook (tool-calls, end-of-call-report).
  - `src/telephony/provision.ts`: Twilio sync → Vapi register → assign, as pipeline steps; buy UK number (needs Bundle/Address SIDs; costs money, requires explicit confirm).
  - `src/notifier.ts`: console or Twilio SMS/voice alerts; every send logged.
- `apps/admin`: React 19 + Vite + Tailwind + TanStack Query. Businesses, per-business tabs (Overview, Checklist, Pipeline, Review, Knowledge, Listings/Viewings/Maintenance, Activity, Test agent), Numbers, Settings (model pickers).
- `packages/db`: postgres.js, `migrations/001_init.sql` (single migration; pgvector hnsw cosine), seed (fictional "Hartwell & Co Lettings", slug `hartwell-demo`, public demo number).
- `packages/ingest`: crawl (sitemap + links, robots), fetch, LLM extract (zod schemas, `generateText` + `Output.object`), checklist mapping, chunk + embed, review/apply, runner with retries; `errors.ts` classifies failures.
- `packages/shared`: types, tool definitions, verticals + checklists, model lists, London time helpers.
- `infra/terraform`: APIs, Artifact Registry `cas`, SA `cas-api`, Secret Manager secrets, Cloud Run v2 `cas-api` (created only once `image` is set), public invoker. Region `europe-west2`. State is local (GCS backend commented out in `versions.tf`).
- `scripts/setup.sh`: end-to-end setup (see below). Logs to `.setup/setup.log` (gitignored, no secret values).
- `docs/`: architecture, pipeline, telephony, deployment.

## Commands

```
pnpm install
docker compose up -d          # local pgvector Postgres
cp .env.example .env          # local only, never commit
pnpm db:migrate && pnpm db:seed && pnpm ingest:seed
pnpm dev:api / pnpm dev:admin
pnpm typecheck && pnpm test && pnpm build
```

Verified in the build sandbox: typecheck (all packages), tests (3), build, webhook smoke tests, admin API, local crawl, production bundle. **Never tested for real**: Vapi, Twilio, LLM/embedding calls, Terraform, Docker/Cloud Build. Expect first-run fixes there.

## Your job now: run the setup

Use `./scripts/setup.sh <step>` (or run the equivalent commands yourself if a step needs fixing):

1. `check`: tools (git, gh, gcloud, terraform, node, pnpm) and auth. If missing: `gh auth login`, `gcloud auth login`, `gcloud auth application-default login`, `brew install …`.
2. `github`: commits local changes, creates **private** repo `clever-ai-solutions` under Aftab's account, pushes `main`.
3. `gcp`: writes `infra/terraform/terraform.tfvars`, `terraform init` + `plan`, applies only after confirmation.
4. `secrets`: Aftab types values into hidden prompts; they go straight to Secret Manager. Required: `DATABASE_URL` (Supabase **pooled**, port 6543), `ADMIN_TOKEN`, `VAPI_WEBHOOK_TOKEN`. Optional: `VAPI_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `ANTHROPIC_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_BUNDLE_SID`, `TWILIO_ADDRESS_SID`.
5. `db`: migrate Supabase using the **direct** connection (port 5432); optional demo seed.
6. `deploy`: Cloud Build image → terraform plan/apply with the image → set `public_base_url` to the service URL → re-apply → health check.

After deploy: in Vapi, the webhook URL is `<service_url>/vapi/webhook` with `Authorization: Bearer <VAPI_WEBHOOK_TOKEN>`. Buy/import Twilio UK numbers, then use Numbers → Sync in the admin UI to register them with Vapi.

Optional improvements worth suggesting (don't just do them): GCS backend for Terraform state; CI deploy from GitHub Actions via Workload Identity Federation.

## Rules

- **Ask before anything billable or irreversible**: `terraform apply`, Cloud Build/deploy, buying phone numbers, deleting GCP resources or data. Show the plan first.
- **Never ask Aftab to paste secrets into chat**, never echo them, never write them to files other than his local `.env`. Never commit `.env`, `terraform.tfvars` or state.
- Don't delete business data on number changes (see decisions).
- Keep the repo private unless told otherwise.
- If a step fails, read `.setup/setup.log`, fix the cause in code/config, commit, and re-run that step.
