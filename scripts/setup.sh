#!/usr/bin/env bash
# Clever AI Solutions: one-stop setup from your own machine (uses YOUR signed-in gh, gcloud and terraform).
#
#   ./scripts/setup.sh check      tools, accounts and project
#   ./scripts/setup.sh github     commit any local changes, create the private GitHub repo, push
#   ./scripts/setup.sh gcp        terraform init + plan + (after you confirm) apply the base infra
#   ./scripts/setup.sh secrets    add secret values to Secret Manager (hidden prompts; blank = skip)
#   ./scripts/setup.sh db         migrate (+ optionally seed) your Supabase database
#   ./scripts/setup.sh deploy     build the image with Cloud Build, then plan + (after you confirm) deploy
#   ./scripts/setup.sh all        the above, in order
#
# A log (no secret values) is written to .setup/setup.log.

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TF="$ROOT/infra/terraform"
LOG_DIR="$ROOT/.setup"
LOG="$LOG_DIR/setup.log"
mkdir -p "$LOG_DIR"
exec > >(tee -a "$LOG") 2>&1

REPO_NAME="${REPO_NAME:-clever-ai-solutions}"
REGION="${REGION:-europe-west2}"
REQUIRED_SECRETS=(DATABASE_URL ADMIN_TOKEN VAPI_WEBHOOK_TOKEN)
OPTIONAL_SECRETS=(VAPI_API_KEY OPENAI_API_KEY GOOGLE_GENERATIVE_AI_API_KEY ANTHROPIC_API_KEY TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_FROM_NUMBER TWILIO_BUNDLE_SID TWILIO_ADDRESS_SID)

bold() { printf '\n\033[1m== %s\033[0m  (%s)\n' "$1" "$(date '+%H:%M:%S')"; }
ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; }
confirm() { local a; read -r -p "  $1 [y/N] " a </dev/tty; [[ "$a" =~ ^[Yy]$ ]]; }
have() { command -v "$1" >/dev/null 2>&1; }

project_id() {
  local p
  p="$(gcloud config get-value project 2>/dev/null)"
  if [[ -z "$p" || "$p" == "(unset)" ]]; then
    read -r -p "  GCP project id to use: " p </dev/tty
    gcloud config set project "$p" >/dev/null
  fi
  echo "$p"
}

# ------------------------------------------------------------------ check
cmd_check() {
  bold "Tools"
  local missing=0
  for t in git gh gcloud terraform node pnpm; do
    if have "$t"; then ok "$t $("$t" --version 2>/dev/null | head -1)"; else fail "$t not installed"; missing=1; fi
  done
  [[ $missing -eq 1 ]] && warn "Install missing tools with Homebrew, e.g.: brew install gh google-cloud-sdk hashicorp/tap/terraform pnpm"

  bold "Accounts"
  if have gh; then gh auth status 2>&1 | sed 's/^/  /' | head -4; fi
  if have gcloud; then
    ok "gcloud account: $(gcloud config get-value account 2>/dev/null)"
    ok "gcloud project: $(gcloud config get-value project 2>/dev/null)"
    if gcloud auth application-default print-access-token >/dev/null 2>&1; then ok "Application Default Credentials set (Terraform can authenticate)"
    else warn "No Application Default Credentials. Run: gcloud auth application-default login"; fi
  fi

  bold "Repo"
  ( cd "$ROOT" && git log --oneline -1 | sed 's/^/  /' && git remote -v | sed 's/^/  /' )
}

