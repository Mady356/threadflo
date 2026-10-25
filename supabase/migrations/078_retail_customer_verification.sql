begin;
create function public.retail_customer_version() returns integer language sql stable set search_path=public as $$select 1$$;
revoke all on function retail_customer_version() from public,anon,authenticated;
grant execute on function retail_customer_version() to service_role;
-- Private verification context; employee authentication and privileges are unchanged.
create table public.retail_customer_challenges(
 id uuid primary key,business_id uuid not null references businesses(id),entity_id uuid not null references company_entities(id),actor_id uuid not null,
 phone text not null,phone_hash text not null,code_hash text not null,attempts integer not null default 0,
 created_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '10 minutes',
 consumed_at timestamptz,failed boolean not null default false,customer_id uuid references customers(id)
);
create index retail_customer_challenge_limits on retail_customer_challenges(business_id,phone_hash,created_at desc);
create index retail_customer_actor_limits on retail_customer_challenges(business_id,actor_id,created_at desc);
alter table retail_customer_challenges enable row level security;
revoke all on retail_customer_challenges from public,anon,authenticated;
grant all on retail_customer_challenges to service_role;
create index retail_customer_visits on sales_visits(business_id,customer_id,company_entity_id,updated_at desc) where status='active';

create function public.retail_customer_challenge(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_action text,p_id uuid,p_phone text,p_phone_hash text,p_code_hash text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c retail_customer_challenges%rowtype;matches uuid[];customer_row customers%rowtype;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','sales'))
  or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or (not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true'))
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'sales_entry'='false')) then raise exception 'customer_verification_scope_denied';end if;
 if p_action='issue' then
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_phone_hash,78));
  perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_actor::text,79));
  if p_phone!~'^[6-9][0-9]{9}$' or length(coalesce(p_phone_hash,''))<>64 or length(coalesce(p_code_hash,''))<>64 then raise exception 'invalid_challenge';end if;
  if exists(select 1 from retail_customer_challenges where business_id=p_business and phone_hash=p_phone_hash and created_at>now()-interval '60 seconds')
   or (select count(*) from retail_customer_challenges where business_id=p_business and phone_hash=p_phone_hash and created_at>now()-interval '1 hour')>=5
   or (select count(*) from retail_customer_challenges where business_id=p_business and actor_id=p_actor and created_at>now()-interval '1 hour')>=20 then return jsonb_build_object('status','limited','retryAfter',60);end if;
  insert into retail_customer_challenges(id,business_id,entity_id,actor_id,phone,phone_hash,code_hash) values(p_id,p_business,p_entity,p_actor,p_phone,p_phone_hash,p_code_hash);
  return jsonb_build_object('status','issued','id',p_id,'expiresIn',600,'retryAfter',60);
 end if;
 select * into c from retail_customer_challenges where id=p_id and business_id=p_business and entity_id=p_entity and actor_id=p_actor for update;
 if not found then return jsonb_build_object('status','invalid');end if;
 if p_action='delivery_failed' then update retail_customer_challenges set failed=true where id=c.id;return jsonb_build_object('status','failed');end if;
 if p_action<>'verify' then raise exception 'invalid_challenge_action';end if;
 if c.failed or c.consumed_at is not null or c.expires_at<now() or c.attempts>=5 then return jsonb_build_object('status','invalid');end if;
 update retail_customer_challenges set attempts=attempts+1 where id=c.id;
 if c.code_hash is distinct from p_code_hash then return jsonb_build_object('status','invalid');end if;
 update retail_customer_challenges set consumed_at=now() where id=c.id;
 select array_agg(id order by id) into matches from customers where business_group_id=p_group and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=c.phone;
 if cardinality(matches)>1 then update retail_customer_challenges set failed=true where id=c.id;return jsonb_build_object('status','ambiguous');end if;
 if cardinality(matches)=1 then
  select * into customer_row from customers where id=matches[1];update retail_customer_challenges set customer_id=customer_row.id where id=c.id;
  return jsonb_build_object('status','verified','verificationId',c.id,'customer',jsonb_build_object('id',customer_row.id,'name',customer_row.name,'phone',customer_row.phone));
 end if;
 return jsonb_build_object('status','new','verificationId',c.id);
end $$;

create function public.retail_verified_customer(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_id uuid,p_name text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare c retail_customer_challenges%rowtype;matches uuid[];customer_row customers%rowtype;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','sales'))
  or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or (not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true'))
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'sales_entry'='false')) then raise exception 'customer_verification_scope_denied';end if;
 select * into c from retail_customer_challenges where id=p_id and business_id=p_business and entity_id=p_entity and actor_id=p_actor for update;
 if not found or c.failed or c.consumed_at is null or c.expires_at<now() then raise exception 'verified_context_expired';end if;
 if c.customer_id is null then
  if length(trim(coalesce(p_name,''))) not between 1 and 150 then raise exception 'customer_name_required';end if;
  perform pg_advisory_xact_lock(hashtextextended(p_group::text||c.phone,80));
  select array_agg(id order by id) into matches from customers where business_group_id=p_group and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=c.phone;
  if cardinality(matches)>1 then raise exception 'shared_phone_requires_review';end if;
  if cardinality(matches)=1 then c.customer_id:=matches[1];else
   c.customer_id:=md5(c.id::text||':customer')::uuid;
   insert into customers(id,business_group_id,name,phone) values(c.customer_id,p_group,trim(p_name),c.phone);
  end if;
  update retail_customer_challenges set customer_id=c.customer_id where id=c.id;
 end if;
 select * into customer_row from customers where id=c.customer_id and business_group_id=p_group;
 return jsonb_build_object('verificationId',c.id,'customer',jsonb_build_object('id',customer_row.id,'name',customer_row.name,'phone',customer_row.phone));
