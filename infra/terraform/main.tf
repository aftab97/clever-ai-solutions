# Clever AI Solutions on GCP: one Cloud Run service (API + admin console), its image registry,
# a runtime service account and Secret Manager secrets. Postgres + pgvector is Supabase (London region).

locals {
  services = [
    "run.googleapis.com", "artifactregistry.googleapis.com", "secretmanager.googleapis.com", "iam.googleapis.com", "cloudbuild.googleapis.com",
    "iamcredentials.googleapis.com", "gmail.googleapis.com", # booking emails via Google Workspace (keyless)
    "drive.googleapis.com",                                  # base CVs for JobServe applications (jobserve.tf)
  ]

  # Secret values are added by you, never through Terraform state:
  #   printf '%s' 'VALUE' | gcloud secrets versions add NAME --data-file=-
  secrets = [
    "DATABASE_URL",
    "ADMIN_TOKEN",
    "VAPI_WEBHOOK_TOKEN",
    "VAPI_API_KEY",
    "OPENAI_API_KEY",
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "ANTHROPIC_API_KEY",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_FROM_NUMBER",
    "TWILIO_BUNDLE_SID",
    "TWILIO_ADDRESS_SID",
    "EMAIL_SENDER_USER", # Workspace mailbox the app sends as, e.g. aftab@cleveraisolutions.co.uk (see docs/email.md)
  ]
  # Mounted into the service: the required three plus whichever optional ones you've given a value
  # (Cloud Run refuses to start if a mounted secret has no version).
  mounted_secrets = distinct(concat(["DATABASE_URL", "ADMIN_TOKEN", "VAPI_WEBHOOK_TOKEN"], var.optional_secrets))

  # Cloud Run's deterministic URL (https://SERVICE-PROJECT_NUMBER.REGION.run.app) unless a custom domain is set,
  # so Vapi webhook URLs are right on the very first deploy.
  public_base_url = var.public_base_url != "" ? var.public_base_url : "https://cas-api-${data.google_project.this.number}.${var.region}.run.app"
  renderer_url    = "https://cas-browser-${data.google_project.this.number}.${var.region}.run.app"

  # The deploy applies twice: first with the image already running (base), then with the new one.
  # On the base apply the renderer keeps its own image (or isn't created yet); it moves on the second apply.
  is_base_apply  = var.base_image != "" && var.image == var.base_image
  renderer_image = local.is_base_apply ? var.renderer_current_image : var.image
}

data "google_project" "this" {}

resource "google_project_service" "apis" {
  for_each           = toset(local.services)
  service            = each.value
  disable_on_destroy = false
}

resource "google_artifact_registry_repository" "cas" {
  location      = var.region
  repository_id = "cas"
  format        = "DOCKER"

  # Every deploy pushes a new image (~1 GB with the browser): keep the 10 newest, delete the rest.
  cleanup_policy_dry_run = false
  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 10
    }
  }
  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      older_than = "604800s"
    }
  }
  depends_on = [google_project_service.apis]
}

resource "google_service_account" "api" {
  account_id   = "cas-api"
  display_name = "Clever AI Solutions API"
}

resource "google_secret_manager_secret" "secret" {
  for_each  = toset(local.secrets)
  secret_id = each.value
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }
  depends_on = [google_project_service.apis]
}

# Keyless Gmail: the service signs its own token requests (IAM Credentials signJwt), so no key file exists.
# Workspace domain-wide delegation (scope gmail.send) for this account's client ID is the other half: see docs/email.md.
resource "google_service_account_iam_member" "api_signs_for_itself" {
  service_account_id = google_service_account.api.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.api.email}"
}

resource "google_secret_manager_secret_iam_member" "api_access" {
  for_each  = google_secret_manager_secret.secret
  secret_id = each.value.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.api.email}"
}

