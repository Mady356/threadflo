begin;
create table if not exists public.intelligence_threads(
 id uuid primary key,business_id uuid not null references businesses(id),user_id uuid not null references auth.users(id),
 entity_id uuid not null references company_entities(id),domain text not null check(domain in ('purchase','sales')),
 title text not null check(length(title) between 1 and 160),pinned boolean not null default false,archived boolean not null default false,
 deleted_at timestamptz,record_id uuid,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index if not exists intelligence_threads_owner on intelligence_threads(business_id,user_id,updated_at desc);
create table if not exists public.intelligence_runs(
 id uuid primary key,thread_id uuid not null references intelligence_threads(id),question text not null check(length(question) between 1 and 4000),
 status text not null default 'running' check(status in ('running','completed','failed','interrupted')),answer jsonb,
 created_at timestamptz not null default now(),finished_at timestamptz
);
create index if not exists intelligence_runs_thread on intelligence_runs(thread_id,created_at);
create table if not exists public.intelligence_proposals(
 id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses(id),entity_id uuid not null references company_entities(id),
 thread_id uuid not null references intelligence_threads(id),run_id uuid references intelligence_runs(id),requester uuid not null references auth.users(id),
 purchase_id uuid not null references purchase_entries(id),capability text not null check(capability='purchase.delivery'),
 before_document jsonb not null,after_document jsonb not null,before_totals jsonb not null,after_totals jsonb not null,
 rules text not null,status text not null default 'ready' check(status in ('ready','awaiting','applied','discarded','declined','stale','expired')),
 expires_at timestamptz not null default now()+interval '15 minutes',created_at timestamptz not null default now(),shared_at timestamptz,approver uuid,applied_at timestamptz,result jsonb,
 unique(run_id)
);
create index if not exists intelligence_proposals_pending on intelligence_proposals(business_id,entity_id,status);
create table if not exists public.intelligence_audit(
 operation_id uuid primary key, business_id uuid not null references businesses(id),entity_id uuid not null references company_entities(id),
 purchase_id uuid not null references purchase_entries(id),requester uuid not null,approver uuid not null,
 before_totals jsonb not null,after_totals jsonb not null,result jsonb not null,created_at timestamptz not null default now()
);
create index if not exists intelligence_audit_record on intelligence_audit(business_id,purchase_id,created_at);
create table if not exists public.intelligence_reports(
 id uuid primary key,business_id uuid not null references businesses(id),user_id uuid not null references auth.users(id),
 entity_id uuid not null references company_entities(id),title text not null,definition jsonb not null,created_at timestamptz not null default now()
);
do $$ declare t text;begin
 foreach t in array array['intelligence_threads','intelligence_runs','intelligence_proposals','intelligence_audit','intelligence_reports'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;

-- One transaction: exact preview, current permissions, current record, mutation,
-- approval, audit and result. The model never calls this function.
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
 if p.status='applied' then return p.result;end if;
 if t.deleted_at is not null or p.status not in ('ready','awaiting') then raise exception 'proposal_not_executable';end if;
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

create or replace function public.intelligence_delete_thread(p_business uuid,p_actor uuid,p_thread uuid) returns void language plpgsql security invoker set search_path=public as $$
begin
 perform 1 from intelligence_threads where id=p_thread and business_id=p_business and user_id=p_actor for update;
 if not found then raise exception 'private_thread';end if;
 update intelligence_threads set deleted_at=now() where id=p_thread;
 update intelligence_proposals set status='discarded' where thread_id=p_thread and status in ('ready','awaiting');
 update intelligence_runs set status='interrupted',answer=null where thread_id=p_thread and status='running';
 delete from intelligence_runs where thread_id=p_thread and id not in(select run_id from intelligence_proposals where run_id is not null);
 -- Proposal/audit rows remain independently retained; messages become inaccessible.
end $$;
revoke all on function public.intelligence_delete_thread(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.intelligence_delete_thread(uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
