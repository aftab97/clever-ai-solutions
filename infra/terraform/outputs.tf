output "registry" {
  description = "Push images here"
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.cas.repository_id}"
}

output "service_url" {
  description = "Cloud Run URL (admin console at /, Vapi webhook at /vapi/webhook)"
  value       = length(google_cloud_run_v2_service.api) > 0 ? local.public_base_url : "not deployed yet"
}
