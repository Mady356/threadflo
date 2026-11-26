begin;
alter table public.purchase_returns add column if not exists metadata jsonb not null default '{}';
alter table public.purchase_returns add column if not exists tax_snapshot jsonb;
-- The batch provides a server-calculated, immutable source basis. Legacy
-- product-only commands keep their installed behavior and replay identities.
do $migration$
declare definition text;anchor text;
begin
 select pg_get_functiondef('public.commit_safe_purchase_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean)'::regprocedure) into definition;
 anchor:='credit:=round(purchase.total*item_value/invoice_lines*p_quantity/purchased,2);';
 if position(anchor in definition)=0 then raise exception 'Review installed Purchase return valuation before migration';end if;
 definition:=replace(definition,anchor,'if nullif(current_setting(''threadflo.purchase_return_basis'',true),'''') is not null then credit:=(current_setting(''threadflo.purchase_return_basis'')::jsonb->>''total'')::numeric;else '||anchor||'end if;');
 anchor:='and metadata->>''purchaseId''=p_purchase_entry_id::text';
 if position(anchor in definition)=0 then raise exception 'Review installed Purchase return source-stock fence before migration';end if;
 definition:=replace(definition,anchor,anchor||$sql$
      and not metadata?'reservation' and coalesce(metadata->>'inventoryStage','')<>'wip' and coalesce(metadata->>'ownership','')<>'customer'
      and (nullif(current_setting('threadflo.purchase_return_basis',true),'') is null or (
        metadata->>'purchaseLineId'=(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'sourceLine')
        and coalesce(metadata->>'pieceColour','')=coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'colour','')
        and coalesce(metadata->>'pieceSize','')=coalesce(nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb->>'size','')))
 $sql$);
 anchor:='purchase_entry_id, supplier_id, reason, status, total_amount, product_id, quantity';
 if position(anchor in definition)=0 then raise exception 'Review installed Purchase return snapshot before migration';end if;
 definition:=replace(definition,anchor,anchor||', metadata, tax_snapshot');
 anchor:='credit, p_product_id, p_quantity';
 definition:=replace(definition,anchor,anchor||', coalesce(nullif(current_setting(''threadflo.purchase_return_basis'',true),'''')::jsonb->''source'',''{}''::jsonb), nullif(current_setting(''threadflo.purchase_return_basis'',true),'''')::jsonb->''taxSnapshot''');
 execute definition;
