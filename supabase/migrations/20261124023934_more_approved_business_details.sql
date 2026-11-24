begin;

-- Explicit, nullable facts: do not infer or backfill legacy GST registration.
alter table public.company_entities add column if not exists default_godown_id uuid references public.inventory_locations(id);
alter table public.company_entities add column if not exists gst_status text check(gst_status in ('Not set','Registered','Unregistered'));
alter table public.company_entities add column if not exists billing_state_code text;
alter table public.business_groups add column if not exists details_revision bigint not null default 0;

create table public.business_profile_operations (
 business_id uuid not null references public.businesses(id), operation_id uuid not null,
 actor_id uuid not null, company_entity_id uuid not null references public.company_entities(id),
 request jsonb not null, before_value jsonb not null, result jsonb not null,
 created_at timestamptz not null default clock_timestamp(), primary key(business_id,operation_id)
);
alter table public.business_profile_operations enable row level security;
revoke all on public.business_profile_operations from public,anon,authenticated;
grant select,insert on public.business_profile_operations to service_role;

create function public.more_business_profile(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager'))
 or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
 or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
 or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'manage_people'='false')) then raise exception 'profile_scope_denied' using errcode='42501';end if;
 select jsonb_build_object('entity',e.id,'businessName',g.name,'legalName',coalesce(e.legal_name,''),'address',coalesce(e.address,''),
 'state',coalesce(e.billing_state_code,''),'gstStatus',coalesce(e.gst_status,'Not set'),'gstin',coalesce(e.gstin,''),
 'defaultGodown',coalesce(e.default_godown_id::text,''),'revision',g.details_revision)
 into result from company_entities e join business_groups g on g.id=e.business_group_id where e.id=p_entity and g.id=p_group;
 return result;
end $$;

create function public.save_more_business_profile(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_operation uuid,p_revision bigint,p_profile jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare previous jsonb; saved jsonb; prior business_profile_operations%rowtype; status text; gst text; godown uuid; state text; request jsonb;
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
 godown:=nullif(p_profile->>'defaultGodown','')::uuid;
 if godown is not null and not exists(select 1 from inventory_locations where id=godown and company_entity_id=p_entity and location_type not in ('external_party','transit')) then raise exception 'profile_location_denied' using errcode='42501';end if;
 update business_groups set name=trim(p_profile->>'businessName'),details_revision=details_revision+1 where id=p_group;
 update businesses set name=trim(p_profile->>'businessName') where id=p_business;
 update company_entities set legal_name=nullif(trim(p_profile->>'legalName'),''),address=nullif(trim(p_profile->>'address'),''),
 default_godown_id=godown,gst_status=status,billing_state_code=nullif(state,''),gstin=nullif(gst,''),
 gst_registration_review=case when gst is distinct from coalesce(company_entities.gstin,'') then null else gst_registration_review end,
 updated_at=clock_timestamp() where id=p_entity and business_group_id=p_group;
 saved:=more_business_profile(p_business,p_group,p_entity,p_actor);
 insert into business_profile_operations(business_id,operation_id,actor_id,company_entity_id,request,before_value,result)
 values(p_business,p_operation,p_actor,p_entity,request,previous,saved);
 return saved;
end $$;
revoke all on function public.more_business_profile(uuid,uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.save_more_business_profile(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.more_business_profile(uuid,uuid,uuid,uuid) to service_role;
grant execute on function public.save_more_business_profile(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
