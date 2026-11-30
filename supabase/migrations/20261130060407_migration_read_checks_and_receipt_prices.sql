begin;
alter table bridge_history_captures add column issue text;
alter table bridge_migration_companies add column read_enabled boolean not null default false;
alter table bridge_migration_companies add column read_interval_minutes int not null default 60 check(read_interval_minutes between 30 and 1440);
alter table bridge_migration_companies add column read_approved_by uuid references auth.users(id);
alter table bridge_migration_companies add column next_read_at timestamptz;
alter table bridge_migration_companies add column read_run_id uuid;
alter table bridge_migration_companies add column read_error text;

create table bridge_zoho_read_tasks (
 id uuid primary key default gen_random_uuid(),business_id uuid not null,company_id uuid not null,capture_id uuid not null,
 phase int not null check(phase in (1,2)),task_key text not null,query jsonb not null,status text not null default 'pending' check(status in ('pending','running','completed')),
 reply_hash text,claim_token uuid,lease_until timestamptz,
 foreign key(business_id,company_id,capture_id) references bridge_history_captures(business_id,company_id,id),unique(capture_id,phase,task_key)
);
create index bridge_zoho_reads_pending on bridge_zoho_read_tasks(business_id,capture_id,phase,status,task_key);
alter table bridge_zoho_read_tasks enable row level security;revoke all on bridge_zoho_read_tasks from public,anon,authenticated;grant all on bridge_zoho_read_tasks to service_role;

create function bridge_zoho_read_claim(p_business uuid,p_actor uuid,p_capture uuid) returns setof bridge_zoho_read_tasks
language plpgsql security definer set search_path=public as $$
declare r bridge_history_captures%rowtype;t bridge_zoho_read_tasks%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into r from bridge_history_captures where id=p_capture and business_id=p_business and status='reading' for update skip locked;
 if not found then return;end if;perform bridge_migration_scope(p_business,r.company_id);
 if exists(select 1 from bridge_zoho_read_tasks where capture_id=r.id and status='running' and lease_until>now()) then return;end if;
 select * into t from bridge_zoho_read_tasks where capture_id=r.id and (status='pending' and (lease_until is null or lease_until<now()) or status='running' and lease_until<now())
  and (phase=1 or not exists(select 1 from bridge_zoho_read_tasks first_pass where first_pass.capture_id=r.id and first_pass.phase=1 and first_pass.status<>'completed'))
  order by phase,task_key limit 1 for update skip locked;
 if t.id is null then return;end if;
 update bridge_zoho_read_tasks set status='running',claim_token=gen_random_uuid(),lease_until=now()+interval '2 minutes' where id=t.id returning * into t;return next t;
