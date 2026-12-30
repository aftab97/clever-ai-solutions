# Clever AI Solutions: context for Claude Code

Owner: Aftab (UK, Europe/London). This file is the handoff from the planning/build chat. Read it fully before acting.

## What this is

A B2B **AI phone receptionist**, sold as a product (not custom AI work). First niche: **independent London letting agents**. Built multi-tenant and vertical-agnostic so other business types can be added later.

Sales motion: we create a personalised demo for a prospect agency (crawl their site, extract listings and info), assign them a **dedicated demo phone number**, and they call it. The demo greets honestly: "Hi, you've reached the demo AI receptionist set up for [Agency]…" and can answer about their real listings, book viewings, take maintenance reports, capture landlord leads and take messages.

## Key decisions (don't relitigate without asking Aftab)

- **One dedicated number per tenant** (not one shared multi-tenant number). Pool of Twilio numbers; demos run 14 days from when they get their number (`DEMO_DAYS`); number, calls and portal link share one end date, and the portal link only works while a number is assigned.
- **Number reuse**: when assigning, pick in order: never-used → expired demo → demo quiet for 14+ days (`INACTIVE_DAYS`). Never take a client's number or the public demo number (`claimFreeNumber` in `packages/db/src/businesses.ts`).
- **Spend limits (demo lines only; client numbers never limited)**: per-business `voice_cap_usd` (default $2, null = none) counted from the current demo number's `assigned_at`, so reassignment resets it; per-caller 5 calls/hour and a $10 London-day cap across demo lines (`app_settings.spend_limits`, Settings page; one email to Aftab when hit). Over a limit, `assistant-request` returns an error Vapi speaks ("This demo has reached its limit…"). Demo calls: max 6 min, 30s silence; client 30 min. Calls are recorded at start (`recordCallStart`). `apps/api/src/vapi/limits.ts`, `packages/db/src/limits.ts`.
- **Client portal** (`/portal/<token>`, docs/portal.md): view-only, link-based, GET-only API, masked callers, no audio.
  Demo links end when the demo does (access only, never data); Extend keeps the same link; client-number businesses' links don't expire.
  Recap email after a demo call with a booked viewing. Disclaimer + sales contact in one place: `packages/shared/src/brand.ts`.
  Own domain portal.cleveraisolutions.co.uk through **Firebase Hosting** (not a load balancer; Cloud Run domain mapping
  isn't in europe-west2): `infra/terraform/portal_domain.tf`, gated by CI's `portal_firebase_ready`; links switch with
  `portal_domain_live`. DNS is at Squarespace, added by hand from the `portal_dns_records` output (docs/portal.md).
- **Spend page** (`/spend` in the admin, `apps/admin/src/pages/SpendPage.tsx`): running total of voice cost per call (recharts, lazy-loaded), cap line and demo-start marker; click a dot/row → call slideout with transcript, recording and "What happened". Events come from `call_events` (migration 006: call start, tool calls, texts/emails via `withCallScope`, limit refusals, call end), recorded fire-and-forget from the webhook; calls before 18 Dec 2026 get events derived from bookings/repairs/leads/messages/notifications. API: `GET /api/admin/spend?business=&from=` (`from=demo` = since the demo number's assignment), `GET /api/admin/calls/:id/events`.
- **Do NOT delete agency/business data** when a number is reassigned, expires or is removed. No automatic "purge expired demos" endpoint (explicitly declined for now). Manual purge of caller data exists in the admin UI and requires typing the business name.
- **Voice**: Vapi with transient assistants via `assistant-request` webhook. Telephony: Twilio numbers imported into Vapi (REST, no SDK).
- **LLMs via Vercel AI SDK v7**, selectable per task from dropdowns in the admin UI (stored in `app_settings`, business-level override for the agent model). Defaults chosen for cost: extraction `gpt-6-luna`; embeddings OpenAI `text-embedding-3-small` at 1536 dims. No local embeddings.
- **Ingestion is LLM extraction from crawled websites** (no JSON import). Pipeline must be bulletproof: classified errors, retries, per-step status, retry/refresh from the UI.
- **Hosting: GCP Cloud Run** (min 1 instance, cpu always allocated so background pipeline runs continue). No AWS Lambda. DB: **Supabase Postgres + pgvector**.
- Admin UI visually matches Aftab's reference React app's design system (Tailwind, primary blue scale, white sidebar, cards, slideouts). Style only; no code or branding copied from it.

## Stack and layout

pnpm monorepo (pnpm@10), TypeScript, Node 24.

- `apps/api`: Fastify 5. Vapi webhook (`/vapi/webhook`), admin API (`/api/admin/*`, Bearer `ADMIN_TOKEN`), health `/api/health`, serves the built admin SPA. Bundled by esbuild to `dist/server.mjs`.
  - `src/verticals/letting-agent.ts`: system prompt (incl. Renters' Rights Act 2025 + Tenant Fees Act rules, triage, gas emergency 0800 111 999) and tool handlers.
  - `src/vapi/`: assistant builder + webhook (tool-calls, end-of-call-report).
  - `src/telephony/provision.ts`: Twilio sync → Vapi register → assign, as pipeline steps; buy UK number (needs Bundle/Address SIDs; costs money, requires explicit confirm).
  - `src/notifier.ts`: console or Twilio SMS/voice alerts and emails; every attempt recorded; returns true only when really sent (the agent never promises a text/email that didn't go). Texts only from numbers with SMS capability (020 numbers have none); voice alerts fall back to the business's own number.
  - `src/email.ts` + `email-layout.ts` (the one layout every email uses: site look, sales contact, demo disclaimer) + `email-templates.ts`: keyless Gmail via Workspace domain-wide delegation (docs/email.md); viewing confirmations (demo-marked), post-call recap with the portal link, test email, spend alert.
  - `src/portal/`: client portal API (`routes.ts`), what it may show (`view.ts`), links (`link.ts`, `PORTAL_BASE_URL`), recap email (`recap.ts`).
  - `src/ops/`: `/api/ops/*` read-only diagnostics (Cloud Run logs, Vapi calls, Twilio alerts, DB status). Token-protected (`ops_public=false`); secrets always masked.
- `apps/admin`: React 19 + Vite + Tailwind + TanStack Query. Two bundles: the console (`index.html`) and the client portal (`portal.html`, `src/portal/`: shell, read-only display components, one data hook layer, one tab per file). Businesses, per-business tabs (Overview, Checklist, Pipeline, Review, Knowledge, Listings/Viewings/Maintenance, Activity, Test agent), Numbers, Settings (model pickers).
- `packages/db`: postgres.js, `migrations/*.sql` (applied in order; pgvector hnsw cosine), seed (fictional "Hartwell & Co Lettings", slug `hartwell-demo`, public demo number).
- `packages/ingest`: crawl (sitemap + links, robots), fetch (plain download; headless-browser fallback via the private `cas-browser` Cloud Run service when listings/text are missing: `browser.ts`, `needsBrowser()` in `web.ts`), LLM extract (zod schemas, `generateText` + `Output.object`), checklist mapping, chunk + embed, review/apply, runner with retries; `errors.ts` classifies failures.
- `packages/shared`: types, tool definitions, verticals + checklists, model lists, London time helpers.
- `infra/terraform`: APIs, Artifact Registry `cas`, SA `cas-api`, Secret Manager secrets, Cloud Run v2 `cas-api` (created only once `image` is set), public invoker. Region `europe-west2`. State in GCS (`gs://<project>-cas-tfstate/cas`).
- `packages/jobserve` + `infra/terraform/jobserve.tf`: Aftab's own JobServe job applications, separate from the product
  (Cloud Run job `cas-jobserve`, run and set up through the JobServe GitHub workflow, logs at `/api/ops/jobserve`). Read docs/jobserve.md first.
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

## Deployment: CI/CD on merge to main

Every push/merge to `main` deploys via GitHub Actions (`.github/workflows/ci.yml`): check → Terraform (base) →
build + push image → DB migrations → Terraform (new image) → health check. PRs get check + Terraform plan. No approval gate (Aftab's choice).
GCP access is keyless (Workload Identity Federation, SA `cas-deploy`), Terraform state in `gs://<project>-cas-tfstate/cas`.
GCP project: `aftab-bill-processing-dev`, region `europe-west2`. Full details: `docs/deployment.md`.

One-time setup (Aftab runs it in his Terminal): `./scripts/setup.sh all` = check → github (adds the gh `workflow`
scope; must be signed in as the repo owner) → bootstrap (bucket, WIF, deploy SA, migrates the existing local
state to GCS, sets repo variables) → secrets (hidden prompts) → push. After the first deploy: `./scripts/setup.sh seed`.

Secrets: required `DATABASE_URL` (Supabase transaction pooler, 6543), `DATABASE_URL_DIRECT` (Supabase session
pooler, 5432, used by CI migrations), `ADMIN_TOKEN`, `VAPI_WEBHOOK_TOKEN`. Optional: `VAPI_API_KEY`, `OPENAI_API_KEY`,
`GOOGLE_GENERATIVE_AI_API_KEY`, `ANTHROPIC_API_KEY`, `TWILIO_*`. Optional ones are mounted only if they have a value
at deploy time → redeploy (Actions → Run workflow) after adding one.

After deploy: Vapi server URL `<service_url>/vapi/webhook` with `Authorization: Bearer <VAPI_WEBHOOK_TOKEN>`.
Buy/import Twilio UK numbers, then Numbers → Sync in the admin UI.

## Debugging (run these yourself; Aftab's gcloud/gh are signed in)

Admin (`/api/admin/*`) and ops (`/api/ops/*`) need a Bearer token (locked 18 Dec 2026). Aftab uses ADMIN_TOKEN (admin UI sign-in).
Claude uses its own agent token, kept only at `/home/claude/.cas-agent-token` in the Claude workspace (never print it or commit it);
the server only knows its SHA-256 (Terraform `agent_token_sha256`; blank it to revoke, change it to rotate). Use:
`curl -s -H "authorization: Bearer $(cat /home/claude/.cas-agent-token)" <service_url>/api/ops/all?minutes=30`

Quickest: `curl -s <service_url>/api/ops/all?minutes=30` (logs + Vapi + Twilio + DB in one go; see docs/deployment.md).
App log events to filter on: `call_start`, `tool`, `call_end`, `call_summary`, `http`, `http_error`.

```
gh run list --limit 5                    # recent CI/CD runs
gh run view <id> --log-failed            # why a deploy failed
gcloud run services logs read cas-api --region europe-west2 --limit 200
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="cas-api" AND severity>=ERROR' --limit 50 --freshness 1d
gcloud run services describe cas-api --region europe-west2   # current image, env, secrets mounted
curl -s "$(cd infra/terraform && terraform output -raw service_url)/api/health"
```

Logs can contain caller phone numbers and call content: summarise what matters, don't paste whole logs into files that get committed.

## Backlog (agreed, not built yet)

- **Sales vs lettings listings.** Agencies that also sell (e.g. Granite) have sales pages; extraction must tag each listing
  as to-let or for-sale, keep sales out of rental search/viewings, and let the demo checklist accept either
  ("listings to let or for sale" is the one item a demo needs).
- Voice agent model: move off `gpt-4.1-mini` before OpenAI shuts it down on 14 Jan 2027 (test call first; check Vapi supports the replacement).
- Page topic tagging (mapper) labels most pages "landlord_services": improve.
- Text sender for SMS (UK mobile number or alphanumeric sender name); 020 numbers can't text.

## Rules

- Infrastructure changes (domains, load balancers, certificates, DNS, secrets plumbing) go through Terraform in `infra/terraform`, never console clicks or ad-hoc gcloud.
- Changes ship by merging to `main` (auto-deploys). Ask before anything else billable or irreversible: buying phone numbers, deleting GCP resources or data, manual `terraform apply`/`destroy`.
- **Never ask Aftab to paste secrets into chat**, never echo them, never write them to files other than his local `.env`. Never commit `.env`, `terraform.tfvars` or state.
- Don't delete business data on number changes (see decisions).
- Keep the repo private unless told otherwise.
- If a setup step fails, read `.setup/setup.log`; if a deploy fails, read the Actions run (`gh run view --log-failed`). Fix the cause, commit, push.
