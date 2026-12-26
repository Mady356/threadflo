begin;
-- A piece that never arrives can be closed by the person who checked it.
-- Same scoped, revision-checked transaction as dispatch and arrival: the lost
-- quantity leaves stock with its reason, and nothing is made available anywhere.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.commit_godown_transfer(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb)'::regprocedure) into definition;
 anchor:='''receive_now'',''discrepancy'')';
 if position(anchor in definition)=0 then raise exception 'Review transfer committer before write-off migration';end if;
 definition:=replace(definition,anchor,'''receive_now'',''discrepancy'',''write_off'')');
 anchor:='action in (''arrive'',''discrepancy'') and (old.id';
 if position(anchor in definition)=0 then raise exception 'Review transfer transitions before write-off migration';end if;
 definition:=replace(definition,anchor,'action in (''arrive'',''discrepancy'',''write_off'') and (old.id');
 anchor:=' physical:=commit_production_workspace(';
 if position(anchor in definition)=0 then raise exception 'Review transfer physical transaction before write-off migration';end if;
 definition:=replace(definition,anchor,$guards$
 if action='write_off' and (
  p_document->>'status' not in ('in_transit','arrived')
  or (p_document-'revision'-'updatedAt'-'writeOffs'-'lines'-'status') is distinct from (old.document-'revision'-'updatedAt'-'writeOffs'-'lines'-'status')
  or (select jsonb_agg(l-'writtenOff') from jsonb_array_elements(p_document->'lines') l) is distinct from (select jsonb_agg(l-'writtenOff') from jsonb_array_elements(old.document->'lines') l)
  or jsonb_array_length(p_document->'writeOffs') is distinct from jsonb_array_length(coalesce(old.document->'writeOffs','[]'::jsonb))+1
  or (p_document->'writeOffs')-(jsonb_array_length(p_document->'writeOffs')-1) is distinct from coalesce(old.document->'writeOffs','[]'::jsonb)
  or p_document#>>'{writeOffs,-1,actor}' is distinct from p_actor::text
  or length(trim(coalesce(p_document#>>'{writeOffs,-1,reason}','')))<3
  or jsonb_array_length(p_effect->'movements')=0
  or exists (select 1 from jsonb_array_elements(p_effect->'movements') m where m->>'movement_type' is distinct from 'adjustment' or m->>'to_location_id' is not null)
  or exists (select 1 from jsonb_array_elements(p_effect->'stocks') s where s->'before'='null'::jsonb and (s#>>'{after,status}' is distinct from 'archived' or s#>>'{after,metadata,condition}' is distinct from 'lost'))
  or (p_document->>'status'='arrived') is distinct from not exists (
   select 1 from jsonb_array_elements(p_document->'lines') l
   where (l->>'received')::numeric+coalesce((l->>'writtenOff')::numeric,0) is distinct from (l->>'quantity')::numeric)
 ) then raise exception 'invalid_transfer_write_off';end if;
 $guards$||anchor);
 execute definition;
end $migration$;
create function public.production_transfer_write_off_version() returns integer language sql stable set search_path='' as $$select 1$$;
revoke all on function public.production_transfer_write_off_version() from public,anon,authenticated;
grant execute on function public.production_transfer_write_off_version() to service_role;
notify pgrst,'reload schema';
commit;
