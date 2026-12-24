-- Apply only to the dedicated HQ project or the explicitly approved synthetic pilot, after 013.
-- Research (docs/architecture/hq-research.md): recaps founders make from their own Claude and ChatGPT exports. Only the recap a
-- founder approved is stored. The export never reaches HQ, and a chat's text is never stored.
-- Additive and safe to run again. Until it is applied the Research page shows only what connected chats saved.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

do $$ begin
  if to_regclass('threadflo_hq.chat_recaps') is null then
    raise exception 'Apply 013_chat_recaps.sql first.';
  end if;
end $$;

create table if not exists threadflo_hq.research_entries (
  id uuid primary key,
  author uuid not null,
  author_label text check (author_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  source text not null check (source in ('claude', 'chatgpt', 'claude-code')),
  -- The chat's id in its app's export, so importing the same chat again replaces its recap.
  ref text not null check (ref ~ '^[A-Za-z0-9_-]{8,100}$'),
  chat_date date,
  title text not null check (length(title) between 1 and 120 and title !~ '[\r\n]'),
  topic text check (length(topic) between 1 and 60 and topic !~ '[\r\n]'),
  component text check (length(component) between 1 and 120),
  summary text not null check (length(summary) between 1 and 600),
  decisions jsonb not null default '[]' check (jsonb_typeof(decisions) = 'array' and octet_length(decisions::text) <= 8192),
  ideas jsonb not null default '[]' check (jsonb_typeof(ideas) = 'array' and octet_length(ideas::text) <= 8192),
  questions jsonb not null default '[]' check (jsonb_typeof(questions) = 'array' and octet_length(questions::text) <= 8192),
  -- Only its author and their connected chats can read it, unless the author shares it with the other founder.
  shared boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  unique (author, source, ref)
);
create index if not exists research_entries_recent on threadflo_hq.research_entries (updated_at) where deleted_at is null;

-- How often a founder asked the outside model, in the current hour.
create table if not exists threadflo_hq.research_limits (
  founder uuid not null,
  action text not null check (action in ('recap', 'compare')),
  window_start timestamptz not null default clock_timestamp(),
  used integer not null default 1 check (used >= 1),
  primary key (founder, action)
);

revoke all on threadflo_hq.research_entries, threadflo_hq.research_limits from public, anon, authenticated, service_role;
alter table threadflo_hq.research_entries enable row level security;
alter table threadflo_hq.research_limits enable row level security;
-- Whose recap it is and which chat it is about never change, and the app cannot delete a row. Deleting in HQ empties its text.
grant select, insert, update (author_label, chat_date, title, topic, component, summary, decisions, ideas, questions, shared, updated_at, deleted_at)
  on threadflo_hq.research_entries to threadflo_hq_writer;
grant select, insert, update (window_start, used) on threadflo_hq.research_limits to threadflo_hq_writer;
drop policy if exists research_entries_all on threadflo_hq.research_entries;
create policy research_entries_all on threadflo_hq.research_entries for all to threadflo_hq_writer using (true) with check (true);
drop policy if exists research_limits_all on threadflo_hq.research_limits;
create policy research_limits_all on threadflo_hq.research_limits for all to threadflo_hq_writer using (true) with check (true);

commit;
