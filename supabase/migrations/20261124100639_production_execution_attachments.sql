begin;
-- O40 execution evidence is prospective and separate from the customer's SO.
-- Original Sales upload transport, byte verification, private bucket and quota
-- remain in use. Neither source documents nor issued Job snapshots are edited.
create table public.production_execution_attachment_uploads (
 asset_id uuid primary key references public.sales_order_attachments(id),
 source_revision integer not null check(source_revision>0),
 created_at timestamptz not null default now()
);
create table public.production_execution_attachment_claims (
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 production_order_id uuid not null,
 production_item_id uuid not null,
 asset_id uuid not null references public.sales_order_attachments(id),
 attachment jsonb not null check(jsonb_typeof(attachment)='object'),
 created_by uuid not null,created_at timestamptz not null default now(),
 primary key(production_order_id,production_item_id,asset_id),
 foreign key(production_order_id,production_item_id) references public.production_plan_allocations(production_order_id,production_item_id)
);
create index production_execution_attachment_source on public.production_execution_attachment_claims(asset_id);
alter table public.production_execution_attachment_uploads enable row level security;
alter table public.production_execution_attachment_claims enable row level security;
revoke all on public.production_execution_attachment_uploads,public.production_execution_attachment_claims from public,anon,authenticated,service_role;
grant select,insert on public.production_execution_attachment_uploads,public.production_execution_attachment_claims to service_role;

