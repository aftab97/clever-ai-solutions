-- Spend protection for demo lines (Dec 2026).
-- Each business gets a voice spend cap (USD), counted from when its current demo number was assigned,
-- so a fresh assignment resets the counter. Null = no cap. Client numbers are never capped.
alter table businesses add column if not exists voice_cap_usd numeric(10, 2) default 2.00;

-- Calls are recorded when they start (assistant-request) so per-caller limits count attempts, not only
-- finished calls. Both lookups below are by time.
create index if not exists calls_customer_idx on calls (customer_number, created_at desc);
create index if not exists calls_created_idx on calls (created_at desc);