end $migration$;
-- One durable request for all reviewed item/location allocations. Reuse the
-- installed exact-source return committer, tax-value fences and ERP triggers.
create table public.purchase_return_batches(
 id uuid primary key,business_id uuid not null references public.businesses(id),
 purchase_id uuid not null references public.purchase_entries(id),actor_id uuid not null,
 request jsonb not null,response jsonb not null,created_at timestamptz not null default now()
);
alter table public.purchase_return_batches enable row level security;
revoke all on public.purchase_return_batches from public,anon,authenticated;
grant all on public.purchase_return_batches to service_role;
create index purchase_return_batches_purchase on public.purchase_return_batches(business_id,purchase_id,created_at);
create table public.purchase_return_cancellations(id uuid primary key,business_id uuid not null references businesses(id),purchase_id uuid not null references purchase_entries(id),actor_id uuid not null,created_at timestamptz not null default now());
alter table public.purchase_return_cancellations enable row level security;
revoke all on public.purchase_return_cancellations from public,anon,authenticated;
grant all on public.purchase_return_cancellations to service_role;
create index purchase_return_source_stock on public.inventory_units((metadata->>'purchaseId'),(metadata->>'purchaseLineId'),location_id) where status='in_stock' and quantity>0;
create function public.purchase_return_availability(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare p purchase_entries%rowtype;result jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'not_authorised';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select coalesce(jsonb_agg(to_jsonb(row)),'[]') into result from (
  select u.product_id,u.location_id,sum(u.quantity) quantity,jsonb_build_object('purchaseLineId',u.metadata->>'purchaseLineId','pieceColour',coalesce(u.metadata->>'pieceColour',''),'pieceSize',coalesce(u.metadata->>'pieceSize',''),'unit',coalesce(u.metadata->>'unit','pcs')) metadata
  from inventory_units u where u.company_entity_id=p.company_entity_id and u.status='in_stock' and u.quantity>0 and u.metadata->>'purchaseId'=p.id::text and nullif(u.metadata->>'condition','') is null and not u.metadata?'reservation' and coalesce(u.metadata->>'inventoryStage','')<>'wip' and coalesce(u.metadata->>'ownership','')<>'customer'
  and not exists(select 1 from production_jobs j where (j.product_id=u.product_id or j.workspace::text like '%'||u.product_id::text||'%') and j.status not in ('completed','closed','cancelled'))
  and not exists(select 1 from sales_visit_lines l join sales_visits v on v.id=l.visit_id where l.product_id=u.product_id and v.status in ('active','confirmed') and l.handed+l.returned<l.quantity)
  group by u.product_id,u.location_id,u.metadata->>'purchaseLineId',coalesce(u.metadata->>'pieceColour',''),coalesce(u.metadata->>'pieceSize',''),coalesce(u.metadata->>'unit','pcs')
 ) row;
 return result;
end $$;
revoke all on function public.purchase_return_availability(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.purchase_return_availability(uuid,uuid,uuid,uuid) to service_role;
create function public.purchase_return_eligible_ids(p_business uuid,p_group uuid,p_actor uuid,p_ids uuid[])
returns uuid[] language plpgsql stable security invoker set search_path=public as $$
declare result uuid[];
begin
 if cardinality(p_ids)>50 then raise exception 'invalid_return_page';end if;
 select coalesce(array_agg(id),'{}') into result from unnest(p_ids) id where jsonb_array_length(purchase_return_availability(p_business,p_group,p_actor,id))>0;
 return result;
end $$;
revoke all on function public.purchase_return_eligible_ids(uuid,uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.purchase_return_eligible_ids(uuid,uuid,uuid,uuid[]) to service_role;

create function public.purchase_return_batch(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid,p_event uuid,p_date date,p_reason text,p_lines jsonb,p_demo boolean,p_basis jsonb default null)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare prior purchase_return_batches%rowtype;p purchase_entries%rowtype;line jsonb;result jsonb;results jsonb:='[]';request jsonb;ids text[]:='{}';operation uuid;basis jsonb;idx integer:=0;doc jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'not_authorised';end if;
 if p_event is null or p_date is null or length(trim(coalesce(p_reason,'')))=0 or length(p_reason)>2400 or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>150 then raise exception 'invalid_return_request';end if;
 request:=jsonb_build_array(p_purchase,p_date,p_reason,p_lines,p_demo,p_basis);
 perform pg_advisory_xact_lock(hashtextextended('purchase-return-batch:'||p_event::text,2387));
 select * into prior from purchase_return_batches where id=p_event;
 if found then
  if prior.business_id<>p_business or prior.purchase_id<>p_purchase or prior.request<>request then raise exception 'return_replay_conflict' using errcode='40001';end if;
  return prior.response;
 end if;
 if exists(select 1 from purchase_return_cancellations where id=p_event) then raise exception 'return_request_cancelled_review_again';end if;
 -- Match the installed committer's lock ordering, not row-before-table.
 lock table inventory_units,production_jobs,sales_visit_lines in share row exclusive mode;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group for update;
 if not found then raise exception 'purchase_outside_business';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'branch_permission_denied';end if;
 if p_basis is not null then
  select document into doc from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id;
  if doc is distinct from p_basis->'document' or jsonb_array_length(p_basis->'allocations')<>jsonb_array_length(p_lines) then raise exception 'return_source_changed';end if;
 end if;
 for line in select value from jsonb_array_elements(p_lines) loop
  if coalesce(line->>'operationId','')='' or line->>'operationId'=any(ids) or (line->>'quantity')::numeric<=0 or (line->>'quantity')::numeric<>round((line->>'quantity')::numeric,3) or line->>'requestHash' is null then raise exception 'invalid_return_allocation';end if;
  ids:=array_append(ids,line->>'operationId');operation:=md5(p_event::text||':'||(line->>'operationId'))::uuid;
  basis:=p_basis->'allocations'->idx;idx:=idx+1;
  if p_basis is not null then
   if not exists(select 1 from purchase_line_items where id=(basis->>'sourceLine')::uuid and purchase_entry_id=p.id and product_id=(line->>'productId')::uuid)
    or basis->>'sourceLine' is distinct from line->>'sourceLine'
    or basis->>'colour' is distinct from line->>'colour' or basis->>'size' is distinct from line->>'size'
    or (basis->>'total')::numeric is distinct from (line->>'credit')::numeric then raise exception 'return_source_changed';end if;
   if (select coalesce(sum(quantity),0) from purchase_returns where purchase_entry_id=p.id and status='posted' and (metadata->>'sourceLine'=basis->>'sourceLine' or (product_id=(line->>'productId')::uuid and not metadata?'sourceLine'))) is distinct from (basis->>'returnedBefore')::numeric then raise exception 'return_source_changed';end if;
  end if;
  perform set_config('threadflo.purchase_return_basis',coalesce(basis::text,''),true);
  result:=bridge_commit_purchase_return(p_business,p_group,p_actor,(line->>'productId')::uuid,(line->>'location')::uuid,p.company_entity_id,(line->>'quantity')::numeric,p_purchase,p.supplier_id,p_reason,(line->>'credit')::numeric,p_demo,p_date,operation,line->>'requestHash');
  results:=results||jsonb_build_array(result);
 end loop;
 perform set_config('threadflo.purchase_return_basis','',true);
 result:=jsonb_build_object('id',p_event,'purchaseId',p_purchase,'returns',results,'clientHash',p_basis->>'clientHash');
 insert into purchase_return_batches(id,business_id,purchase_id,actor_id,request,response) values(p_event,p_business,p_purchase,p_actor,request,result);
 return result;
end $$;
revoke all on function public.purchase_return_batch(uuid,uuid,uuid,uuid,uuid,date,text,jsonb,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.purchase_return_batch(uuid,uuid,uuid,uuid,uuid,date,text,jsonb,boolean,jsonb) to service_role;
create function public.purchase_return_resolve(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid,p_event uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare p purchase_entries%rowtype;prior purchase_return_batches%rowtype;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business)) then raise exception 'not_authorised';end if;
 perform pg_advisory_xact_lock(hashtextextended('purchase-return-batch:'||p_event::text,2387));
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group for update;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select * into prior from purchase_return_batches where id=p_event;
 if found then if prior.business_id<>p_business or prior.purchase_id<>p.id then raise exception 'return_event_scope_denied';end if;return jsonb_build_object('status','committed','response',prior.response);end if;
 if exists(select 1 from purchase_return_cancellations where id=p_event and (business_id<>p_business or purchase_id<>p.id)) then raise exception 'return_event_scope_denied';end if;
 insert into purchase_return_cancellations(id,business_id,purchase_id,actor_id)values(p_event,p_business,p.id,p_actor)on conflict(id)do nothing;
 return jsonb_build_object('status','not_committed');
end $$;
revoke all on function public.purchase_return_resolve(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.purchase_return_resolve(uuid,uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
