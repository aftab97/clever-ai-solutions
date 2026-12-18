terraform {
  required_version = ">= 1.7" # `removed` blocks
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "~> 6.0"
    }
  }

  # State lives in a GCS bucket created by `./scripts/setup.sh bootstrap`.
  # Partial config: bucket and prefix are passed at init, e.g.
  #   terraform init -backend-config="bucket=PROJECT-cas-tfstate" -backend-config="prefix=cas"
  backend "gcs" {}
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# Firebase Hosting resources (portal domain) are only in the beta provider.
provider "google-beta" {
  project = var.project_id
  region  = var.region
}