# ------------------------------------------------------------------ github
cmd_github() {
  bold "GitHub"
  have gh || { fail "gh not installed"; return 1; }
  cd "$ROOT"
  grep -q '^.setup/' .gitignore || printf '\n# local setup logs\n.setup/\n' >> .gitignore
  git add -A
  if ! git diff --cached --quiet; then git commit -qm "Add setup script" && ok "committed local changes"; fi
  if git remote get-url origin >/dev/null 2>&1; then
    ok "remote origin exists: $(git remote get-url origin)"
    git push -u origin main && ok "pushed"
  else
    local owner
    owner="$(gh api user --jq .login)"
    if gh repo view "$owner/$REPO_NAME" >/dev/null 2>&1; then
      warn "$owner/$REPO_NAME already exists; adding it as origin"
      git remote add origin "https://github.com/$owner/$REPO_NAME.git"
      git push -u origin main && ok "pushed"
    else
      gh repo create "$owner/$REPO_NAME" --private --source . --remote origin --push \
        --description "Multi-tenant AI phone receptionist (Vapi, Fastify, Cloud Run, pgvector)" && ok "created private repo $owner/$REPO_NAME and pushed"
    fi
  fi
}

# ------------------------------------------------------------------ terraform helpers
write_tfvars() {
  local project="$1" image="${2:-}" url="${3:-}"
  local optional=()
  for s in "${OPTIONAL_SECRETS[@]}"; do
    if [[ -n "$(gcloud secrets versions list "$s" --limit=1 --format='value(name)' 2>/dev/null)" ]]; then optional+=("\"$s\""); fi
  done
  {
    echo "project_id = \"$project\""
    echo "region     = \"$REGION\""
    [[ -n "$image" ]] && echo "image      = \"$image\""
    [[ -n "$url" ]] && echo "public_base_url = \"$url\""
    echo "optional_secrets = [$(IFS=,; echo "${optional[*]}")]"
  } > "$TF/terraform.tfvars"
  ok "wrote infra/terraform/terraform.tfvars"
  sed 's/^/    /' "$TF/terraform.tfvars"
}

current_image() { grep -E '^image' "$TF/terraform.tfvars" 2>/dev/null | sed -E 's/.*"(.*)".*/\1/'; }
current_url() { grep -E '^public_base_url' "$TF/terraform.tfvars" 2>/dev/null | sed -E 's/.*"(.*)".*/\1/'; }

tf_plan_apply() {
  ( cd "$TF" && terraform init -input=false -upgrade >/dev/null && ok "terraform init" ) || { fail "terraform init failed"; return 1; }
  ( cd "$TF" && terraform plan -input=false -out=tfplan ) || { fail "terraform plan failed"; return 1; }
  if confirm "Apply this plan? It creates or changes billable GCP resources."; then
    ( cd "$TF" && terraform apply -input=false tfplan ) && ok "applied" || { fail "terraform apply failed"; return 1; }
  else
    warn "skipped apply"
  fi
}

# ------------------------------------------------------------------ gcp
cmd_gcp() {
  bold "GCP base infrastructure"
  have terraform && have gcloud || { fail "need terraform and gcloud"; return 1; }
  gcloud auth application-default print-access-token >/dev/null 2>&1 || { fail "run: gcloud auth application-default login"; return 1; }
  local project; project="$(project_id)"
  ok "project: $project, region: $REGION"
  write_tfvars "$project" "$(current_image)" "$(current_url)"
  tf_plan_apply
}

# ------------------------------------------------------------------ secrets
cmd_secrets() {
  bold "Secret Manager"
  local project; project="$(project_id)"
  echo "  Values are typed here (hidden) and sent straight to Secret Manager; they're not logged or saved in files."
  echo "  Leave blank to skip. ADMIN_TOKEN and VAPI_WEBHOOK_TOKEN: press g to generate a random one."
  for s in "${REQUIRED_SECRETS[@]}" "${OPTIONAL_SECRETS[@]}"; do
    local has=""
    [[ -n "$(gcloud secrets versions list "$s" --project "$project" --limit=1 --format='value(name)' 2>/dev/null)" ]] && has=" (has a value; blank keeps it)"
    local v
    read -r -s -p "  $s$has: " v </dev/tty; echo
    if [[ "$v" == "g" && ( "$s" == "ADMIN_TOKEN" || "$s" == "VAPI_WEBHOOK_TOKEN" ) ]]; then
      v="$(openssl rand -hex 32)"
      echo "    generated. Copy it now if you need it (shown once): $( [[ "$s" == "ADMIN_TOKEN" ]] && echo "$v" || echo "(stored; read later with: gcloud secrets versions access latest --secret $s)")" > /dev/tty
    fi
    if [[ -n "$v" ]]; then
      printf '%s' "$v" | gcloud secrets versions add "$s" --project "$project" --data-file=- >/dev/null 2>&1 && ok "$s saved" || fail "$s: couldn't save (has 'gcp' run created the secret?)"
    fi
  done
  for s in "${REQUIRED_SECRETS[@]}"; do
    [[ -z "$(gcloud secrets versions list "$s" --project "$project" --limit=1 --format='value(name)' 2>/dev/null)" ]] && warn "$s still has no value (required to deploy)"
  done
}

