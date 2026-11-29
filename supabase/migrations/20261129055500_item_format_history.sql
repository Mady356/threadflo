-- Identify the saved version in which each group's current format took effect.
-- The global revision remains the concurrency token on every write.
create function public.item_format_history(p_business uuid,p_revision integer) returns jsonb
language sql stable security invoker set search_path=public,pg_temp as $$
 with versions as (
  select revision,rule from item_naming_versions where business_id=p_business and revision<=p_revision
  union all
  select r.revision,r.rule from item_naming_rules r where business_id=p_business and revision=p_revision
  and not exists(select 1 from item_naming_versions h where h.business_id=r.business_id and h.revision=r.revision)
 ), formats as (
  select revision,kind, jsonb_build_object('fields',coalesce(rule->'groups'->kind->'fields',rule->'fields'),
   'separator',coalesce(rule->'groups'->kind->'separator',rule->'separator')) as format
  from versions cross join (values('finished'),('material')) as groups(kind)
 ), changes as (
  select *,lag(format) over(partition by kind order by revision) as previous,
   lag(revision) over(partition by kind order by revision) as prior_revision from formats
 ), distinct_formats as (
  select *,row_number() over(partition by kind order by revision) as sequence from changes
  where previous is distinct from format or prior_revision+1<>revision
 ), latest as (
  select distinct on(kind) kind,revision,sequence,
   case when prior_revision=revision-1 then previous end as previous from distinct_formats order by kind,revision desc
 )
 select coalesce(jsonb_object_agg(kind,jsonb_build_object('revision',revision,'sequence',sequence,'previous',previous)),'{}') from latest;
$$;
revoke all on function public.item_format_history(uuid,integer) from public,anon,authenticated;
grant execute on function public.item_format_history(uuid,integer) to service_role;
notify pgrst,'reload schema';
