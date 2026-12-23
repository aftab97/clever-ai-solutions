-- New demos run 14 days (was 7): the default for a new business's portal link. The demo and its number get the same
-- 14 days in code (DEMO_DAYS). Existing businesses keep their dates.
alter table businesses alter column portal_expires_at set default now() + interval '14 days';
