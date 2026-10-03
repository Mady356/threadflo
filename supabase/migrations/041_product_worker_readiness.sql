begin;
create table public.product_worker_heartbeats (
 worker_id text primary key, version text not null, capabilities jsonb not null,
 last_seen timestamptz not null default now()
);
alter table product_worker_heartbeats enable row level security;
revoke all on product_worker_heartbeats from public,anon,authenticated;
grant select,insert,update on product_worker_heartbeats to service_role;
create function public.product_capture_readiness() returns jsonb
language sql stable security invoker set search_path=pg_catalog,public as $$
 select jsonb_build_object('database',true,'schema',jsonb_build_object(
  'finalization',to_regprocedure('public.finalize_product_photo(uuid,uuid,uuid,uuid,jsonb,jsonb,integer,jsonb)') is not null,
  'profileCas',to_regprocedure('public.save_clothing_profile(uuid,uuid,integer,jsonb)') is not null,
  'claim',exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='claim_capture_job'),
  'publish',exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='publish_garment_job'),
  'bindings',to_regclass('public.product_profile_bindings') is not null,
  'receipts',to_regclass('public.purchase_invoice_receipts') is not null));
$$;
revoke all on function product_capture_readiness() from public,anon,authenticated;
grant execute on function product_capture_readiness() to service_role;
-- A partial result is reviewable, but failed model stages may be explicitly
-- retried using the SAME queue row and retained successful outputs.
create or replace function public.retry_garment_job(p_business uuid,p_id uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update visual_pipeline_runs set status='queued',next_attempt_at=clock_timestamp()+make_interval(secs=>least(60,power(2,attempts)::integer)),completed_at=null
 where id=p_id and business_id=p_business and lease_protocol=1 and attempts<3 and error is distinct from 'sources_changed'
  and (status='failed' or (status='needs_review' and exists(select 1 from jsonb_array_elements(stages) s where s->>'status'='failed')));
 return found;
end $$;
revoke all on function retry_garment_job(uuid,uuid) from public,anon,authenticated;
grant execute on function retry_garment_job(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
