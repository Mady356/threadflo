begin;
create table public.godown_transfers (
 id uuid primary key,
 business_id uuid not null references public.businesses(id),
 business_group_id uuid not null references public.business_groups(id),
 company_entity_id uuid not null references public.company_entities(id),
 created_by uuid not null,
 status text not null check(status in ('draft','in_transit','arrived')),
 revision integer not null,
 document jsonb not null,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index godown_transfers_list on public.godown_transfers(business_id,company_entity_id,updated_at desc,id);
alter table public.godown_transfers enable row level security;
revoke all on public.godown_transfers from public,anon,authenticated;
grant select on public.godown_transfers to service_role;
create function public.commit_godown_transfer(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_id uuid,p_revision integer,p_operation uuid,p_hash text,p_document jsonb,p_effect jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare old godown_transfers; prior operational_idempotency_keys; physical jsonb; result jsonb; action text; actor_role text;
begin
 select role into actor_role from user_profiles where user_id=p_actor and business_id=p_business;
 if actor_role is null or actor_role not in ('owner','admin','manager','production','inventory','purchase') then raise exception 'transfer_scope_denied';end if;
 if not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (permissions->>'view'='false' or permissions->>'godown_transfer'='false')) or actor_role not in ('owner','admin','manager') and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true') then raise exception 'transfer_scope_denied';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,97));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='godown_transfer' and idempotency_key=p_operation::text for update;
 if found then if prior.request_hash is distinct from p_hash then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,97));
 select * into old from godown_transfers where id=p_id for update;
 if found and (old.business_id<>p_business or old.company_entity_id<>p_entity or old.revision<>p_revision or old.status='draft' and old.created_by<>p_actor) or not found and p_revision<>0 then raise exception 'transfer_changed' using errcode='40001';end if;
 action:=p_effect#>>'{event,payload,transferAction}';
 if p_document->>'id' is distinct from p_id::text or p_document->>'entity' is distinct from p_entity::text or (p_document->>'revision')::integer is distinct from p_revision+1 or p_effect->>'job' is not null or p_effect#>>'{event,action}' is distinct from 'move' or p_effect#>>'{event,payload,transferId}' is distinct from p_id::text or action is null or action not in ('save','dispatch','arrive') or p_effect?'products' or p_effect?'payment' or p_effect?'receipt' or p_effect?'issue' or p_effect?'worker' then raise exception 'invalid_transfer_effect';end if;
 if action in ('save','dispatch') and old.id is not null and old.status<>'draft' or action='arrive' and (old.id is null or old.status<>'in_transit') then raise exception 'invalid_transfer_transition';end if;
 if action='save' and (p_document->>'status'<>'draft' or jsonb_array_length(p_effect->'stocks')<>0 or jsonb_array_length(p_effect->'movements')<>0) or action='dispatch' and p_document->>'status'<>'in_transit' or action='arrive' and p_document->>'status' not in ('in_transit','arrived') then raise exception 'invalid_transfer_transition';end if;
 if not exists(select 1 from inventory_locations where id=(p_document->>'from')::uuid and company_entity_id=p_entity) or not exists(select 1 from inventory_locations where id=(p_document->>'to')::uuid and company_entity_id=p_entity) then raise exception 'transfer_location_scope';end if;
 physical:=commit_production_workspace(p_business,p_group,p_actor,p_entity,p_id,0,p_operation,p_hash,p_effect);
 insert into godown_transfers(id,business_id,business_group_id,company_entity_id,created_by,status,revision,document) values(p_id,p_business,p_group,p_entity,p_actor,p_document->>'status',p_revision+1,p_document)
 on conflict(id) do update set status=excluded.status,revision=excluded.revision,document=excluded.document,updated_at=now();
 result:=jsonb_build_object('document',p_document,'physical',physical);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'godown_transfer',p_operation::text,p_hash,'committed',result);
 return result;
end $$;
revoke all on function public.commit_godown_transfer(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_godown_transfer(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
