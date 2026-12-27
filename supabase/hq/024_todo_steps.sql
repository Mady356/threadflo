-- Apply only to the dedicated HQ project, after 008_todos.sql.
-- To-dos you can finish on Today (docs/architecture/hq-today.md, "Finishing a to-do in place"). Asked for by Maadhavan,
-- 27 December 2026. For a to-do this keeps how it gets done: its steps, or the question it asks and the answer, or a yes
-- or no. One row per to-do, only once there is something to keep.
-- Additive and safe to run again. Until it is applied to-dos work as before: a line and a tick box.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

do $$ begin
  if to_regclass('threadflo_hq.todos') is null then raise exception 'Apply 008_todos.sql first.'; end if;
end $$;

create table if not exists threadflo_hq.todo_how (
  todo uuid primary key references threadflo_hq.todos (id),
  -- steps: a list to work through. answer: a question, answered in words. choice: yes or not yet.
  ask text not null default 'steps' check (ask in ('steps', 'answer', 'choice')),
  -- [{ id, text, link, button, files: { category, count } | null, stored: [file ids], done }], at most 12. The app checks each.
  steps jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) <= 12 and pg_column_size(steps) < 32768),
  -- HQ's AI wrote these steps and no founder has accepted them yet.
  suggested boolean not null default false,
  -- When HQ's AI was last asked, for the limit on how often a day.
  suggested_at timestamptz,
  answer text check (length(answer) between 1 and 800),
  answered_by uuid,
  answered_label text check (answered_label ~ '^[a-z][a-z0-9_-]{0,29}$'),
  answered_at timestamptz,
  -- The founder who asked has read the answer.
  seen_at timestamptz,
  -- A question a founder asked because they were stuck: the to-do that waits for it.
  parent uuid references threadflo_hq.todos (id),
  updated_at timestamptz not null default clock_timestamp(),
  check ((answer is null) = (answered_at is null)),
  check (parent is null or parent <> todo)
);
create index if not exists todo_how_parent on threadflo_hq.todo_how (parent) where parent is not null;

-- "Edited by Advik · answered it": two more things that can have changed.
alter table threadflo_hq.todos drop constraint if exists todos_last_change_check;
alter table threadflo_hq.todos add constraint todos_last_change_check
  check (last_change in ('text', 'owner', 'due', 'position', 'done', 'reopened', 'steps', 'answered'));

-- An answer a founder keeps as a decision is saved beside the decisions chats add. No chat made it, so it names none (as 021 does).
do $$ begin
  if to_regclass('threadflo_hq.chat_notes') is not null then
    alter table threadflo_hq.chat_notes alter column connection drop not null;
  end if;
end $$;

revoke all on threadflo_hq.todo_how from public, anon, authenticated, service_role;
alter table threadflo_hq.todo_how enable row level security;
-- The app cannot delete a row.
grant select, insert, update on threadflo_hq.todo_how to threadflo_hq_writer;
drop policy if exists todo_how_all on threadflo_hq.todo_how;
create policy todo_how_all on threadflo_hq.todo_how for all to threadflo_hq_writer using (true) with check (true);

commit;
