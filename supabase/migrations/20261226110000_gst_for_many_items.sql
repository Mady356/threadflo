-- GST for many items at once, and one turnover question in Business details.
-- Reads and writes the same dated records as the one-item form (087): one per item, append only.
-- Safe to apply before the app that uses it: nothing here changes what the present app reads or saves.
begin;

create function public.item_gst_scope(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid)
returns void language plpgsql stable security invoker set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager'))
    or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
    or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
    or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity
      and 'false' in (permissions->>'view',permissions->>'view_product_passport',permissions->>'item_master_edit'))
  then raise exception 'item_gst_denied' using errcode='42501'; end if;
end $$;

create function public.item_gst_code(p_value text) returns text language sql immutable set search_path=pg_catalog as $$
  select case when regexp_replace(coalesce(p_value,''),'[\s.]','','g') ~ '^(\d{4}|\d{6}|\d{8})$' then regexp_replace(p_value,'[\s.]','','g') end;
$$;

-- Every design, colour and size of a branch with the record that counts today. The HSN of one that waits comes from the
-- shop's own list, else from what the shop confirmed for the same design, else from the supplier's bill. Never from a name.
-- (jit=off here and below: compiling the query took longer than running it, even for 20,000 rows.)
create function public.item_gst_rows(p_group uuid,p_entity uuid,p_on date)
returns table(item uuid,design uuid,title text,code text,category text,hsn text,hsn_from text,bill_rate numeric,price numeric,latest uuid,record jsonb)
language sql stable security invoker set search_path=public,pg_temp set jit=off as $$
  with own as materialized (
    select p.id,coalesce(p.item_master_id,p.id) as item,coalesce(d.id,p.id) as design,p.metadata,
      case when p.item_master_id is not null then merchant_csv_legacy_master(p_group,p.item_master_id) end as master,
      coalesce(d.title,p.title) as title,
      coalesce(nullif(coalesce(d.metadata,p.metadata)->>'business_product_code',''),coalesce(d.internal_code,p.internal_code),coalesce(d.barcode,p.barcode),'') as code,
      coalesce(nullif(btrim(p.category),''),nullif(btrim(d.category),''),'Uncategorised') as category,
      d.metadata as design_metadata,p.price,d.price as design_price
    from products p left join products d on d.id=p.parent_product_id and d.business_group_id=p_group and d.current_entity_id=p_entity and d.status<>'archived'
    where p.business_group_id=p_group and p.current_entity_id=p_entity and p.status<>'archived'
  ), records as materialized (
    select o.id,o.design,n.id as latest,t.profile as record
    from own o
    left join lateral (select x.id from item_tax_profiles x where x.business_group_id=p_group and x.item_master_id=o.item
      order by x.created_at desc,x.id desc limit 1) n on true
    left join lateral (select x.profile from item_tax_profiles x where x.business_group_id=p_group and x.item_master_id=o.item and x.effective_from<=p_on
      order by x.effective_from desc,x.created_at desc,x.id desc limit 1) t on true
  ), alike as (
    select distinct on (design) design,item_gst_code(record->>'hsn') as hsn from records
    where record->>'status'='approved' order by design,record->>'reviewedAt' desc
  ), bills as materialized (
    select o.id,o.design,item_gst_code(l.hsn_code) as hsn,l.gst_rate,l.created_at,l.id as line
    from own o join purchase_line_items l on l.product_id=o.id where item_gst_code(l.hsn_code) is not null
  ), own_bill as (select distinct on (id) id,hsn,gst_rate from bills order by id,created_at desc,line),
  design_bill as (select distinct on (design) design,hsn,gst_rate from bills order by design,created_at desc,line)
  select o.item,o.design,o.title,o.code,o.category,
    coalesce(c.listed,a.hsn,b.hsn,f.hsn,''),
    case when c.listed is not null then 'list' when a.hsn is not null then 'shop' when coalesce(b.hsn,f.hsn) is not null then 'bill' else '' end,
    case when b.hsn is not null then b.gst_rate else f.gst_rate end,
    coalesce((o.master->>'gst_inclusive_retail_rate')::numeric,
      case when o.metadata->>'gst_inclusive_retail_rate' ~ '^[0-9]+(\.[0-9]+)?$' then (o.metadata->>'gst_inclusive_retail_rate')::numeric end,o.price,
      case when o.design_metadata->>'gst_inclusive_retail_rate' ~ '^[0-9]+(\.[0-9]+)?$' then (o.design_metadata->>'gst_inclusive_retail_rate')::numeric end,o.design_price),
    r.latest,r.record
  from own o join records r on r.id=o.id left join alike a on a.design=o.design left join own_bill b on b.id=o.id left join design_bill f on f.design=o.design
  cross join lateral (select coalesce(item_gst_code(o.master->>'hsn_sac'),item_gst_code(o.metadata->>'hsn_sac'),item_gst_code(o.design_metadata->>'hsn_sac')) as listed) c;
