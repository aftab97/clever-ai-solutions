output "registry" {
  description = "Push images here"
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.cas.repository_id}"
}

output "service_url" {
  description = "Cloud Run URL (admin console at /, Vapi webhook at /vapi/webhook)"
  value       = length(google_cloud_run_v2_service.api) > 0 ? local.public_base_url : "not deployed yet"
}

output "email_delegation_client_id" {
  description = "Paste into Google Workspace admin → Security → API controls → Domain-wide delegation, with scope https://www.googleapis.com/auth/gmail.send"
  value       = google_service_account.api.unique_id
}
