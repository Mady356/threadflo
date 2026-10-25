begin;
-- Business policy changes affect future codes only. No product, stock or barcode is rewritten.
create function public.business_naming_version() returns integer language sql stable set search_path=public as $$select 1$$;
revoke all on function business_naming_version() from public,anon,authenticated;
grant execute on function business_naming_version() to service_role;
create or replace function public.save_item_naming_rule(p_business uuid,p_actor uuid,p_rule jsonb,p_revision integer) returns integer
language plpgsql security definer set search_path=public as $$
declare rev integer;field_count integer;kind text;entry record;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'permission_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':item-naming',0));
 select revision into rev from item_naming_rules where business_id=p_business;
 if coalesce(rev,0)<>p_revision then raise exception 'naming_revision_changed';end if;
 if p_rule->>'version' is distinct from '2' or jsonb_typeof(p_rule->'fields') is distinct from 'array' then raise exception 'invalid_rule';end if;
 field_count:=jsonb_array_length(p_rule->'fields');
 if field_count not between 1 and 4 or (select count(distinct value) from jsonb_array_elements_text(p_rule->'fields'))<>field_count
  or exists(select 1 from jsonb_array_elements_text(p_rule->'fields') f where value is null or value not in ('who','product','design','colour'))
  or jsonb_typeof(p_rule->'separator') is distinct from 'string' or length(p_rule->>'separator')>8 or p_rule->>'separator' ~ '[[:cntrl:]]' then raise exception 'invalid_rule';end if;
 foreach kind in array array['supplierLabels','productLabels','colourLabels'] loop
  if jsonb_typeof(p_rule->kind) is distinct from 'object' or (select count(*) from jsonb_each(p_rule->kind))>500 then raise exception 'invalid_rule';end if;
  for entry in select key,value from jsonb_each(p_rule->kind) loop
   if (length(trim(entry.key))=0 or length(entry.key)>160) or jsonb_typeof(entry.value)<>'string' or (length(trim(entry.value#>>'{}'))=0 or length(entry.value#>>'{}')>160) then raise exception 'invalid_rule';end if;
  end loop;
 end loop;
 insert into item_naming_rules(business_id,rule,revision,updated_by) values(p_business,p_rule,p_revision+1,p_actor)
 on conflict(business_id) do update set rule=excluded.rule,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now();
 return p_revision+1;
end $$;
revoke all on function save_item_naming_rule(uuid,uuid,jsonb,integer) from public,anon,authenticated;
grant execute on function save_item_naming_rule(uuid,uuid,jsonb,integer) to service_role;
notify pgrst,'reload schema';
commit;
