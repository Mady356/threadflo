begin;
-- Keep the business calendar helpers server-only.
--
-- 20261213090000_business_timezone_calendar added public.business_timezone(uuid) and
-- public.business_today(uuid) as SECURITY DEFINER functions and granted EXECUTE to
-- authenticated. Through the API that let any signed-in user read any branch's
-- configured timezone, and it broke the chain rule that integration additions add no
-- client-callable function. Founder decision (18 Dec 2026): restrict both to the
-- server.
--
-- Nothing a client can reach depends on the grant. On a database built from the full
-- chain, every function that calls either helper is either SECURITY DEFINER (runs as
-- its owner) or executable only by service_role. The three column defaults that use
-- business_today(null) (sale_entries.sale_date, job_issue_slips.issue_date,
-- job_receive_records.received_date) are on tables that anon and authenticated cannot
-- insert into.
--
-- This is a forward migration, so it applies whether or not 20261213090000 has already
-- run on a hosted database. Rollback: grant execute on both functions to authenticated.

revoke execute on function public.business_timezone(uuid) from public, anon, authenticated;
revoke execute on function public.business_today(uuid) from public, anon, authenticated;
grant execute on function public.business_timezone(uuid) to service_role;
grant execute on function public.business_today(uuid) to service_role;

commit;