end $$;
create function bridge_zoho_read_stage(p_business uuid,p_actor uuid,p_task uuid,p_claim uuid,p_hash text,p_ids jsonb,p_record jsonb,p_has_more boolean)
returns void language plpgsql security definer set search_path=public as $$
declare t bridge_zoho_read_tasks%rowtype;r bridge_history_captures%rowtype;old bridge_zoho_read_tasks%rowtype;v jsonb;key text;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into t from bridge_zoho_read_tasks where id=p_task and business_id=p_business for update;
 select * into r from bridge_history_captures where id=t.capture_id and business_id=p_business for update;
 perform bridge_migration_scope(p_business,r.company_id);
 if t.status='completed' then if t.reply_hash is distinct from p_hash then raise exception 'zoho_read_replay_conflict';end if;return;end if;
 if t.id is null or p_claim is null or t.claim_token is null or t.lease_until is null or p_hash is null or t.claim_token is distinct from p_claim or r.status<>'reading' or t.lease_until<=now() or p_hash!~'^[a-f0-9]{64}$' then raise exception 'zoho_read_claim_changed';end if;
 if t.phase=2 then
  select * into old from bridge_zoho_read_tasks where capture_id=r.id and phase=1 and task_key=t.task_key;
  if old.reply_hash is distinct from p_hash then raise exception 'zoho_source_changed_during_capture';end if;
 elsif t.query->>'mode'='list' then
  if (p_ids is null or jsonb_typeof(p_ids)<>'array') or jsonb_array_length(p_ids)>200 or (select count(distinct value->>'id') from jsonb_array_elements(p_ids))<>jsonb_array_length(p_ids) then raise exception 'zoho_source_ids_invalid';end if;
  for v in select value from jsonb_array_elements(p_ids) loop
   if v->>'id'!~'^[0-9]+$' then raise exception 'zoho_native_id_required';end if;
   key:=t.query->>'resource'||':detail:'||(v->>'id');
   select * into old from bridge_zoho_read_tasks where capture_id=r.id and phase=1 and task_key=key;
   if found and old.query->>'page' is distinct from t.query->>'page' then raise exception 'zoho_duplicate_id_across_pages';end if;
   insert into bridge_zoho_read_tasks(business_id,company_id,capture_id,phase,task_key,query)
    values(p_business,r.company_id,r.id,1,key,t.query||jsonb_build_object('mode','detail','nativeId',v->>'id')) on conflict do nothing;
  end loop;
  if p_has_more then
   if (t.query->>'page')::int>=100 then raise exception 'zoho_source_page_limit';end if;
   insert into bridge_zoho_read_tasks(business_id,company_id,capture_id,phase,task_key,query)
    values(p_business,r.company_id,r.id,1,t.query->>'resource'||':list:'||((t.query->>'page')::int+1)::text,jsonb_set(t.query,'{page}',to_jsonb((t.query->>'page')::int+1))) on conflict do nothing;
  end if;
 else
  if p_record->>'sourceId' is distinct from t.query->>'nativeId' then raise exception 'zoho_source_detail_identity_changed';end if;
  perform bridge_history_stage(p_business,p_actor,r.id,jsonb_build_array(p_record));
 end if;
 update bridge_history_captures set issue=null where id=r.id;
 update bridge_zoho_read_tasks set status='completed',reply_hash=p_hash,claim_token=null,lease_until=null where id=t.id;
end $$;
create function bridge_zoho_read_advance(p_business uuid,p_actor uuid,p_capture uuid) returns text
language plpgsql security definer set search_path=public as $$
declare r bridge_history_captures%rowtype;counts jsonb;
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 select * into r from bridge_history_captures where id=p_capture and business_id=p_business for update;
 if r.id is null then raise exception 'migration_capture_missing';end if;
 if r.status<>'reading' then return r.status;end if;perform bridge_migration_scope(p_business,r.company_id);
 if exists(select 1 from bridge_zoho_read_tasks where capture_id=r.id and phase=1 and status<>'completed') then return 'reading';end if;
 if not exists(select 1 from bridge_zoho_read_tasks where capture_id=r.id and phase=2) then
  insert into bridge_zoho_read_tasks(business_id,company_id,capture_id,phase,task_key,query) select business_id,company_id,capture_id,2,task_key,query from bridge_zoho_read_tasks where capture_id=r.id and phase=1;
  return 'verifying';
 end if;
 if exists(select 1 from bridge_zoho_read_tasks where capture_id=r.id and phase=2 and status<>'completed') then return 'verifying';end if;
 select coalesce(jsonb_object_agg(dataset,n),'{}') into counts from(select dataset,count(*) n from bridge_history_capture_rows where capture_id=r.id group by dataset) totals;
 update bridge_history_captures set manifest=manifest||jsonb_build_object('counts',counts) where id=r.id;
 perform bridge_history_publish(p_business,p_actor,r.id);return 'published';
end $$;

create function bridge_migration_read_schedule(p_business uuid,p_actor uuid,p_company uuid,p_enabled boolean,p_minutes int) returns void
language plpgsql security definer set search_path=public as $$
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 if p_enabled then perform bridge_migration_scope(p_business,p_company);elsif not exists(select 1 from bridge_migration_companies where id=p_company and business_id=p_business) then raise exception 'migration_company_missing';end if;
 if p_enabled is null or p_minutes is null or p_minutes not between 30 and 1440 then raise exception 'source_read_schedule_invalid';end if;
 update bridge_migration_companies set read_enabled=p_enabled,read_interval_minutes=p_minutes,read_approved_by=p_actor,read_run_id=case when read_error is not null and not exists(select 1 from bridge_shop_runs where id=read_run_id and status='reading') then null else read_run_id end,read_error=null,next_read_at=case when p_enabled then now() end where id=p_company and business_id=p_business;
