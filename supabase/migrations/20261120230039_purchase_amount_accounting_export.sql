begin;
-- Price corrections use a ledger-only note, never a fictitious stock return.
alter table public.bridge_financial_outbox drop constraint bridge_financial_outbox_kind_check;
alter table public.bridge_financial_outbox add constraint bridge_financial_outbox_kind_check check(kind in ('receipt','refund','supplier_payment','sales_return','purchase_return','purchase_adjustment'));

create function public.bridge_capture_purchase_adjustment() returns trigger
language plpgsql security definer set search_path=public as $$
declare p purchase_entries%rowtype;
begin
 select * into p from purchase_entries where id=new.purchase_id;
 if p.id is null then raise exception 'adjustment_original_purchase_unavailable';end if;
 -- Existing Tally automation is owner-approved, company-scoped, baseline-fenced
 -- and disabled for demo groups. Unsupported providers retain needs-attention.
 perform bridge_capture_financial_tally(new.business_id,p.company_entity_id,'purchase_adjustment',new.id,jsonb_build_object('record',to_jsonb(new),'date',new.accounting_date));
 if exists(select 1 from bridge_financial_outbox where business_id=new.business_id and record_id=new.id and kind='purchase_adjustment') then new.accounting_status:='queued';end if;
 return new;
end $$;
revoke all on function public.bridge_capture_purchase_adjustment() from public,anon,authenticated;
create trigger bridge_purchase_adjustment_posted before insert on public.purchase_amount_adjustments for each row execute function public.bridge_capture_purchase_adjustment();

create function public.purchase_amount_accounting_states(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare p purchase_entries%rowtype;result jsonb;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group;
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select coalesce(jsonb_object_agg(a.id,coalesce(s.status,'needs_attention')),'{}') into result
 from purchase_amount_adjustments a left join lateral (
  select case when bool_and(coalesce(j.status='completed',false)) then 'acknowledged'
   when bool_or(f.status='blocked' or j.status in ('failed','uncertain','cancelled')) then 'needs_attention'
   when bool_or(j.status='paused') then 'paused' else 'queued' end status
  from bridge_financial_outbox f left join sync_jobs j on j.id=f.sync_job_id and j.business_id=f.business_id and j.connection_id=f.connection_id and j.connection_scope=f.connection_scope
  where f.business_id=p_business and f.record_id=a.id and f.kind='purchase_adjustment'
  having count(*)>0
 )s on true where a.business_id=p_business and a.purchase_id=p.id;
 return result;
end $$;
revoke all on function public.purchase_amount_accounting_states(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.purchase_amount_accounting_states(uuid,uuid,uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
