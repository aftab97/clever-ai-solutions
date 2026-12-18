-- Viewings calendar (Dec 2026): each viewing links to the call it was booked on (la_viewings.call_id).
-- book_viewing has always set it; this fills any viewing that lacks it from the call on the same line
-- that was in progress when the viewing was created. Viewings added by hand keep call_id null.
update la_viewings v
set call_id = c.id
from calls c
where v.call_id is null
  and c.business_id = v.business_id
  and v.created_at between coalesce(c.started_at, c.created_at) - interval '1 minute'
                       and coalesce(c.ended_at, coalesce(c.started_at, c.created_at) + interval '1 hour') + interval '1 minute';

create index if not exists la_viewings_business_slot_idx on la_viewings (business_id, slot_start desc);
