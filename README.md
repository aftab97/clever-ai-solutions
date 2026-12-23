# Clever AI Solutions

AI phone receptionist for businesses, starting with **UK letting agents**. One multi-tenant
backend answers calls for many businesses: the number that was called decides which business's
profile, listings, knowledge base and tools the voice agent uses.

- **Voice:** Vapi (speech-to-text, LLM, voice) over Twilio UK numbers
- **Backend:** TypeScript, Node 22, Fastify, on Google Cloud Run (`europe-west2`)
- **Data:** Postgres + pgvector (Supabase in production)
- **AI:** Vercel AI SDK, so OpenAI, Gemini or Anthropic can be swapped from the admin UI
- **Admin console:** React + Vite + Tailwind, served by the same Cloud Run service

```
apps/
  api/            Fastify: Vapi webhook, agent tools, admin API, telephony provisioning
  admin/          React admin console (businesses, numbers, pipeline, review, knowledge, calls)
packages/
  shared/         Types, vertical registry + data checklists, tool definitions, model catalogue
  db/             SQL migrations, data access, seed for the fictional demo agency
  ingest/         Pipeline: crawl → LLM extract → map → review → chunk/embed; retries, error codes
infra/terraform/  Cloud Run, Artifact Registry, Secret Manager, service account
docs/             Architecture, pipeline, telephony and deployment guides
```

## How a call works

1. A caller rings a business's number (a Twilio UK number, imported into Vapi with no fixed assistant).
2. Vapi sends `assistant-request` to `/vapi/webhook`. We look up the business by the number called
   (unknown or expired numbers fall back to the public demo agency) and return a **transient assistant**:
   the vertical's prompt filled with that business's details, plus only that vertical's tools.
3. During the call Vapi sends `tool-calls`. Tools read and write only that business's data
   (listings search, viewing slots and bookings, knowledge-base search, repair tickets, leads, messages).
   Emergencies are escalated by code (text + automated call to the on-call mobile), not left to the model.
4. At the end Vapi sends `end-of-call-report`; the call, transcript and cost appear in the admin console.

## Run it locally

Prerequisites: Node 22, pnpm 10, Docker (for Postgres with pgvector).

```bash
pnpm install
cp .env.example .env              # defaults work locally: fake embeddings, texts logged not sent
docker compose up -d db
pnpm setup:local                  # migrate, seed the demo agency, embed its knowledge base
pnpm dev:api                      # http://localhost:8080
pnpm dev:admin                    # http://localhost:5173 (sign in with ADMIN_TOKEN from .env)
pnpm test                         # extraction, chunking, mapping and review-queue tests
```

To take real calls locally, expose port 8080 with a tunnel (e.g. ngrok), set `PUBLIC_BASE_URL`,
and point a Vapi phone number's server URL at `https://YOUR-TUNNEL/vapi/webhook` (see
[docs/telephony.md](docs/telephony.md)).

## Using the admin console

- **Businesses → New business:** pick the vertical, add the website, and tick *Assign a number* and
  *Crawl the website*. Both start as pipeline runs you can watch.
- **Pipeline:** every crawl, refresh, embed and provision run, step by step, with error codes,
  plain-English reasons, and *Retry* / *Retry all failed*. Refresh re-crawls and updates pages in place.
- **Review extracted:** profile details and listings the LLM found. Edit, apply or reject.
- **Data checklist:** what the business still needs before going live (core items + vertical presets
  + your custom items).
- **Knowledge base:** drafts from the crawl or pasted by hand; approving chunks and embeds them.
  *Test retrieval* shows what the agent would find for a question.
- **Test agent:** run any agent tool against the business's live data, without a phone.
- **Phone numbers:** which business each number serves, last called, call count, and which are free
  to reuse (unused, demo expired, or demo quiet for 14+ days). Sync from Twilio and buy numbers here.
- **Settings → Models:** choose the extraction model and the default voice-agent model; businesses
  can override the voice model.

## Deploy

See [docs/deployment.md](docs/deployment.md): Supabase, Terraform, secrets, image build, first deploy.

## Docs

- [docs/architecture.md](docs/architecture.md): multi-tenancy, data model, verticals, adding a vertical
- [docs/pipeline.md](docs/pipeline.md): crawl/extract/map/embed, error handling, retries, refresh, costs
- [docs/telephony.md](docs/telephony.md): Twilio, Vapi, number pool and reuse rules
- [docs/deployment.md](docs/deployment.md): GCP + Supabase setup
