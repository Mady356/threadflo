begin;
create index sales_visits_discarded_owner on public.sales_visits(business_id,company_entity_id,created_by,updated_at desc,id) where status='discarded';
create function public.manage_sales_draft(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_id uuid,p_revision integer,p_operation uuid,p_action text,p_name text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v sales_visits; prior operational_idempotency_keys; request text; result jsonb; next_status text;
begin
 if p_operation is null or p_id is null or p_revision is null or p_action not in ('rename','discard','restore') or p_action is null or (p_action='rename' and (p_name is null or length(trim(p_name)) not between 1 and 120)) then raise exception 'invalid_draft_action';end if;
 if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin','manager','sales')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group) then raise exception 'draft_scope_denied';end if;
 if exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='false') or (exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role='sales') and not exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and permissions->>'view'='true')) then raise exception 'draft_scope_denied';end if;
 request:=jsonb_build_object('actor',p_actor,'entity',p_entity,'id',p_id,'revision',p_revision,'action',p_action,'name',p_name)::text;
 perform pg_advisory_xact_lock(hashtextextended(p_business::text||p_operation::text,95));
 select * into prior from operational_idempotency_keys where business_id=p_business and operation='sales_draft_manage' and idempotency_key=p_operation::text for update;
 if found then if prior.request_hash is distinct from request then raise exception 'operation_payload_changed' using errcode='40001';end if;return prior.response_snapshot;end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into v from sales_visits where id=p_id and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity and created_by=p_actor for update;
 if not found then raise exception 'private_draft';end if;
 if v.status not in ('active','discarded') or v.sale_id is not null or exists(select 1 from sales_visit_lines where visit_id=p_id) or exists(select 1 from sales_receipts where visit_id=p_id) then raise exception 'issued_record_locked';end if;
 if v.revision<>p_revision then raise exception 'draft_changed' using errcode='40001';end if;
 if p_action='restore' and v.status<>'discarded' or p_action in ('rename','discard') and v.status<>'active' then raise exception 'draft_state_changed';end if;
 next_status:=case p_action when 'discard' then 'discarded' when 'restore' then 'active' else v.status end;
 if p_action='rename' then v.document:=jsonb_set(v.document,'{document,h,draft_name}',to_jsonb(trim(p_name)),true);end if;
 v.document:=v.document||jsonb_build_object('status',next_status,'revision',v.revision+1,'updatedAt',now());
 update sales_visits set status=next_status,document=v.document,revision=revision+1,updated_at=now() where id=p_id returning * into v;
 result:=to_jsonb(v);
 insert into sales_visit_events(id,visit_id,business_id,kind,payload,actor_id,request_hash,result_snapshot) values(p_operation,p_id,p_business,'draft_'||p_action,jsonb_build_object('name',p_name),p_actor,request,result);
 insert into operational_idempotency_keys(business_id,operation,idempotency_key,request_hash,status,response_snapshot) values(p_business,'sales_draft_manage',p_operation::text,request,'committed',result);
 return result;
end $$;
revoke all on function public.manage_sales_draft(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,text) from public,anon,authenticated;
grant execute on function public.manage_sales_draft(uuid,uuid,uuid,uuid,uuid,integer,uuid,text,text) to service_role;
-- Repair the legacy discard spelling at its original transaction boundary.
do $$ declare definition text;anchor text:='update sales_visits set status=p_action where id=p_id;';begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 if position(anchor in definition)=0 then raise exception 'sales_discard_anchor_missing';end if;
 execute replace(definition,anchor,'update sales_visits set status=case when p_action=''discard'' then ''discarded'' else p_action end where id=p_id;');
end $$;
notify pgrst,'reload schema';
commit;
