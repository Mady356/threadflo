begin;
-- Transactional posting capture; deliberately no historical backfill.
create table bridge_purchase_outbox (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id), connection_scope text not null,
 purchase_id uuid not null references purchase_entries(id), snapshot jsonb not null,
 status text not null default 'pending' check(status in ('pending','checking','queued','blocked')),
 check_job_id uuid references sync_jobs(id), sync_job_id uuid references sync_jobs(id),
 error text, created_at timestamptz not null default now(), unique(connection_id,purchase_id)
);
create index bridge_purchase_outbox_pending on bridge_purchase_outbox(business_id,connection_id,created_at) where status in ('pending','checking');
create index bridge_purchase_outbox_purchase on bridge_purchase_outbox(purchase_id);
alter table bridge_purchase_outbox enable row level security;
revoke all on bridge_purchase_outbox from public,anon,authenticated;
grant all on bridge_purchase_outbox to service_role;

create function bridge_capture_posted_purchase() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if new.stage<>'posted' then return new;end if;
 if tg_op='UPDATE' and old.stage='posted' then return new;end if;
 insert into bridge_purchase_outbox(business_id,connection_id,connection_scope,purchase_id,snapshot)
 select new.business_id,c.id,a.connection_scope,new.purchase_id,new.document
 from bridge_automation a
 join erp_connections c on c.id=a.connection_id and c.business_id=a.business_id
 join purchase_entries p on p.id=new.purchase_id and p.business_group_id=new.business_group_id
 join business_groups g on g.id=p.business_group_id
 where a.business_id=new.business_id and (g.auth_business_id=new.business_id or g.id=new.business_id)
  and a.company_entity_id=p.company_entity_id and a.enabled
  and c.provider='tally' and c.device_id is not null and c.disconnected_at is null
  and a.connection_scope::jsonb=bridge_connection_scope(c)
  and p.status='confirmed' and new.document->>'recordId'=p.id::text
  and exists(select 1 from bridge_reconciliation_baselines b where b.business_id=a.business_id and b.connection_id=c.id and b.connection_scope=a.connection_scope)
  and exists(select 1 from user_profiles u where u.business_id=a.business_id and u.user_id=a.approved_by and u.role in ('owner','admin'))
 on conflict(connection_id,purchase_id) do nothing;
 return new;
end $$;
create trigger bridge_purchase_posted after insert or update of stage on purchase_invoice_receipts
 for each row execute function bridge_capture_posted_purchase();

-- Extend opt-out atomically without replacing the installed sales toggle.
create function bridge_fence_purchase_automation() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if not new.enabled then
  update sync_jobs set status='paused',error_code='automation_paused',error_message='Automatic sync is paused.'
   where business_id=new.business_id and connection_id=new.connection_id and entity_type='automatic_purchase' and status='queued';
 else
  update sync_jobs set status='queued',error_code=null,error_message=null
   where business_id=new.business_id and connection_id=new.connection_id and entity_type='automatic_purchase'
    and connection_scope=new.connection_scope and status='paused' and error_code='automation_paused';
 end if;
 return new;
end $$;
create trigger bridge_purchase_automation_fence after insert or update of enabled on bridge_automation
 for each row execute function bridge_fence_purchase_automation();
revoke all on function bridge_capture_posted_purchase(),bridge_fence_purchase_automation() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
