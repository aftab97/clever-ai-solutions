# Deployment (GCP + Supabase)

## 1. Database: Supabase

1. Create a project in a **London (eu-west-2)** region.
2. In the SQL editor: `create extension if not exists vector;`
3. Copy the connection string. Use the **direct connection** (port 5432) for migrations; the app works with
   either the direct connection or the pooler (port 6543; prepared statements are switched off automatically).
4. From your machine:

```bash
DATABASE_URL='postgres://…' pnpm db:migrate
DATABASE_URL='postgres://…' pnpm db:seed                                   # optional: the Hartwell & Co demo agency
DATABASE_URL='postgres://…' EMBEDDINGS_PROVIDER=openai OPENAI_API_KEY=… pnpm ingest:seed
```

Supabase's free tier pauses after a week of inactivity, which would break a phone line. Use Pro for anything callers rely on.

## 2. GCP infrastructure (Terraform)

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars   # set project_id
terraform init
terraform apply                                # APIs, Artifact Registry, service account, secrets (empty)
```

Add secret values (never through Terraform):

```bash
for s in DATABASE_URL ADMIN_TOKEN VAPI_WEBHOOK_TOKEN; do
  read -rsp "$s: " v; echo; printf '%s' "$v" | gcloud secrets versions add "$s" --data-file=-
done
# Then any optional ones you use: VAPI_API_KEY, OPENAI_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY,
# ANTHROPIC_API_KEY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, TWILIO_BUNDLE_SID, TWILIO_ADDRESS_SID
```

List the optional secrets you've filled in `optional_secrets` in `terraform.tfvars` (Cloud Run won't start
if it mounts a secret with no value).

## 3. Build and deploy

```bash
REGISTRY=$(terraform -chdir=infra/terraform output -raw registry)
TAG=$(date +%Y%m%d-%H%M)
gcloud builds submit --tag "$REGISTRY/api:$TAG" .
```

Set `image = "<registry>/api:<tag>"` in `terraform.tfvars` and `terraform apply`. Then set
`public_base_url` to the `service_url` output (or your custom domain) and apply again.

The service runs with min 1 instance and CPU always allocated (no cold starts on calls; background
pipeline runs keep going). Open the service URL for the admin console and sign in with `ADMIN_TOKEN`.

## 4. Connect telephony

Follow [telephony.md](telephony.md): Sync from Twilio, then Provision a number for a business.

## Optional: scheduled refresh

To keep listings current, a Cloud Scheduler job can call
`POST /api/admin/businesses/<id>/pipeline/refresh` nightly with `Authorization: Bearer <ADMIN_TOKEN>`.
