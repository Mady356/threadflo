begin;
-- Separate private source evidence: does not broaden Capture/Vision or change
-- the existing Production bucket. Reservations precede saving a new SO.
create table public.sales_order_attachments (
 id uuid primary key,business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 entity_id uuid not null references public.company_entities(id),order_id uuid not null,line_id uuid not null,
 uploaded_by uuid not null,kind text not null check(kind in ('photo','voice','video','measurement')),
 mime text not null,name text not null check(length(name) between 1 and 160),
 size integer not null check(size between 1 and 26214400),sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 object_path text not null unique,status text not null default 'uploading' check(status in ('uploading','stored')),
 local_fixture_bytes text,created_at timestamptz not null default now()
);
create index sales_order_attachment_quota on public.sales_order_attachments(business_id,uploaded_by,created_at);
create table public.sales_order_attachment_claims (
 order_id uuid not null references public.sales_orders(id),line_id uuid not null,
 asset_id uuid not null references public.sales_order_attachments(id),first_revision integer not null,created_at timestamptz not null default now(),
 primary key(order_id,line_id,asset_id)
);
alter table public.sales_order_attachments enable row level security;
alter table public.sales_order_attachment_claims enable row level security;
revoke all on public.sales_order_attachments,public.sales_order_attachment_claims from public,anon,authenticated;
grant select,insert,update on public.sales_order_attachments to service_role;
grant select,insert on public.sales_order_attachment_claims to service_role;
create function public.sales_v2_attachment_reserve(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare row public.sales_order_attachments;existing public.sales_orders;path text;
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 -- Serialize quota and UUID reuse without locking inventory or order rows.
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_actor::text,141));
 select * into row from public.sales_order_attachments where id=(p_request->>'id')::uuid;
 if found then
  if row.business_id<>p_business or row.business_group_id<>p_group or row.entity_id<>p_entity or row.uploaded_by<>p_actor
   or row.order_id<>(p_request->>'order')::uuid or row.line_id<>(p_request->>'line')::uuid
   or row.kind<>p_request->>'kind' or row.mime<>p_request->>'mime' or row.name<>p_request->>'name'
   or row.size<>(p_request->>'size')::integer or row.sha256<>p_request->>'sha256' then raise exception 'attachment_operation_changed';end if;
  return to_jsonb(row)-'local_fixture_bytes';
 end if;
 select * into existing from public.sales_orders where id=(p_request->>'order')::uuid;
 if found and (existing.business_id<>p_business or existing.business_group_id<>p_group or existing.company_entity_id<>p_entity or existing.status<>'open') then raise exception 'attachment_order_scope_denied';end if;
 if (p_request->>'kind' in ('photo','measurement') and p_request->>'mime' in ('image/jpeg','image/png','image/webp'))
   or (p_request->>'kind'='measurement' and p_request->>'mime'='application/pdf')
   or (p_request->>'kind'='voice' and p_request->>'mime' in ('audio/mpeg','audio/mp4','audio/ogg','audio/webm','audio/wav'))
   or (p_request->>'kind'='video' and p_request->>'mime' in ('video/mp4','video/webm','video/quicktime')) then null;
 else raise exception 'invalid_attachment_type';end if;
 if exists(select 1 from public.sales_order_attachments where business_id=p_business and uploaded_by=p_actor and created_at>now()-interval '1 day'
  having count(*)>=200 or coalesce(sum(size),0)+(p_request->>'size')::integer>524288000) then raise exception 'attachment_storage_limit';end if;
 path:='business/'||p_business::text||'/sales-orders/'||(p_request->>'order')||'/'||(p_request->>'line')||'/'||(p_request->>'id');
 insert into public.sales_order_attachments(id,business_id,business_group_id,entity_id,order_id,line_id,uploaded_by,kind,mime,name,size,sha256,object_path)
 values((p_request->>'id')::uuid,p_business,p_group,p_entity,(p_request->>'order')::uuid,(p_request->>'line')::uuid,p_actor,p_request->>'kind',p_request->>'mime',p_request->>'name',(p_request->>'size')::integer,p_request->>'sha256',path) returning * into row;
 return to_jsonb(row)-'local_fixture_bytes';
end $$;
create function public.sales_v2_keep_attachment() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='DELETE' or old.status='stored' then raise exception 'original_attachment_immutable';end if;
 if (to_jsonb(old)-'status'-'local_fixture_bytes') is distinct from (to_jsonb(new)-'status'-'local_fixture_bytes') or new.status<>'stored' then raise exception 'attachment_metadata_immutable';end if;
 return new;
