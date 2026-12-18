-- What happened during each call, in order (Dec 2026): call start, every tool call, texts/emails sent,
-- limit refusals and the end of the call. Feeds the admin Spend timeline's per-call event list.
-- Calls before this migration have no rows here; the admin derives what it can from other tables.
create table if not exists call_events (
  id bigserial primary key,
  call_id text not null,
  business_id uuid references businesses(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('call_start', 'tool', 'notification', 'limit', 'call_end')),
  label text not null,
  detail text,
  ok boolean,
  data jsonb
);
create index if not exists call_events_call_idx on call_events (call_id, at);

-- Texts and emails now remember which call sent them.
alter table notifications add column if not exists call_id text;
create index if not exists notifications_call_idx on notifications (call_id);
create index if not exists calls_business_created_idx on calls (business_id, created_at);
