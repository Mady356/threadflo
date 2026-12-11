begin;

create table public.order_ops_cases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  entity_id uuid not null,
  order_id uuid not null references public.sales_orders(id),
  kind text not null,
  subject text not null,
  status text not null check (status in ('open','awaiting_merchant_decision','dismissed','escalated',
    'staff_follow_up','action_requested','action_acknowledged','outcome_uncertain','resolved')),
  revision integer not null default 1,
  fingerprint text not null,
  finding jsonb not null,
  outcome jsonb,
  detected_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  episode_started_at timestamptz not null default clock_timestamp(),
  recurrence_count integer not null default 0,
  unique (business_id, entity_id, order_id, kind, subject)
);
create index order_ops_attention on public.order_ops_cases(business_id,entity_id,updated_at desc,id);
create index order_ops_open_order on public.order_ops_cases(order_id) where status<>'resolved';
create table public.order_ops_history (
  id bigint generated always as identity primary key,
  case_id uuid not null references public.order_ops_cases(id),
  revision integer not null,
  actor_id uuid not null,
  event text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  unique(case_id,revision)
);
create table public.order_ops_actions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.order_ops_cases(id),
  case_revision integer not null,
  fingerprint text not null,
  approved_by uuid not null,
  proposal jsonb not null,
  status text not null default 'approved' check (status in ('approved','sending','uncertain','acknowledged','verified','staff_task','superseded')),
  approved_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  receipt jsonb,
  unique(case_id,case_revision)
);
create unique index order_ops_one_pending_action on public.order_ops_actions(case_id)
where status in ('approved','sending','uncertain','acknowledged');
create table public.order_ops_monitor (
  business_id uuid not null,
  entity_id uuid not null,
  actor_id uuid not null,
  status text not null check (status in ('pending','running','completed','denied')),
  mode text not null check (mode in ('full','incremental')),
  cursor_at timestamptz not null default '-infinity',
  cursor_id uuid not null default '00000000-0000-0000-0000-000000000000',
  watermark timestamptz not null default '-infinity',
  through_at timestamptz not null,
  lease_id uuid,
  lease_until timestamptz,
  touched_at timestamptz not null default clock_timestamp(),
  primary key(business_id,entity_id)
);
create index if not exists order_ops_sales_changes on public.sales_orders(business_id,company_entity_id,updated_at,id);

do $$declare object_name text; begin
  foreach object_name in array array['order_ops_cases','order_ops_history','order_ops_actions','order_ops_monitor'] loop
    execute format('alter table public.%I enable row level security',object_name);
    execute format('revoke all on public.%I from public,anon,authenticated',object_name);
    execute format('grant select on public.%I to service_role',object_name);
  end loop;
  revoke all on sequence public.order_ops_history_id_seq from public,anon,authenticated;
end$$;

