begin;
-- Pure projection of immutable full-invoice paise, including the same single
-- largest-line round-off allocation used when the SI was issued.
create function public.sales_v2_tax_components(p_tax jsonb,p_line uuid) returns jsonb
language plpgsql immutable security invoker set search_path='' as $$
declare line jsonb;rounding text;result jsonb:='{}';field text;
begin
 select value into line from jsonb_array_elements(p_tax->'lines') where value->>'id'=p_line::text;
 if line is null then raise exception 'original_tax_line_missing';end if;
 select value->>'id' into rounding from jsonb_array_elements(p_tax->'lines') with ordinality t(value,n) order by (value->>'amount')::numeric desc,n limit 1;
 foreach field in array array['amount','taxable','cgst','sgst','utgst','igst','reverseCharge'] loop
  result:=result||jsonb_build_object(field,coalesce((line->>field)::numeric,0)+case when field='amount' and rounding=p_line::text then coalesce((p_tax#>>'{totals,roundOff}')::numeric,0) else 0 end);
 end loop;return result;
end $$;
create function public.sales_v2_remaining_basis(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare source public.sales_visits;line public.sales_visit_lines;adjustment public.sales_amount_adjustments;
 original jsonb;projection jsonb;classification jsonb;components jsonb;delta jsonb;allocation jsonb;before_tax jsonb;after_tax jsonb;field text;used numeric;result jsonb:='[]';
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 select * into source from public.sales_visits where id=p_visit and business_id=p_business and business_group_id=p_group and company_entity_id=p_entity;
 if not found then raise exception 'sales_source_not_found';end if;
 original:=source.document#>'{document,taxSnapshot}';
 if original->>'version' is distinct from 'gst-in-v1' then return '[]';end if;
 select snapshot->'revised' into projection from public.sales_amount_adjustments where visit_id=p_visit order by source_revision desc limit 1;
 projection:=coalesce(projection,original);
 for line in select * from public.sales_visit_lines where visit_id=p_visit order by id loop
  components:=public.sales_v2_tax_components(original,line.id)||jsonb_build_object('amount',round(line.total*100));
  for adjustment in select * from public.sales_amount_adjustments where visit_id=p_visit order by source_revision loop
   if adjustment.snapshot->>'retainedBasisVersion'='1' then
    select value into allocation from jsonb_array_elements(adjustment.snapshot->'allocations') where value->>'lineId'=line.id::text;
    if allocation is null then raise exception 'retained_adjustment_line_missing';end if;delta:=allocation->'delta';
   else
    -- Preserve already-recorded full-quantity corrections; no history rewrite.
    before_tax:=public.sales_v2_tax_components(adjustment.snapshot->'original',line.id);
    after_tax:=public.sales_v2_tax_components(adjustment.snapshot->'revised',line.id);delta:='{}';
    foreach field in array array['amount','taxable','cgst','sgst','utgst','igst','reverseCharge'] loop
     delta:=delta||jsonb_build_object(field,(before_tax->>field)::numeric-(after_tax->>field)::numeric);
    end loop;
   end if;
   foreach field in array array['amount','taxable','cgst','sgst','utgst','igst','reverseCharge'] loop
    components:=jsonb_set(components,array[field],to_jsonb((components->>field)::numeric-(delta->>field)::numeric));
   end loop;
  end loop;
  foreach field in array array['amount','taxable','cgst','sgst','utgst','igst','reverseCharge'] loop
   select coalesce(sum(case when field='amount' then r.amount*100 else coalesce((r.tax_snapshot->>field)::numeric,0) end),0) into used from public.sales_return_resolutions r where r.visit_id=p_visit and r.line_id=line.id;
   components:=jsonb_set(components,array[field],to_jsonb((components->>field)::numeric-used));
   if (components->>field)::numeric<0 then raise exception 'remaining_invoice_value_requires_reconciliation';end if;
  end loop;
  select value into classification from jsonb_array_elements(projection->'lines') where value->>'id'=line.id::text;
  result:=result||jsonb_build_array(jsonb_build_object('lineId',line.id,'quantity',line.quantity,'returned',line.returned,'kept',line.quantity-line.returned,'components',components,'classification',jsonb_build_object('hsn',classification->>'hsn','rate',classification->'rate','profileId',classification->>'profileId')));
 end loop;return result;
end $$;
create function public.sales_v2_return_line_amount(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_visit uuid,p_line uuid,p_quantity numeric) returns numeric
language plpgsql stable security invoker set search_path='' as $$
declare basis jsonb;
begin
 select value into basis from jsonb_array_elements(public.sales_v2_remaining_basis(p_business,p_group,p_entity,p_actor,p_visit)) where value->>'lineId'=p_line::text;
 if basis is null or p_quantity<=0 or p_quantity>(basis->>'kept')::numeric then raise exception 'return_quantity_changed';end if;
 return round((basis#>>'{components,amount}')::numeric*p_quantity/(basis->>'kept')::numeric)/100;
end $$;
-- Source reads expose the same retained basis used by the locked write path.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.sales_v2_financial_state(uuid,uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='''adjustmentCredits'',credits)';
 if position(anchor in definition)=0 then raise exception 'retained_finance_projection_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||' || case when source.document#>>''{document,taxSnapshot,version}''=''gst-in-v1'' then jsonb_build_object(''retainedBasisVersion'',1,''lineBasis'',public.sales_v2_remaining_basis(p_business,p_group,p_entity,p_actor,p_visit)) else ''{}''::jsonb end');execute definition;
 select pg_get_functiondef('public.sales_v2_adjust_amount(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb)'::regprocedure) into definition;
 anchor:='if source.returned<>0 then raise exception ''correct_returned_invoice_requires_accounts_review'';end if;';
 if position(anchor in definition)=0 then raise exception 'kept_correction_guard_anchor_missing';end if;
 definition:=replace(definition,anchor,'if source.returned<>0 and p_preview->>''retainedBasisVersion'' is distinct from ''1'' then raise exception ''retained_unit_basis_required'';end if;');
 anchor:='amount_now:=((latest#>>''{totals,payable}'')::numeric-(p_preview#>>''{revised,totals,payable}'')::numeric)/100;';
 if position(anchor in definition)=0 then raise exception 'kept_correction_amount_anchor_missing';end if;
 definition:=replace(definition,anchor,$guard$
 if p_preview->>'retainedBasisVersion'='1' then
  if jsonb_typeof(p_preview->'allocations') is distinct from 'array' or jsonb_array_length(p_preview->'allocations')<>(select count(*) from public.sales_visit_lines where visit_id=p_visit)
    or (select count(distinct value->>'lineId') from jsonb_array_elements(p_preview->'allocations'))<>jsonb_array_length(p_preview->'allocations') then raise exception 'invalid_retained_allocations';end if;
  if exists(select 1 from jsonb_array_elements(public.sales_v2_remaining_basis(p_business,p_group,p_entity,p_actor,p_visit)) b
   where not exists(select 1 from jsonb_array_elements(p_preview->'allocations') a where a->>'lineId'=b->>'lineId' and a->'before'=b->'components'
    and (a->>'quantity')::numeric=(b->>'kept')::numeric and (a->>'returned')::numeric=(b->>'returned')::numeric)) then raise exception 'retained_invoice_basis_changed' using errcode='40001';end if;
  if exists(select 1 from jsonb_array_elements(p_preview->'allocations') a
    join public.sales_visit_lines l on l.visit_id=p_visit and l.id=(a->>'lineId')::uuid
    cross join unnest(array['amount','taxable','cgst','sgst','utgst','igst','reverseCharge']) f
    where (a->'delta'->>f)::numeric is distinct from round(((public.sales_v2_tax_components(latest,l.id)->>f)::numeric-(public.sales_v2_tax_components(p_preview->'revised',l.id)->>f)::numeric)*(l.quantity-l.returned)/l.quantity)
     or (a->'after'->>f)::numeric is distinct from (a->'before'->>f)::numeric-(a->'delta'->>f)::numeric
     or (a->'after'->>f)::numeric<0) then raise exception 'invalid_retained_tax_allocation';end if;
  select sum((a#>>'{delta,amount}')::numeric)/100 into amount_now from jsonb_array_elements(p_preview->'allocations') a;
 else
  $guard$||anchor||' end if;');
 definition:=replace(definition,'amount_now>source.total-sales_v2_adjusted_amount(p_visit)','amount_now>source.total-source.returned-sales_v2_adjusted_amount(p_visit)');
 anchor:='source_line.quantity is distinct from (line->>''quantity'')::numeric or source_line.returned<>0';
 if position(anchor in definition)=0 then raise exception 'kept_line_quantity_anchor_missing';end if;
 definition:=replace(definition,anchor,'(source_line.quantity-case when p_preview->>''retainedBasisVersion''=''1'' then source_line.returned else 0 end) is distinct from (line->>''quantity'')::numeric or source_line.quantity=source_line.returned');execute definition;
 -- Keep operation replay above the lock/guard. All new returns serialize on
 -- the same source lock as collections/corrections before using its balance.
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 -- The latest fulfilment wrapper delegates this guard to its private finance
 -- implementation, so patch that inspected exact implementation instead.
 select pg_get_functiondef('public.sales_visit_before_v2_fulfilment(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='elsif p_action=''return'' and sales_v2_adjusted_amount(p_id)>0 then
  raise exception ''corrected_invoice_return_requires_accounts_review'';';
 if position(anchor in definition)=0 then raise exception 'corrected_return_guard_anchor_missing';end if;
 definition:=replace(definition,anchor,'elsif p_action=''return'' and sales_v2_adjusted_amount(p_id)>0 then perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));');execute definition;
 select pg_get_functiondef('public.sales_visit_before_v2_finance(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 anchor:='amt:=case when v.document #> ''{document,taxSnapshot}'' is not null then round(ln.total*(ln.returned+qty)/ln.quantity,2)-round(ln.total*ln.returned/ln.quantity,2) else case when ln.returned+qty=ln.quantity then ln.total-round(ln.total*ln.returned/ln.quantity,2) else round(ln.total*qty/ln.quantity,2) end end;';
 if position(anchor in definition)=0 then raise exception 'corrected_return_amount_anchor_missing';end if;
 definition:=replace(definition,anchor,'if public.sales_v2_adjusted_amount(p_id)>0 then amt:=public.sales_v2_return_line_amount(p_business,p_group,entity,p_actor,p_id,ln.id,qty);else '||anchor||' end if;');
 definition:=replace(definition,'total_now>v.total-v.returned-v.paid','total_now>public.sales_v2_due(p_id)');
 definition:=replace(definition,'v.total-v.returned-v.paid>0 then raise exception ''unpaid_original_allocation_policy_required''','public.sales_v2_due(source)>0 then raise exception ''unpaid_original_allocation_policy_required''');
 anchor:='if total_now<=0 then raise exception ''select_return_items'';end if;';
 if position(anchor in definition)=0 then raise exception 'zero_value_return_guard_anchor_missing';end if;
 definition:=replace(definition,anchor,'if total_now<0 or not exists(select 1 from public.sales_return_resolutions where event_id=p_event and visit_id=p_id and quantity>0) then raise exception ''select_return_items'';end if;');
 definition:=replace(definition,'if p_payload->>''outcome''=''Refund'' and p_payload->>''refundPayableVersion'' is distinct from ''1'' then insert','if total_now>0 and p_payload->>''outcome''=''Refund'' and p_payload->>''refundPayableVersion'' is distinct from ''1'' then insert');execute definition;
 select pg_get_functiondef('public.sales_refund_obligation(uuid,uuid,uuid,uuid,uuid,numeric,text)'::regprocedure) into definition;
 anchor:='if p_amount is null or p_amount<=0';
 if position(anchor in definition)=0 then raise exception 'zero_value_return_obligation_anchor_missing';end if;
 definition:=replace(definition,anchor,'if p_amount=0 and expected=0 then return;end if; '||anchor);execute definition;
end $$;
-- Physical returns after a correction allocate the remaining booked paise,
-- not the already-credited original price. Last units absorb rounding once.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.capture_sales_return_tax()'::regprocedure) into definition;
 anchor:='if original is null then return new; end if;';
 if position(anchor in definition)=0 then raise exception 'corrected_return_tax_anchor_missing';end if;
 definition:=replace(definition,anchor,anchor||$tax$
 if public.sales_v2_adjusted_amount(new.visit_id)>0 then
  select b.value into source_tax from public.sales_visits v join public.sales_visit_events e on e.id=new.event_id
   cross join lateral jsonb_array_elements(public.sales_v2_remaining_basis(v.business_id,v.business_group_id,v.company_entity_id,e.actor_id,v.id)) b where v.id=new.visit_id and b.value->>'lineId'=new.line_id::text;
  if source_tax is null or (source_tax->>'kept')::numeric<=0 then raise exception 'remaining_return_tax_unavailable';end if;
  foreach field in array array['taxable','cgst','sgst','utgst','igst','reverseCharge'] loop
   allocated:=allocated||jsonb_build_object(field,round((source_tax->'components'->>field)::numeric*new.quantity/(source_tax->>'kept')::numeric));
  end loop;
  new.tax_snapshot:=allocated||(source_tax->'classification')||jsonb_build_object('retainedBasisVersion',1,'originalVersion',original->>'version','originalLineId',new.line_id,
   'originalInvoice',(select document#>>'{document,h,issued_invoice_number}' from public.sales_visits where id=new.visit_id),
   'amount',new.amount*100,'roundOff',new.amount*100-(allocated->>'taxable')::numeric-(allocated->>'cgst')::numeric-(allocated->>'sgst')::numeric-(allocated->>'utgst')::numeric-(allocated->>'igst')::numeric);
  return new;
 end if;
 $tax$);execute definition;
end $$;
revoke all on function public.sales_v2_tax_components(jsonb,uuid),public.sales_v2_remaining_basis(uuid,uuid,uuid,uuid,uuid),public.sales_v2_return_line_amount(uuid,uuid,uuid,uuid,uuid,uuid,numeric) from public,anon,authenticated;
grant execute on function public.sales_v2_tax_components(jsonb,uuid),public.sales_v2_remaining_basis(uuid,uuid,uuid,uuid,uuid),public.sales_v2_return_line_amount(uuid,uuid,uuid,uuid,uuid,uuid,numeric) to service_role;
notify pgrst,'reload schema';
commit;
