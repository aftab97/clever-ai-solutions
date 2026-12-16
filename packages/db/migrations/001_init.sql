-- Clever AI Solutions: multi-business AI receptionist schema.
-- Core tables serve every vertical; vertical modules (e.g. letting agents) add their own tables.
-- Every business table carries business_id, and every query filters on it.

create extension if not exists vector;

-- ===================================================================== core

-- Global settings editable from the admin UI (e.g. which LLM to use). Never secrets: API keys stay in env.
create table app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table businesses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  vertical text not null,                  -- e.g. 'letting_agent'; see packages/shared/src/verticals.ts
  branch_name text,
  address text,
  phone text,                              -- public contact number (not the AI line)
  email text,
  areas text[] not null default '{}',
  website text,
  office_hours jsonb not null default '{}'::jsonb,
  on_call_mobile text,                     -- urgent escalations go here
  alert_mobile text,                       -- leads and messages go here
  alert_email text,
  settings jsonb not null default '{}'::jsonb,  -- vertical-specific settings (e.g. viewing schedule)
  description text,                        -- what the business does, in a sentence or two
  custom_items jsonb not null default '[]'::jsonb, -- extra data-checklist items added for this business
  status text not null default 'demo' check (status in ('demo', 'active', 'inactive')),
  demo_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Each number maps to at most one business: dedicated numbers for clients, a reusable pool for
-- demos, and one public demo number. The called number is how a call finds its business.
create table phone_numbers (
  number text primary key,                 -- E.164, e.g. +442071234567
  twilio_sid text unique,                  -- set when the number was synced from Twilio
  business_id uuid references businesses(id) on delete set null,
  purpose text not null check (purpose in ('client', 'demo', 'public_demo')),
  vapi_phone_number_id text unique,
  label text,
  assigned_at timestamptz,
  expires_at timestamptz,
  last_called_at timestamptz,              -- updated on every incoming call (assistant-request)
  call_count int not null default 0,
  created_at timestamptz not null default now()
);

-- Knowledge base: free-text content (fees, FAQs, policies). Structured data such as listings
-- lives in vertical tables. Drafts (e.g. from a crawl) are embedded only when approved.
create table kb_documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  title text not null,
  topic text,                              -- data-checklist item key this document covers, e.g. 'fees'
  source text not null check (source in ('seed', 'manual', 'crawl')),
  source_url text,
  content text not null,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index kb_documents_business_idx on kb_documents (business_id, status);

create table kb_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references kb_documents(id) on delete cascade,
  business_id uuid not null references businesses(id) on delete cascade,
  chunk_index int not null,
  content text not null,
  token_estimate int not null,
  embedding vector(1536) not null,
  embedding_model text not null
);
create index kb_chunks_business_idx on kb_chunks (business_id);
create index kb_chunks_embedding_idx on kb_chunks using hnsw (embedding vector_cosine_ops);

-- Ingestion pipeline. A run (crawl, refresh, embed) is made of steps, each with its own status,
-- attempts, error and output, so the admin UI can show what failed and why, and retry it.
create table pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references businesses(id) on delete cascade,  -- null for account-wide runs (number sync)
  kind text not null check (kind in ('crawl', 'refresh', 'embed', 'provision')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'partial', 'failed')),
  params jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index pipeline_runs_business_idx on pipeline_runs (business_id, created_at desc);

create table pipeline_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references pipeline_runs(id) on delete cascade,
  business_id uuid references businesses(id) on delete cascade,
  seq int not null,
  stage text not null check (stage in ('discover', 'fetch', 'extract', 'map', 'embed', 'sync', 'register', 'assign')),
  target text not null,                    -- URL, document id, etc.
  status text not null default 'pending' check (status in ('pending', 'running', 'succeeded', 'failed', 'skipped')),
  attempts int not null default 0,
  error text,
  output jsonb not null default '{}'::jsonb,
  started_at timestamptz,
  finished_at timestamptz
);
create index pipeline_steps_run_idx on pipeline_steps (run_id, seq);