end $$;
create trigger keep_sales_order_attachment before update or delete on public.sales_order_attachments for each row execute function public.sales_v2_keep_attachment();
-- Extend the inspected existing normalizer and review guard atomically. Do not
-- modify historical migration files or add another publicly privileged RPC.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_order_before_v2_fulfilment(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) into definition;
 anchor:='''referenceAssets'',coalesce(item->''referenceAssets'',''[]''::jsonb),';
 if position(anchor in definition)=0 then raise exception 'attachment_normalizer_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||'''attachments'',coalesce(item->''attachments'',''[]''::jsonb),');
 anchor:='coalesce(old_item->''referenceAssets'',''[]''::jsonb) is distinct from coalesce(item->''referenceAssets'',''[]''::jsonb)';
 if position(anchor in definition)=0 then raise exception 'attachment_version_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||' or coalesce(old_item->''attachments'',''[]''::jsonb) is distinct from coalesce(item->''attachments'',''[]''::jsonb)');
 execute definition;
 select pg_get_functiondef('public.sales_v2_order_impact(uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor:='coalesce(old.value->''referenceAssets'',''[]'')';
 if position(anchor in definition)=0 then raise exception 'attachment_impact_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||',coalesce(old.value->''attachments'',''[]'')');
 anchor:='coalesce(l.value->''referenceAssets'',''[]'')';
 definition:=replace(definition,anchor,anchor||',coalesce(l.value->''attachments'',''[]'')');execute definition;
 select pg_get_functiondef('public.sales_order_command(uuid,uuid,uuid,uuid,uuid,text,jsonb)'::regprocedure) into definition;
 anchor:='if length(coalesce(line->>''size'',''''))>100';
 if position(anchor in definition)=0 then raise exception 'attachment_validation_anchor_missing';end if;
 definition:=replace(definition,anchor,$guard$
 if jsonb_typeof(coalesce(line->'attachments','[]'))<>'array' or jsonb_array_length(coalesce(line->'attachments','[]'))>16
  or (select count(distinct a->>'id') from jsonb_array_elements(coalesce(line->'attachments','[]')) a)<>jsonb_array_length(coalesce(line->'attachments','[]')) then raise exception 'invalid_order_attachments';end if;
 if exists(select 1 from jsonb_array_elements(coalesce(line->'attachments','[]')) a where not exists(
  select 1 from public.sales_order_attachments m where m.id=(a->>'id')::uuid and m.business_id=p_business and m.business_group_id=p_group and m.entity_id=p_entity
   and m.order_id=(p_document->>'id')::uuid and m.line_id=(line->>'id')::uuid and m.status='stored'
   and jsonb_build_object('id',m.id,'kind',m.kind,'mime',m.mime,'name',m.name,'size',m.size)=a
   and (m.uploaded_by=p_actor or exists(select 1 from public.sales_order_attachment_claims c where c.asset_id=m.id and c.order_id=m.order_id and c.line_id=m.line_id))
 )) then raise exception 'original_instruction_attachment_required';end if;
 $guard$||anchor);
 anchor:='for impact in select value from jsonb_array_elements(impacts) loop';
 if position(anchor in definition)=0 then raise exception 'attachment_claim_anchor_missing';end if;
 definition:=replace(definition,anchor,$claims$
 for line in select value from jsonb_array_elements(result#>'{order,lines}') loop
  insert into public.sales_order_attachment_claims(order_id,line_id,asset_id,first_revision)
   select (p_document->>'id')::uuid,(line->>'id')::uuid,(a->>'id')::uuid,(result#>>'{order,revision}')::integer from jsonb_array_elements(coalesce(line->'attachments','[]')) a on conflict do nothing;
 end loop;
 $claims$||anchor);execute definition;
end $$;
create function public.sales_v2_attachment_version() returns integer language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.sales_v2_attachment_reserve(uuid,uuid,uuid,uuid,jsonb),public.sales_v2_keep_attachment(),public.sales_v2_attachment_version() from public,anon,authenticated;
grant execute on function public.sales_v2_attachment_reserve(uuid,uuid,uuid,uuid,jsonb),public.sales_v2_attachment_version() to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('threadflo-sales-private','threadflo-sales-private',false,26214400,array['image/jpeg','image/png','image/webp','application/pdf','audio/mpeg','audio/mp4','audio/ogg','audio/webm','audio/wav','video/mp4','video/webm','video/quicktime']) on conflict(id) do nothing;
do $$begin if exists(select 1 from storage.buckets where id='threadflo-sales-private' and public) then raise exception 'Sales reference bucket must be private';end if;end $$;
create policy sales_order_attachment_api_only on storage.objects as restrictive for all to authenticated,anon using(bucket_id<>'threadflo-sales-private') with check(bucket_id<>'threadflo-sales-private');
notify pgrst,'reload schema';
commit;
