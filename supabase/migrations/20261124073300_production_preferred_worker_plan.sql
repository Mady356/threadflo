begin;
-- O09's optional worker is a planning preference, never a physical handover.
-- Existing nine-argument clients and the exact separate source allocations are
-- retained. A selected worker is included in p_lines, already covered by the
-- immutable planning request hash; it cannot change on an operation replay.
do $migration$
declare definition text; anchor text;
begin
 if public.production_planned_instruction_version() is distinct from 1 then raise exception 'preferred_worker_requires_instruction_snapshot';end if;
 select pg_get_functiondef('public.plan_production_lines(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure) into definition;
 anchor := ' doc jsonb; result jsonb; unit text; compatibility text; line_compatibility text;';
 if position(anchor in definition)=0 then raise exception 'preferred_worker_declaration_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||E'\n preferred_worker uuid; preferred_worker_name text;');
 anchor := ' for source_id in select distinct (value->>''orderId'')::uuid from jsonb_array_elements(p_lines) order by 1 loop';
 if position(anchor in definition)=0 then raise exception 'preferred_worker_validation_anchor_missing';end if;
 definition:=replace(definition,anchor,$guard$
 -- This is deliberately after the immutable committed-operation readback.
 -- An archived/renamed worker cannot erase an already committed preference.
 if exists(select 1 from jsonb_array_elements(p_lines) where value ? 'preferredWorkerId') then
  if exists(select 1 from jsonb_array_elements(p_lines) where jsonb_typeof(value->'preferredWorkerId') is distinct from 'string')
   or (select count(distinct value->>'preferredWorkerId') from jsonb_array_elements(p_lines))<>1
   or coalesce(p_lines#>>'{0,preferredWorkerId}','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then raise exception 'invalid_preferred_worker';end if;
  preferred_worker:=(p_lines#>>'{0,preferredWorkerId}')::uuid;
  select w.name into preferred_worker_name from public.external_parties w
   where w.id=preferred_worker and w.business_group_id=p_group
    and w.party_type in ('karigar','jobber','tailor','dyer','finisher','embroiderer','external_workshop')
    and coalesce(w.metadata->>'archived','false')<>'true'
    and coalesce(w.metadata->>'status','')<>'archived'
    and w.name is not null and length(trim(w.name))>0
   for share;
  if not found then raise exception 'preferred_worker_unavailable';end if;
 end if;
$guard$||anchor);
 anchor := ' result:=save_production_order(p_business,p_group,p_entity,p_actor,p_operation,doc::text,doc);';
 if position(anchor in definition)=0 then raise exception 'preferred_worker_snapshot_anchor_missing';end if;
 definition:=replace(definition,anchor,$snapshot$
 if preferred_worker is not null then
  doc:=doc||jsonb_build_object('preferredWorkerId',preferred_worker,'preferredWorker',jsonb_build_object('id',preferred_worker,'name',preferred_worker_name));
 end if;
$snapshot$||anchor);
 execute definition;
end $migration$;
create function public.production_planned_assignment_version() returns integer
 language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.production_planned_assignment_version() from public,anon,authenticated;
grant execute on function public.production_planned_assignment_version() to service_role;
notify pgrst,'reload schema';
commit;