-- The server calls this after current Sales/branch authorization. The exact Sales order
-- is rechecked while writing so an in-flight observation cannot cross a changed revision.
create function public.order_ops_case_command(
  p_business uuid, p_entity uuid, p_actor uuid, p_order uuid, p_order_revision integer,
  p_command text, p_case uuid, p_revision integer, p_data jsonb
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  c order_ops_cases; a order_ops_actions; item jsonb; prior_status text; current_revision integer;
  changed integer := 0; event_name text; action_id uuid; result jsonb;
begin
  select revision into current_revision from sales_orders
    where id=p_order and business_id=p_business and company_entity_id=p_entity for share;
  if not found or current_revision is distinct from p_order_revision then
    raise exception 'order_ops_stale_order';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('order-ops:'||p_order::text,0));
  if p_command='observe' then
    for item in select value from jsonb_array_elements(p_data->'findings') loop
      select * into c from order_ops_cases where business_id=p_business and entity_id=p_entity and order_id=p_order
         and kind=item->>'kind' and subject=item->>'subject' for update;
      if not found then
        insert into order_ops_cases(business_id,entity_id,order_id,kind,subject,status,fingerprint,finding)
          values(p_business,p_entity,p_order,item->>'kind',item->>'subject','open',item->>'fingerprint',item->'finding') returning * into c;
        event_name:='detected';
      elsif c.fingerprint=item->>'fingerprint' then continue;
      else
        prior_status:=c.status;
        update order_ops_cases set fingerprint=item->>'fingerprint',finding=item->'finding',
          status=case when status in ('resolved','dismissed','awaiting_merchant_decision') then 'open' else status end,
          recurrence_count=recurrence_count+case when status='resolved' then 1 else 0 end,
          episode_started_at=case when status='resolved' then clock_timestamp() else episode_started_at end,
          outcome=null,revision=revision+1,updated_at=clock_timestamp() where id=c.id returning * into c;
        event_name:=case when prior_status='resolved' then 'recurred' else 'evidence_updated' end;
      end if;
      insert into order_ops_history(case_id,revision,actor_id,event,snapshot) values(c.id,c.revision,p_actor,event_name,to_jsonb(c));
      changed:=changed+1;
    end loop;
    for item in select value from jsonb_array_elements(p_data->'outcomes') loop
      select * into c from order_ops_cases where business_id=p_business and entity_id=p_entity and order_id=p_order
         and kind=item->>'kind' and subject=item->>'subject' and status<>'resolved' for update;
      if not found or exists (
        select from jsonb_array_elements(p_data->'findings') as f
        where f->>'kind'=c.kind and f->>'subject'=c.subject
      ) then continue; end if;
      if exists(select from jsonb_array_elements(c.finding->'evidence') as e
        where (e->>'observedAt')::timestamptz > (item->'evidence'->>'observedAt')::timestamptz) then continue; end if;
      update order_ops_cases set status='resolved',outcome=item->'evidence',revision=revision+1,updated_at=clock_timestamp()
        where id=c.id returning * into c;
      update order_ops_actions set status=case when status='acknowledged' then 'verified' else 'superseded' end
        where case_id=c.id and status in ('approved','acknowledged');
      insert into order_ops_history(case_id,revision,actor_id,event,snapshot) values(c.id,c.revision,p_actor,'outcome_verified',to_jsonb(c));
      changed:=changed+1;
    end loop;
    return jsonb_build_object('changed',changed);
  end if;

  select * into c from order_ops_cases where id=p_case and order_id=p_order and business_id=p_business and entity_id=p_entity for update;
  if not found then raise exception 'order_ops_missing_case'; end if;
  if p_command in ('investigate','approve','dismiss','escalate') and c.revision is distinct from p_revision then
    raise exception 'order_ops_stale_case';
  end if;
  if p_command='investigate' and c.status in ('open','escalated') then
    c.status:='awaiting_merchant_decision';
  elsif p_command='dismiss' and c.status in ('open','escalated','awaiting_merchant_decision') then
    c.status:='dismissed';
  elsif p_command='escalate' and c.status in ('open','awaiting_merchant_decision') then
    c.status:='escalated';
  elsif p_command='approve' and c.status='awaiting_merchant_decision'
      and c.fingerprint=p_data->>'fingerprint' and c.finding->>'proposal'=p_data->>'proposal' then
    insert into order_ops_actions(case_id,case_revision,fingerprint,approved_by,proposal,status)
      values(c.id,c.revision,c.fingerprint,p_actor,c.finding || jsonb_build_object('scope',p_data->'scope'),
        case when c.finding->>'proposal'='fixture_reattempt' then 'approved' else 'staff_task' end) returning id into action_id;
    c.status:=case when c.finding->>'proposal'='fixture_reattempt' then 'action_requested' else 'staff_follow_up' end;
  elsif p_command in ('send','reconcile','acknowledge','uncertain','stale') then
    select * into a from order_ops_actions where id=(p_data->>'action')::uuid and case_id=c.id for update;
    if not found or a.approved_by<>p_actor or a.proposal->>'proposal'<>'fixture_reattempt' then raise exception 'order_ops_action_denied'; end if;
    if p_command='send' and a.status='approved' and c.status='action_requested'
        and a.fingerprint=c.fingerprint and a.fingerprint=p_data->>'fingerprint' then
      update order_ops_actions set status='sending',started_at=clock_timestamp() where id=a.id returning * into a;
      c.status:='action_requested';
    elsif p_command='reconcile' and a.status in ('uncertain','sending') then
      return to_jsonb(a);
    elsif p_command='stale' and a.status='approved' then
      update order_ops_actions set status='superseded' where id=a.id returning * into a;
      if c.status<>'resolved' then c.status:='open'; end if;
    elsif p_command='acknowledge' and a.status in ('sending','uncertain') and p_data->'receipt' is not null then
      update order_ops_actions set status=case when c.status='resolved' then 'verified' else 'acknowledged' end,
        receipt=p_data->'receipt' where id=a.id returning * into a;
      if c.status<>'resolved' then c.status:='action_acknowledged'; end if;
    elsif p_command='uncertain' and (a.status='sending' and a.started_at < clock_timestamp()-interval '30 seconds'
        or a.status='sending' and p_data->>'ownCall'='true') then
      update order_ops_actions set status='uncertain' where id=a.id returning * into a;
      if c.status<>'resolved' then c.status:='outcome_uncertain'; end if;
    else
      return null;
    end if;
  else raise exception 'order_ops_invalid_transition'; end if;
  update order_ops_cases set status=c.status,revision=revision+1,updated_at=clock_timestamp() where id=c.id returning * into c;
  result:=jsonb_build_object('case',to_jsonb(c),'action',case when a.id is not null then to_jsonb(a) else null end,'actionId',action_id);
  insert into order_ops_history(case_id,revision,actor_id,event,snapshot) values(c.id,c.revision,p_actor,p_command,result);
  return result;