end $$;
create function bridge_claim_migration_read(p_business uuid,p_company uuid) returns bridge_migration_companies
language plpgsql security definer set search_path=public as $$
declare m bridge_migration_companies%rowtype;
begin
 perform public.bridge_require_migration(p_business);
 select * into m from bridge_migration_companies where id=p_company and business_id=p_business for update;
 if m.id is null or not m.read_enabled or m.next_read_at>now() then return null;end if;
 perform bridge_migration_owner(p_business,m.read_approved_by);perform bridge_migration_scope(p_business,m.id);
 update bridge_migration_companies set next_read_at=now()+make_interval(mins=>m.read_interval_minutes),read_run_id=gen_random_uuid(),read_error=null where id=m.id returning * into m;return m;
end $$;

-- Drain only currently pinned companies with eligible work; stale registrations
-- must not block other businesses or dispatch old requests into a new region.
create function bridge_active_migration_cloud_companies(p_business uuid default null,p_kind text default 'events',p_limit int default 5)
returns setof bridge_migration_companies language sql stable security definer set search_path=public as $$
 select m.* from bridge_migration_companies m join accounting_connections c on c.id=m.connection_id and c.business_id=m.business_id
 where public.bridge_migration_enabled(m.business_id) and m.provider='zoho_books' and c.provider='zoho_books' and c.status='connected' and c.provider_organization_id=m.native_company_id and c.api_domain=m.native_namespace
 and m.connection_scope::jsonb=jsonb_build_array(c.provider,c.id,c.provider_organization_id,c.api_domain)
 and (p_business is null or m.business_id=p_business) and (
  p_kind='events' and exists(select 1 from bridge_historical_events e join user_profiles u on u.business_id=e.business_id and u.user_id=e.actor_id and u.role in ('owner','admin') where e.company_id=m.id and e.status in ('pending','queued','uncertain'))
  or p_kind='advances' and exists(select 1 from bridge_advance_applications a join user_profiles u on u.business_id=a.business_id and u.user_id=a.actor_id and u.role in ('owner','admin') where a.company_id=m.id and a.status in ('pending','queued','uncertain'))
  or p_kind='reads' and m.read_enabled and (m.read_run_id is not null or m.next_read_at<=now()) and exists(select 1 from user_profiles u where u.business_id=m.business_id and u.user_id=m.read_approved_by and u.role in ('owner','admin')))
 order by m.next_read_at nulls first,m.created_at,m.id limit greatest(1,least(coalesce(p_limit,5),20))
$$;
create view bridge_advance_balances with(security_invoker=true) as
 select l.business_id,l.company_id,l.id line_id,(l.facts->>'remainingMinor')::bigint-coalesce(sum(a.amount_minor),0) remaining_minor,
 coalesce(sum(a.amount_minor) filter(where a.status='verified'),0) applied_minor,coalesce(sum(a.amount_minor) filter(where a.status<>'verified'),0) reserved_minor
 from bridge_opening_lines l join bridge_opening_reviews r on r.id=l.review_id and r.status='active' left join bridge_advance_applications a on a.line_id=l.id
 where l.kind='advance' group by l.business_id,l.company_id,l.id;
revoke all on bridge_advance_balances from public,anon,authenticated;grant select on bridge_advance_balances to service_role;
create function bridge_bill_search(p_business uuid,p_actor uuid,p_company uuid,p_search text,p_after uuid default null)
returns setof bridge_opening_bill_balances language plpgsql stable security definer set search_path=public as $$
begin
 perform public.bridge_require_migration(p_business);
 perform bridge_migration_owner(p_business,p_actor);
 if not exists(select 1 from bridge_migration_companies where id=p_company and business_id=p_business) then raise exception 'migration_company_missing';end if;
 return query select b.* from bridge_opening_bill_balances b where b.business_id=p_business and b.company_id=p_company and (p_after is null or b.line_id>p_after)
 and(coalesce(trim(p_search),'')='' or position(lower(left(trim(p_search),100)) in lower(b.party_name||' '||b.bill_reference))>0) order by b.line_id limit 101;
end $$;

