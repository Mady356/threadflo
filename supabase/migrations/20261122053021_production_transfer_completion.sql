begin;
-- Extend the existing scoped, CAS-protected physical transaction; never chain
-- dispatch and arrival requests to simulate an immediate atomic transfer.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.commit_godown_transfer(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb)'::regprocedure) into definition;
 anchor:='action not in (''save'',''dispatch'',''arrive'')';
 if position(anchor in definition)=0 then raise exception 'Review transfer committer before completion migration';end if;
 definition:=replace(definition,anchor,'action not in (''save'',''dispatch'',''arrive'',''receive_now'',''discrepancy'')');
 definition:=replace(definition,'action in (''save'',''dispatch'') and old.id','action in (''save'',''dispatch'',''receive_now'') and old.id');
 definition:=replace(definition,'action=''arrive'' and (old.id','action in (''arrive'',''discrepancy'') and (old.id');
 anchor:=' physical:=commit_production_workspace(';
 if position(anchor in definition)=0 then raise exception 'Review transfer physical transaction before completion migration';end if;
 definition:=replace(definition,anchor,$guards$
 if action='receive_now' and (p_document->>'status' is distinct from 'arrived' or exists (
  select 1 from jsonb_array_elements(p_document->'lines') l where (l->>'received')::numeric is distinct from (l->>'quantity')::numeric
 )) then raise exception 'invalid_immediate_receipt';end if;
 if action='discrepancy' and (
  p_document->>'status' is distinct from 'in_transit'
  or jsonb_array_length(p_effect->'stocks')<>0 or jsonb_array_length(p_effect->'movements')<>0
  or (p_document-'revision'-'updatedAt'-'discrepancies') is distinct from (old.document-'revision'-'updatedAt'-'discrepancies')
  or jsonb_array_length(p_document->'discrepancies') is distinct from jsonb_array_length(coalesce(old.document->'discrepancies','[]'::jsonb))+1
  or (p_document->'discrepancies')-(jsonb_array_length(p_document->'discrepancies')-1) is distinct from coalesce(old.document->'discrepancies','[]'::jsonb)
 ) then raise exception 'discrepancy_cannot_change_stock';end if;
 $guards$||anchor);
 execute definition;
end $migration$;
create function public.production_transfer_completion_version() returns integer language sql stable as $$select 1$$;
revoke all on function public.production_transfer_completion_version() from public,anon,authenticated;
grant execute on function public.production_transfer_completion_version() to service_role;
notify pgrst,'reload schema';
commit;