# ------------------------------------------------------------------ db
cmd_db() {
  bold "Database (Supabase)"
  have pnpm || { fail "pnpm not installed"; return 1; }
  cd "$ROOT"
  pnpm install --frozen-lockfile >/dev/null && ok "dependencies installed"
  local url
  read -r -s -p "  Supabase DIRECT connection string (port 5432; hidden): " url </dev/tty; echo
  [[ -z "$url" ]] && { warn "skipped"; return 0; }
  DATABASE_URL="$url" NODE_ENV=production pnpm db:migrate && ok "migrated"
  if confirm "Seed the fictional Hartwell & Co demo agency (public demo line)?"; then
    DATABASE_URL="$url" NODE_ENV=production pnpm db:seed && ok "seeded"
    if [[ -n "${OPENAI_API_KEY:-}" ]]; then
      DATABASE_URL="$url" NODE_ENV=production EMBEDDINGS_PROVIDER=openai pnpm ingest:seed && ok "demo knowledge base embedded"
    else
      warn "Set OPENAI_API_KEY in this shell and re-run 'db' to embed the demo knowledge base (or approve it from the admin UI later)"
    fi
  fi
}

# ------------------------------------------------------------------ deploy
cmd_deploy() {
  bold "Build and deploy"
  local project; project="$(project_id)"
  for s in "${REQUIRED_SECRETS[@]}"; do
    [[ -z "$(gcloud secrets versions list "$s" --project "$project" --limit=1 --format='value(name)' 2>/dev/null)" ]] && { fail "$s has no value. Run: ./scripts/setup.sh secrets"; return 1; }
  done
  local registry="$REGION-docker.pkg.dev/$project/cas"
  local image="$registry/api:$(date +%Y%m%d-%H%M%S)"
  echo "  building $image with Cloud Build (takes a few minutes)"
  ( cd "$ROOT" && gcloud builds submit --project "$project" --region "$REGION" --tag "$image" . ) || { fail "build failed (see Cloud Build logs link above)"; return 1; }
  ok "image built"
  write_tfvars "$project" "$image" "$(current_url)"
  tf_plan_apply || return 1
  local url; url="$(cd "$TF" && terraform output -raw service_url 2>/dev/null)"
  if [[ "$url" == https://* && "$url" != "$(current_url)" ]]; then
    ok "service URL: $url"
    write_tfvars "$project" "$image" "$url"
    echo "  Setting PUBLIC_BASE_URL to the service URL (needed for Vapi webhooks)."
    tf_plan_apply
  fi
  [[ "$url" == https://* ]] && curl -fsS "$url/api/health" >/dev/null && ok "health check passed: $url/api/health"
  echo "  Admin console: $url  (sign in with ADMIN_TOKEN)"
  echo "  Vapi webhook:  $url/vapi/webhook"
}

case "${1:-help}" in
  check) cmd_check ;;
  github) cmd_github ;;
  gcp) cmd_gcp ;;
  secrets) cmd_secrets ;;
  db) cmd_db ;;
  deploy) cmd_deploy ;;
  all) cmd_check && cmd_github && cmd_gcp && cmd_secrets && cmd_db && cmd_deploy ;;
  *) sed -n '2,13p' "$0" ;;
esac
