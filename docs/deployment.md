# Deployment

Every push (merge) to `main` deploys automatically via GitHub Actions (`.github/workflows/ci.yml`):

1. **check**: typecheck, migrate + seed a throwaway pgvector DB, tests, build.
2. **deploy** (after check passes):
   - Terraform apply with the current image (keeps base infra in sync: APIs, registry, secrets, IAM).
   - Docker build, push to Artifact Registry `europe-west2-docker.pkg.dev/<project>/cas/api:<sha>`.
   - DB migrations against Supabase using the `DATABASE_URL_DIRECT` secret.
   - Terraform apply with the new image → Cloud Run `cas-api`.
   - Health check on `/api/health`; URLs in the job summary.

Pull requests run **check** and a **Terraform plan** (job summary). Nothing deploys from a PR.
Manual redeploy: Actions → CI/CD → Run workflow (e.g. after adding a new secret value).

## Access

Keyless: GitHub's OIDC token is exchanged for the `cas-deploy` service account through Workload Identity
Federation, limited to this repository. No JSON keys anywhere. Repo variables (not secrets):
`GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `TF_STATE_BUCKET`.

Terraform state: `gs://<project>-cas-tfstate/cas` (versioned). Local runs:
`terraform init -backend-config="bucket=<project>-cas-tfstate" -backend-config="prefix=cas"`.

## One-time setup

From your own Terminal: `./scripts/setup.sh all` (check → github → bootstrap → secrets → push).
Then, after the first deploy: `./scripts/setup.sh seed` for the fictional demo agency.

## Secrets (Secret Manager, values never in Git or Terraform state)

| Secret | Needed for | Where it comes from |
|---|---|---|
| `DATABASE_URL` | app | Supabase → Connect → Transaction pooler (port 6543) |
| `DATABASE_URL_DIRECT` | CI migrations, seed | Supabase → Connect → Session pooler (port 5432; IPv4, works from GitHub runners) |
| `ADMIN_TOKEN` | admin console sign-in | generate (`g` in the script) |
| `VAPI_WEBHOOK_TOKEN` | Vapi → our webhook | generate; paste the same value into Vapi's server auth header |
| `OPENAI_API_KEY` | extraction + embeddings | platform.openai.com |
| `VAPI_API_KEY` | registering numbers with Vapi | dashboard.vapi.ai |
| `TWILIO_*` | numbers, SMS/voice alerts | console.twilio.com |
| `GOOGLE_GENERATIVE_AI_API_KEY`, `ANTHROPIC_API_KEY` | only if you pick those models | |

Optional secrets are mounted only if they have a value at deploy time, so after adding one, redeploy
(Run workflow). The first four must have values or the deploy stops with a clear error.

## cas-browser (headless browser for the crawler)

A second Cloud Run service from the same image (`RENDERER_MODE=true`): headless Chromium that the crawler calls
when a plain download misses a page's content (listings loaded by JavaScript). Private: only the `cas-api` service
account can invoke it (ID token), it has its own permission-less service account, scales to zero, and uses
request-based billing (2 vCPU, 2 GiB while rendering, nothing when idle). `cas-api` finds it via `RENDERER_URL`.
Per agency, Overview → Website crawl: Auto (default), Always use the browser, Never.

## Diagnostics: /api/ops

Read-only diagnostics across the whole call path, newest first, times in UTC:

| Endpoint | What |
|---|---|
| `/api/ops/all?minutes=30` | everything below in one response |
| `/api/ops/status` | revision, configured providers, DB health and counts |
| `/api/ops/logs?minutes=60&severity=INFO&limit=200&q=&callId=` | Cloud Run logs: app events (`call_start`, `tool`, `call_end`, `call_summary`, `http`), request logs, errors |
| `/api/ops/vapi/calls?limit=20` | Vapi's record of recent calls (status, endedReason, customer, transcript, summary) |
| `/api/ops/twilio?minutes=60&limit=50` | Twilio error alerts and recent calls |

Access is set in Terraform: `ops_public` (default `false`, locked since 18 Dec 2026: needs `Authorization: Bearer
<ADMIN_TOKEN>` or Claude's agent token) and `ops_redact` (default `false`: raw data for whoever has a token).
Secrets are masked either way. Keep `ops_public = false`: the output includes caller numbers and transcripts.

The service account needs `roles/logging.viewer` for the logs endpoint (granted by `./scripts/setup.sh bootstrap`):
`gcloud projects add-iam-policy-binding PROJECT --member serviceAccount:cas-api@PROJECT.iam.gserviceaccount.com --role roles/logging.viewer --condition=None`

`ADMIN_TOKEN` and `VAPI_WEBHOOK_TOKEN` must be 32+ characters: the service refuses to start otherwise.

## After the first deploy

- Admin console: the service URL (sign in with `ADMIN_TOKEN`).
- Vapi: server URL `<service_url>/vapi/webhook`, header `Authorization: Bearer <VAPI_WEBHOOK_TOKEN>`.
- Twilio: buy UK numbers (regulatory bundle + address needed), then Numbers → Sync in the admin console.

Cost note: Cloud Run keeps 1 instance warm with CPU always allocated (`min_instances = 1`), so the service
costs money even when idle. Set `min_instances = 0` in `variables.tf` while not demoing if you prefer.
