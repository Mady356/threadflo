begin;
-- Tombstones preserve evidence and fence old tabs/outboxes. No original is deleted.
create table public.purchase_draft_discards (
 business_id uuid not null references businesses(id), draft_id text not null,
 user_id uuid not null references auth.users(id), draft_key text not null,
 discarded_at timestamptz not null default now(), document jsonb not null,
 primary key(business_id,draft_id)
);
alter table purchase_draft_discards enable row level security;
revoke all on purchase_draft_discards from public,anon,authenticated;
grant select,insert on purchase_draft_discards to service_role;
create table purchase_draft_removed_lines(business_id uuid not null,draft_id text not null,line_id text not null,removed_at timestamptz not null default now(),primary key(business_id,draft_id,line_id));
alter table purchase_draft_removed_lines enable row level security;
revoke all on purchase_draft_removed_lines from public,anon,authenticated;
grant select,insert on purchase_draft_removed_lines to service_role;

create function public.guard_discarded_purchase() returns trigger language plpgsql set search_path=public as $$
declare identity text;l jsonb;
begin
 identity:=new.document->>'id';
 if tg_table_name='voucher_drafts' and new.document->>'form'<>'pe' then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(new.business_id::text||identity,40));
 if exists(select 1 from purchase_draft_discards where business_id=new.business_id and draft_id=identity) then raise exception 'purchase_draft_discarded';end if;
 if exists(select 1 from purchase_draft_removed_lines r,jsonb_array_elements(new.document->'lines') n where r.business_id=new.business_id and r.draft_id=identity and r.line_id=n->>'id') then raise exception 'purchase_line_removed';end if;
 if tg_table_name='voucher_drafts' and tg_op='UPDATE' then
  if old.document->>'id' is distinct from identity then raise exception 'draft_identity_changed';end if;
  for l in select value from jsonb_array_elements(old.document->'lines') loop
   if not exists(select 1 from jsonb_array_elements(new.document->'lines') n where n->>'id'=l->>'id') then
    insert into purchase_draft_removed_lines(business_id,draft_id,line_id) values(new.business_id,identity,l->>'id') on conflict do nothing;
    update visual_pipeline_runs set status='failed',claim_token=null,lease_until=null,error='cancelled_by_user',completed_at=now() where business_id=new.business_id and status in ('queued','processing') and capture_run_id in
    (select r.id from capture_runs r join clothing_profiles p on p.id=r.profile_id where p.business_id=new.business_id and p.user_id=new.user_id and p.target_type='draft' and p.target_id=identity and p.line_id=l->>'id');
   end if;
  end loop;
 end if;
 return new;
end;$$;
create trigger guard_discarded_purchase before insert or update on voucher_drafts for each row execute function guard_discarded_purchase();
create trigger guard_discarded_purchase before insert or update on purchase_invoice_receipts for each row execute function guard_discarded_purchase();

create function public.guard_private_capture_target() returns trigger language plpgsql set search_path=public as $$
begin
 if new.target_type<>'draft' then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(new.business_id::text||new.target_id,40));
 if exists(select 1 from purchase_draft_discards where business_id=new.business_id and draft_id=new.target_id) then raise exception 'purchase_draft_discarded';end if;
 if tg_table_name='clothing_profiles' and new.target_id not like 'item:%' and exists(select 1 from voucher_drafts where business_id=new.business_id and user_id=new.user_id and document->>'id'=new.target_id)
 and not exists(select 1 from voucher_drafts d,jsonb_array_elements(d.document->'lines') l where d.business_id=new.business_id and d.user_id=new.user_id and d.document->>'id'=new.target_id and l->>'id'=new.line_id) then raise exception 'purchase_line_removed';end if;
 return new;
end;$$;
create trigger guard_private_capture_target before insert or update on clothing_profiles for each row execute function guard_private_capture_target();
create trigger guard_private_capture_target before insert or update on capture_assets for each row execute function guard_private_capture_target();

-- Invoice jobs have no clothing profile. Fence their source targets as well.
create function guard_discarded_invoice_run() returns trigger language plpgsql set search_path=public as $$
declare target text;
begin
 if new.mode<>'invoice' then return new;end if;
 if new.status='failed' and new.error='cancelled_by_user' then return new;end if;
 for target in select distinct a.target_id from capture_assets a where a.id=any(new.asset_ids) and a.business_id=new.business_id and a.target_type='draft' order by a.target_id loop
  perform pg_advisory_xact_lock(hashtextextended(new.business_id::text||target,40));
  if exists(select 1 from purchase_draft_discards where business_id=new.business_id and draft_id=target) then raise exception 'purchase_draft_discarded';end if;
 end loop;
 return new;
end;$$;
create trigger guard_discarded_invoice_run before insert or update on capture_runs for each row execute function guard_discarded_invoice_run();

create function public.discard_purchase_draft(p_business uuid,p_actor uuid,p_key text,p_id text,p_check boolean default false)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare d voucher_drafts%rowtype;receipt purchase_invoice_receipts%rowtype;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) then raise exception 'draft_access_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_id,0));
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_id,40));
 if exists(select 1 from purchase_draft_discards where business_id=p_business and draft_id=p_id and user_id=p_actor and draft_key=p_key) then return jsonb_build_object('discarded',true);end if;
 select * into d from voucher_drafts where business_id=p_business and user_id=p_actor and draft_key=p_key and document->>'id'=p_id for update;
 if not found or d.document->>'form'<>'pe' then raise exception 'draft_not_found';end if;
 select * into receipt from purchase_invoice_receipts where business_id=p_business and (draft_id::text=p_id or purchase_id::text=p_id or document->>'id'=p_id) limit 1;
 if found or coalesce((d.document->>'confirmed')::boolean,false) or nullif(d.document->>'recordId','') is not null or coalesce(d.document->'posted','{}'::jsonb)<>'{}'::jsonb then raise exception 'draft_has_downstream_effects';end if;
 if exists(select 1 from purchase_entries e join business_groups g on g.id=e.business_group_id where (g.id=p_business or g.auth_business_id=p_business) and (e.id::text=p_id or e.raw_ocr_payload#>>'{voucher_document,id}'=p_id)) then raise exception 'draft_has_downstream_effects';end if;
 if p_check then return jsonb_build_object('eligible',true,'document',d.document);end if;
 insert into purchase_draft_discards(business_id,draft_id,user_id,draft_key,document) values(p_business,p_id,p_actor,p_key,d.document);
 update capture_runs r set status='failed',error='cancelled_by_user',completed_at=now()
 where r.business_id=p_business and r.user_id=p_actor and r.mode='invoice' and r.status in ('queued','processing','partial') and exists(select 1 from capture_assets a where a.id=any(r.asset_ids) and a.business_id=p_business and a.target_type='draft' and a.target_id=p_id);
 -- The publication guard also fences a worker that races this cancellation.
 update visual_pipeline_runs set status='failed',claim_token=null,lease_until=null,error='cancelled_by_user',completed_at=now()
 where business_id=p_business and status in ('queued','processing') and capture_run_id in
 (select r.id from capture_runs r join clothing_profiles p on p.id=r.profile_id where p.business_id=p_business and p.user_id=p_actor and p.target_type='draft' and p.target_id=p_id);
 return jsonb_build_object('discarded',true);
end;$$;
revoke all on function discard_purchase_draft(uuid,uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function discard_purchase_draft(uuid,uuid,text,text,boolean) to service_role;
commit;
