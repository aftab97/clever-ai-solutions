# Client portal on its own domain (portal.cleveraisolutions.co.uk) through Firebase Hosting.
#
# Why Firebase Hosting: Cloud Run domain mappings aren't available in europe-west2 (and are preview-only).
# Firebase Hosting fronts cas-api for the portal paths only, issues a free Google-managed certificate and
# costs nothing at our traffic (10 GB/month transfer free, then $0.15/GB on the pay-as-you-go plan).
# Each request through Hosting must finish within 60 seconds; portal pages answer in well under a second.
#
# On when var.portal_domain is set AND var.portal_firebase_ready is true. CI sets portal_firebase_ready itself
# (scripts/ci/tf-env.sh) once the deploy service account has Firebase rights, i.e. after Aftab re-runs
# `./scripts/setup.sh bootstrap`; until then this file creates nothing and deploys stay green.
#
# Only the portal is reachable on this domain: /portal/**, /api/portal/** and the built /assets/**.
# The root, admin, ops, health and the Vapi webhook redirect to the company website; anything else is a 404.
# The API also refuses non-portal paths when a request arrives through the portal host (app.ts), as a backstop.
#
# DNS is at Squarespace Domains (nameservers ns-cloud-c*.googledomains.com), which Terraform can't manage:
# add the records from the portal_dns_records output by hand. Then, once the domain shows as connected,
# set portal_domain_live = true so new portal links and recap emails use it.

locals {
  portal_on = var.portal_domain != "" && var.image != "" && var.portal_firebase_ready
}

resource "google_project_service" "firebase" {
  for_each           = local.portal_on ? toset(["firebase.googleapis.com", "firebasehosting.googleapis.com"]) : toset([])
  service            = each.value
  disable_on_destroy = false
}

resource "google_firebase_project" "this" {
  count      = local.portal_on ? 1 : 0
  provider   = google-beta
  project    = var.project_id
  depends_on = [google_project_service.firebase]
}

resource "google_firebase_hosting_site" "portal" {
  count    = local.portal_on ? 1 : 0
  provider = google-beta
  project  = var.project_id
  site_id  = var.portal_site_id

  depends_on = [google_firebase_project.this]
}

resource "google_firebase_hosting_version" "portal" {
  count    = local.portal_on ? 1 : 0
  provider = google-beta
  site_id  = google_firebase_hosting_site.portal[0].site_id

  config {
    # Redirects are checked before rewrites.
    redirects {
      regex       = "^/(index\\.html)?$"
      status_code = 302
      location    = var.company_website
    }
    redirects {
      regex       = "^/(vapi|api/(admin|ops|health))(/.*)?$"
      status_code = 302
      location    = var.company_website
    }

    rewrites {
      glob = "/portal"
      run {
        service_id = google_cloud_run_v2_service.api[0].name
        region     = var.region
      }
    }
    rewrites {
      glob = "/portal/**"
      run {
        service_id = google_cloud_run_v2_service.api[0].name
        region     = var.region
      }
    }
    rewrites {
      glob = "/api/portal/**"
      run {
        service_id = google_cloud_run_v2_service.api[0].name
        region     = var.region
      }
    }
    rewrites {
      glob = "/assets/**"
      run {
        service_id = google_cloud_run_v2_service.api[0].name
        region     = var.region
      }
    }
  }
}

resource "google_firebase_hosting_release" "portal" {
  count        = local.portal_on ? 1 : 0
  provider     = google-beta
  site_id      = google_firebase_hosting_site.portal[0].site_id
  version_name = google_firebase_hosting_version.portal[0].name
  message      = "Portal rewrites to Cloud Run (Terraform)"
}

resource "google_firebase_hosting_custom_domain" "portal" {
  count                 = local.portal_on ? 1 : 0
  provider              = google-beta
  project               = var.project_id
  site_id               = google_firebase_hosting_site.portal[0].site_id
  custom_domain         = var.portal_domain
  wait_dns_verification = false
}

output "portal_dns_records" {
  description = "Records to add at the DNS host (Squarespace Domains) for the portal domain: hosting records plus the certificate check."
  value = local.portal_on ? distinct(flatten([
    for d in concat(
      flatten([for u in google_firebase_hosting_custom_domain.portal[0].required_dns_updates : u.desired]),
      flatten([for c in google_firebase_hosting_custom_domain.portal[0].cert : flatten([for v in c.verification : flatten([for x in v.dns : x.desired])])])
      ) : [
      for r in d.records : { name = r.domain_name, type = r.type, value = r.rdata }
      if r.required_action == "ADD"
    ]
  ])) : null
}

output "portal_domain_status" {
  description = "Firebase's view of the portal domain: host_state HOST_ACTIVE and cert_state CERT_ACTIVE when it's ready."
  value = local.portal_on ? {
    domain     = var.portal_domain
    host_state = google_firebase_hosting_custom_domain.portal[0].host_state
    cert_state = try(google_firebase_hosting_custom_domain.portal[0].cert[0].state, null)
    ownership  = google_firebase_hosting_custom_domain.portal[0].ownership_state
    default    = "https://${var.portal_site_id}.web.app"
  } : null
}

output "portal_base_url" {
  value = var.portal_domain_live && var.portal_domain != "" ? "https://${var.portal_domain}" : local.public_base_url
}
