begin;

-- Keep the original source, custody, stock and accounting transaction. A reviewed
-- list narrows its existing locked stock cursor to precisely those physical units.
do $migration$
declare
  definition text;
  marker text;
begin
  select pg_get_functiondef('public.commit_safe_purchase_return(uuid,uuid,uuid,uuid,uuid,numeric,uuid,uuid,text,numeric,boolean)'::regprocedure) into definition;
  marker := 'return_id uuid; stock record; remaining numeric; take numeric;';
  if strpos(definition, marker)=0 then raise exception 'review_purchase_return_declarations'; end if;
  definition := replace(definition, marker, marker || ' requested jsonb; selected_units uuid[];');
  marker := 'remaining:=p_quantity;';
  if strpos(definition, marker)=0 then raise exception 'review_purchase_return_selection'; end if;
  definition := replace(definition, marker, $body$
    requested := nullif(current_setting('threadflo.purchase_return_basis',true),'')::jsonb #> '{source,unitIds}';
    if requested is not null then
      if jsonb_typeof(requested) is distinct from 'array' then raise exception 'invalid_selected_return_units'; end if;
      select array_agg(distinct value::uuid) into selected_units from jsonb_array_elements_text(requested);
      if cardinality(selected_units) is distinct from p_quantity or jsonb_array_length(requested) <> p_quantity
        or array_position(selected_units,null) is not null then raise exception 'invalid_selected_return_units'; end if;
    end if;
    remaining:=p_quantity;
  $body$);
  marker := 'order by created_at,id for update';
  if strpos(definition, marker)=0 then raise exception 'review_purchase_return_locked_cursor'; end if;
  execute replace(definition, marker, $body$
    and (selected_units is null or (id=any(selected_units) and quantity=1 and barcode is not null and metadata->>'physicalIdentityVersion'='1'))
    order by created_at,id for update
  $body$);

  select pg_get_functiondef('public.purchase_return_availability(uuid,uuid,uuid,uuid)'::regprocedure) into definition;
  marker := 'sum(u.quantity) quantity,';
  if strpos(definition, marker)=0 then raise exception 'review_purchase_return_available_totals'; end if;
  execute replace(definition, marker, marker || $body$
    count(*) filter (where u.quantity=1 and u.barcode is not null and u.metadata->>'physicalIdentityVersion'='1') identified,
  $body$);
end $migration$;

-- Direct service callers and the HTTP route must submit the same selected units
-- in the immutable request and the reviewed source snapshot.
do $batch$
declare definition text;
  marker text := 'basis:=p_basis->''allocations''->idx;idx:=idx+1;';
begin
  select pg_get_functiondef('public.purchase_return_batch(uuid,uuid,uuid,uuid,uuid,date,text,jsonb,boolean,jsonb)'::regprocedure) into definition;
  if strpos(definition, marker)=0 then raise exception 'review_purchase_return_batch_source'; end if;
  execute replace(definition, marker, marker || $body$
    if (line->'unitIds') is distinct from (basis #> '{source,unitIds}') then raise exception 'return_unit_selection_changed'; end if;
  $body$);
end $batch$;

create function public.purchase_return_piece_page(p_business uuid,p_group uuid,p_actor uuid,p_purchase uuid,p_query text,p_offset integer)
returns jsonb language plpgsql stable security invoker set search_path=public as $function$
declare
  availability jsonb;
  result jsonb;
begin
  if p_query is null or length(p_query)>160 or p_offset is null or p_offset<0 then raise exception 'invalid_piece_page'; end if;
  -- This read also checks the actor, group, purchase, entity permissions and open obligations.
  availability := purchase_return_availability(p_business,p_group,p_actor,p_purchase);
  with original as (
    select line_id, coalesce(nullif(r.document->'lines'->(ordinality::int-1)->>'code',''),pr.internal_code) as code
    from purchase_invoice_receipts r
    cross join lateral jsonb_array_elements_text(r.line_ids) with ordinality as ids(line_id,ordinality)
    join purchase_line_items li on li.id=ids.line_id::uuid and li.purchase_entry_id=p_purchase
    join products pr on pr.id=li.product_id and pr.business_group_id=p_group
    where r.business_id=p_business and r.purchase_id=p_purchase
  ), eligible as (
    select u.id,u.barcode,u.location_id as "locationId",o.line_id as "sourceLine",
      a.metadata->>'pieceColour' as colour,a.metadata->>'pieceSize' as size,o.code
    from jsonb_to_recordset(availability) a(product_id uuid,location_id uuid,metadata jsonb,identified integer)
    join inventory_units u on u.product_id=a.product_id and u.location_id=a.location_id
    join original o on o.line_id=u.metadata->>'purchaseLineId' and o.line_id=a.metadata->>'purchaseLineId'
    join purchase_entries p on p.id=p_purchase and p.company_entity_id=u.company_entity_id
    where a.identified>0 and u.metadata->>'purchaseId'=p_purchase::text and u.quantity=1 and u.status='in_stock'
      and u.barcode is not null and u.metadata->>'physicalIdentityVersion'='1'
      and nullif(u.metadata->>'condition','') is null and not u.metadata?'reservation'
      and coalesce(u.metadata->>'inventoryStage','')<>'wip' and coalesce(u.metadata->>'ownership','')<>'customer'
      and coalesce(u.metadata->>'pieceColour','')=a.metadata->>'pieceColour'
      and coalesce(u.metadata->>'pieceSize','')=a.metadata->>'pieceSize'
      and (p_query='' or strpos(lower(u.barcode),lower(p_query))>0 or strpos(lower(o.code),lower(p_query))>0)
  ), page as (
    select * from eligible order by barcode,id offset p_offset limit 40
  )
  select jsonb_build_object('total',(select count(*) from eligible),
    'pieces',coalesce((select jsonb_agg(to_jsonb(page) order by barcode,id) from page),'[]'::jsonb)) into result;
  return result;
end $function$;
revoke all on function public.purchase_return_piece_page(uuid,uuid,uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.purchase_return_piece_page(uuid,uuid,uuid,uuid,text,integer) to service_role;
notify pgrst,'reload schema';
commit;
