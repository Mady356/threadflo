begin;
alter table public.products add column if not exists wholesale_rate numeric check (wholesale_rate >= 0);
do $$ begin
 if to_regclass('public.item_masters') is not null then
  alter table public.item_masters add column if not exists wholesale_rate numeric check (wholesale_rate >= 0);
 end if;
end $$;
alter table public.sales_receipts drop constraint if exists sales_receipts_mode_check;
alter table public.sales_receipts add constraint sales_receipts_mode_check check(mode in ('Cash','UPI','Card','Bank transfer','Return credit','Refund'));
do $$
declare definition text;
begin
 select pg_get_functiondef('public.sales_visit_command(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,jsonb,jsonb,boolean)'::regprocedure) into definition;
 if position('Bank transfer' in definition)=0 then
  if position('(''Cash'',''UPI'',''Card'')' in definition)=0 then raise exception 'Review sales payment validation before applying 068';end if;
  execute replace(definition,'(''Cash'',''UPI'',''Card'')','(''Cash'',''UPI'',''Card'',''Bank transfer'')');
 end if;
end $$;
-- Extend the existing revisioned/idempotent catalogue command, not a parallel
-- pricing endpoint. Fail closed if the installed definition has diverged.
do $migration$
declare definition text; anchor text; addition text;
begin
 select pg_get_functiondef('public.item_master_command(uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 anchor := ' else raise exception ''catalogue_invalid''; end if;';
 addition := $body$
 elsif p_request->>'action'='wholesale_price' then
  product:=(p_request->>'product')::uuid;
  select * into p from products where id=product and business_group_id=p_group and current_entity_id=p_entity for update;
  if not found then raise exception 'catalogue_not_found'; end if;
  if p_request->>'revision' is null or coalesce((p.metadata->>'catalogue_revision')::integer,0)<>(p_request->>'revision')::integer then raise exception 'catalogue_conflict'; end if;
  if nullif(to_jsonb(p)->>'item_master_id','') is not null then raise exception 'catalogue_price_scope'; end if;
  if jsonb_typeof(p_request->'amount') is distinct from 'number' or (p_request->>'amount')::numeric<0 or (p_request->>'amount')::numeric>100000000 or round((p_request->>'amount')::numeric,2)<>(p_request->>'amount')::numeric then raise exception 'catalogue_invalid'; end if;
  before_value:=to_jsonb(p.wholesale_rate); after_value:=p_request->'amount';
  update products set wholesale_rate=(p_request->>'amount')::numeric,metadata=coalesce(metadata,'{}')||jsonb_build_object('catalogue_revision',(p_request->>'revision')::integer+1),updated_at=now() where id=product;
$body$;
 if position('wholesale_price' in definition)=0 then
  if position(anchor in definition)=0 then raise exception 'Review catalogue command before applying 068'; end if;
  execute replace(definition,anchor,addition||anchor);
 end if;
 select pg_get_functiondef('public.item_master_context(uuid,uuid,uuid,uuid)'::regprocedure) into definition;
 anchor := '''price'',jsonb_build_object';
 if position('''wholesale''' in definition)=0 then
  if position(anchor in definition)=0 then raise exception 'Review catalogue projection before applying 068'; end if;
  execute replace(definition,anchor,'''wholesale'',jsonb_build_object(''amount'',p.wholesale_rate,''editable'',nullif(to_jsonb(p)->>''item_master_id'','''') is null),'||anchor);
 end if;
end $migration$;
notify pgrst,'reload schema';
commit;
