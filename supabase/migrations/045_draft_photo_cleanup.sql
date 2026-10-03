begin;
alter table capture_assets add column removal_requested_at timestamptz;
-- Explicit, auditable opt-in. Files are restricted to this creator's discarded
-- draft and never include the source invoice or shared product photographs.
create table purchase_photo_cleanup (
 business_id uuid not null references businesses(id), draft_id text not null,
 user_id uuid not null references auth.users(id), asset_ids uuid[] not null default '{}',
 files jsonb not null default '[]', status text not null default 'pending'
 check(status in ('pending','processing','failed','completed')),
 lease_until timestamptz, error text, created_at timestamptz not null default now(), completed_at timestamptz,
 primary key(business_id,draft_id)
);
alter table purchase_photo_cleanup enable row level security;
revoke all on purchase_photo_cleanup from public,anon,authenticated;
grant select,insert,update on purchase_photo_cleanup to service_role;
create or replace function guard_private_capture_target() returns trigger language plpgsql set search_path=public as $$
begin
 if tg_table_name='capture_assets' then
  if new.removal_requested_at is not null and old.removal_requested_at is null and
   (to_jsonb(new)-'removal_requested_at')=(to_jsonb(old)-'removal_requested_at') and
   exists(select 1 from purchase_photo_cleanup where business_id=new.business_id and new.id=any(asset_ids)) then return new;end if;
  if new.removal_requested_at is not null then raise exception 'photo_removal_requested';end if;
 end if;
 if new.target_type<>'draft' then return new;end if;
 perform pg_advisory_xact_lock(hashtextextended(new.business_id::text||new.target_id,40));
 if exists(select 1 from purchase_draft_discards where business_id=new.business_id and draft_id=new.target_id) then raise exception 'purchase_draft_discarded';end if;
 if tg_table_name='clothing_profiles' and new.target_id not like 'item:%' and exists(select 1 from voucher_drafts where business_id=new.business_id and user_id=new.user_id and document->>'id'=new.target_id)
 and not exists(select 1 from voucher_drafts d,jsonb_array_elements(d.document->'lines') l where d.business_id=new.business_id and d.user_id=new.user_id and d.document->>'id'=new.target_id and l->>'id'=new.line_id) then raise exception 'purchase_line_removed';end if;
 return new;
end;$$;
create function guard_removed_photo_attachment() returns trigger language plpgsql set search_path=public as $$
declare a capture_assets%rowtype;
begin
 for a in select * from capture_assets where id in (select (value->>'asset_id')::uuid from jsonb_array_elements(coalesce(new.document->'assets','[]'))) for share loop
  if a.removal_requested_at is not null then raise exception 'photo_removal_requested';end if;
 end loop;return new;
end;$$;
create trigger guard_removed_photo_attachment before insert or update on clothing_profiles for each row execute function guard_removed_photo_attachment();
create function prepare_discard_photo_cleanup(p_business uuid,p_actor uuid,p_id text) returns jsonb
language plpgsql security invoker set search_path=public as $$
declare a capture_assets%rowtype; ids uuid[]:='{}'; paths jsonb:='[]'; path text; existing purchase_photo_cleanup%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_id,40));
 if not exists(select 1 from purchase_draft_discards where business_id=p_business and user_id=p_actor and draft_id=p_id) then raise exception 'discard_required';end if;
 select * into existing from purchase_photo_cleanup where business_id=p_business and draft_id=p_id;
 if found then return jsonb_build_object('status',existing.status,'photos',cardinality(existing.asset_ids));end if;
 for a in select * from capture_assets where business_id=p_business and user_id=p_actor and target_type='draft' and target_id=p_id and mode='product' and status='stored' for update loop
  -- Keep anything referenced beyond the creator's discarded private draft.
  if exists(select 1 from clothing_profiles p where p.document::text like '%'||a.id::text||'%' and not(p.business_id=p_business and p.user_id=p_actor and p.target_type='draft' and p.target_id=p_id))
   or exists(select 1 from product_profile_bindings b where b.business_id=p_business and b.draft_id=p_id and b.line_id=a.line_id)
   or exists(select 1 from voucher_drafts d where (d.document::text like '%'||a.id::text||'%' or d.document::text like '%'||a.original_path||'%') and not(d.business_id=p_business and d.user_id=p_actor and d.document->>'id'=p_id))
   or exists(select 1 from purchase_invoice_receipts r where r.document::text like '%'||a.id::text||'%' or r.document::text like '%'||a.original_path||'%')
   or exists(select 1 from media_assets m where to_jsonb(m)::text like '%'||a.id::text||'%' or to_jsonb(m)::text like '%'||a.original_path||'%')
   or exists(select 1 from products p where to_jsonb(p)::text like '%'||a.id::text||'%' or to_jsonb(p)::text like '%'||a.original_path||'%')
   or exists(select 1 from product_versions p where to_jsonb(p)::text like '%'||a.id::text||'%' or to_jsonb(p)::text like '%'||a.original_path||'%') then continue;end if;
  if a.original_path not like 'business/'||p_business::text||'/capture/'||a.id::text||'/%' then continue;end if;
  ids:=array_append(ids,a.id);paths:=paths||jsonb_build_array(a.original_path);
  for path in select d#>>'{file,storage_key}' from jsonb_array_elements(coalesce(a.metadata->'derivatives','[]')) d loop
   if path like 'business/'||p_business::text||'/capture/'||a.id::text||'/%' then paths:=paths||jsonb_build_array(path);end if;
  end loop;
 end loop;
 insert into purchase_photo_cleanup(business_id,draft_id,user_id,asset_ids,files,status,completed_at)
 values(p_business,p_id,p_actor,ids,paths,case when cardinality(ids)=0 then 'completed' else 'pending' end,case when cardinality(ids)=0 then now() else null end);
 update capture_assets set removal_requested_at=now() where id=any(ids) and business_id=p_business;
 return jsonb_build_object('status',case when cardinality(ids)=0 then 'completed' else 'pending' end,'photos',cardinality(ids));
end;$$;
revoke all on function prepare_discard_photo_cleanup(uuid,uuid,text) from public,anon,authenticated;
grant execute on function prepare_discard_photo_cleanup(uuid,uuid,text) to service_role;
commit;
