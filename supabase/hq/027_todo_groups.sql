-- Apply only to the dedicated HQ project, after 024_todo_steps.sql. 025 is Pilots and 026 is Problems: none of the three needs another.
-- Groups on the to-do lists, and what done looks like (docs/architecture/hq-today.md, "Groups"). Asked for by Maadhavan,
-- 1 January 2027. Two more things kept for a to-do, beside its steps: the group it is listed under, and one or two lines
-- on what finished means.
-- Additive and safe to run again. Until it is applied the lists show as before.
-- Take a manual backup first (Supabase Free has no scheduled backups).
begin;

do $$ begin
  if to_regclass('threadflo_hq.todo_how') is null then raise exception 'Apply 024_todo_steps.sql first.'; end if;
end $$;

alter table threadflo_hq.todo_how
  -- The heading it is listed under on its founder's list, such as "Pilot". One line.
  add column if not exists topic text check (topic ~ '^[^\n\r]{1,40}$'),
  -- What finished looks like, in the founders' words.
  add column if not exists done_when text check (length(done_when) between 1 and 300);

commit;