end $$;
revoke all on function retail_customer_challenge(uuid,uuid,uuid,uuid,text,uuid,text,text,text),retail_verified_customer(uuid,uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function retail_customer_challenge(uuid,uuid,uuid,uuid,text,uuid,text,text,text),retail_verified_customer(uuid,uuid,uuid,uuid,uuid,text) to service_role;
-- Scoped contact permission evidence. This does not opt a contact into general
-- marketing or override the communications module's independent opt-out rules.
create table public.retail_customer_permissions(
 id uuid primary key,business_id uuid not null references businesses(id),entity_id uuid not null references company_entities(id),
 customer_id uuid not null references customers(id),actor_id uuid not null,visit_id uuid not null,
 allowed boolean not null,scope text not null default 'saved_items_and_visits',
 wording text not null,verification_id uuid references retail_customer_challenges(id),recorded_at timestamptz not null default clock_timestamp()
);
create index retail_customer_permission_latest on retail_customer_permissions(business_id,entity_id,customer_id,recorded_at desc);
alter table retail_customer_permissions enable row level security;
revoke all on retail_customer_permissions from public,anon,authenticated;
grant all on retail_customer_permissions to service_role;
create function public.retail_customer_permission(p_business uuid,p_group uuid,p_actor uuid,p_entity uuid,p_customer uuid,p_visit uuid,p_operation uuid,p_allowed boolean,p_verification uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare prior retail_customer_permissions%rowtype;result retail_customer_permissions%rowtype;
begin
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','sales'))
  or not exists(select 1 from business_groups where id=p_group and (auth_business_id=p_business or id=p_business))
  or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
  or not exists(select 1 from customers where id=p_customer and business_group_id=p_group)
  or (not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager')) and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true'))
  or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'sales_entry'='false')) then raise exception 'customer_permission_scope_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_entity::text||p_customer::text,81));
 select * into prior from retail_customer_permissions where id=p_operation;
 if found then
  if prior.business_id<>p_business or prior.entity_id<>p_entity or prior.customer_id<>p_customer or prior.actor_id<>p_actor or prior.visit_id<>p_visit or prior.allowed is distinct from p_allowed or prior.verification_id is distinct from p_verification then raise exception 'permission_operation_changed';end if;
  return to_jsonb(prior);
 end if;
 if p_allowed and not exists(select 1 from retail_customer_challenges where id=p_verification and business_id=p_business and entity_id=p_entity and actor_id=p_actor and customer_id=p_customer and consumed_at is not null and not failed and expires_at>now()) then raise exception 'verified_context_required_for_permission';end if;
 insert into retail_customer_permissions(id,business_id,entity_id,customer_id,actor_id,visit_id,allowed,wording,verification_id)
 values(p_operation,p_business,p_entity,p_customer,p_actor,p_visit,p_allowed,'Allow this shop to contact me about saved items and visits.',p_verification) returning * into result;
 return to_jsonb(result);
end $$;
revoke all on function retail_customer_permission(uuid,uuid,uuid,uuid,uuid,uuid,uuid,boolean,uuid) from public,anon,authenticated;
grant execute on function retail_customer_permission(uuid,uuid,uuid,uuid,uuid,uuid,uuid,boolean,uuid) to service_role;
-- Consent is committed with the existing visit command. Its own stable identity
-- prevents a stale autosave from undoing a withdrawal in another visit.
do $permission$
declare definition text;anchor text;
begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:=' insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash)';
 if position(anchor in definition)=0 then raise exception 'Review installed visit event before permission migration';end if;
 definition:=replace(definition,anchor,$body$
 if p_action in ('save','confirm','no_purchase') and h->>'retail_workflow_version'='1' and customer is not null and nullif(h->>'customer_contact_permission','') is not null then
  declare intent jsonb;begin
   intent:=(h->>'customer_contact_permission')::jsonb;
   if nullif(intent->>'commandId','') is not null then
    perform retail_customer_permission(p_business,p_group,p_actor,entity,customer,p_id,(intent->>'commandId')::uuid,coalesce((intent->>'allowed')::boolean,false),case when intent->>'allowed'='true' then nullif(h->>'customer_verification_id','')::uuid else null end);
   end if;
  end;
 end if;
$body$||anchor);
 execute definition;
end $permission$;

notify pgrst,'reload schema';
commit;
