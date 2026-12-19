-- Loaded only by the isolated local fixture runner.
create schema if not exists order_ops_fixture;
revoke all on schema order_ops_fixture from public,anon,authenticated;
create table if not exists order_ops_fixture.order_evidence (
  business_id uuid not null, entity_id uuid not null, order_id uuid not null,
  evidence jsonb not null, lose_response boolean not null default false,
  primary key(business_id,entity_id,order_id)
);
create table if not exists order_ops_fixture.receipts (
  action_id uuid primary key, order_id uuid not null, shipment text not null,
  receipt jsonb not null, received_at timestamptz not null default clock_timestamp()
);
create or replace function order_ops_fixture.submit_reattempt(p_business uuid,p_entity uuid,p_order uuid,p_shipment text,p_action uuid)
returns table (receipt jsonb, lose_response boolean) language plpgsql as $$
declare fixture order_ops_fixture.order_evidence; ack jsonb;
begin
  select * into fixture from order_ops_fixture.order_evidence
    where business_id=p_business and entity_id=p_entity and order_id=p_order for share;
  if not found or fixture.evidence->>'coverage'<>'available' or not exists (
    select from jsonb_array_elements(fixture.evidence->'shipments') as shipment
    where shipment->>'id'=p_shipment and shipment->>'mapping'='verified' and shipment->>'fixtureReattempt'='true'
  ) then raise exception 'fixture_shipment_unavailable'; end if;
  if not exists (select from public.order_ops_actions a join public.order_ops_cases c on c.id=a.case_id
    where a.id=p_action and a.status='sending' and c.business_id=p_business and c.entity_id=p_entity and c.order_id=p_order
      and c.subject=p_shipment and a.fingerprint=c.fingerprint) then raise exception 'fixture_action_unavailable'; end if;
  ack:=jsonb_build_object('id','fixture-ndr-'||p_action::text,'shipment',p_shipment,'status','accepted','environment','fixture');
  -- Duplicate calls fail. Worker recovery looks up the receipt using the original action.
  insert into order_ops_fixture.receipts(action_id,order_id,shipment,receipt) values(p_action,p_order,p_shipment,ack);
  return query select ack, fixture.lose_response;
end$$;