-- Structured data the LLM extracted from crawled pages, waiting for review in the admin UI.
-- dataset 'profile' updates the business; vertical datasets (e.g. 'listings') write vertical tables.
create table extracted_records (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  run_id uuid references pipeline_runs(id) on delete set null,
  step_id uuid references pipeline_steps(id) on delete set null,
  dataset text not null,
  source_url text,
  data jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'applied', 'rejected')),
  applied_ref text,                        -- e.g. the listing ref it was written to
  error text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index extracted_records_business_idx on extracted_records (business_id, status, created_at desc);

create table calls (
  id text primary key,                     -- Vapi call id
  business_id uuid references businesses(id) on delete set null,
  called_number text,
  customer_number text,
  started_at timestamptz,
  ended_at timestamptz,
  duration_seconds int,
  ended_reason text,
  summary text,
  transcript text,
  recording_url text,
  cost_usd numeric(10, 4),
  created_at timestamptz not null default now()
);

-- Generic leads for any vertical; `kind` says what it is, `details` holds vertical fields.
create table leads (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  call_id text,
  kind text not null,                      -- e.g. 'landlord', 'new_customer'
  full_name text not null,
  mobile text not null,
  email text,
  summary text not null,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'new',
  created_at timestamptz not null default now()
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  call_id text,
  for_team text not null,
  caller_name text not null,
  mobile text not null,
  caller_type text,
  message text not null,
  priority text not null default 'normal',
  created_at timestamptz not null default now()
);

-- Every text/call we send (or would send, with NOTIFIER=console) is recorded here.
create table notifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references businesses(id) on delete set null,
  channel text not null check (channel in ('sms', 'voice')),
  to_number text not null,
  body text not null,
  status text not null check (status in ('logged', 'sent', 'failed')),
  provider_id text,
  error text,
  created_at timestamptz not null default now()
);

create index calls_business_idx on calls (business_id, created_at desc);
create index leads_business_idx on leads (business_id, created_at desc);
create index messages_business_idx on messages (business_id, created_at desc);
create index notifications_business_idx on notifications (business_id, created_at desc);

-- ============================================== vertical: letting_agent

create table la_properties (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  ref text not null,
  address text not null,
  area text not null,
  postcode text,
  bedrooms int not null,
  rent_pcm int not null,
  furnished text check (furnished in ('furnished', 'unfurnished', 'part-furnished')),
  available_from date,
  pets_policy text,
  council_tax_band text,
  epc text,
  features text,
  status text not null default 'available' check (status in ('available', 'let_agreed', 'withdrawn')),
  source_url text,                         -- page it was extracted from, if crawled
  updated_at timestamptz not null default now(),
  unique (business_id, ref)
);
create index la_properties_search_idx on la_properties (business_id, status, rent_pcm, bedrooms);

create table la_viewings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  property_id uuid not null references la_properties(id) on delete cascade,
  call_id text,
  slot_start timestamptz not null,
  full_name text not null,
  mobile text not null,
  email text,
  notes text,
  status text not null default 'booked',
  created_at timestamptz not null default now()
);
create index la_viewings_slot_idx on la_viewings (property_id, slot_start);

create table la_maintenance_tickets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references businesses(id) on delete cascade,
  ref text not null,
  call_id text,
  tenant_name text not null,               -- the renter reporting the issue
  mobile text not null,
  property_address text not null,
  category text not null,
  description text not null,
  urgency text not null check (urgency in ('emergency', 'urgent', 'routine')),
  vulnerable_occupants boolean not null default false,
  access_notes text,
  escalated_at timestamptz,
  status text not null default 'open',
  created_at timestamptz not null default now()
);
create index la_tickets_business_idx on la_maintenance_tickets (business_id, created_at desc);
