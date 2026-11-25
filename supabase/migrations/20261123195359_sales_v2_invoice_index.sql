-- I01/I02/I03: immutable invoices, not a mixture of visits and draft carts.
-- This additive read RPC leaves the actor-private draft and old home RPC intact.
begin;
create function public.sales_v2_invoice_index(
 p_actor uuid,p_business uuid,p_group uuid,p_entity uuid,
 p_filter text default 'All',p_query text default '',p_offset integer default 0,p_limit integer default 20
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;term text:=lower(btrim(coalesce(p_query,'')));
begin
 perform public.customer_master_scope(p_business,p_group,p_entity,p_actor);
 if not exists(select 1 from public.user_profiles where business_id=p_business and user_id=p_actor and role in ('owner','admin','manager','sales')) then raise exception 'sales_scope_denied';end if;
 if p_filter is null or p_filter not in ('All','Outstanding','Paid') then raise exception 'invoice_filter_invalid';end if;
 if length(term)>120 then raise exception 'invoice_search_too_long';end if;
 with matching as materialized (
  select v.id,s.invoice_number,v.total,v.paid,v.returned,
   public.sales_v2_adjusted_amount(v.id) adjusted,public.sales_v2_due(v.id) balance_due,
   coalesce(nullif(v.document#>>'{document,h,customer_name}',''),c.name,'Walk-in') customer_name,
   coalesce(v.document#>>'{document,h,sale_type}','Retail') sale_type,
   v.document#>>'{document,h,date}' date,v.document#>>'{document,h,due_date}' due_date,
   coalesce((select sum((l->>'qty')::numeric) from jsonb_array_elements(v.document#>'{document,lines}') l),0) quantity,
   (select string_agg(distinct r.mode,' + ' order by r.mode) from public.sales_receipts r
    where r.visit_id=v.id and r.mode in ('Cash','UPI','Card','Bank transfer')) payment_modes,
   v.created_at
  from public.sales_visits v join public.sale_entries s on s.id=v.sale_id and s.business_group_id=p_group and s.company_entity_id=p_entity
  left join public.customers c on c.id=v.customer_id and c.business_group_id=p_group
  where v.business_id=p_business and v.business_group_id=p_group and v.company_entity_id=p_entity and v.status='confirmed'
   and (term='' or strpos(lower(concat_ws(' ',s.invoice_number,v.home_search,v.id::text,v.document#>>'{document,h,customer_name}',v.document#>>'{document,h,mobile}',c.name)),term)>0)
 ), selected as (
  select * from matching where p_filter='All' or (p_filter='Outstanding' and balance_due>0) or (p_filter='Paid' and balance_due<=0)
 ), page_rows as (
  select * from selected order by created_at desc,id desc offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
 ), legacy as (
  select s.id,s.invoice_number,s.customer_name,s.total,s.status,s.created_at
  from public.sale_entries s where s.business_group_id=p_group and s.company_entity_id=p_entity
   and s.sales_visit_id is null and s.status is distinct from 'draft'
   and (term='' or strpos(lower(concat_ws(' ',s.invoice_number,s.customer_name,s.id::text)),term)>0)
 ), legacy_page as (
  select * from legacy order by created_at desc,id desc offset greatest(p_offset,0) limit least(greatest(p_limit,1),50)
 )
 select jsonb_build_object('version',1,
  'invoices',coalesce((select jsonb_agg(to_jsonb(r) order by created_at desc,id desc) from page_rows r),'[]'),
  'total',(select count(*) from selected),
  'counts',jsonb_build_object('All',(select count(*) from matching),'Outstanding',(select count(*) from matching where balance_due>0),'Paid',(select count(*) from matching where balance_due<=0)),
  'outstandingTotal',(select coalesce(sum(balance_due),0) from matching where balance_due>0),
  'legacy',case when p_filter='All' then coalesce((select jsonb_agg(to_jsonb(r) order by created_at desc,id desc) from legacy_page r),'[]') else '[]'::jsonb end,
  'legacyTotal',case when p_filter='All' then (select count(*) from legacy) else 0 end,
  'pageSize',least(greatest(p_limit,1),50)) into result;
 return result;
end $$;
revoke all on function public.sales_v2_invoice_index(uuid,uuid,uuid,uuid,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.sales_v2_invoice_index(uuid,uuid,uuid,uuid,text,text,integer,integer) to service_role;
notify pgrst,'reload schema';
commit;
