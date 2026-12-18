#!/usr/bin/env bash
# Prints Terraform inputs as KEY=value lines (for $GITHUB_ENV):
#   TF_VAR_optional_secrets: optional secrets that have a value, so Cloud Run only mounts those
#   CURRENT_IMAGE / TF_VAR_base_image: the image cas-api runs now ("" if the service doesn't exist yet)
#   TF_VAR_renderer_current_image: the image cas-browser serves now ("" if missing or unhealthy)
set -euo pipefail
: "${PROJECT_ID:?}" "${REGION:?}"

OPTIONAL=(VAPI_API_KEY OPENAI_API_KEY GOOGLE_GENERATIVE_AI_API_KEY ANTHROPIC_API_KEY TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_FROM_NUMBER TWILIO_BUNDLE_SID TWILIO_ADDRESS_SID EMAIL_SENDER_USER)
have=()
for s in "${OPTIONAL[@]}"; do
  if [ -n "$(gcloud secrets versions list "$s" --project "$PROJECT_ID" --filter='state=ENABLED' --limit=1 --format='value(name)' 2>/dev/null)" ]; then
    have+=("\"$s\"")
  fi
done
echo "TF_VAR_optional_secrets=[$(IFS=,; echo "${have[*]:-}")]"

current="$(gcloud run services describe cas-api --project "$PROJECT_ID" --region "$REGION" --format='value(spec.template.spec.containers[0].image)' 2>/dev/null || true)"
echo "CURRENT_IMAGE=$current"
echo "TF_VAR_base_image=$current"
# A fresh cas-api revision on every deploy, so rotated secrets are picked up and a failed revision is never reused.
echo "TF_VAR_deploy_id=${GITHUB_RUN_ID:-manual}-${GITHUB_RUN_ATTEMPT:-1}"

# The browser renderer's own image, only if it exists and is healthy (a failed renderer is removed and recreated).
renderer_ready="$(gcloud run services describe cas-browser --project "$PROJECT_ID" --region "$REGION" --format='value(status.conditions[0].status)' 2>/dev/null || true)"
renderer_image=""
if [ "$renderer_ready" = "True" ]; then
  renderer_image="$(gcloud run services describe cas-browser --project "$PROJECT_ID" --region "$REGION" --format='value(spec.template.spec.containers[0].image)' 2>/dev/null || true)"
fi
echo "TF_VAR_renderer_current_image=$renderer_image"

# Portal domain (portal_domain.tf) needs Firebase rights on the deploy service account, granted by
# `./scripts/setup.sh bootstrap`. Until then keep it off so deploys stay green.
token="$(gcloud auth print-access-token 2>/dev/null || true)"
ready=false
if [ -n "$token" ]; then
  granted="$(curl -fsS -X POST -H "Authorization: Bearer $token" -H "Content-Type: application/json" \
    "https://cloudresourcemanager.googleapis.com/v1/projects/$PROJECT_ID:testIamPermissions" \
    -d '{"permissions":["firebase.projects.update","firebasehosting.sites.create"]}' 2>/dev/null || true)"
  if echo "$granted" | grep -q firebase.projects.update && echo "$granted" | grep -q firebasehosting.sites.create; then ready=true; fi
fi
echo "TF_VAR_portal_firebase_ready=$ready"
