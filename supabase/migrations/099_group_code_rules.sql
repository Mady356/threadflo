begin;
create table public.item_naming_versions(
 business_id uuid not null references public.businesses(id),revision integer not null,
 rule jsonb not null,actor_id uuid not null,operation_id uuid not null,
 request jsonb not null,created_at timestamptz not null default now(),
 primary key(business_id,revision),unique(business_id,operation_id)
);
alter table public.item_naming_versions enable row level security;
revoke all on public.item_naming_versions from public,anon,authenticated;
grant select on public.item_naming_versions to service_role;
create function public.valid_item_code_format(p_rule jsonb) returns boolean language plpgsql immutable set search_path=public as $$
declare n integer;
begin
 if jsonb_typeof(p_rule) is distinct from 'object' or jsonb_typeof(p_rule->'fields') is distinct from 'array' then return false;end if;
 n:=jsonb_array_length(p_rule->'fields');
 return n between 1 and 5 and (select count(distinct value) from jsonb_array_elements_text(p_rule->'fields'))=n
 and not exists(select 1 from jsonb_array_elements_text(p_rule->'fields') where value is null or value not in ('who','product','design','colour','size'))
 and jsonb_typeof(p_rule->'separator')='string' and length(p_rule->>'separator')<=8 and p_rule->>'separator' !~ '[[:cntrl:]]';
end $$;
create or replace function public.business_naming_version() returns integer language sql stable set search_path=public as $$select 2$$;
create or replace function public.save_item_naming_rule(p_business uuid,p_actor uuid,p_rule jsonb,p_revision integer) returns integer
language plpgsql security definer set search_path=public as $$
declare rev integer;kind text;entry record;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'permission_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':item-naming',0));
 select revision into rev from item_naming_rules where business_id=p_business;
 if coalesce(rev,0) is distinct from p_revision then raise exception 'naming_revision_changed';end if;
 if p_rule->>'version' is distinct from '2' or not coalesce(valid_item_code_format(p_rule),false) then raise exception 'invalid_rule';end if;
 foreach kind in array array['supplierLabels','productLabels','colourLabels'] loop
  if jsonb_typeof(p_rule->kind) is distinct from 'object' or (select count(*) from jsonb_each(p_rule->kind))>500 then raise exception 'invalid_rule';end if;
  for entry in select key,value from jsonb_each(p_rule->kind) loop
   if length(trim(entry.key))=0 or length(entry.key)>160 or jsonb_typeof(entry.value)<>'string' or length(trim(entry.value#>>'{}'))=0 or length(entry.value#>>'{}')>160 then raise exception 'invalid_rule';end if;
  end loop;
 end loop;
 if p_rule?'groups' then
  if jsonb_typeof(p_rule->'groups') is distinct from 'object' then raise exception 'invalid_rule';end if;
  for entry in select key,value from jsonb_each(p_rule->'groups') loop
   if entry.key not in ('finished','material') or not coalesce(valid_item_code_format(entry.value),false) then raise exception 'invalid_rule';end if;
  end loop;
 end if;
 -- Immutable prior versions remain available even after a format changes.
 if rev is not null then
  insert into item_naming_versions(business_id,revision,rule,actor_id,operation_id,request)
  select p_business,rev,rule,p_actor,gen_random_uuid(),jsonb_build_object('source','prior policy') from item_naming_rules where business_id=p_business
  on conflict(business_id,revision) do nothing;
 end if;
 insert into item_naming_rules(business_id,rule,revision,updated_by) values(p_business,p_rule,p_revision+1,p_actor)
 on conflict(business_id) do update set rule=excluded.rule,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now();
 return p_revision+1;
end $$;
create function public.save_item_code_rule(p_business uuid,p_actor uuid,p_rule jsonb,p_revision integer,p_operation uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare prior item_naming_versions%rowtype;rev integer;request jsonb:=jsonb_build_object('rule',p_rule,'revision',p_revision);
begin
 if p_operation is null or not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'permission_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||':item-naming',0));
 select * into prior from item_naming_versions where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>request then raise exception 'naming_operation_changed';end if;
  return jsonb_build_object('revision',prior.revision,'rule',prior.rule);
 end if;
 rev:=save_item_naming_rule(p_business,p_actor,p_rule,p_revision);
 insert into item_naming_versions(business_id,revision,rule,actor_id,operation_id,request) values(p_business,rev,p_rule,p_actor,p_operation,request);
 return jsonb_build_object('revision',rev,'rule',p_rule);
end $$;
create function public.item_group_code_rule(p_business uuid,p_category text) returns jsonb language sql stable security definer set search_path=public as $$
 select r || coalesce(r->'groups'->case when lower(p_category) in ('fabric','raw_material','material','trim','yarn','purchased_material') then 'material' else 'finished' end,'{}'::jsonb)
 from (select item_naming_rule(p_business) r) policy
$$;
-- Future proposals use their group policy. Confirmed documents retain their
-- saved rule/code snapshots; this does not rewrite any product or alias.
create or replace function public.purchase_colour_code(p_business uuid,p_supplier uuid,p_supplier_name text,item jsonb) returns text language sql stable security definer set search_path=public as $$
 select item_business_code(r,(case when p_supplier is null then
 jsonb_set(item_naming_parts(r,p_supplier,item->>'category',item->>'supplierCode',item->>'colour'),'{who}',to_jsonb(coalesce(p_supplier_name,'')))
 else item_naming_parts(r,p_supplier,item->>'category',item->>'supplierCode',item->>'colour') end)||jsonb_build_object('size',coalesce(item->>'size','')))
 from (select item_group_code_rule(p_business,item->>'category') r) policy
$$;
create function public.find_item_code(p_business uuid,p_group uuid,p_entity uuid,p_code text,p_offset integer) returns jsonb language sql stable security definer set search_path=public as $$
 with matches as (
 select p.id,p.title,coalesce(nullif(p.metadata->>'business_product_code',''),p.internal_code,p.barcode,'') code,p.metadata->>'colour' colour,p.metadata->>'size' size,
 exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and a.product_id=p.id and lower(a.code)=lower(p_code)) alias
 from products p where p.business_group_id=p_group and p.current_entity_id=p_entity and p.status<>'archived'
 and p_code<>'' and (lower(p.metadata->>'business_product_code')=lower(p_code) or lower(p.internal_code)=lower(p_code) or lower(p.barcode)=lower(p_code)
 or exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and a.product_id=p.id and lower(a.code)=lower(p_code)))
 order by p.id limit 41 offset greatest(0,least(p_offset,100000))
 ), page as (select * from matches order by id limit 40)
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(page) order by id) from page),'[]'::jsonb),'next',case when (select count(*) from matches)>40 then p_offset+40 else null end)
$$;
revoke all on function valid_item_code_format(jsonb),save_item_code_rule(uuid,uuid,jsonb,integer,uuid),item_group_code_rule(uuid,text),find_item_code(uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function valid_item_code_format(jsonb),save_item_code_rule(uuid,uuid,jsonb,integer,uuid),item_group_code_rule(uuid,text),find_item_code(uuid,uuid,uuid,text,integer) to service_role;
notify pgrst,'reload schema';
commit;
