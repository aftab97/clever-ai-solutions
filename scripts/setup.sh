#!/usr/bin/env bash
# Clever AI Solutions: one-time setup, run from your own Terminal (uses YOUR signed-in gh and gcloud).
# After this, every merge to main deploys automatically through GitHub Actions (.github/workflows/ci.yml).
#
#   ./scripts/setup.sh check       tools, accounts, project
#   ./scripts/setup.sh github      make sure gh can push workflows (adds the 'workflow' scope) and the repo exists
#   ./scripts/setup.sh bootstrap   state bucket, keyless GitHub → GCP access (Workload Identity Federation),
#                                  deploy service account, moves Terraform state to the bucket, sets repo variables
#   ./scripts/setup.sh secrets     add secret values to Secret Manager (hidden prompts; blank = skip/keep)
#   ./scripts/setup.sh push        push main → triggers the first deploy
#   ./scripts/setup.sh seed        (after the first deploy) add the fictional Hartwell & Co demo agency
#   ./scripts/setup.sh all         check, github, bootstrap, secrets, push
#
# Safe to re-run: every step checks what already exists. A log (no secret values) goes to .setup/setup.log.

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TF="$ROOT/infra/terraform"
mkdir -p "$ROOT/.setup"
exec > >(tee -a "$ROOT/.setup/setup.log") 2>&1

REGION="${REGION:-europe-west2}"
POOL="github"
DEPLOY_SA_NAME="cas-deploy"
REQUIRED_SECRETS=(DATABASE_URL DATABASE_URL_DIRECT ADMIN_TOKEN VAPI_WEBHOOK_TOKEN)
OPTIONAL_SECRETS=(VAPI_API_KEY OPENAI_API_KEY GOOGLE_GENERATIVE_AI_API_KEY ANTHROPIC_API_KEY TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_FROM_NUMBER TWILIO_BUNDLE_SID TWILIO_ADDRESS_SID EMAIL_SENDER_USER)

bold() { printf '\n\033[1m== %s\033[0m  (%s)\n' "$1" "$(date '+%H:%M:%S')"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; }
die() { fail "$1"; exit 1; }
confirm() { local a; read -r -p "  $1 [y/N] " a </dev/tty; [[ "$a" =~ ^[Yy]$ ]]; }
have() { command -v "$1" >/dev/null 2>&1; }

