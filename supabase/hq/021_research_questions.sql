-- Apply only to the dedicated HQ project, after 014_research.sql.
-- Research questions (docs/architecture/hq-research.md, "Questions"): a founder asks something about Threadflo in HQ,
-- and HQ draws which parts of the product it would touch, what might break and how to fix it. Each question keeps its
-- follow-ups and, once settled, its decision. Both founders read and add to every question; these are HQ's own pages,
-- not a private chat. Everything a model wrote is a suggestion and is shown as one.
-- Additive and safe to run again. It changes nothing else. Until it is applied Research works as before and asking
-- a question says "Not set up yet".
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

create table if not exists threadflo_hq.research_questions (
  id uuid primary key,
  -- Goes up by one on every change, so two founders never write over each other.
  version integer not null default 1 check (version >= 1),
  author uuid not null,
  author_label text check (author_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  question text not null check (length(question) between 1 and 400),
  title text not null check (length(title) between 1 and 120 and title !~ '[\r\n]'),
  status text not null default 'exploring' check (status in ('exploring', 'ready', 'decided', 'parked')),
  -- [{id, why, risk}]: the map items it would touch. [{id, breaks, fix}]: what might break. [{asked, answer, by, at}]: follow-ups.
  parts jsonb not null default '[]' check (jsonb_typeof(parts) = 'array' and octet_length(parts::text) <= 16384),
  breaks jsonb not null default '[]' check (jsonb_typeof(breaks) = 'array' and octet_length(breaks::text) <= 16384),
  turns jsonb not null default '[]' check (jsonb_typeof(turns) = 'array' and octet_length(turns::text) <= 65536),
  summary text check (length(summary) <= 800),
  decision text check (length(decision) between 1 and 600),
  decided_by uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  check ((status = 'decided') = (decision is not null))
);
create index if not exists research_questions_recent on threadflo_hq.research_questions (updated_at desc) where deleted_at is null;

-- Asking HQ to draw or to reason further counts against its own hourly limit.
alter table threadflo_hq.research_limits drop constraint if exists research_limits_action_check;
alter table threadflo_hq.research_limits add constraint research_limits_action_check check (action in ('recap', 'compare', 'draw'));

-- A decision made on a question is saved as a decision note on every map item the question touches, where notes
-- from chats already live (011). Such a note has no chat connection. Skipped when 011 has not been applied.
do $$ begin
  if to_regclass('threadflo_hq.chat_notes') is not null then
    alter table threadflo_hq.chat_notes alter column connection drop not null;
  end if;
end $$;

revoke all on threadflo_hq.research_questions from public, anon, authenticated, service_role;
alter table threadflo_hq.research_questions enable row level security;
-- Who asked and what they asked never change, and the app cannot delete a row: removing a question hides it.
grant select, insert, update (version, title, status, parts, breaks, turns, summary, decision, decided_by, updated_at, deleted_at)
  on threadflo_hq.research_questions to threadflo_hq_writer;
drop policy if exists research_questions_all on threadflo_hq.research_questions;
create policy research_questions_all on threadflo_hq.research_questions for all to threadflo_hq_writer using (true) with check (true);

commit;