$$;

-- The groups: the same kind of thing with the same code, still waiting or already confirmed with the same answer.
create function public.item_gst_groups(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_on date)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp set jit=off as $$
declare result jsonb;
begin
  perform item_gst_scope(p_business,p_group,p_entity,p_actor);
  with rows as materialized (
    select r.*,coalesce(r.record->>'status'='approved',false) as confirmed from item_gst_rows(p_group,p_entity,p_on) r
  ), grouped as (
    select confirmed,lower(category) as key,case when confirmed then record->>'hsn' else hsn end as code,
      case when confirmed then record->>'rule' end as rule,case when confirmed then record->>'rate' end as rate,
      mode() within group (order by category) as category,count(distinct design) as items,
      case when bool_or(hsn_from='list') then 'list' when bool_or(hsn_from='shop') then 'shop' when bool_or(hsn_from='bill') then 'bill' else '' end as came_from,
      coalesce(jsonb_agg(distinct bill_rate) filter (where bill_rate is not null),'[]') as bill_rates,
      (array_agg(record order by record->>'reviewedAt' desc))[1] as record
    from rows group by 1,2,3,4,5
  )
  select jsonb_build_object('items',(select count(distinct design) from rows),'waiting',(select count(distinct design) from rows where not confirmed),
    'groups',coalesce((select jsonb_agg(jsonb_build_object('category',category,'hsn',code,'from',case when confirmed then '' else came_from end,'items',items,
      'billRates',bill_rates,'confirmed',case when confirmed then record end,
      'by',case when confirmed then (select u.full_name from user_profiles u where u.user_id::text=record->>'reviewedBy' and u.business_id=p_business limit 1) end)
      order by confirmed,items desc,key,code) from grouped),'[]')) into result;
  return result;
end $$;

-- The colours and sizes of one group. A waiting group can take in several codes, such as 5007 and 50072010.
create function public.item_gst_matching(p_group uuid,p_entity uuid,p_on date,p_category text,p_hsn text[],p_confirmed boolean,p_rule text,p_rate text)
returns table(item uuid,design uuid,title text,code text,price numeric,latest uuid,record jsonb)
language sql stable security invoker set search_path=public,pg_temp set jit=off as $$
  select r.item,r.design,r.title,r.code,r.price,r.latest,r.record from item_gst_rows(p_group,p_entity,p_on) r
  where lower(r.category)=lower(p_category) and coalesce(r.record->>'status'='approved',false)=p_confirmed
    and case when p_confirmed then r.record->>'hsn'=any(p_hsn) and r.record->>'rule' is not distinct from p_rule and r.record->>'rate' is not distinct from p_rate
      else r.hsn=any(p_hsn) end;
$$;

create function public.item_gst_group(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_on date,p_category text,p_hsn text[],p_confirmed boolean,p_rule text,p_rate text)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp set jit=off as $$
declare result jsonb;
begin
  perform item_gst_scope(p_business,p_group,p_entity,p_actor);
  with designs as (
    select design,min(title) as title,min(code) as code,max(price) as price from item_gst_matching(p_group,p_entity,p_on,p_category,p_hsn,p_confirmed,p_rule,p_rate)
    group by design order by 2,1 limit 2001
  ), numbered as (select *,row_number() over (order by title,design) as place from designs)
  select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',design,'title',title,'code',code,'price',price) order by place) filter (where place<=2000),'[]'),
    'more',count(*)>2000) into result from numbered;
  return result;
end $$;