repo_slug() { git -C "$ROOT" remote get-url origin 2>/dev/null | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##'; }

project_id() {
  local p
  p="$(gcloud config get-value project 2>/dev/null)"
  if [[ -z "$p" || "$p" == "(unset)" ]]; then
    read -r -p "  GCP project id: " p </dev/tty
    gcloud config set project "$p" >/dev/null
  fi
  echo "$p"
}

secret_has_value() { [[ -n "$(gcloud secrets versions list "$1" --project "$2" --filter='state=ENABLED' --limit=1 --format='value(name)' 2>/dev/null)" ]]; }

# ------------------------------------------------------------------ check
cmd_check() {
  bold "Tools"
  local missing=0
  for t in git gh gcloud terraform node pnpm; do
    if have "$t"; then ok "$t: $("$t" --version 2>/dev/null | head -1)"; else fail "$t not installed"; missing=1; fi
  done
  [[ $missing -eq 1 ]] && warn "Install with Homebrew: brew install gh google-cloud-sdk hashicorp/tap/terraform pnpm"

  bold "Accounts"
  have gh && gh auth status 2>&1 | sed 's/^/  /' | head -6
  if have gcloud; then
    ok "gcloud account: $(gcloud config get-value account 2>/dev/null)"
    ok "gcloud project: $(gcloud config get-value project 2>/dev/null)"
    gcloud auth application-default print-access-token >/dev/null 2>&1 && ok "Application Default Credentials set" \
      || warn "No Application Default Credentials: run gcloud auth application-default login"
  fi
  bold "Repo"
  ok "origin: $(repo_slug)"
  git -C "$ROOT" log --oneline -1 | sed 's/^/  /'
}

# ------------------------------------------------------------------ github
cmd_github() {
  bold "GitHub"
  have gh || die "gh not installed"
  local slug owner login
  slug="$(repo_slug)"; [[ -n "$slug" ]] || die "no origin remote"
  owner="${slug%%/*}"
  login="$(gh api user --jq .login 2>/dev/null)"
  [[ -n "$login" ]] || die "gh isn't signed in: run gh auth login"
  if [[ "$login" != "$owner" ]]; then
    warn "gh is signed in as '$login' but the repo belongs to '$owner'."
    warn "Run: gh auth login (choose GitHub.com, sign in as $owner), then re-run this step."
    return 1
  fi
  ok "gh signed in as $login"

  if gh auth status 2>&1 | grep -q "'workflow'"; then
    ok "token has the 'workflow' scope"
  else
    warn "Token is missing the 'workflow' scope (needed to push .github/workflows)."
    echo "  Next: gh opens a device code. In the browser, CHECK THE AVATAR TOP-RIGHT IS $owner before approving."
    gh auth refresh -h github.com -s workflow </dev/tty
    gh auth status 2>&1 | grep -q "'workflow'" && ok "workflow scope added" || die "still no workflow scope; re-run this step"
  fi

  if gh repo view "$slug" >/dev/null 2>&1; then ok "repo $slug exists"
  else gh repo create "$slug" --private && ok "created private repo $slug"; fi
}

# ------------------------------------------------------------------ bootstrap
cmd_bootstrap() {
  bold "Bootstrap: GitHub → GCP (keyless) and Terraform state"
  have gcloud && have terraform && have gh || die "need gcloud, terraform and gh"
  local project number slug bucket sa provider
  project="$(project_id)"
  number="$(gcloud projects describe "$project" --format='value(projectNumber)')" || die "can't read project $project"
  slug="$(repo_slug)"
  bucket="$project-cas-tfstate"
  sa="$DEPLOY_SA_NAME@$project.iam.gserviceaccount.com"
  provider="projects/$number/locations/global/workloadIdentityPools/$POOL/providers/$POOL"
  ok "project $project ($number), region $REGION, repo $slug"

  echo "  enabling APIs (can take a minute)"
  gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
    cloudresourcemanager.googleapis.com serviceusage.googleapis.com storage.googleapis.com \
    run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com --project "$project" \
    && ok "APIs enabled" || die "couldn't enable APIs (is billing on for this project?)"

  # State bucket
  if gcloud storage buckets describe "gs://$bucket" >/dev/null 2>&1; then ok "state bucket gs://$bucket exists"
  else
    gcloud storage buckets create "gs://$bucket" --project "$project" --location "$REGION" \
      --uniform-bucket-level-access --public-access-prevention >/dev/null && ok "created gs://$bucket" || die "bucket create failed"
  fi
  gcloud storage buckets update "gs://$bucket" --versioning >/dev/null && ok "bucket versioning on (state history kept)"

  # Deploy service account (used only by GitHub Actions)
  if gcloud iam service-accounts describe "$sa" --project "$project" >/dev/null 2>&1; then ok "deploy SA $sa exists"
  else
    gcloud iam service-accounts create "$DEPLOY_SA_NAME" --project "$project" --display-name "GitHub Actions deploy" >/dev/null \
      && ok "created $sa" || die "SA create failed"
  fi
  for role in roles/run.admin roles/artifactregistry.admin roles/secretmanager.admin roles/iam.serviceAccountAdmin \
              roles/iam.serviceAccountUser roles/serviceusage.serviceUsageAdmin roles/browser roles/firebase.admin; do
    gcloud projects add-iam-policy-binding "$project" --member "serviceAccount:$sa" --role "$role" --condition=None >/dev/null \
      || die "couldn't grant $role"
  done
  ok "deploy SA roles granted"
  # The running service reads its own logs for /api/ops/logs
  gcloud projects add-iam-policy-binding "$project" --member "serviceAccount:cas-api@$project.iam.gserviceaccount.com" \
    --role roles/logging.viewer --condition=None >/dev/null 2>&1 && ok "cas-api can read logs (for /api/ops)" \
    || warn "couldn't grant cas-api roles/logging.viewer yet (it's created by the first Terraform apply; re-run bootstrap after)"
  gcloud storage buckets add-iam-policy-binding "gs://$bucket" --member "serviceAccount:$sa" --role roles/storage.objectAdmin >/dev/null \
    && ok "deploy SA can read/write state"

  # Workload Identity Federation: only this repo can use the deploy SA
  if gcloud iam workload-identity-pools describe "$POOL" --project "$project" --location global >/dev/null 2>&1; then ok "identity pool exists"
  else
    gcloud iam workload-identity-pools create "$POOL" --project "$project" --location global --display-name "GitHub Actions" >/dev/null \
      && ok "created identity pool" || die "pool create failed"
  fi
  if gcloud iam workload-identity-pools providers describe "$POOL" --project "$project" --location global --workload-identity-pool "$POOL" >/dev/null 2>&1; then
    ok "OIDC provider exists"
  else
    gcloud iam workload-identity-pools providers create-oidc "$POOL" --project "$project" --location global \
      --workload-identity-pool "$POOL" --display-name "GitHub" \
      --issuer-uri "https://token.actions.githubusercontent.com" \
      --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
      --attribute-condition "assertion.repository=='$slug'" >/dev/null && ok "created OIDC provider (limited to $slug)" || die "provider create failed"
  fi
  gcloud iam service-accounts add-iam-policy-binding "$sa" --project "$project" --role roles/iam.workloadIdentityUser \
    --member "principalSet://iam.googleapis.com/projects/$number/locations/global/workloadIdentityPools/$POOL/attribute.repository/$slug" >/dev/null \
    && ok "GitHub repo $slug can act as the deploy SA"

  # Terraform state → bucket (moves your existing local state, if any)
  echo "  moving Terraform state to gs://$bucket"
  ( cd "$TF" && terraform init -input=false -migrate-state -force-copy \
      -backend-config="bucket=$bucket" -backend-config="prefix=cas" >/dev/null ) && ok "Terraform state now in gs://$bucket/cas" || die "terraform init failed"
  if [[ -f "$TF/terraform.tfstate" ]]; then
    mv "$TF/terraform.tfstate" "$TF/terraform.tfstate.local-backup" && ok "old local state kept as terraform.tfstate.local-backup"
  fi

  # Repo variables (not secrets: nothing here grants access by itself)
  gh variable set GCP_PROJECT_ID --repo "$slug" --body "$project" >/dev/null
  gh variable set GCP_REGION --repo "$slug" --body "$REGION" >/dev/null
  gh variable set GCP_WIF_PROVIDER --repo "$slug" --body "$provider" >/dev/null
  gh variable set GCP_DEPLOY_SA --repo "$slug" --body "$sa" >/dev/null
  gh variable set TF_STATE_BUCKET --repo "$slug" --body "$bucket" >/dev/null
  ok "repo variables set on $slug"
}

# ------------------------------------------------------------------ secrets
cmd_secrets() {
  bold "Secret Manager"
  local project; project="$(project_id)"
  echo "  Values are typed here (hidden) and go straight to Secret Manager. They're not logged or saved in files."
  echo "  Blank = skip (or keep the existing value). For ADMIN_TOKEN / VAPI_WEBHOOK_TOKEN type g to generate one."
  echo "  DATABASE_URL        = Supabase 'Transaction pooler' string (port 6543), used by the app."
  echo "  DATABASE_URL_DIRECT = Supabase 'Session pooler' string (port 5432), used by CI for migrations."
  for s in "${REQUIRED_SECRETS[@]}" "${OPTIONAL_SECRETS[@]}"; do
    if ! gcloud secrets describe "$s" --project "$project" >/dev/null 2>&1; then
      gcloud secrets create "$s" --project "$project" --replication-policy user-managed --locations "$REGION" >/dev/null \
        && ok "created secret $s"
    fi
    local note="" v
    secret_has_value "$s" "$project" && note=" (has a value)"
    read -r -s -p "  $s$note: " v </dev/tty; echo
    if [[ "$v" == "g" && ( "$s" == "ADMIN_TOKEN" || "$s" == "VAPI_WEBHOOK_TOKEN" ) ]]; then
      v="$(openssl rand -hex 32)"
      echo "    generated. Read it any time with: gcloud secrets versions access latest --secret $s" >/dev/tty
    fi
    if [[ -n "$v" ]]; then
      printf '%s' "$v" | gcloud secrets versions add "$s" --project "$project" --data-file=- >/dev/null 2>&1 \
        && ok "$s saved" || fail "$s: couldn't save"
    fi
  done
  for s in "${REQUIRED_SECRETS[@]}"; do
    secret_has_value "$s" "$project" || warn "$s still has no value (the deploy will stop until it has one)"
  done
}

# ------------------------------------------------------------------ push
cmd_push() {
  bold "Push → first deploy"
  cd "$ROOT"
  grep -q '^  deploy:' .github/workflows/ci.yml 2>/dev/null \
    || die ".github/workflows/ci.yml is still the old one (no deploy job). Save the new ci.yml over it first."
  git add -A
  if ! git diff --cached --quiet; then git commit -qm "CI/CD: deploy to Cloud Run on merge to main" && ok "committed local changes"; fi
  git push -u origin main && ok "pushed main"
  have gh && { sleep 5; gh run list --limit 1 2>/dev/null | sed 's/^/  /'; echo "  Watch it: gh run watch"; }
}

# ------------------------------------------------------------------ seed
cmd_seed() {
  bold "Seed the demo agency (Hartwell & Co, fictional)"
  local project url key; project="$(project_id)"
  url="$(gcloud secrets versions access latest --secret DATABASE_URL_DIRECT --project "$project" 2>/dev/null)" || die "DATABASE_URL_DIRECT has no value"
  cd "$ROOT" && pnpm install --frozen-lockfile >/dev/null && ok "dependencies installed"
  DATABASE_URL="$url" NODE_ENV=production pnpm db:seed && ok "demo agency seeded"
  if key="$(gcloud secrets versions access latest --secret OPENAI_API_KEY --project "$project" 2>/dev/null)" && [[ -n "$key" ]]; then
    DATABASE_URL="$url" OPENAI_API_KEY="$key" EMBEDDINGS_PROVIDER=openai NODE_ENV=production pnpm ingest:seed && ok "demo knowledge base embedded"
  else
    warn "No OPENAI_API_KEY in Secret Manager: knowledge base not embedded (add it, then re-run seed)"
  fi
}

case "${1:-help}" in
  check) cmd_check ;;
  github) cmd_github ;;
  bootstrap) cmd_bootstrap ;;
  secrets) cmd_secrets ;;
  push) cmd_push ;;
  seed) cmd_seed ;;
  all) cmd_check && cmd_github && cmd_bootstrap && cmd_secrets && cmd_push ;;
  *) sed -n '2,15p' "$0" ;;
esac
