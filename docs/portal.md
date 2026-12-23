# Client portal

A view-only dashboard an agency opens from a link, like a booking confirmation: `<base>/portal/<token>`.

- **Access**: one unguessable token per business (`businesses.portal_token`, 64 hex). Created with the business;
  Admin → business → Overview → *Client portal* to copy, open, extend or replace it.
- **Expiry**: one date per demo. While a business has a demo number, its link works until the demo ends
  (`demo_expires_at`), the same moment the number stops answering. Without a number, the link's own date applies
  (`portal_expires_at`, 14 days from creation). Businesses with a client number never expire. Changing
  `demo_expires_at` also moves the demo number's own `expires_at`, so the number isn't reclaimed early.
  Expiry only removes access: **no data is deleted**. Expired → "This demo has ended" page with our contact details.
- **Extend 7 days** (Admin → business → Overview → *Client portal*, `POST /businesses/:id/portal/extend`): more time on
  the **same link**, so links in emails already sent keep working. With a demo number it extends the demo itself
  (calls, number and link together); without one, only the link. Counts from the current end date, or from now.
- **Replace link** (`/portal/regenerate`): only for a link that reached the wrong person. New address, old one stops
  at once (including in sent emails); the end date doesn't change.
- **View-only**: `/api/portal/:token/*` registers GET only; every other method gets 405. The portal is a separate
  Vite bundle (`apps/admin/portal.html`, `src/portal/`) with no admin API client or tokens.
- **What it shows** (all through `apps/api/src/portal/view.ts`): overview stats + profile, calls (summary and
  transcript, no audio), leads, messages, viewings, repairs, listings (not withdrawn), approved knowledge, checklist.
  Caller phone numbers are masked to the last 3 digits and names shortened ("Sam J."). No recordings, costs,
  sources, drafts, or anything about crawling or extraction. Pages are `noindex`, `no-store`, `no-referrer`.
- **Disclaimer and contact**: `DEMO_DISCLAIMER` and `SALES_CONTACT` in `packages/shared/src/brand.ts`, used by the
  portal banner/sidebar and every email (one edit changes both).
- **Recap email**: after a demo call where a viewing was booked and the caller confirmed an email, they get the call
  summary, the booking and a button to the dashboard (`apps/api/src/portal/recap.ts`, once per call via
  `calls.recap_sent_at`).

## Own domain (portal.cleveraisolutions.co.uk) via Firebase Hosting

Cloud Run domain mappings aren't available in europe-west2 (and are preview-only), so `infra/terraform/portal_domain.tf`
puts **Firebase Hosting** in front of cas-api for the portal only. Free at our traffic (10 GB/month transfer free, then
$0.15/GB on the pay-as-you-go plan this project is on), with a free auto-renewing Google-managed certificate. Each request
through Hosting must finish within 60 seconds (portal pages take well under a second).

What the domain serves: `/portal/**`, `/api/portal/**` and `/assets/**` are rewritten to cas-api. `/`, `/vapi/**`,
`/api/admin/**`, `/api/ops/**` and `/api/health` redirect to the company website; anything else is Firebase's 404.
Backstop in the API: requests whose `X-Forwarded-Host` is `PORTAL_HOST` can only reach portal paths (`isPortalPath` in
`apps/api/src/app.ts`). Admin and ops stay on the run.app URL. Firebase strips cookies except `__session`; the portal uses
none (the token is in the link).

Turning it on:
1. **Once:** `./scripts/setup.sh bootstrap` (adds `roles/firebase.admin` to the deploy service account). CI checks for that
   right on every deploy (`scripts/ci/tf-env.sh` → `portal_firebase_ready`); until it's there, nothing is created and
   deploys stay green. After bootstrap, re-run the latest deploy (Actions → Run workflow) or merge anything.
2. **DNS (by hand):** the domain's nameservers are `ns-cloud-c1..c4.googledomains.com` (Squarespace Domains), which
   Terraform can't manage. Add the records from the `portal_dns_records` output (also shown in the Firebase console under
   Hosting → cleveraisolutions-portal → Custom domains). Usually a TXT ownership record and an A record for `portal`, plus a
   certificate check record. Read them with `cd infra/terraform && terraform output portal_dns_records`.
3. **Wait** until `terraform output portal_domain_status` shows `host_state = HOST_ACTIVE` and `cert_state = CERT_ACTIVE`
   (minutes to a few hours after DNS resolves). Meanwhile the portal also answers on `https://cleveraisolutions-portal.web.app`.
4. **Go live:** set `portal_domain_live = true` (variables.tf default) and merge. `PORTAL_BASE_URL` then switches, so new
   portal links and recap emails use https://portal.cleveraisolutions.co.uk. Links already sent keep working on run.app.
