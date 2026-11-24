begin;
-- Opt-in reviewed V2 receipt identities. Existing commands and committed
-- acknowledgements keep their original random-ID/replay contract unchanged.
alter function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)
 rename to commit_production_workspace_pre_reviewed_outputs;
revoke all on function public.commit_production_workspace_pre_reviewed_outputs(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb)
 from public,anon,authenticated,service_role;
create function public.commit_production_workspace(
 p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_id uuid,
 p_revision integer,p_operation uuid,p_hash text,p_effect jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare prior public.operational_idempotency_keys; review jsonb:=p_effect->'outputIdentityReview';
 item jsonb; piece jsonb; stock jsonb; expected integer; actual integer;
begin
 if review is not null then
  select * into prior from public.operational_idempotency_keys where business_id=p_business
   and operation='production_workspace' and idempotency_key=p_operation::text;
  if found and prior.status='committed' then
   if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
   return prior.response_snapshot;
  end if;
  if p_effect#>>'{event,action}' is distinct from 'receive'
   or p_effect#>>'{job,receiptWorkflowVersion}' is distinct from '2'
   or review->>'version' is distinct from '1' or coalesce(review->>'hash','') !~ '^[0-9a-f]{64}$'
   or jsonb_typeof(review->'outputs') is distinct from 'array'
   or jsonb_array_length(review->'outputs')>100 then raise exception 'invalid_reviewed_output_identities';end if;
  -- Preserve established plan -> operation -> job -> physical-stock ordering.
  perform 1 from public.production_orders where id in(select (value->>'orderId')::uuid
   from jsonb_array_elements(coalesce(p_effect#>'{job,orderGroups}','[]'::jsonb))) order by id for update;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business::text||p_operation::text,33));
  -- A simultaneous identical confirmation may have committed while we waited.
  select * into prior from public.operational_idempotency_keys where business_id=p_business
   and operation='production_workspace' and idempotency_key=p_operation::text;
  if found and prior.status='committed' then
   if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;
   return prior.response_snapshot;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text,33));
  expected:=0;
  for item in select value from jsonb_array_elements(review->'outputs') loop
   if jsonb_typeof(item->'pieces') is distinct from 'array' then raise exception 'invalid_reviewed_output_identities';end if;
   for piece in select value from jsonb_array_elements(item->'pieces') loop
    expected:=expected+1;
    if expected>5000 or piece->>'barcode' is distinct from 'UF-'||upper(replace((piece->>'id')::uuid::text,'-','')) then
     raise exception 'invalid_reviewed_output_identities';end if;
    select value into stock from jsonb_array_elements(p_effect->'stocks') where value->'before'='null'::jsonb
     and value#>>'{after,id}'=piece->>'id' and value#>>'{after,barcode}'=piece->>'barcode'
     and value#>>'{after,location_id}'=piece->>'location'
     and value#>>'{after,metadata,outputId}'=item->>'outputId'
     and value#>>'{after,metadata,receiptId}'=p_effect#>>'{receipt,id}'
     and value#>>'{after,metadata,physicalIdentityVersion}'='1' and value#>>'{after,quantity}'='1';
    if not found then raise exception 'reviewed_output_map_changed' using errcode='40001';end if;
    -- Primary stock identity is globally unique, and UF is an injective UUID
    -- transform. Check every historical barcode too, including zero stock.
    if exists(select 1 from public.inventory_units where id=(piece->>'id')::uuid or barcode=piece->>'barcode') then
     raise exception 'reviewed_output_identity_collision' using errcode='40001';end if;
   end loop;
  end loop;
  select count(*) into actual from jsonb_array_elements(p_effect->'stocks') s where s->'before'='null'::jsonb
   and s#>>'{after,metadata,receiptId}'=p_effect#>>'{receipt,id}' and s#>>'{after,metadata,physicalIdentityVersion}'='1';
  if actual<>expected or expected<>(select count(distinct p.value->>'id') from jsonb_array_elements(review->'outputs') o
   cross join lateral jsonb_array_elements(o.value->'pieces') p) then raise exception 'reviewed_output_map_changed' using errcode='40001';end if;
 end if;
 return public.commit_production_workspace_pre_reviewed_outputs(p_business,p_group,p_actor,p_entity,p_id,p_revision,p_operation,p_hash,p_effect);
end $$;
revoke all on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.commit_production_workspace(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb) to service_role;
create function public.production_reviewed_outputs_version() returns integer language sql stable set search_path='' as $$select 1$$;
revoke all on function public.production_reviewed_outputs_version() from public,anon,authenticated;
grant execute on function public.production_reviewed_outputs_version() to service_role;
notify pgrst,'reload schema';
commit;
