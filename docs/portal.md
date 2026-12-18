# Client portal

A view-only dashboard an agency opens from a link, like a booking confirmation: `<base>/portal/<token>`.

- **Access**: one unguessable token per business (`businesses.portal_token`, 64 hex). Created with the business;
  Admin → business → Overview → *Client portal* to copy, open or regenerate it. Regenerating stops the old link at once.
- **Expiry**: demo businesses' links work for 7 days from issue (`portal_expires_at`; regenerate = fresh 7 days).
  Businesses with a client number never expire. Expiry only removes access: **no data is deleted**.
  Expired → "This demo has ended" page with our contact details.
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

## Own domain (portal.cleveraisolutions.co.uk), not turned on yet

Cloud Run domain mappings aren't available in europe-west2 and are preview-only, so `infra/terraform/portal_domain.tf`
puts a global external HTTPS load balancer (serverless NEG → cas-api, Google-managed certificate) in front of the
portal paths only; anything else on that domain redirects to the company website. About **$18/month** once on.

To turn it on (all through Terraform, merged to main):
1. The deploy service account needs load balancer rights: add `roles/compute.loadBalancerAdmin` and
   `roles/compute.networkAdmin` (and `roles/dns.admin` if DNS is in Cloud DNS) to the bootstrap role list in
   `scripts/setup.sh` and re-run `./scripts/setup.sh bootstrap`.
2. Set `portal_domain = "portal.cleveraisolutions.co.uk"` (variable default or CI env) and merge.
3. DNS: the domain's nameservers are `ns-cloud-c1..c4.googledomains.com`. If that's a Cloud DNS zone in this project,
   also set `portal_dns_zone` to the zone name and Terraform adds the record. Otherwise (Squarespace Domains,
   formerly Google Domains), add the A record from the `portal_dns_records` output by hand:
   `portal  A  <load balancer IP>  TTL 300`. The certificate goes active 15-60 minutes after it resolves.
4. `PORTAL_BASE_URL` switches automatically, so new portal links and recap emails use the new domain.
