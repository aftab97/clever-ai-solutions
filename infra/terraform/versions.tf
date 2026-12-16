terraform {
  required_version = ">= 1.6"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }

  # Recommended: keep state in a GCS bucket you create once by hand.
  # backend "gcs" {
  #   bucket = "YOUR-PROJECT-tfstate"
  #   prefix = "clever-ai-solutions"
  # }
}

provider "google" {
  project = var.project_id
  region  = var.region
}
