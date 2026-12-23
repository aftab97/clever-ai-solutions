-- Demos run 14 days (was 7), counted from when the demo gets its number (DEMO_DAYS in code).
-- 1. Default for a new business's own portal date (only used before a number is assigned, for display).
alter table businesses alter column portal_expires_at set default now() + interval '14 days';

-- 2. Existing demos with a demo number: at least 14 days from when the number was assigned. Never shortens a demo
--    that already runs longer (for example one extended by hand). Only dates change; nothing is deleted.
update businesses b
set demo_expires_at = greatest(coalesce(b.demo_expires_at, p.assigned_at), p.assigned_at + interval '14 days'),
    updated_at = now()
from phone_numbers p
where p.business_id = b.id
  and p.purpose = 'demo'
  and b.status = 'demo'
  and p.assigned_at is not null
  and (b.demo_expires_at is null or b.demo_expires_at < p.assigned_at + interval '14 days');

-- 3. Keep each demo number's own date in step with its demo.
update phone_numbers p
set expires_at = b.demo_expires_at
from businesses b
where p.business_id = b.id
  and p.purpose = 'demo'
  and p.expires_at is distinct from b.demo_expires_at;
