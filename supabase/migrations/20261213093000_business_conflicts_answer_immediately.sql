begin;
-- Business conflicts answer immediately instead of hanging for 60 seconds.
--
-- 35 command functions and triggers report a deterministic business conflict ("the job, stock or
-- record changed; reload") with SQLSTATE 40001 (serialization_failure). PostgREST treats 40001 as a
-- transient serialization failure and retries the whole transaction inside the same HTTP request,
-- indefinitely. Because these conflicts are deterministic, every retry fails the same way: the request
-- never answers, the API gateway gives up after 60 seconds (HTTP 504, "The upstream server is timing
-- out"), and the pooled database connection keeps retrying after the client has gone.
--
-- Reproduced locally (PostgREST 14.3): two screens issuing the same piece to two karigar jobs; the
-- second screen waited 60.5 s and the connection kept looping until it was terminated. This is the
-- "60-second receipt timeout" previously reported in Production.
--
-- The conflicts are re-raised as SQLSTATE PT409, which PostgREST answers at once with HTTP 409. Only
-- the errcode literal changes in each definition; messages, checks, ACLs (CREATE OR REPLACE keeps
-- grants) and trigger bindings are untouched. The application treats PT409 and 40001 alike
-- (lib/server/conflict-code.ts). Idempotent; rollback: scripts/release/business-conflicts-rollback.sql.
do $migration$
declare
  target record;
  definition text;
  changed integer := 0;
begin
  for target in
    select p.oid, p.oid::regprocedure::text signature
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and p.prosrc ~* 'errcode\s*=\s*''40001'''
    order by 2
  loop
    definition := pg_get_functiondef(target.oid);
    execute regexp_replace(definition, 'errcode\s*=\s*''40001''', 'errcode=''PT409''', 'gi');
    changed := changed + 1;
  end loop;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc ~* 'errcode\s*=\s*''40001'''
  ) then
    raise exception 'A business conflict still uses SQLSTATE 40001';
  end if;
  raise notice 'business conflicts moved from 40001 to PT409 in % functions', changed;
end
$migration$;
notify pgrst, 'reload schema';
commit;
