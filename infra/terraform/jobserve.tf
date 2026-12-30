# cas-jobserve: Aftab's own JobServe applications (docs/jobserve.md). A Cloud Run job, not a service: it exists only while
# a run is going. Same image as cas-api, started with dist/jobserve.mjs. cas-api starts it on the London clock.
# It opens an outside website, so it has its own account that can read only the database URL and the AI keys.

locals {
  jobserve_secrets = [for s in local.mounted_secrets : s if contains(["DATABASE_URL", "OPENAI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "ANTHROPIC_API_KEY"], s)]
}

resource "google_service_account" "jobserve" {
  account_id   = "cas-jobserve"
  display_name = "Clever AI Solutions JobServe applications"
}

resource "google_secret_manager_secret_iam_member" "jobserve_access" {
  for_each  = toset(local.jobserve_secrets)
  secret_id = google_secret_manager_secret.secret[each.value].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.jobserve.email}"
}

resource "google_cloud_run_v2_job" "jobserve" {
  count               = var.image == "" ? 0 : 1
  name                = "cas-jobserve"
  location            = var.region
  deletion_protection = false # stateless: everything it knows is in the database

  template {
    task_count = 1
    template {
      service_account = google_service_account.jobserve.email
      timeout         = "7200s"
      max_retries     = 0 # a retry could apply for a job twice

      containers {
        image   = var.image
        command = ["node", "dist/jobserve.mjs"]
        resources {
          limits = { cpu = "2", memory = "2Gi" }
        }
        env {
          name  = "NODE_ENV"
          value = "production"
        }
        # Default model; Settings → Models in the admin console overrides it (the extraction model).
        env {
          name  = "EXTRACTION_PROVIDER"
          value = var.extraction.provider
        }
        env {
          name  = "EXTRACTION_MODEL"
          value = var.extraction.model
        }
        dynamic "env" {
          for_each = toset(local.jobserve_secrets)
          content {
            name = env.value
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.secret[env.value].secret_id
                version = "latest"
              }
            }
          }
        }
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.jobserve_access]
}

# cas-api may start it, nothing else.
resource "google_cloud_run_v2_job_iam_member" "jobserve_starter" {
  count    = var.image == "" ? 0 : 1
  name     = google_cloud_run_v2_job.jobserve[0].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.api.email}"
}

# It reads the base CVs from Google Drive as itself: the folder is shared (view only) with this account's email. For that it
# may mint tokens for its own account, nobody else's. No key file.
resource "google_service_account_iam_member" "jobserve_signs_for_itself" {
  service_account_id = google_service_account.jobserve.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.jobserve.email}"
}

output "jobserve_account" {
  description = "Share the Google Drive folder holding the base CVs with this address (viewer)"
  value       = google_service_account.jobserve.email
}
