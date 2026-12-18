# Client portal on its own domain, e.g. portal.cleveraisolutions.co.uk. OFF unless var.portal_domain is set.
#
# Why a load balancer: Cloud Run domain mappings aren't available in europe-west2 (and are preview-only),
# so the supported route is a global external Application Load Balancer in front of cas-api through a
# serverless NEG, with a Google-managed certificate. It costs money once on: about $18/month for the
# forwarding rules plus a small per-GB charge. Turn on with:  portal_domain = "portal.cleveraisolutions.co.uk"
#
# The domain only serves the portal (/portal/*, /api/portal/*, and the built assets). Everything else
# redirects to the company website, so the admin console and API stay on the run.app URL.
#
# DNS: if the domain's zone is in Cloud DNS in this project, set portal_dns_zone (the managed zone NAME)
# and Terraform adds the A record. Otherwise add the A record shown in the portal_dns_records output
# at the DNS host by hand. The certificate goes ACTIVE 15-60 minutes after the record resolves.

locals {
  portal_on = var.portal_domain != "" && var.image != ""
}

resource "google_compute_global_address" "portal" {
  count      = local.portal_on ? 1 : 0
  name       = "cas-portal-ip"
  depends_on = [google_project_service.apis]
}

resource "google_compute_region_network_endpoint_group" "portal" {
  count                 = local.portal_on ? 1 : 0
  name                  = "cas-portal-neg"
  region                = var.region
  network_endpoint_type = "SERVERLESS"
  cloud_run {
    service = google_cloud_run_v2_service.api[0].name
  }
}

resource "google_compute_backend_service" "portal" {
  count                 = local.portal_on ? 1 : 0
  name                  = "cas-portal-backend"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  protocol              = "HTTPS"
  backend {
    group = google_compute_region_network_endpoint_group.portal[0].id
  }
}

resource "google_compute_url_map" "portal" {
  count = local.portal_on ? 1 : 0
  name  = "cas-portal"

  # Anything that isn't the portal goes to the company website.
  default_url_redirect {
    host_redirect          = replace(var.company_website, "https://", "")
    path_redirect          = "/"
    https_redirect         = true
    redirect_response_code = "FOUND"
    strip_query            = true
  }

  host_rule {
    hosts        = [var.portal_domain]
    path_matcher = "portal"
  }

  path_matcher {
    name = "portal"
    default_url_redirect {
      host_redirect          = replace(var.company_website, "https://", "")
      path_redirect          = "/"
      https_redirect         = true
      redirect_response_code = "FOUND"
      strip_query            = true
    }
    path_rule {
      paths   = ["/portal", "/portal/*", "/api/portal/*", "/assets/*"]
      service = google_compute_backend_service.portal[0].id
    }
  }
}

resource "google_compute_managed_ssl_certificate" "portal" {
  count = local.portal_on ? 1 : 0
  name  = "cas-portal-cert"
  managed {
    domains = [var.portal_domain]
  }
}

resource "google_compute_target_https_proxy" "portal" {
  count            = local.portal_on ? 1 : 0
  name             = "cas-portal-https"
  url_map          = google_compute_url_map.portal[0].id
  ssl_certificates = [google_compute_managed_ssl_certificate.portal[0].id]
}

resource "google_compute_global_forwarding_rule" "portal_https" {
  count                 = local.portal_on ? 1 : 0
  name                  = "cas-portal-https"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.portal[0].id
  port_range            = "443"
  target                = google_compute_target_https_proxy.portal[0].id
}

# http:// → https://
resource "google_compute_url_map" "portal_http" {
  count = local.portal_on ? 1 : 0
  name  = "cas-portal-http-redirect"
  default_url_redirect {
    https_redirect         = true
    redirect_response_code = "MOVED_PERMANENTLY_DEFAULT"
    strip_query            = false
  }
}

resource "google_compute_target_http_proxy" "portal" {
  count   = local.portal_on ? 1 : 0
  name    = "cas-portal-http"
  url_map = google_compute_url_map.portal_http[0].id
}

resource "google_compute_global_forwarding_rule" "portal_http" {
  count                 = local.portal_on ? 1 : 0
  name                  = "cas-portal-http"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  ip_address            = google_compute_global_address.portal[0].id
  port_range            = "80"
  target                = google_compute_target_http_proxy.portal[0].id
}

resource "google_dns_record_set" "portal" {
  count        = local.portal_on && var.portal_dns_zone != "" ? 1 : 0
  managed_zone = var.portal_dns_zone
  name         = "${var.portal_domain}."
  type         = "A"
  ttl          = 300
  rrdatas      = [google_compute_global_address.portal[0].address]
}

output "portal_dns_records" {
  description = "Add this at the DNS host for the portal domain (only when portal_dns_zone isn't set)."
  value = local.portal_on ? {
    type  = "A"
    name  = var.portal_domain
    value = google_compute_global_address.portal[0].address
    ttl   = 300
  } : null
}

output "portal_base_url" {
  value = local.portal_on ? "https://${var.portal_domain}" : local.public_base_url
}
