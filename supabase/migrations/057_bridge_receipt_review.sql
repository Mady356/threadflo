begin;
-- Integration evidence only. Canonical payments remain sales_receipts and
-- accounting_transactions, written by the existing Sales transaction command.
create table public.bridge_receipt_evidence (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references businesses(id),
 connection_id uuid not null references erp_connections(id),
 company text not null,
 source_id text not null,
 voucher_id text not null,
 source_version text not null,
 evidence jsonb not null,
 evidence_hash text not null,
 status text not null default 'pending' check(status in ('pending','applied','conflict','excluded')),
 visit_id uuid references sales_visits(id),
 event_id uuid references sales_visit_events(id),
 reviewed_by uuid references auth.users(id),
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 unique(business_id,connection_id,company,source_id,source_version)
);
create index bridge_receipt_pending on bridge_receipt_evidence(business_id,connection_id,status,created_at);
alter table bridge_receipt_evidence enable row level security;
revoke all on bridge_receipt_evidence from anon,authenticated;
grant all on bridge_receipt_evidence to service_role;

-- Reviewed receipt-to-sale identity is permanent; an ERP edit does not rewrite
-- or reverse posted money. It becomes a conflict for authorised amendment.
create or replace function public.bridge_apply_receipt(
 p_business uuid,p_evidence uuid,p_visit uuid,p_revision integer,p_actor uuid,p_mode text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare e bridge_receipt_evidence%rowtype; v sales_visits%rowtype; ev uuid; result jsonb;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin')) then raise exception 'bridge_review_not_authorised';end if;
 select * into e from bridge_receipt_evidence where id=p_evidence and business_id=p_business;
 if not found then raise exception 'receipt_not_found';end if;
 perform pg_advisory_xact_lock(hashtextextended(e.connection_id::text||e.company||e.voucher_id,57));
 select * into e from bridge_receipt_evidence where id=p_evidence and business_id=p_business for update;
 if e.status='applied' then
  if e.visit_id<>p_visit then raise exception 'receipt_identity_immutable';end if;
  return jsonb_build_object('status','already_applied','eventId',e.event_id);
 end if;
 if e.status<>'pending' then raise exception 'receipt_requires_conflict_review';end if;
 if exists(select 1 from bridge_receipt_evidence x where x.business_id=p_business and x.connection_id=e.connection_id and x.company=e.company and x.voucher_id=e.voucher_id and x.status='applied' and x.source_version<>e.source_version) then
  update bridge_receipt_evidence set status='conflict' where id=e.id;
  return jsonb_build_object('status','conflict','reason','ERP receipt changed after application');
 end if;
 if coalesce((e.evidence->>'cancelled')::boolean,true) then raise exception 'cancelled_receipt_requires_review';end if;
 if not exists(select 1 from erp_connections c where c.id=e.connection_id and c.business_id=p_business and c.disconnected_at is null and c.config->>'company'=e.company) then raise exception 'company_scope_changed';end if;
 select * into v from sales_visits where id=p_visit and business_id=p_business;
 if not found or v.status<>'confirmed' then raise exception 'confirmed_sale_required';end if;
 if v.revision<>p_revision then raise exception 'revision_conflict';end if;
 -- The owner explicitly verifies the party/bill/branch shown in the review.
 -- Never match by fuzzy name, amount, or the latest sale.
 ev:=md5(jsonb_build_array(e.connection_id,e.company,e.source_id)::text)::uuid;
 result:=sales_visit_command(p_business,v.business_group_id,p_actor,p_visit,p_revision,ev,'payment','{}',
  jsonb_build_object('payments',jsonb_build_array(jsonb_build_object('amount',(e.evidence->>'amount')::numeric,'mode',p_mode)),
   'requestHash',e.evidence_hash,'bridgeEvidence',e.id,'source','Tally'), '{}',false);
 update sales_receipts set status='erp_verified' where event_id=ev and visit_id=p_visit;
 update accounting_transactions set transaction_date=(e.evidence->>'date')::date,
  export_status='exported',gst_fields=gst_fields||jsonb_build_object('verification','erp_verified','bridgeEvidence',e.id)
  where business_group_id=v.business_group_id and company_entity_id=v.company_entity_id and gst_fields->>'receipt_event'=ev::text;
 update bridge_receipt_evidence set status='applied',visit_id=p_visit,event_id=ev,reviewed_by=p_actor,reviewed_at=now() where id=e.id;
 return jsonb_build_object('status','applied','eventId',ev,'sale',result);
end $$;
revoke all on function public.bridge_apply_receipt(uuid,uuid,uuid,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.bridge_apply_receipt(uuid,uuid,uuid,integer,uuid,text) to service_role;
commit;
