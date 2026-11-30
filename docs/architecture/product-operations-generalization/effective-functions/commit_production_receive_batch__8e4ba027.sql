-- Effective body from a fresh install of supabase/migrations (reference only, never applied).
CREATE OR REPLACE FUNCTION public.commit_production_receive_batch(p_business uuid, p_group uuid, p_actor uuid, p_entity uuid, p_operation uuid, p_hash text, p_entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare prior operational_idempotency_keys; entry jsonb; result jsonb; results jsonb:='[]'::jsonb;
begin
 if production_grouped_receive_version()<>1 then raise exception 'grouped_receive_update_required';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,104));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='production_receive_batch' and idempotency_key=p_operation::text for update;
 if found then
  if prior.request_hash is distinct from p_hash or prior.response_snapshot->>'entity' is distinct from p_entity::text then raise exception 'operation_payload_changed' using errcode='40001';end if;
  if prior.status='committed' then return prior.response_snapshot;end if;
 end if;
 if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) not between 1 and 20 then raise exception 'invalid_receive_batch';end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_entries))<>jsonb_array_length(p_entries) or (select count(distinct value->>'operation') from jsonb_array_elements(p_entries))<>jsonb_array_length(p_entries) then raise exception 'duplicate_receive_issue';end if;

 perform 1 from production_orders where id in (
  select (g.value->>'orderId')::uuid from jsonb_array_elements(p_entries) e
   cross join lateral jsonb_array_elements(coalesce(e.value#>'{effect,job,orderGroups}','[]'::jsonb)) g
 ) order by id for update;
 for entry in select value from jsonb_array_elements(p_entries) order by value->>'operation' loop
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||(entry->>'operation'),33));
 end loop;
 -- Jobs then physical stock; nested committers already hold their plan locks.
 
 for entry in select value from jsonb_array_elements(p_entries) order by value->>'id' loop
  perform pg_advisory_xact_lock(hashtextextended(entry->>'id',33));
 end loop;
 perform 1 from inventory_units where id in(select (s.value->'before'->>'id')::uuid from jsonb_array_elements(p_entries) e cross join lateral jsonb_array_elements(e.value->'effect'->'stocks') s where s.value->'before'<>'null'::jsonb) order by id for update;
 for entry in select value from jsonb_array_elements(p_entries) order by value->>'id' loop
  if entry->'effect'->'event'->>'action' is distinct from 'receive' or entry->'effect'->'job'->>'entity' is distinct from p_entity::text or entry->'effect'->'job'->>'id' is distinct from entry->>'id' then raise exception 'invalid_receive_source';end if;
  result:=commit_production_workspace(p_business,p_group,p_actor,p_entity,(entry->>'id')::uuid,(entry->>'revision')::integer,(entry->>'operation')::uuid,entry->>'hash',entry->'effect');
  results:=results||jsonb_build_array(result);
 end loop;
 result:=jsonb_build_object('version',1,'entity',p_entity,'operation',p_operation,'results',results);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'production_receive_batch',p_operation::text,p_hash,'committed',result);
 return result;
end $function$

