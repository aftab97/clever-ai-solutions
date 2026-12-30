-- JobServe applications: Aftab's own job search, separate from the receptionist product.
-- Service: packages/jobserve (Cloud Run job cas-jobserve). Docs: docs/jobserve.md.

create table jobserve_cvs (
  id uuid primary key default gen_random_uuid(),
  name text not null,                       -- e.g. 'Aftab Alam CV React'; the model picks the closest base CV per job
  source_id text unique,                    -- the file in the CV bucket this is a copy of (refreshed at each run); null = uploaded by hand
  modified text,
  active boolean not null default true,     -- false once the file is no longer in the bucket; kept so old applications still name it
  docx bytea not null,
  text text not null,
  created_at timestamptz not null default now()
);

create table jobserve_runs (
  id uuid primary key default gen_random_uuid(),
  slot text unique,                         -- '2027-01-04 17:00' for scheduled runs (one run per slot); null = started by hand
  mode text not null check (mode in ('test', 'live')),
  only_job text,                            -- a JobServe link, short code or id: do just that job
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'blocked', 'failed')),
  counts jsonb not null default '{}',
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  emailed_at timestamptz
);

create table jobserve_jobs (
  jobserve_id text primary key,             -- JobServe's own job id
  title text not null default '',
  agency text,
  location_salary text,
  job_type text,
  posted text,
  description text,
  keywords text[] not null default '{}',
  apply_mode text not null check (apply_mode in ('onsite', 'external', 'unknown')),
  -- found → test_ready (test mode) or submitting → submitted / unconfirmed / rejected. 'rejected' = JobServe gave the form
  -- back, so nothing was sent and it can be tried again. 'submitting', 'submitted' and 'unconfirmed' are never retried.
  status text not null default 'found' check (status in
    ('found', 'skipped', 'needs_answer', 'test_ready', 'submitting', 'submitted', 'unconfirmed', 'rejected', 'error')),
  reason text,
  fit int,
  cv_id uuid references jobserve_cvs(id) on delete set null,
  cv_docx bytea,                            -- the tailored CV used for this job
  cv_changes jsonb,
  skills jsonb,                             -- the advert's skills: covered / dropped / missing
  cover_letter text,
  form jsonb,                               -- the fields the form asked for
  answers jsonb,                            -- question code → answer given
  result_text text,                         -- what JobServe showed after Apply
  attempts int not null default 0,
  run_id uuid references jobserve_runs(id) on delete set null,
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobserve_jobs_same on jobserve_jobs (lower(title), lower(agency));
create index jobserve_jobs_updated on jobserve_jobs (updated_at desc);

-- Every question any form has asked. `answer` is only needed for questions the preset answers don't cover.
create table jobserve_questions (
  code text not null,
  label text not null,
  type text not null,
  options jsonb,
  required boolean not null default false,
  known boolean not null default false,
  answer text,
  times_seen int not null default 1,
  example_job text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (code, label)
);

-- Skills adverts ask for that aren't in the CVs. Used in a CV only once Aftab says he has them and where he used them.
create table jobserve_skills (
  key text primary key,                     -- lower case
  skill text not null,
  times_asked int not null default 1,
  example_job text,
  has boolean,                              -- null = not answered yet
  where_used text,
  last_seen timestamptz not null default now()
);

-- The service's own log, served by /api/ops/jobserve (kept apart from the receptionist's logs).
create table jobserve_events (
  id bigint generated always as identity primary key,
  run_id uuid references jobserve_runs(id) on delete cascade,
  jobserve_id text,
  level text not null default 'info' check (level in ('info', 'warn', 'error')),
  event text not null,
  message text not null,
  data jsonb,
  at timestamptz not null default now()
);
create index jobserve_events_at on jobserve_events (at desc);
create index jobserve_events_run on jobserve_events (run_id, id);

-- What the page looked like when something needed explaining (errors, unclear results, blocks) and after each Apply.
create table jobserve_snapshots (
  id bigint generated always as identity primary key,
  run_id uuid references jobserve_runs(id) on delete cascade,
  jobserve_id text,
  event text not null,
  url text,
  title text,
  text text,
  screenshot bytea,                         -- JPEG; only kept when the outcome wasn't a clear success, and cleared after 30 days
  at timestamptz not null default now()
);
create index jobserve_snapshots_job on jobserve_snapshots (jobserve_id, id);

-- Personal data (CVs, answers): no access through Supabase's public API roles. The app connects as the owner.
alter table jobserve_cvs enable row level security;
alter table jobserve_runs enable row level security;
alter table jobserve_jobs enable row level security;
alter table jobserve_questions enable row level security;
alter table jobserve_events enable row level security;
alter table jobserve_snapshots enable row level security;
alter table jobserve_skills enable row level security;
