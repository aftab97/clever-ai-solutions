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

## After the first deploy

- Admin console: the service URL (sign in with `ADMIN_TOKEN`).
- Vapi: server URL `<service_url>/vapi/webhook`, header `Authorization: Bearer <VAPI_WEBHOOK_TOKEN>`.
- Twilio: buy UK numbers (regulatory bundle + address needed), then Numbers → Sync in the admin console.

Cost note: Cloud Run keeps 1 instance warm with CPU always allocated (`min_instances = 1`), so the service
costs money even when idle. Set `min_instances = 0` in `variables.tf` while not demoing if you prefer.
