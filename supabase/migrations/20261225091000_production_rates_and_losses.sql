begin;
-- An issued job stays locked except for the fields it already lets change, plus
-- the rate a karigar asked for and the record of lost or spoiled material.
-- Loss records can only be added to: never edited, reordered or removed.
do $migration$
declare definition text; anchor text;
begin
 select pg_get_functiondef('public.guard_production_issued_instructions()'::regprocedure) into definition;
 anchor:='-''finalizedAt''-''costSummary'')';
 if (length(definition)-length(replace(definition,anchor,'')))/length(anchor)<>2 then raise exception 'Review issued job lock before rate and loss migration';end if;
 definition:=replace(definition,anchor,'-''finalizedAt''-''costSummary''-''quote''-''writeOffs'')');
 anchor:='for old_row in select value from jsonb_array_elements(old.workspace->''inputs'') loop';
 if position(anchor in definition)=0 then raise exception 'Review issued job materials lock before rate and loss migration';end if;
 definition:=replace(definition,anchor,$guards$if exists (
   select 1 from jsonb_array_elements(coalesce(old.workspace->'writeOffs','[]'::jsonb)) with ordinality entry(value,place)
   where entry.value is distinct from new.workspace->'writeOffs'->(entry.place::integer-1)
  ) then raise exception 'recorded_loss_locked';end if;
  $guards$||anchor);
 execute definition;
end $migration$;
create function public.production_rate_and_loss_version() returns integer language sql stable set search_path='' as $$select 1$$;
revoke all on function public.production_rate_and_loss_version() from public,anon,authenticated;
grant execute on function public.production_rate_and_loss_version() to service_role;
notify pgrst,'reload schema';
commit;
