begin;

-- Read the entire source-linked financial history in one scoped RPC, rather
-- than silently truncating returns at the Data API's row limit.
create function public.purchase_financial_state(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid)
returns jsonb language plpgsql stable security invoker set search_path=public as $$
declare p purchase_entries%rowtype;line_ids jsonb;returns jsonb;adjustments jsonb;state jsonb;
begin
 if not exists(select 1 from user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','purchase')) or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business)) then raise exception 'not_authorised';end if;
 select * into p from purchase_entries where id=p_purchase and business_group_id=p_group and status='confirmed';
 if not found or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p.company_entity_id and (permissions->>'view'='false' or permissions->>'purchase_entry'='false')) then raise exception 'purchase_scope_denied';end if;
 select r.line_ids into line_ids from purchase_invoice_receipts r where r.business_id=p_business and r.purchase_id=p.id;
 if line_ids is null then raise exception 'purchase_source_unavailable';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'product_id',r.product_id,'quantity',r.quantity,'total_amount',r.total_amount,'metadata',r.metadata,'tax_snapshot',r.tax_snapshot) order by r.created_at,r.id),'[]') into returns from purchase_returns r where r.purchase_entry_id=p.id and r.status='posted';
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'target',a.target,'corrected_value',a.corrected_value,'total_delta',a.total_delta,'tax_snapshot',a.tax_snapshot,'original_value',a.original_value,'reason',a.reason,'accounting_date',a.accounting_date,'created_at',a.created_at,'accounting_status',a.accounting_status,'request',a.request) order by a.revision),'[]') into adjustments from purchase_amount_adjustments a where a.business_id=p_business and a.purchase_id=p.id;
 state:=jsonb_build_object('lineIds',line_ids,'returns',returns,'adjustments',adjustments);
 return state||jsonb_build_object('version',md5(state::text));
end $$;
revoke all on function public.purchase_financial_state(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.purchase_financial_state(uuid,uuid,uuid,uuid) to service_role;
create index if not exists purchase_return_financial_history on public.purchase_returns(purchase_entry_id,status,created_at,id);

-- Original invoice, earlier credits and physical stock remain immutable. Both
-- financial operations hold the original purchase row while fencing the exact
-- state reviewed by the server, so a return/correction race must re-review.
do $$declare definition text;anchor text;begin
 select pg_get_functiondef('public.purchase_amount_correct(uuid,uuid,uuid,uuid,uuid,integer,jsonb,jsonb,jsonb)'::regprocedure) into definition;
 anchor:='if exists(select 1 from purchase_returns where purchase_entry_id=p.id and status=''posted'') then raise exception ''returned_purchase_needs_reconciliation'';end if;';
 if position(anchor in definition)=0 then raise exception 'review_installed_purchase_adjustment_guard';end if;
 execute replace(definition,anchor,$guard$
 if p_value->>'financialVersion' is distinct from (purchase_financial_state(p_business,p_group,p_actor,p.id)->>'version') then raise exception 'adjustment_financial_basis_changed' using errcode='40001';end if;
 if jsonb_typeof(p_value->'lineDeltas') is distinct from 'array' or (select round(sum((x->>'total')::numeric),2) from jsonb_array_elements(p_value->'lineDeltas')x) is distinct from (p_value->>'total')::numeric then raise exception 'invalid_adjustment_line_basis';end if;
 if jsonb_array_length(p_value->'lineDeltas')<>jsonb_array_length(doc->'lines') or (select count(*)<>count(distinct x->>'documentLineId') from jsonb_array_elements(p_value->'lineDeltas')x)
  or exists(select 1 from jsonb_array_elements(doc->'lines') with ordinality l(item,n)
    left join lateral (select x from jsonb_array_elements(p_value->'lineDeltas')x where x->>'documentLineId'=item->>'id') d on true
    where d.x is null or (d.x->>'quantity')::numeric is distinct from (item->>'qty')::numeric-coalesce((select sum(r.quantity) from purchase_returns r where r.purchase_entry_id=p.id and r.status='posted' and (r.metadata->>'sourceLine'=(select line_ids->>(l.n::int-1) from purchase_invoice_receipts where business_id=p_business and purchase_id=p.id) or (not r.metadata?'sourceLine' and r.product_id=(item->>'pid')::uuid))),0))
 then raise exception 'invalid_adjustment_kept_quantities';end if;
 $guard$);
 select pg_get_functiondef('public.purchase_return_availability(uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor:='if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then return ''[]''::jsonb;end if;';
 if position(anchor in definition)=0 then raise exception 'review_installed_adjusted_return_availability';end if;
 execute replace(definition,anchor,'');
 select pg_get_functiondef('public.purchase_return_batch(uuid,uuid,uuid,uuid,uuid,date,text,jsonb,boolean,jsonb)'::regprocedure) into definition;
 anchor:='if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then raise exception ''adjusted_purchase_needs_reconciliation'';end if;';
 if position(anchor in definition)=0 then raise exception 'review_installed_adjusted_return_guard';end if;
 execute replace(definition,anchor,$guard$
 if p_basis is null then
  if exists(select 1 from purchase_amount_adjustments where purchase_id=p_purchase) then raise exception 'adjusted_purchase_requires_source_basis';end if;
 elsif p_basis->>'financialVersion' is distinct from (purchase_financial_state(p_business,p_group,p_actor,p.id)->>'version') then raise exception 'return_financial_basis_changed' using errcode='40001';end if;
 $guard$);
end $$;
notify pgrst,'reload schema';
commit;
