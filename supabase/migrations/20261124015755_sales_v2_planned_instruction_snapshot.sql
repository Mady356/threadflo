begin;
-- A plan may add execution instructions/output wording without replacing the
-- customer's original, frozen source snapshot or its allocation identity.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.plan_production_lines(uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)'::regprocedure) into definition;
 anchor := '  item_id:=gen_random_uuid();snapshot:=line||';
 if position(anchor in definition)=0 then raise exception 'Review planning command before instruction extension';end if;
 definition:=replace(definition,anchor,$guard$
  if requested ? 'instructions' and (jsonb_typeof(requested->'instructions') is distinct from 'string' or length(requested->>'instructions')>10000)
    or requested ? 'description' and (jsonb_typeof(requested->'description') is distinct from 'string' or length(trim(requested->>'description')) not between 1 and 500)
  then raise exception 'invalid_plan_instructions';end if;
$guard$||anchor);
 anchor:='''description'',line->>''name''';
 if position(anchor in definition)=0 then raise exception 'Missing planned output description';end if;
 definition:=replace(definition,anchor,'''description'',coalesce(requested->>''description'',line->>''name'')');
 anchor:='''text'',coalesce(line->>''instructions'','''')';
 if position(anchor in definition)=0 then raise exception 'Missing planned instruction snapshot';end if;
 definition:=replace(definition,anchor,'''text'',coalesce(requested->>''instructions'',line->>''instructions'','''')');
 execute definition;
end $migration$;
create function public.production_planned_instruction_version() returns integer
 language sql stable security invoker set search_path='' as $$select 1$$;
revoke all on function public.production_planned_instruction_version() from public,anon,authenticated;
grant execute on function public.production_planned_instruction_version() to service_role;
notify pgrst,'reload schema';
commit;