-- One step: up to 500 colours and sizes of the group, each with its own dated record. The screen asks again until none is left.
-- Each takes the same lock as the one-item form and as a sale being confirmed (087), always in one order. One that changed
-- meanwhile is left for the next step, which reads it afresh. The same operation never gives an item a second record.
create function public.confirm_item_gst(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_on date,p_operation uuid,
  p_category text,p_hsn text[],p_confirmed boolean,p_rule text,p_rate text,p_only uuid[],p_except uuid[],p_profile jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=public,pg_temp set jit=off as $$
declare line record; newest uuid; effective date; saved integer:=0; remaining integer;
begin
  perform item_gst_scope(p_business,p_group,p_entity,p_actor);
  if p_operation is null or p_on is null or jsonb_typeof(p_profile) is distinct from 'object' or p_profile->>'status' is distinct from 'approved'
    or p_profile->>'hsn' is distinct from item_gst_code(p_profile->>'hsn') or coalesce(btrim(p_profile->>'evidence'),'')='' or coalesce(btrim(p_profile->>'reference'),'')=''
    or p_profile->>'reviewedBy' is distinct from p_actor::text or (p_profile->>'effectiveFrom')::date>p_on
  then raise exception 'item_gst_invalid'; end if;
  for line in select * from (
      select distinct on (m.item) m.item,m.latest,m.record,md5(p_operation::text||':'||m.item::text)::uuid as id
      from item_gst_matching(p_group,p_entity,p_on,p_category,p_hsn,p_confirmed,p_rule,p_rate) m
      where (p_only is null or m.design=any(p_only)) and (p_except is null or m.design<>all(p_except)) order by m.item
    ) chosen where not exists(select 1 from item_tax_profiles done where done.id=chosen.id) order by item limit 500
  loop
    perform pg_advisory_xact_lock(hashtextextended(p_group::text||':gst:'||line.item::text,0));
    select id into newest from item_tax_profiles where item_master_id=line.item and business_group_id=p_group order by created_at desc,id desc limit 1;
    if not found then newest:=null; end if;
    if newest is distinct from line.latest then continue; end if;
    -- A record that already counts from a later day would hide this one, so this one starts that day.
    effective:=greatest((p_profile->>'effectiveFrom')::date,(line.record->>'effectiveFrom')::date);
    insert into item_tax_profiles(id,business_group_id,item_master_id,effective_from,profile)
      values(line.id,p_group,line.item,effective,p_profile||jsonb_build_object('id',line.id,'effectiveFrom',effective));
    saved:=saved+1;
  end loop;
  select count(distinct m.item) into remaining from item_gst_matching(p_group,p_entity,p_on,p_category,p_hsn,p_confirmed,p_rule,p_rate) m
    where (p_only is null or m.design=any(p_only)) and (p_except is null or m.design<>all(p_except))
      and not exists(select 1 from item_tax_profiles done where done.id=md5(p_operation::text||':'||m.item::text)::uuid);
  return jsonb_build_object('saved',saved,'left',remaining);
end $$;

-- Business details, as in 20261207000504, with one more question: has turnover ever been above 5 crore?
-- An app that does not ask it saves exactly as before, and an earlier answer stays with the same registration.
create or replace function public.more_business_profile(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager'))
 or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'manage_people'='false')) then raise exception 'profile_scope_denied' using errcode='42501';end if;
 select jsonb_build_object('entity',e.id,'businessName',g.name,'legalName',coalesce(e.legal_name,''),'address',coalesce(e.address,''),
 'state',coalesce(e.billing_state_code,''),'gstStatus',coalesce(e.gst_status,'Not set'),'gstin',coalesce(e.gstin,''),
 'defaultGodown',coalesce(e.default_godown_id::text,''),'revision',g.details_revision,
 'registrationKind',case when e.gst_registration_review->>'gstin'=e.gstin then e.gst_registration_review->>'kind' end,
 'registrationReviewedOn',case when e.gst_registration_review->>'gstin'=e.gstin then e.gst_registration_review->>'reviewedOn' end,
 'turnover',case when e.gst_registration_review->>'gstin'=e.gstin then (e.gst_registration_review->'turnover')-'answeredBy' end)
 into result from company_entities e join business_groups g on g.id=e.business_group_id where e.id=p_entity and g.id=p_group;
 return result;
end $$;