create function public.production_execution_attachment_scope(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare actor_role text;
begin
 select role into actor_role from public.user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production')
  or not exists(select 1 from public.business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
  or not exists(select 1 from public.company_entities where id=p_entity and business_group_id=p_group)
  or exists(select 1 from public.entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'job_issue'='false'))
  or actor_role='production' and not exists(select 1 from public.entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')
 then raise exception 'execution_attachment_scope_denied' using errcode='42501';end if;
end $$;

create function public.production_execution_attachment_reserve(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare original public.sales_order_attachments;source public.sales_orders;line jsonb;path text;intent integer;
begin
 perform public.production_execution_attachment_scope(p_business,p_group,p_entity,p_actor);
 if jsonb_typeof(p_request) is distinct from 'object' or coalesce(p_request->>'revision','') !~ '^[1-9][0-9]{0,8}$'
  or coalesce(p_request->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or coalesce(p_request->>'order','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or coalesce(p_request->>'line','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or jsonb_typeof(p_request->'name') is distinct from 'string' or length(p_request->>'name') not between 1 and 160
  or jsonb_typeof(p_request->'size') is distinct from 'number' or (p_request->>'size')::numeric not between 1 and 26214400
  or (p_request->>'size')::numeric<>trunc((p_request->>'size')::numeric)
  or coalesce(p_request->>'sha256','') !~ '^[a-f0-9]{64}$'
 then raise exception 'invalid_execution_attachment';end if;
 if ((p_request->>'kind' in ('photo','measurement') and p_request->>'mime' in ('image/jpeg','image/png','image/webp'))
  or (p_request->>'kind'='measurement' and p_request->>'mime'='application/pdf')
  or (p_request->>'kind'='voice' and p_request->>'mime' in ('audio/mpeg','audio/mp4','audio/ogg','audio/webm','audio/wav'))
  or (p_request->>'kind'='video' and p_request->>'mime' in ('video/mp4','video/webm','video/quicktime'))) is not true
 then raise exception 'invalid_execution_attachment';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_actor::text,141));
 select * into original from public.sales_order_attachments where id=(p_request->>'id')::uuid;
 if found then
  select source_revision into intent from public.production_execution_attachment_uploads where asset_id=original.id;
  if original.business_id<>p_business or original.business_group_id<>p_group or original.entity_id<>p_entity or original.uploaded_by<>p_actor
   or original.order_id<>(p_request->>'order')::uuid or original.line_id<>(p_request->>'line')::uuid
   or original.kind<>p_request->>'kind' or original.mime<>p_request->>'mime' or original.name<>p_request->>'name'
   or original.size<>(p_request->>'size')::integer or original.sha256<>p_request->>'sha256'
   or intent is distinct from (p_request->>'revision')::integer then raise exception 'attachment_operation_changed' using errcode='40001';end if;
  -- A completed original remains replayable after the plan consumes demand.
  if original.status='stored' then return to_jsonb(original)-'local_fixture_bytes';end if;
 end if;
 select * into source from public.sales_orders where id=(p_request->>'order')::uuid and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity for share;
 if not found or source.status<>'open' then raise exception 'execution_source_not_open';end if;
 if source.revision is distinct from (p_request->>'revision')::integer then raise exception 'execution_source_changed' using errcode='40001';end if;
 select value into line from jsonb_array_elements(source.document->'lines') where value->>'id'=p_request->>'line';
 if not found or line->>'kind'<>'custom' or line->>'fulfilment'<>'Make'
  or public.production_unplanned_quantity(p_business,p_entity,source.id,line)<=0 then raise exception 'execution_line_not_pending';end if;
 if original.id is not null then return to_jsonb(original)-'local_fixture_bytes';end if;
 if exists(select 1 from public.sales_order_attachments where business_id=p_business and uploaded_by=p_actor and created_at>now()-interval '1 day'
  having count(*)>=200 or coalesce(sum(size),0)+(p_request->>'size')::integer>524288000) then raise exception 'attachment_storage_limit';end if;
 path:='business/'||p_business::text||'/sales-orders/'||(p_request->>'order')||'/'||(p_request->>'line')||'/'||(p_request->>'id');
 insert into public.sales_order_attachments(id,business_id,business_group_id,entity_id,order_id,line_id,uploaded_by,kind,mime,name,size,sha256,object_path)
 values((p_request->>'id')::uuid,p_business,p_group,p_entity,(p_request->>'order')::uuid,(p_request->>'line')::uuid,p_actor,p_request->>'kind',p_request->>'mime',p_request->>'name',(p_request->>'size')::integer,p_request->>'sha256',path) returning * into original;
 insert into public.production_execution_attachment_uploads(asset_id,source_revision) values(original.id,(p_request->>'revision')::integer);
 return to_jsonb(original)-'local_fixture_bytes';
end $$;

create function public.production_validate_execution_attachments(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_order uuid,p_line uuid,p_revision integer,p_attachments jsonb,p_source jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare attachment jsonb;
begin
 if jsonb_typeof(p_attachments) is distinct from 'array' or jsonb_array_length(p_attachments)>16
  or (select count(distinct value->>'id') from jsonb_array_elements(p_attachments))<>jsonb_array_length(p_attachments)
 then raise exception 'invalid_execution_attachments';end if;
 for attachment in select value from jsonb_array_elements(p_attachments) loop
  if jsonb_typeof(attachment) is distinct from 'object' or coalesce(attachment->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or not exists(select 1 from public.sales_order_attachments m where m.id=(attachment->>'id')::uuid
    and m.business_id=p_business and m.business_group_id=p_group and m.entity_id=p_entity and m.order_id=p_order and m.line_id=p_line and m.status='stored'
    and jsonb_build_object('id',m.id,'kind',m.kind,'mime',m.mime,'name',m.name,'size',m.size)=attachment
    and ((m.uploaded_by=p_actor and exists(select 1 from public.production_execution_attachment_uploads u where u.asset_id=m.id and u.source_revision=p_revision))
     or (coalesce(p_source->'attachments','[]'::jsonb) @> jsonb_build_array(attachment) and exists(select 1 from public.sales_order_attachment_claims c where c.asset_id=m.id and c.order_id=p_order and c.line_id=p_line))))
  then raise exception 'execution_attachment_not_authorised';end if;
 end loop;
end $$;

-- Persistence guard also covers direct/manual save attempts, not only the UI.
create function public.production_execution_attachment_claim_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare item jsonb;allocation public.production_plan_allocations;attachment jsonb;
begin
 for item in select value from jsonb_array_elements(new.document->'items') loop
  if not (item->'instructions' ? 'executionAttachments') then continue;end if;
  if jsonb_typeof(item#>'{instructions,executionAttachments}') is distinct from 'array' then raise exception 'invalid_execution_attachments';end if;
  if jsonb_array_length(item#>'{instructions,executionAttachments}')=0 then continue;end if;
  select * into allocation from public.production_plan_allocations where production_order_id=new.id and production_item_id=(item->>'id')::uuid
   and business_id=new.business_id and business_group_id=new.business_group_id and company_entity_id=new.company_entity_id;
  if not found then raise exception 'execution_attachment_requires_source_allocation';end if;
  perform public.production_validate_execution_attachments(new.business_id,new.business_group_id,new.company_entity_id,new.created_by,allocation.sales_order_id,allocation.sales_order_line_id,allocation.source_revision,item#>'{instructions,executionAttachments}',allocation.source_snapshot);
  for attachment in select value from jsonb_array_elements(item#>'{instructions,executionAttachments}') loop
   insert into public.production_execution_attachment_claims(business_id,business_group_id,company_entity_id,production_order_id,production_item_id,asset_id,attachment,created_by)
   values(new.business_id,new.business_group_id,new.company_entity_id,new.id,(item->>'id')::uuid,(attachment->>'id')::uuid,attachment,new.created_by) on conflict do nothing;
  end loop;
 end loop;
 return new;
end $$;
create trigger zz_production_execution_attachment_claims after insert or update on public.production_orders for each row execute function public.production_execution_attachment_claim_guard();
create function public.production_keep_execution_attachment() returns trigger language plpgsql security invoker set search_path='' as $$
begin raise exception 'execution_attachment_claim_immutable';end $$;
create trigger keep_execution_upload before update or delete on public.production_execution_attachment_uploads for each row execute function public.production_keep_execution_attachment();
create trigger keep_execution_claim before update or delete on public.production_execution_attachment_claims for each row execute function public.production_keep_execution_attachment();

do $migration$ declare definition text;anchor text;
begin
 if public.production_planned_instruction_version() is distinct from 1 then raise exception 'execution_attachment_instruction_prerequisite';end if;
 if not exists(select 1 from pg_trigger where tgname='production_plan_allocations_persist' and tgrelid='public.production_orders'::regclass) then raise exception 'execution_attachment_allocation_prerequisite';end if;
 select pg_get_functiondef('public.plan_production_lines(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure) into definition;
 anchor:='  item_id:=gen_random_uuid();snapshot:=line||';
 if position(anchor in definition)=0 then raise exception 'execution_attachment_validation_anchor_missing';end if;
 definition:=replace(definition,anchor,$guard$
  if requested ? 'executionAttachments' then
   perform public.production_validate_execution_attachments(p_business,p_group,p_entity,p_actor,source.id,(line->>'id')::uuid,source.revision,requested->'executionAttachments',line);
  end if;
$guard$||anchor);
 anchor:='''attachmentIds'',coalesce(line->''attachmentIds'',''[]''::jsonb),';
 if position(anchor in definition)=0 then raise exception 'execution_attachment_snapshot_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||'''executionAttachments'',requested->''executionAttachments'',');
 execute definition;
end $migration$;
create function public.production_execution_attachment_version() returns integer language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.production_execution_attachment_scope(uuid,uuid,uuid,uuid),public.production_execution_attachment_reserve(uuid,uuid,uuid,uuid,jsonb),public.production_validate_execution_attachments(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,jsonb),public.production_execution_attachment_claim_guard(),public.production_keep_execution_attachment(),public.production_execution_attachment_version() from public,anon,authenticated;
grant execute on function public.production_execution_attachment_scope(uuid,uuid,uuid,uuid),public.production_execution_attachment_reserve(uuid,uuid,uuid,uuid,jsonb),public.production_validate_execution_attachments(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,jsonb),public.production_execution_attachment_version() to service_role;
notify pgrst,'reload schema';
commit;
