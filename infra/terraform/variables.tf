variable "project_id" {
  description = "GCP project id"
  type        = string
}

variable "region" {
  description = "Region for Cloud Run and Artifact Registry (London for UK GDPR comfort)"
  type        = string
  default     = "europe-west2"
}

variable "image" {
  description = "Container image to deploy, e.g. europe-west2-docker.pkg.dev/PROJECT/cas/api:TAG. Leave empty on the first apply (creates the registry), then push and re-apply."
  type        = string
  default     = ""
}

variable "public_base_url" {
  description = "Custom domain for the service, if any. Empty = the Cloud Run URL. Used for Vapi webhook URLs."
  type        = string
  default     = ""
}

variable "min_instances" {
  description = "Keep at least one instance warm: no cold starts on calls, and background pipeline runs keep going."
  type        = number
  default     = 1
}

variable "max_instances" {
  type    = number
  default = 3
}

variable "agent" {
  description = "Default voice-agent settings (can also be changed in the admin UI)"
  type = object({
    llm_provider         = string
    llm_model            = string
    voice_provider       = string
    voice_id             = string
    transcriber_provider = string
    transcriber_model    = string
  })
  default = {
    llm_provider         = "openai"
    llm_model            = "gpt-4.1-mini"
    voice_provider       = "11labs"
    voice_id             = ""
    transcriber_provider = "deepgram"
    transcriber_model    = "nova-3"
  }
}

variable "optional_secrets" {
  description = "Optional secrets to mount once you've added a value, e.g. [\"VAPI_API_KEY\", \"OPENAI_API_KEY\", \"TWILIO_ACCOUNT_SID\", \"TWILIO_AUTH_TOKEN\", \"TWILIO_FROM_NUMBER\"]"
  type        = list(string)
  default     = []
}

variable "ops_public" {
  description = "Serve /api/ops diagnostics without a token. Locked (false) since 18 Dec 2026."
  type        = bool
  default     = false
}

variable "ops_redact" {
  description = "Mask personal data (caller numbers, transcripts, tool arguments) in /api/ops output. Secrets are always masked."
  type        = bool
  default     = false
}

variable "base_image" {
  description = "Set by CI (scripts/ci/tf-env.sh): the image cas-api runs before this deploy. When image == base_image (the first of the deploy's two applies), the renderer keeps its own current image instead of being moved to an image that may predate renderer mode."
  type        = string
  default     = ""
}

variable "renderer_current_image" {
  description = "Set by CI: the image the cas-browser service currently serves, or empty if it doesn't exist or isn't healthy."
  type        = string
  default     = ""
}

variable "deploy_id" {
  description = "Set by CI to the run id. Changes the revision template on every deploy, so Cloud Run always creates a fresh revision (which reads the current secret values) instead of reusing a failed one."
  type        = string
  default     = "manual"
}

variable "email_sender" {
  description = "Google Workspace mailbox the app sends as (domain-wide delegation impersonates it). EMAIL_FROM must be one of its aliases."
  type        = string
  default     = "aftab@cleveraisolutions.co.uk"
}

variable "email_from" {
  description = "From address for booking confirmation emails: an alias of the EMAIL_SENDER_USER mailbox."
  type        = string
  default     = "bookings@cleveraisolutions.co.uk"
}

variable "extraction" {
  description = "Default model for website extraction (Settings → Models in the admin console overrides it)"
  type        = object({ provider = string, model = string })
  default     = { provider = "openai", model = "gpt-6-luna" }
}

variable "admin_public" {
  description = "Serve the admin API without a token. Locked (false) since 18 Dec 2026; only set true temporarily and on purpose."
  type        = bool
  default     = false
}

variable "agent_token_sha256" {
  description = "SHA-256 (hex) of the agent token Claude uses for /api/admin and /api/ops. The token itself is kept only in Claude's workspace. Blank disables it; change it to rotate."
  type        = string
  default     = "ab753a6aa8485eff11f0b26b28d7bcabd6f42a8e3f8a1f3e3c299a079ced8b28"
}

variable "portal_domain" {
  description = "Serve the client portal on this domain through Firebase Hosting (portal_domain.tf). Blank = off."
  type        = string
  default     = "portal.cleveraisolutions.co.uk"
}

variable "portal_firebase_ready" {
  description = "Set by CI (scripts/ci/tf-env.sh): true once the deploy service account has Firebase rights. Gates portal_domain.tf so deploys stay green until then."
  type        = bool
  default     = false
}

variable "portal_domain_live" {
  description = "Use the portal domain in portal links and recap emails. Turn on only once its DNS records are in and the domain shows HOST_ACTIVE (portal_domain_status output)."
  type        = bool
  default     = false
}

variable "portal_site_id" {
  description = "Firebase Hosting site ID for the portal (globally unique; also gives https://<id>.web.app)."
  type        = string
  default     = "cleveraisolutions-portal"
}

variable "company_website" {
  description = "Where the portal domain sends anything that isn't the portal."
  type        = string
  default     = "https://cleveraisolutions.co.uk"
}
