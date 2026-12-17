#!/usr/bin/env bash
# Prints Terraform inputs as KEY=value lines (for $GITHUB_ENV):
#   TF_VAR_optional_secrets: optional secrets that have a value, so Cloud Run only mounts those
#   CURRENT_IMAGE: the image Cloud Run runs now ("" if the service doesn't exist yet)
set -euo pipefail
: "${PROJECT_ID:?}" "${REGION:?}"

OPTIONAL=(VAPI_API_KEY OPENAI_API_KEY GOOGLE_GENERATIVE_AI_API_KEY ANTHROPIC_API_KEY TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_FROM_NUMBER TWILIO_BUNDLE_SID TWILIO_ADDRESS_SID)
have=()
for s in "${OPTIONAL[@]}"; do
  if [ -n "$(gcloud secrets versions list "$s" --project "$PROJECT_ID" --filter='state=ENABLED' --limit=1 --format='value(name)' 2>/dev/null)" ]; then
    have+=("\"$s\"")
  fi
done
echo "TF_VAR_optional_secrets=[$(IFS=,; echo "${have[*]:-}")]"

current="$(gcloud run services describe cas-api --project "$PROJECT_ID" --region "$REGION" --format='value(spec.template.spec.containers[0].image)' 2>/dev/null || true)"
echo "CURRENT_IMAGE=$current"