resource "google_cloud_run_v2_service" "api" {
  count    = var.image == "" ? 0 : 1
  name     = "cas-api"
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.api.email
    timeout         = "300s"

    scaling {
      min_instance_count = var.min_instances
      max_instance_count = var.max_instances
    }

    containers {
      image = var.image

      resources {
        limits = { cpu = "1", memory = "512Mi" }
        # CPU stays allocated between requests so background pipeline runs aren't throttled.
        cpu_idle          = false
        startup_cpu_boost = true
      }

      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "PUBLIC_BASE_URL"
        value = local.public_base_url
      }
      env {
        # Portal links use the portal domain once it's live (portal_domain.tf); blank = PUBLIC_BASE_URL.
        name  = "PORTAL_BASE_URL"
        value = var.portal_domain_live && var.portal_domain != "" ? "https://${var.portal_domain}" : ""
      }
      env {
        # Requests through this host may only reach the portal (backstop to the Firebase Hosting config).
        name  = "PORTAL_HOST"
        value = var.portal_domain
      }
      env {
        name  = "PUBLIC_DEMO_TENANT_SLUG"
        value = "hartwell-demo"
      }
      env {
        name  = "LLM_PROVIDER"
        value = var.agent.llm_provider
      }
      env {
        name  = "LLM_MODEL"
        value = var.agent.llm_model
      }
      env {
        name  = "VOICE_PROVIDER"
        value = var.agent.voice_provider
      }
      env {
        name  = "VOICE_ID"
        value = var.agent.voice_id
      }
      env {
        name  = "TRANSCRIBER_PROVIDER"
        value = var.agent.transcriber_provider
      }
      env {
        name  = "TRANSCRIBER_MODEL"
        value = var.agent.transcriber_model
      }
      env {
        name  = "TRANSCRIBER_LANGUAGE"
        value = "en-GB"
      }
      env {
        name  = "EMBEDDINGS_PROVIDER"
        value = "openai"
      }
      # Default model for website extraction; Settings → Models in the admin console overrides it.
      env {
        name  = "EXTRACTION_PROVIDER"
        value = var.extraction.provider
      }
      env {
        name  = "EXTRACTION_MODEL"
        value = var.extraction.model
      }
      env {
        name  = "NOTIFIER"
        value = "twilio"
      }
      env {
        name  = "DEPLOY_ID"
        value = var.deploy_id
      }
      env {
        name  = "RENDERER_URL"
        value = local.renderer_url
      }
      env {
        name  = "JOBSERVE_JOB" # the Cloud Run job cas-api starts for JobServe runs (jobserve.tf)
        value = "projects/${var.project_id}/locations/${var.region}/jobs/cas-jobserve"
      }
      env {
        name  = "JOBSERVE_ACCOUNT" # shown in the admin console: share the CV folder with it
        value = google_service_account.jobserve.email
      }
      env {
        name  = "EMAIL_SENDER"
        value = var.email_sender
      }
      env {
        name  = "EMAIL_FROM"
        value = var.email_from
      }
      env {
        name  = "EMAIL_FROM_NAME"
        value = "Clever AI Solutions"
      }
      env {
        name  = "OPS_PUBLIC"
        value = tostring(var.ops_public)
      }
      env {
        name  = "ADMIN_PUBLIC"
        value = tostring(var.admin_public)
      }
      env {
        name  = "AGENT_TOKEN_SHA256"
        value = var.agent_token_sha256
      }
      env {
        name  = "OPS_REDACT"
        value = tostring(var.ops_redact)
      }

      dynamic "env" {
        for_each = toset(local.mounted_secrets)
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

      startup_probe {
        http_get {
          path = "/api/health"
        }
        initial_delay_seconds = 2
        period_seconds        = 5
        failure_threshold     = 10
      }
    }
  }

  depends_on = [google_secret_manager_secret_iam_member.api_access]
}

# Vapi webhooks and the admin console are reached over the internet; both check their own tokens.
resource "google_cloud_run_v2_service_iam_member" "public" {
  count    = var.image == "" ? 0 : 1
  name     = google_cloud_run_v2_service.api[0].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ------------------------------------------------------------------ cas-browser (renderer)
# Headless Chromium for the crawler's browser fallback. Same image as cas-api, started with RENDERER_MODE=true.
# Private (only cas-api may call it), scales to zero, and is billed only while rendering, so it costs ~nothing
# between crawls and never competes with live calls for CPU or memory.

resource "google_service_account" "renderer" {
  account_id   = "cas-renderer"
  display_name = "Clever AI Solutions renderer (no permissions)"
}

# The first attempt ("cas-renderer") was created from an image without renderer mode and never became healthy.
# Stop managing it without deleting it (Cloud Run services are deletion-protected); it serves nothing and costs
# nothing at zero instances. Delete it by hand whenever: gcloud run services delete cas-renderer --region europe-west2
removed {
  from = google_cloud_run_v2_service.renderer
  lifecycle {
    destroy = false
  }
}

resource "google_cloud_run_v2_service" "browser" {
  count               = local.renderer_image == "" ? 0 : 1
  name                = "cas-browser"
  location            = var.region
  deletion_protection = false                 # stateless: safe for Terraform to replace or remove
  ingress             = "INGRESS_TRAFFIC_ALL" # reachable, but IAM below only lets cas-api invoke it

  template {
    service_account                  = google_service_account.renderer.email
    timeout                          = "120s"
    max_instance_request_concurrency = 2

    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }

    containers {
      image = local.renderer_image

      resources {
        limits            = { cpu = "2", memory = "2Gi" }
        cpu_idle          = true # request-based billing: pay only while a page is rendering
        startup_cpu_boost = true
      }

      env {
        name  = "RENDERER_MODE"
        value = "true"
      }
      env {
        name  = "NODE_ENV"
        value = "production"
      }

      startup_probe {
        http_get {
          path = "/health"
        }
        initial_delay_seconds = 1
        period_seconds        = 3
        failure_threshold     = 10
      }
    }
  }
}

resource "google_cloud_run_v2_service_iam_member" "browser_invoker" {
  count    = local.renderer_image == "" ? 0 : 1
  name     = google_cloud_run_v2_service.browser[0].name
  location = var.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.api.email}"
}
