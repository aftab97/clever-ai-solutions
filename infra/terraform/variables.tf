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
  description = "Serve /api/ops diagnostics without a token. Turn off (false) once real callers use the service."
  type        = bool
  default     = true
}

variable "ops_redact" {
  description = "Mask personal data (caller numbers, transcripts, tool arguments) in /api/ops output. Secrets are always masked."
  type        = bool
  default     = false
}
