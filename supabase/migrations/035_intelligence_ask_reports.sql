begin;
alter table company_entities add column if not exists reporting_timezone text;
alter table intelligence_threads drop constraint if exists intelligence_threads_domain_check;
alter table intelligence_threads add constraint intelligence_threads_domain_check check(domain in ('business','purchase','sales','production','inventory'));
alter table intelligence_threads add column if not exists context jsonb not null default '{}';
alter table intelligence_threads add column if not exists title_edited boolean not null default false;
alter table intelligence_threads add column if not exists lifecycle_version integer not null default 0;
alter table intelligence_runs add column if not exists request_hash text;
alter table intelligence_runs add column if not exists context jsonb not null default '{}';
alter table intelligence_proposals add column if not exists basis jsonb not null default '{"kind":"user_amount"}';
create table if not exists intelligence_report_runs(
 id uuid primary key,business_id uuid not null references businesses(id),user_id uuid not null references auth.users(id),
 entity_id uuid not null references company_entities(id),definition jsonb not null,result jsonb not null,created_at timestamptz not null default now()
);
alter table intelligence_report_runs enable row level security;
revoke all on intelligence_report_runs from public,anon,authenticated;
grant select,insert,update,delete on intelligence_report_runs to service_role;
create index if not exists intelligence_report_runs_owner on intelligence_report_runs(business_id,user_id,entity_id,created_at desc);
alter table intelligence_reports add column if not exists updated_at timestamptz not null default now();
alter table intelligence_reports add column if not exists origin text not null default 'reports';
create or replace function intelligence_archive_invalidate() returns trigger language plpgsql set search_path=public as $$
begin
 if new.archived is distinct from old.archived or new.deleted_at is distinct from old.deleted_at then new.lifecycle_version:=old.lifecycle_version+1;end if;
 if new.archived and not old.archived then
  update intelligence_proposals set status='discarded' where thread_id=new.id and status in ('ready','awaiting');
 end if;
 return new;
