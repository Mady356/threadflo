-- Apply only to the dedicated HQ project, after 022_sales_send.sql.
-- HQ improves itself (docs/architecture/hq-improve.md). Decided by Maadhavan, 26 December 2026: HQ may look for
-- improvements every night, keep what it learnt, and build and merge small ones by itself. It does nothing until a
-- founder switches it on in HQ → Work, and it works under that founder's permission, on the one Mac they chose.
-- Additive and safe to run again. Until it is applied Work says "Not set up yet" there, and nothing else changes.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

-- One row: what HQ may do by itself, who allowed it, and why HQ stopped by itself.
create table if not exists threadflo_hq.improve_settings (
  id boolean primary key default true check (id),
  -- off: nothing starts by itself. suggest: HQ looks every night and suggests. run: it also builds small ones itself.
  mode text not null default 'off' check (mode in ('off', 'suggest', 'run')),
  -- The founder who allowed it, and their own Mac. HQ's jobs run on no other.
  founder uuid not null,
  founder_label text check (founder_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  device uuid references threadflo_hq.worker_devices (id),
  at timestamptz not null default clock_timestamp(),
  -- HQ stopped by itself: the reason, since when, and the job that showed it. Only a founder starts it again.
  held text check (held ~ '^[a-z][a-z0-9_]{0,63}$'),
  held_at timestamptz,
  held_goal uuid,
  check (mode = 'off' or device is not null),
  check ((held is null) = (held_at is null))
);

-- One night's look: which part of the app, the read-only job that judged it, and what came of it.
create table if not exists threadflo_hq.improve_nights (
  id uuid primary key,
  -- The day in India.
  day date not null,
  -- A founder pressed "Look now". Empty when HQ started it.
  asked_by uuid,
  component text check (length(component) between 3 and 100),
  -- The read-only job. Empty when every part has an open one already.
  look uuid,
  state text not null default 'looking' check (state in ('looking', 'reading', 'done')),
  -- How often HQ tried to read the results, and since when it is on it now.
  tries integer not null default 0 check (tries between 0 and 9),
  -- What could not be done, as a code. Empty when all of it was.
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,63}$'),
  summary text check (length(summary) between 1 and 400),
  started_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  finished_at timestamptz,
  check ((state = 'done') = (finished_at is not null))
);
-- HQ starts by itself once a day, whatever happens at the same moment.
create unique index if not exists improve_nights_once on threadflo_hq.improve_nights (day) where asked_by is null;
create index if not exists improve_nights_recent on threadflo_hq.improve_nights (started_at desc);

-- An improvement HQ suggests. It becomes an ordinary job when a founder presses Build it, or, when it is small and HQ
-- may, by itself (own).
create table if not exists threadflo_hq.improve_ideas (
  id uuid primary key,
  night uuid not null references threadflo_hq.improve_nights (id),
  component text not null check (length(component) between 3 and 100),
  title text not null check (length(title) between 1 and 100 and title !~ '[\r\n]'),
  why text not null check (length(why) between 1 and 300),
  change text not null check (length(change) between 1 and 600),
  small boolean not null,
  state text not null default 'open' check (state in ('open', 'queued', 'dismissed')),
  goal uuid unique,
  own boolean not null default false,
  -- Who pressed Build it or Not this, and why not. HQ reads the reason before it suggests again.
  by_founder uuid,
  note text check (length(note) between 1 and 300),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((state = 'queued') = (goal is not null)),
  check (not own or state = 'queued')
);
create index if not exists improve_ideas_open on threadflo_hq.improve_ideas (created_at desc) where state = 'open';

-- What HQ has learnt. The agents that plan, build and review later jobs read the ones about their part of the app.
create table if not exists threadflo_hq.improve_lessons (
  id uuid primary key,
  -- Empty: it holds for every job.
  component text check (length(component) between 3 and 100),
  text text not null check (length(text) between 1 and 240 and text !~ '[\r\n]'),
  because text not null check (length(because) between 1 and 240),
  -- How often HQ came to the same lesson.
  seen integer not null default 1 check (seen >= 1),
  night uuid references threadflo_hq.improve_nights (id),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  -- Set when it no longer counts. retired_by is empty when HQ itself replaced it.
  retired_at timestamptz,
  retired_by uuid,
  check (retired_by is null or retired_at is not null)
);
create index if not exists improve_lessons_live on threadflo_hq.improve_lessons (updated_at desc) where retired_at is null;

-- Two more things founders are told: HQ merged something by itself, and HQ stopped by itself.
alter table threadflo_hq.worker_notices drop constraint if exists worker_notices_kind_check;
alter table threadflo_hq.worker_notices add constraint worker_notices_kind_check
  check (kind in ('plan_ready', 'confirm', 'result', 'failed', 'improved', 'held'));

revoke all on threadflo_hq.improve_settings, threadflo_hq.improve_nights, threadflo_hq.improve_ideas, threadflo_hq.improve_lessons
  from public, anon, authenticated, service_role;
alter table threadflo_hq.improve_settings enable row level security;
alter table threadflo_hq.improve_nights enable row level security;
alter table threadflo_hq.improve_ideas enable row level security;
alter table threadflo_hq.improve_lessons enable row level security;

-- The app cannot delete a row: what HQ suggested, did and learnt stays on record. A lesson's or an idea's words never change.
grant select, insert, update (mode, founder, founder_label, device, at, held, held_at, held_goal) on threadflo_hq.improve_settings to threadflo_hq_writer;
grant select, insert, update (look, state, tries, problem, summary, read_at, finished_at) on threadflo_hq.improve_nights to threadflo_hq_writer;
grant select, insert, update (state, goal, own, by_founder, note, updated_at) on threadflo_hq.improve_ideas to threadflo_hq_writer;
grant select, insert, update (seen, updated_at, retired_at, retired_by) on threadflo_hq.improve_lessons to threadflo_hq_writer;

drop policy if exists improve_settings_all on threadflo_hq.improve_settings;
create policy improve_settings_all on threadflo_hq.improve_settings for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists improve_nights_all on threadflo_hq.improve_nights;
create policy improve_nights_all on threadflo_hq.improve_nights for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists improve_ideas_all on threadflo_hq.improve_ideas;
create policy improve_ideas_all on threadflo_hq.improve_ideas for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists improve_lessons_all on threadflo_hq.improve_lessons;
create policy improve_lessons_all on threadflo_hq.improve_lessons for all to threadflo_hq_writer using (true) with check (true);

commit;