end$$;

create function public.order_ops_monitor_command(
  p_command text, p_business uuid, p_entity uuid, p_actor uuid,
  p_lease uuid, p_at timestamptz, p_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare m order_ops_monitor; batch jsonb; floor_id constant uuid:='00000000-0000-0000-0000-000000000000';
begin
  if p_command in ('full','incremental') then
    insert into order_ops_monitor(business_id,entity_id,actor_id,status,mode,through_at)
      values(p_business,p_entity,p_actor,'pending','full',clock_timestamp()) on conflict do nothing;
    update order_ops_monitor set actor_id=p_actor,mode=case when watermark='-infinity' then 'full' else p_command end,
      cursor_at=case when p_command='incremental' then watermark else '-infinity' end,cursor_id=floor_id,
      status='pending',through_at=clock_timestamp(),lease_id=null,lease_until=null,touched_at=clock_timestamp()
      where business_id=p_business and entity_id=p_entity and status in ('completed','denied');
    return jsonb_build_object('queued',true);
  end if;
  if p_command='periodic' then
    with due as (
      select business_id,entity_id from order_ops_monitor where status='completed' and touched_at <= p_at
      order by touched_at,business_id,entity_id limit 20 for update skip locked
    ) update order_ops_monitor job set status='pending',mode='full',cursor_at='-infinity',cursor_id=floor_id,
      through_at=clock_timestamp(),touched_at=clock_timestamp()
      from due d where job.business_id=d.business_id and job.entity_id=d.entity_id;
    return jsonb_build_object('queued',true);
  end if;
  if p_command='claim' then
    select * into m from order_ops_monitor
      where (p_business is null or business_id=p_business and entity_id=p_entity)
        and (status='pending' or status='running' and lease_until < clock_timestamp())
      order by touched_at,business_id,entity_id limit 1 for update skip locked;
    if not found then return null; end if;
    update order_ops_monitor set status='running', lease_id=gen_random_uuid(),
      lease_until=clock_timestamp()+interval '2 minutes',touched_at=clock_timestamp()
      where business_id=m.business_id and entity_id=m.entity_id returning * into m;
    return to_jsonb(m);
  end if;
  select * into m from order_ops_monitor
    where business_id=p_business and entity_id=p_entity and actor_id=p_actor and status='running'
      and lease_id=p_lease and lease_until >= clock_timestamp() for update;
  if not found then raise exception 'order_ops_lease_lost'; end if;
  if p_command='page' then
    select coalesce(jsonb_agg(to_jsonb(q) order by q.updated_at,q.id),'[]') into batch from (
      select id,updated_at from sales_orders where business_id=p_business and company_entity_id=p_entity
        and (updated_at,id)>(m.cursor_at,m.cursor_id) and updated_at <= m.through_at
        and (status='open' or exists(select 1 from order_ops_cases c where c.order_id=sales_orders.id and c.status<>'resolved'))
        order by updated_at,id limit 25
    ) q;
    return batch;
  end if;
  if p_command='advance' then
    update order_ops_monitor set cursor_at=p_at,cursor_id=p_id,status='pending',lease_id=null,lease_until=null,touched_at=clock_timestamp()
      where business_id=p_business and entity_id=p_entity;
  elsif p_command in ('completed','denied') then
    update order_ops_monitor set status=p_command,watermark=case when p_command='completed' then through_at else watermark end,
      lease_id=null,lease_until=null,touched_at=clock_timestamp() where business_id=p_business and entity_id=p_entity;
  else raise exception 'order_ops_invalid_monitor_command'; end if;
  return jsonb_build_object('status',p_command);
end$$;

revoke all on function public.order_ops_case_command(uuid,uuid,uuid,uuid,integer,text,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.order_ops_case_command(uuid,uuid,uuid,uuid,integer,text,uuid,integer,jsonb) to service_role;
revoke all on function public.order_ops_monitor_command(text,uuid,uuid,uuid,uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.order_ops_monitor_command(text,uuid,uuid,uuid,uuid,timestamptz,uuid) to service_role;
commit;