-- Keep the installed receipt/partition/size/naming guards; add only an optional receipt price.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('transition_purchase_invoice(uuid,uuid,uuid,uuid,text,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='''physical_identity'',header->>''item_identity_version''=''3''';
 if position(anchor in definition)=0 then raise exception 'Review installed physical receipt mapping before receipt pricing';end if;
 definition:=replace(definition,anchor,anchor||',''receipt_selling_price'',nullif(line->>''receiptSellingPrice'','''')::numeric');execute definition;
 select pg_get_functiondef('commit_purchase_inward(uuid,uuid,uuid,uuid,text,date,numeric,numeric,numeric,boolean,jsonb)'::regprocedure) into definition;
 anchor:='receipt_partitions jsonb';if position(anchor in definition)=0 then raise exception 'Review installed receipt partition guard before receipt pricing';end if;
 definition:=replace(definition,anchor,anchor||', receipt_selling_price numeric');
 anchor:='    if first_product is null then';if position(anchor in definition)=0 then raise exception 'Review installed receipt validation before receipt pricing';end if;
 definition:=replace(definition,anchor,$guard$    if line.receipt_selling_price is not null then
       perform public.bridge_require_migration((select coalesce(auth_business_id,id) from business_groups where id=p_business_group_id));
    end if;
    if line.receipt_selling_price is not null and (line.receipt_selling_price::text in ('NaN','Infinity','-Infinity') or line.receipt_selling_price<0 or line.receipt_selling_price>100000000 or round(line.receipt_selling_price,2)<>line.receipt_selling_price) then raise exception 'invalid_receipt_selling_price';end if;
    $guard$||anchor);
 definition:=replace(definition,'status,cost_price,metadata)','status,cost_price,selling_price,metadata)');
 definition:=replace(definition,'end,line.rate,','end,line.rate,line.receipt_selling_price,');execute definition;
 -- Supplier-owned custody is no more saleable than customer-owned custody.
 select pg_get_functiondef('sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 definition:=replace(definition,$old$stock_row.metadata->>'ownership'='customer'$old$,$new$coalesce(stock_row.metadata->>'ownership','business')<>'business'$new$);
 definition:=replace(definition,$old$coalesce(metadata->>'ownership','')<>'customer'$old$,$new$coalesce(metadata->>'ownership','business')='business'$new$);execute definition;
end $$;

-- Existing party permissions remain authoritative. Original bill balances are shown separately from native invoices.
alter function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) rename to party_account_before_source_opening;
revoke all on function public.party_account_before_source_opening(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
create function public.party_account_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_party uuid,p_kind text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare result jsonb;source_due numeric;source_advance numeric;source_credit numeric;originals jsonb;native_due numeric;row jsonb;entries jsonb:='[]';allocated numeric;
begin
 result:=party_account_before_source_opening(p_business,p_group,p_entity,p_actor,p_party,p_kind,p_offset);
 -- A disabled tenant with no prior cutover retains the complete V3 projection.
 if not exists(select 1 from bridge_opening_reviews where business_id=p_business and company_entity_id=p_entity and status='active') then return result; end if;
 select coalesce(sum(b.verified_due_minor),0)::numeric/100,coalesce(sum(b.credit_remaining_minor),0)::numeric/100 into source_due,source_credit
 from bridge_opening_bill_balances b join bridge_opening_lines l on l.id=b.line_id join bridge_opening_reviews r on r.id=l.review_id and r.status='active'
 where b.business_id=p_business and r.company_entity_id=p_entity and l.facts->>'canonicalPartyId'=p_party::text and b.side=case when p_kind='customer' then 'receivable' else 'payable' end;
 select coalesce(sum(a.remaining_minor),0)::numeric/100 into source_advance from bridge_advance_balances a join bridge_opening_lines l on l.id=a.line_id join bridge_opening_reviews r on r.id=l.review_id
 where a.business_id=p_business and r.company_entity_id=p_entity and l.facts->>'canonicalPartyId'=p_party::text and l.facts->>'side'=p_kind;
 select coalesce(jsonb_agg(to_jsonb(v)),'[]') into originals from(select b.line_id,b.document_id,b.bill_reference,b.party_name,b.verified_due_minor,b.reserved_minor,b.credit_reserved_minor,m.provider
 from bridge_opening_bill_balances b join bridge_opening_lines l on l.id=b.line_id join bridge_opening_reviews r on r.id=l.review_id and r.status='active' join bridge_migration_companies m on m.id=b.company_id
 where b.business_id=p_business and r.company_entity_id=p_entity and l.facts->>'canonicalPartyId'=p_party::text and b.side=case when p_kind='customer' then 'receivable' else 'payable' end order by b.line_id limit 31 offset p_offset) v;
 if p_kind='supplier' and exists(select 1 from bridge_advance_applications a join purchase_entries p on p.id=a.target_id where a.business_id=p_business and a.side='supplier' and p.business_group_id=p_group and p.company_entity_id=p_entity and p.supplier_id=p_party) then
  select coalesce(sum(greatest(0,p.total+coalesce((select sum(total_delta) from purchase_amount_adjustments where purchase_id=p.id and business_id=p_business),0)-coalesce((select sum(amount) from purchase_payments where purchase_id=p.id and business_id=p_business),0)-coalesce((select sum(total_amount) from purchase_returns where purchase_entry_id=p.id and status='posted'),0)-coalesce((select sum(amount_minor)::numeric/100 from bridge_advance_applications where target_id=p.id and business_id=p_business and side='supplier'),0))),0) into native_due
  from purchase_entries p where p.business_group_id=p_group and p.company_entity_id=p_entity and p.supplier_id=p_party and p.status='confirmed';
  result:=jsonb_set(result,'{summary,balanceDue}',to_jsonb(native_due));
  for row in select value from jsonb_array_elements(result->'entries') loop
   if row->>'kind'='purchase' then
    select coalesce(sum(amount_minor),0)::numeric/100 into allocated from bridge_advance_applications where target_id=(row->>'invoice_id')::uuid and business_id=p_business and side='supplier';
    row:=jsonb_set(row,'{balance}',to_jsonb(greatest(0,(row->>'balance')::numeric-allocated)));
   end if;entries:=entries||jsonb_build_array(row);
  end loop;result:=jsonb_set(result,'{entries}',entries);
 end if;
 return result||jsonb_build_object('originalBills',originals,'openingSummary',jsonb_build_object('due',source_due,'unappliedAdvance',source_advance,'counterpartyCredit',source_credit,'source','verified_opening'));
end $$;
revoke all on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.party_account_read(uuid,uuid,uuid,uuid,uuid,text,integer) to service_role;

do $$declare f record;begin
 for f in select oid::regprocedure signature from pg_proc where pronamespace='public'::regnamespace and proname in ('bridge_active_migration_cloud_companies','bridge_zoho_read_claim','bridge_zoho_read_stage','bridge_zoho_read_advance','bridge_migration_read_schedule','bridge_claim_migration_read','bridge_bill_search') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
create function public.bridge_guard_migration_write() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op <> 'INSERT' then perform public.bridge_require_migration(old.business_id); end if;
 if tg_op = 'DELETE' then return old; end if;
 perform public.bridge_require_migration(new.business_id);
 if tg_op = 'UPDATE' and new.business_id is distinct from old.business_id then
   raise exception 'migration_business_identity_is_immutable';
 end if;
 return new;
end $$;
revoke all on function public.bridge_guard_migration_write() from public,anon,authenticated,service_role;
do $$ declare t text; begin
 foreach t in array array[
    'bridge_migration_companies',
    'bridge_history_captures',
    'bridge_history_capture_rows',
    'bridge_history_documents',
    'bridge_history_versions',
    'bridge_history_changes',
    'bridge_opening_reviews',
    'bridge_opening_lines',
    'bridge_opening_operations',
    'bridge_opening_bill_balances',
    'bridge_identification_plans',
    'bridge_historical_events',
    'bridge_historical_allocations',
    'bridge_historical_operations',
    'bridge_advance_applications',
    'bridge_source_return_baselines',
    'bridge_historical_corrections',
    'bridge_zoho_read_tasks'
 ] loop
   execute format('create trigger migration_enrollment before insert or update or delete on public.%I for each row execute function public.bridge_guard_migration_write()',t);
   execute format('revoke truncate, references, trigger on public.%I from service_role',t);
 end loop;
end $$;
revoke all on function public.bridge_guard_evidence(), public.bridge_guard_opening_line(),
 public.bridge_guard_opening_review(), public.bridge_guard_historical_event(), public.bridge_guard_advance(),
 public.bridge_advance_invoice_guard() from public,anon,authenticated,service_role;
commit;