end $$;
drop trigger if exists intelligence_archive_invalidate on intelligence_threads;
create trigger intelligence_archive_invalidate before update of archived,deleted_at on intelligence_threads for each row execute function intelligence_archive_invalidate();
-- All financial application continues through 029's locked, immutable-proposal RPC.
-- No historic messages, report definitions, purchase documents or audit are rewritten.
create or replace function public.intelligence_proposal_command(p_business uuid,p_actor uuid,p_id uuid,p_command text,p_rules text,p_expected jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p intelligence_proposals%rowtype;r purchase_invoice_receipts%rowtype;t intelligence_threads%rowtype;actor_role text;v_result jsonb;
begin
 select * into p from intelligence_proposals where id=p_id and business_id=p_business;
 if not found then raise exception 'proposal_not_found';end if;
 select * into t from intelligence_threads where id=p.thread_id for update;
 select * into p from intelligence_proposals where id=p_id for update;
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','purchase') then raise exception 'permission_revoked';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'location_permission_revoked';end if;
 if actor_role not in ('owner','admin','manager') and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.entity_id and permissions->>'view'='true' and coalesce(permissions->>'purchase_entry','true')<>'false') then raise exception 'location_permission_revoked';end if;
 if p.requester<>p_actor and (actor_role not in ('owner','admin','manager') or p.shared_at is null) then raise exception 'private_proposal';end if;
 if p_command='apply' and (p.after_document is distinct from p_expected or p.rules<>p_rules) then raise exception 'approval_tampered_or_rules_changed';end if;
 if p.status='applied' then return p.result;end if;
 if t.deleted_at is not null or t.archived or p.status not in ('ready','awaiting') then raise exception 'proposal_not_executable';end if;
 if p_command in ('discard','request') then
  if p.requester<>p_actor then raise exception 'requester_required';end if;
  update intelligence_proposals set status=case when p_command='discard' then 'discarded' else 'awaiting' end,shared_at=case when p_command='request' then now() else shared_at end where id=p.id;
  return jsonb_build_object('status',case when p_command='discard' then 'discarded' else 'awaiting' end);
 end if;
 if p_command='decline' then
  if actor_role not in ('owner','admin','manager') or p.status<>'awaiting' then raise exception 'approver_required';end if;
  update intelligence_proposals set status='declined',approver=p_actor where id=p.id;return jsonb_build_object('status','declined');
 end if;
 if p_command<>'apply' or actor_role not in ('owner','admin','manager') then raise exception 'approver_required';end if;
 if p.after_document is distinct from p_expected or p.rules<>p_rules then raise exception 'approval_tampered_or_rules_changed';end if;
 if p.expires_at<now() then update intelligence_proposals set status='expired' where id=p.id;return jsonb_build_object('status','expired');end if;
 select * into r from purchase_invoice_receipts where purchase_id=p.purchase_id and business_id=p_business for update;
 if not found or r.stage<>'received' or r.document is distinct from p.before_document then
  update intelligence_proposals set status='stale' where id=p.id;return jsonb_build_object('status','stale');
 end if;
 if r.document->'h'->>'company_entity_id'<>p.entity_id::text then raise exception 'location_changed';end if;
 -- Defense in depth: exactly one writable field. Source, stock and lifecycle immutable.
 if (p.after_document #- '{h,freight}') is distinct from (r.document #- '{h,freight}') then raise exception 'unsupported_change';end if;
 if (p.after_document->'h'->>'freight')::numeric<0 then raise exception 'invalid_delivery';end if;
 update purchase_invoice_receipts set document=p.after_document where purchase_id=p.purchase_id;
 update purchase_entries set subtotal=(p.after_totals->>'taxable')::numeric,tax_total=(p.after_totals->>'tax')::numeric,total=(p.after_totals->>'total')::numeric,
 raw_ocr_payload=jsonb_set(coalesce(raw_ocr_payload,'{}'::jsonb),'{voucher_document}',p.after_document) where id=p.purchase_id;
 v_result:=jsonb_build_object('status','applied','operationId',p.id,'purchaseId',p.purchase_id,'after',p.after_totals,'stage','received','posted',false);
 update intelligence_proposals set status='applied',approver=p_actor,applied_at=now(),result=v_result where id=p.id;
 insert into intelligence_audit(operation_id,business_id,entity_id,purchase_id,requester,approver,before_totals,after_totals,result)
 values(p.id,p.business_id,p.entity_id,p.purchase_id,p.requester,p_actor,p.before_totals,p.after_totals,v_result);
 return v_result;
end $$;
revoke all on function public.intelligence_proposal_command(uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.intelligence_proposal_command(uuid,uuid,uuid,text,text,jsonb) to service_role;
create or replace function intelligence_search_threads(p_business uuid,p_actor uuid,p_entity uuid,p_search text,p_archived boolean,p_domains text[],p_offset integer) returns jsonb language sql stable security invoker set search_path=public as $$
 select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from (
 select t.* from intelligence_threads t where t.business_id=p_business and t.user_id=p_actor and t.entity_id=p_entity and t.deleted_at is null and t.archived=p_archived and t.domain=any(p_domains)
 and (position(lower(left(p_search,100)) in lower(t.title))>0 or exists(select 1 from intelligence_runs r where r.thread_id=t.id and position(lower(left(p_search,100)) in lower(r.question))>0))
 order by t.pinned desc,t.updated_at desc,t.id limit 40 offset greatest(0,least(p_offset,100000))
 ) t
$$;
revoke all on function intelligence_search_threads(uuid,uuid,uuid,text,boolean,text[],integer) from public,anon,authenticated;
grant execute on function intelligence_search_threads(uuid,uuid,uuid,text,boolean,text[],integer) to service_role;
create or replace function intelligence_recent_runs(p_business uuid,p_actor uuid) returns bigint language sql stable security invoker set search_path=public as $$
 select count(*) from intelligence_runs r join intelligence_threads t on t.id=r.thread_id where t.business_id=p_business and t.user_id=p_actor and r.created_at>now()-interval '1 minute'
$$;
revoke all on function intelligence_recent_runs(uuid,uuid) from public,anon,authenticated;
grant execute on function intelligence_recent_runs(uuid,uuid) to service_role;
notify pgrst,'reload schema';
-- One SQL statement snapshot for each report's contributing records. This avoids
-- offset pagination skipping/duplicating rows while another operator posts.
create or replace function intelligence_report_source(p_business uuid,p_group uuid,p_entity uuid,p_family text,p_from date,p_to date)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;
begin
 if not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'report_scope_invalid';end if;
 if p_family='sales' then
  with bills as (select * from sale_entries where business_group_id=p_group and company_entity_id=p_entity and status in ('confirmed','returned') and sale_date between p_from and p_to order by id limit 20001),
  visits as (select v.* from sales_visits v where v.business_id=p_business and v.company_entity_id=p_entity and v.id in(select sales_visit_id from bills)),
  lines as (select l.* from sales_visit_lines l where l.visit_id in(select id from visits) order by l.id limit 20001)
  select jsonb_build_object('sales',coalesce((select jsonb_agg(to_jsonb(b)) from bills b),'[]'::jsonb),'visits',coalesce((select jsonb_agg(to_jsonb(v)) from visits v),'[]'::jsonb),'lines',coalesce((select jsonb_agg(to_jsonb(l)) from lines l),'[]'::jsonb)) into result;
 elsif p_family='purchases' then
  select jsonb_build_object('receipts',coalesce(jsonb_agg(t.row),'[]'::jsonb)) into result from (
   select to_jsonb(r)||jsonb_build_object('entry',to_jsonb(p)) row from purchase_invoice_receipts r join purchase_entries p on p.id=r.purchase_id
   where r.business_id=p_business and r.document->'h'->>'company_entity_id'=p_entity::text and p.business_group_id=p_group and p.company_entity_id=p_entity order by r.purchase_id limit 20001
  ) t;
 elsif p_family='stock' then
  select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)) into result from (select * from inventory_units where company_entity_id=p_entity order by id limit 20001)t;
 elsif p_family='jobs' then
  select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)) into result from (select * from production_jobs where company_entity_id=p_entity and business_group_id=p_group order by id limit 20001)t;
 elsif p_family='payments' then
  select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb)) into result from (select * from sales_visits where business_id=p_business and company_entity_id=p_entity and status='confirmed' order by id limit 20001)t;
 else raise exception 'unsupported_report_family';end if;
 if exists(select 1 from jsonb_each(result) v where jsonb_array_length(v.value)>20000) then raise exception 'report_scope_too_large';end if;
 return result;
end $$;
revoke all on function intelligence_report_source(uuid,uuid,uuid,text,date,date) from public,anon,authenticated;
grant execute on function intelligence_report_source(uuid,uuid,uuid,text,date,date) to service_role;
commit;
