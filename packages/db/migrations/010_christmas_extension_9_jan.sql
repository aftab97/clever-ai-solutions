-- One-off (Dec 2026): over Christmas, every existing demo runs until 6pm on Saturday 9 January 2027 (UK time).
-- Moves the demo date (calls and the dashboard link follow it) and each demo number's own date together.
-- Never shortens a demo that already runs later. New demos keep the 14-day rule (DEMO_DAYS). Only dates change.
update businesses
set demo_expires_at = greatest(coalesce(demo_expires_at, '-infinity'::timestamptz), timestamptz '2027-01-09 18:00:00 Europe/London'),
    portal_expires_at = greatest(portal_expires_at, timestamptz '2027-01-09 18:00:00 Europe/London'),
    updated_at = now()
where status = 'demo'
  and (demo_expires_at is null or demo_expires_at < timestamptz '2027-01-09 18:00:00 Europe/London'
       or portal_expires_at < timestamptz '2027-01-09 18:00:00 Europe/London');

update phone_numbers p
set expires_at = b.demo_expires_at
from businesses b
where p.business_id = b.id
  and p.purpose = 'demo'
  and p.expires_at is distinct from b.demo_expires_at;
