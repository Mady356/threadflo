-- Older derived rows predate observation pins. Preserve them as historical rows
-- with unknown pins instead of inventing collection context.
alter table research.field_profiles add column supporting_observations jsonb
  check (supporting_observations is null or jsonb_typeof(supporting_observations)='array');
alter table research.comparison_results add column left_observation_ids bigint[], add column right_observation_ids bigint[];
grant select (left_observation_ids,right_observation_ids) on research.comparison_results to research_app;

create function research.check_derived_evidence() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare parent record; pair record;
begin
  if tg_table_name='field_profiles' then
    if new.created_by is distinct from research.actor() or new.supporting_observations is null
      or new.records_scanned <> jsonb_array_length(new.supporting_observations)
      or exists (select from jsonb_to_recordset(new.supporting_observations) as x(record_id uuid,version_id uuid,observation_id bigint)
        left join research.source_records r on r.id=x.record_id and r.tenant_id=new.tenant_id and r.dataset_id=new.dataset_id
        left join research.record_versions v on v.id=x.version_id and v.record_id=r.id and v.tenant_id=r.tenant_id
        left join research.record_observations o on o.id=x.observation_id and o.version_id=v.id and o.record_id=r.id and o.tenant_id=r.tenant_id
        where v.id is null or (x.observation_id is not null and o.id is null)) then
      raise exception 'invalid field profile evidence pins' using errcode='42501';
    end if;
  elsif tg_table_name='comparisons' then
    if new.created_by is distinct from research.actor()
      or (select count(*) from research.datasets d where d.id=any(array[new.left_dataset_id,new.right_dataset_id])
        and d.tenant_id=new.tenant_id) <> (case when new.left_dataset_id=new.right_dataset_id then 1 else 2 end) then
      raise exception 'invalid comparison scope' using errcode='42501';
    end if;
  else
    select c.tenant_id,c.left_dataset_id,c.right_dataset_id into parent
      from research.comparisons c where c.id=new.comparison_id and c.tenant_id=new.tenant_id and c.created_by=research.actor();
    if not found or new.left_observation_ids is null or new.right_observation_ids is null
      or cardinality(new.left_record_ids) is distinct from cardinality(new.left_version_ids)
      or cardinality(new.right_record_ids) is distinct from cardinality(new.right_version_ids)
      or cardinality(new.left_record_ids) <> cardinality(new.left_observation_ids)
      or cardinality(new.right_record_ids) <> cardinality(new.right_observation_ids) then
      raise exception 'invalid comparison evidence pins' using errcode='42501';
    end if;
    for pair in
      select parent.left_dataset_id as dataset_id,x.* from unnest(new.left_record_ids,new.left_version_ids,new.left_observation_ids) x(record_id,version_id,observation_id)
      union all
      select parent.right_dataset_id,x.* from unnest(new.right_record_ids,new.right_version_ids,new.right_observation_ids) x(record_id,version_id,observation_id)
    loop
      if not exists (select from research.source_records r join research.record_versions v on v.record_id=r.id and v.tenant_id=r.tenant_id
        where r.id=pair.record_id and r.dataset_id=pair.dataset_id and r.tenant_id=new.tenant_id and v.id=pair.version_id
          and (pair.observation_id is null or exists (select from research.record_observations o
            where o.id=pair.observation_id and o.tenant_id=r.tenant_id and o.record_id=r.id and o.version_id=v.id))) then
        raise exception 'comparison evidence pin does not match the referenced dataset' using errcode='42501';
      end if;
    end loop;
  end if;
  return new;
end $$;
revoke all on function research.check_derived_evidence() from public;
create trigger check_profile_evidence before insert on research.field_profiles for each row execute function research.check_derived_evidence();
create trigger check_comparison_scope before insert on research.comparisons for each row execute function research.check_derived_evidence();
create trigger check_comparison_evidence before insert on research.comparison_results for each row execute function research.check_derived_evidence();
update research.store_meta set value='11' where key='schema_version';
