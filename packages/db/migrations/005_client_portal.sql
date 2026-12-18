-- Read-only client portal (Dec 2026): each business has an unguessable link /portal/<token>.
-- Demo businesses' links stop working 7 days after they're issued (regenerating issues a fresh 7 days);
-- businesses with a client number never expire. Expiry removes portal ACCESS only: no data is deleted.
-- Two random UUIDs give ~244 random bits without needing pgcrypto. Volatile defaults are evaluated per row,
-- so existing businesses each get their own token.
alter table businesses
  add column if not exists portal_token text not null
    default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  add column if not exists portal_issued_at timestamptz not null default now(),
  add column if not exists portal_expires_at timestamptz not null default now() + interval '7 days';

create unique index if not exists businesses_portal_token_idx on businesses (portal_token);

-- Recap emails go once per call.
alter table calls add column if not exists recap_sent_at timestamptz;