create or replace function public.save_more_business_profile(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_operation uuid,p_revision bigint,p_profile jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare previous jsonb; saved jsonb; prior business_profile_operations%rowtype; status text; gst text; godown uuid; state text; request jsonb; registration text:=nullif(p_profile->>'reviewRegistration','');
 today date:=(statement_timestamp() at time zone 'Asia/Kolkata')::date; answer text:=nullif(p_profile->>'turnoverAnswer','');
 closed integer:=extract(year from today)::integer-case when extract(month from today)<4 then 2 else 1 end;
begin
 perform more_business_profile(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin')) then raise exception 'profile_scope_denied' using errcode='42501';end if;
 if p_operation is null or p_revision is null or p_revision<0 or jsonb_typeof(p_profile) is distinct from 'object' then raise exception 'profile_invalid';end if;
 perform 1 from business_groups where id=p_group for update;
 request:=jsonb_build_object('revision',p_revision,'profile',p_profile,'entity',p_entity);
 select * into prior from business_profile_operations where business_id=p_business and operation_id=p_operation;
 if found then
  if prior.actor_id<>p_actor or prior.request<>request then raise exception 'profile_operation_changed';end if;
  return prior.result;
 end if;
 previous:=more_business_profile(p_business,p_group,p_entity,p_actor);
 if (previous->>'revision')::bigint<>p_revision then raise exception 'profile_revision_changed';end if;
 if p_profile->>'entity' is distinct from p_entity::text
 or length(trim(coalesce(p_profile->>'businessName',''))) not between 1 and 150
 or length(coalesce(p_profile->>'legalName',''))>240 or length(coalesce(p_profile->>'address',''))>500
 or p_profile->>'gstStatus' is null or p_profile->>'gstStatus' not in ('Not set','Registered','Unregistered')
 then raise exception 'profile_invalid';end if;
 status:=p_profile->>'gstStatus';gst:=upper(trim(coalesce(p_profile->>'gstin','')));state:=coalesce(p_profile->>'state','');
 if (status='Registered' and gst='') or (status='Registered' and gst<>'' and gst !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
 or (state<>'' and state !~ '^[0-9]{2}$') or (status='Registered' and gst<>'' and state<>'' and left(gst,2)<>state)
 or (status<>'Registered' and gst<>'' and not(status='Not set' and gst=previous->>'gstin')) then raise exception 'profile_invalid';end if;
 if registration is not null and (registration not in ('regular','composition') or status<>'Registered'
   or gst='' or coalesce(trim(p_profile->>'address'),'')='') then raise exception 'profile_invalid'; end if;
 if answer is not null and answer not in ('yes','no') then raise exception 'profile_invalid'; end if;
 -- The question names the last year that is over. If that year changed while the form was open, it is asked again.
 if answer is not null and p_profile->>'turnoverThrough' is distinct from closed::text then raise exception 'profile_revision_changed'; end if;
 godown:=nullif(p_profile->>'defaultGodown','')::uuid;
 if godown is not null and not exists(select 1 from inventory_locations where id=godown and company_entity_id=p_entity and location_type not in ('external_party','transit')) then raise exception 'profile_location_denied' using errcode='42501';end if;
 update business_groups set name=trim(p_profile->>'businessName'),details_revision=details_revision+1 where id=p_group;
 update businesses set name=trim(p_profile->>'businessName') where id=p_business;
 update company_entities set legal_name=nullif(trim(p_profile->>'legalName'),''),address=nullif(trim(p_profile->>'address'),''),
 default_godown_id=godown,gst_status=status,billing_state_code=nullif(state,''),gstin=nullif(gst,''),
 gst_registration_review=case
  when registration is not null then
   (case when gst_registration_review->>'gstin'=gst and gst_registration_review->>'kind'=registration
     then gst_registration_review else jsonb_build_object('turnoverByYear','{}'::jsonb) end)
   || jsonb_build_object('gstin',gst,'kind',registration,'reviewedOn',today)
  when gst is distinct from coalesce(company_entities.gstin,'') then null
  else gst_registration_review end,
 updated_at=clock_timestamp() where id=p_entity and business_group_id=p_group;
 -- One answer, kept as one fact with the years it covers. No yearly figure is made up from it.
 if answer is not null then
  update company_entities set gst_registration_review=gst_registration_review||jsonb_build_object('turnover',jsonb_build_object(
   'above',answer='yes','crore',5,'through',closed,'answeredOn',today,'answeredBy',p_actor))
   where id=p_entity and business_group_id=p_group and gst_registration_review->>'gstin'=gst and gst_registration_review->>'kind'='regular';
  if not found then raise exception 'profile_invalid'; end if;
 end if;
 saved:=more_business_profile(p_business,p_group,p_entity,p_actor);
 insert into business_profile_operations(business_id,operation_id,actor_id,company_entity_id,request,before_value,result)
 values(p_business,p_operation,p_actor,p_entity,request,previous,saved);
 return saved;
end $$;

revoke all on function public.item_gst_scope(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.item_gst_code(text) from public,anon,authenticated;
revoke all on function public.item_gst_rows(uuid,uuid,date) from public,anon,authenticated;
revoke all on function public.item_gst_groups(uuid,uuid,uuid,uuid,date) from public,anon,authenticated;
revoke all on function public.item_gst_matching(uuid,uuid,date,text,text[],boolean,text,text) from public,anon,authenticated;
revoke all on function public.item_gst_group(uuid,uuid,uuid,uuid,date,text,text[],boolean,text,text) from public,anon,authenticated;
revoke all on function public.confirm_item_gst(uuid,uuid,uuid,uuid,date,uuid,text,text[],boolean,text,text,uuid[],uuid[],jsonb) from public,anon,authenticated;
grant execute on function public.item_gst_scope(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.item_gst_code(text) to service_role;
grant execute on function public.item_gst_rows(uuid,uuid,date) to service_role;
grant execute on function public.item_gst_groups(uuid,uuid,uuid,uuid,date) to service_role;
grant execute on function public.item_gst_matching(uuid,uuid,date,text,text[],boolean,text,text) to service_role;
grant execute on function public.item_gst_group(uuid,uuid,uuid,uuid,date,text,text[],boolean,text,text) to service_role;
grant execute on function public.confirm_item_gst(uuid,uuid,uuid,uuid,date,uuid,text,text[],boolean,text,text,uuid[],uuid[],jsonb) to service_role;
notify pgrst,'reload schema';
commit;
