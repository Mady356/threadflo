begin;

create table public.merchant_csv_imports (
  business_id uuid not null references public.businesses(id),
  actor_id uuid not null,
  id uuid not null,
  group_id uuid not null references public.business_groups(id),
  entity_id uuid not null references public.company_entities(id),
  kind text not null check (kind in ('items','supplier','customer')),
  filename text not null check (length(filename) between 1 and 240),
  fingerprint text not null,
  headers jsonb not null,
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (business_id,actor_id,id)
);

create table public.merchant_csv_import_rows (
  business_id uuid not null,
  actor_id uuid not null,
  import_id uuid not null,
  row_number integer not null check (row_number > 1),
  operation_id uuid not null default gen_random_uuid() unique,
  original_cells jsonb not null,
  display_name text not null,
  document jsonb,
  finalized boolean not null,
  state text not null check (state in ('pending','created','exists','correction')),
  reason text,
  master_id uuid,
  primary key (business_id,actor_id,import_id,row_number),
  foreign key (business_id,actor_id,import_id) references public.merchant_csv_imports(business_id,actor_id,id) on delete cascade,
  check ((state in ('created','exists')) = (master_id is not null))
);

alter table public.merchant_csv_imports enable row level security;
alter table public.merchant_csv_import_rows enable row level security;
revoke all on public.merchant_csv_imports,public.merchant_csv_import_rows from public,anon,authenticated;
grant select,insert,update on public.merchant_csv_imports,public.merchant_csv_import_rows to service_role;

-- Import / export retains the existing Settings access boundary.
create function public.merchant_csv_scope(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_kind text)
returns void language plpgsql stable security invoker set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from user_profiles where user_id=p_actor and business_id=p_business and role in ('owner','admin'))
    or not exists(select 1 from business_groups where id=p_group and (id=p_business or auth_business_id=p_business))
    or not exists(select 1 from company_entities where id=p_entity and business_group_id=p_group)
    or exists(select 1 from entity_access where user_id=p_actor and company_entity_id=p_entity and (
      permissions->>'view'='false' or permissions->>'manage_permissions'='false'
      or (p_kind in ('items','export') and permissions->>'view_product_passport'='false')
      or (p_kind='items' and permissions->>'item_master_create'='false')
      or (p_kind in ('supplier','customer') and permissions->>'manage_people'='false')
      or (p_kind='customer' and permissions->>'sales_entry'='false')
    )) then raise exception 'merchant_csv_scope_denied' using errcode='42501'; end if;
end $$;

-- Some upgraded installations retain a linked legacy Item Master table.
create function public.merchant_csv_legacy_master(p_group uuid,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if p_id is not null and to_regclass('public.item_masters') is not null then
    execute 'select to_jsonb(m) from public.item_masters m where business_group_id=$1 and id=$2' into result using p_group,p_id;
  end if;
  return result;
end $$;

create function public.merchant_csv_check(p_business uuid,p_group uuid,p_entity uuid,p_kind text,doc jsonb)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare
  candidates uuid[];
  parent uuid;
  linked_supplier uuid;
  article text:=item_identity_key(doc->>'article');
  item products%rowtype;
  legacy jsonb;
  supplier external_parties%rowtype;
  customer customers%rowtype;
  item_code text:=lower(doc->>'code');
  parent_code text:=lower(doc->>'parentCode');
  phone_key text:=more_contact_phone_key(doc->>'phone');
  gst_key text:=doc->>'gstin';
  exact_match boolean;
begin
  if p_kind='items' then
    if article<>'' then
      candidates:=array(select a.id from external_parties a where a.business_group_id=p_group and a.party_type in ('supplier','manufacturer')
        and (coalesce(doc->>'supplierName','')='' or lower(btrim(a.name))=lower(doc->>'supplierName'))
        and (coalesce(doc->>'supplierGstin','')='' or upper(btrim(a.gstin))=doc->>'supplierGstin') limit 2);
      if cardinality(candidates)<>1 then
        return jsonb_build_object('state','correction','reason','The supplier reference must identify one saved supplier.');
      end if;
      linked_supplier:=candidates[1];
    end if;
    if parent_code<>'' then
      candidates:=array(select p.id from products p where p.business_group_id=p_group and p.current_entity_id=p_entity
        and p.status<>'archived' and p.parent_product_id is null and (
          parent_code in (lower(p.metadata->>'business_product_code'),lower(p.internal_code),lower(p.barcode))
          or exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and a.product_id=p.id and lower(a.code)=parent_code)
        ) limit 2);
      if cardinality(candidates)<>1 then
        return jsonb_build_object('state','correction','reason','Parent code must identify one active design in this branch.');
      end if;
      parent:=candidates[1];
    end if;
    candidates:=array(select p.id from products p where p.business_group_id=p_group and (
      (item_code<>'' and (
        item_code in (lower(p.metadata->>'business_product_code'),lower(p.internal_code),lower(p.barcode),
          lower(to_jsonb(p)->>'business_product_code'),lower(p.metadata->>'barcode_value'))
        or exists(select 1 from item_colour_code_aliases a where a.business_id=p_business and a.product_id=p.id and lower(a.code)=item_code)
      ))
      or (linked_supplier is not null and (
        (p.supplier_id=linked_supplier and item_identity_key(p.metadata->>'supplier_item_code')=article)
        or exists(select 1 from purchase_item_code_map a where a.business_id=p_business and a.product_id=p.id
          and a.supplier_id=linked_supplier and item_identity_key(a.supplier_item_code)=article)
      ))
      or (p.current_entity_id=p_entity and p.status<>'archived' and p.parent_product_id is not distinct from parent
        and lower(coalesce(p.metadata->>'colour',''))=lower(doc->>'colour') and lower(coalesce(p.metadata->>'size',''))=lower(doc->>'size')
        and (parent is not null or (item_code='' and lower(btrim(p.title))=lower(doc->>'title'))))
    ) limit 2);
    if cardinality(candidates)=1 then
      select * into item from products where id=candidates[1];
      legacy:=merchant_csv_legacy_master(p_group,item.item_master_id);
      exact_match:=item.current_entity_id=p_entity and item.status<>'archived'
        and item.parent_product_id is not distinct from parent
        and item.supplier_id is not distinct from linked_supplier
        and item_identity_key(item.metadata->>'supplier_item_code')=article
        and (item_code='' or lower(coalesce(nullif(item.metadata->>'business_product_code',''),nullif(to_jsonb(item)->>'business_product_code',''),item.internal_code,item.barcode,''))=item_code)
        and item.title=doc->>'title' and coalesce(item.category,'Uncategorised')=doc->>'category'
        and coalesce(nullif(legacy->>'default_unit',''),nullif(item.metadata->>'unit',''),'pcs')=doc->>'unit'
        and coalesce(legacy->>'fabric',item.fabric,item.metadata->>'fabric','')=doc->>'fabric'
        and coalesce(legacy->>'colour',item.metadata->>'colour',to_jsonb(item)->>'color_note',item.color,'')=doc->>'colour'
        and coalesce(legacy->>'size',item.metadata->>'size','')=doc->>'size'
        and coalesce(legacy->>'hsn_sac',item.metadata->>'hsn_sac','')=doc->>'hsn'
        and (case when legacy is not null then (legacy->>'gst_inclusive_retail_rate')::numeric
          when item.metadata->>'gst_inclusive_retail_rate' ~ '^[0-9]+(\.[0-9]+)?$' then (item.metadata->>'gst_inclusive_retail_rate')::numeric
          else item.price end) is not distinct from (doc->>'price')::numeric;
    end if;
  elsif p_kind='supplier' then
    candidates:=array(select (value->>'id')::uuid from jsonb_array_elements(
      more_contact_candidates(p_group,doc->>'name',doc->>'phone',gst_key)) limit 2);
    if cardinality(candidates)=1 then
      select * into supplier from external_parties where id=candidates[1];
      exact_match:=supplier.party_type in ('supplier','manufacturer') and supplier.name=doc->>'name'
        and more_contact_phone_key(supplier.phone)=phone_key and upper(coalesce(supplier.gstin,''))=gst_key
        and coalesce(supplier.location,'')=doc->>'location'
        and coalesce(supplier.metadata->>'contactNote',supplier.notes,'')=doc->>'notes'
        and coalesce(nullif(supplier.metadata->>'stateCode',''),left(supplier.gstin,2),'')=doc#>>'{metadata,stateCode}';
    end if;
  else
    candidates:=array(select c.id from customers c where c.business_group_id=p_group and (
      (phone_key<>'' and right(more_contact_phone_key(c.phone),10)=phone_key)
      or (gst_key<>'' and upper(c.metadata->>'gstin')=gst_key)
      or (lower(btrim(c.name))=lower(doc->>'name') and (phone_key='' or more_contact_phone_key(c.phone)=''))
    ) limit 2);
    if cardinality(candidates)=1 then
      select * into customer from customers where id=candidates[1];
      exact_match:=customer.name=doc->>'name' and right(more_contact_phone_key(customer.phone),10)=phone_key
        and upper(coalesce(customer.metadata->>'gstin',''))=gst_key
        and coalesce(customer.metadata->>'address',customer.location,'')=doc->>'address'
        and coalesce(customer.metadata->>'contactNote','')=doc->>'contactNote'
        and coalesce(customer.metadata->>'customerType','Retail')=doc->>'type'
        and coalesce(nullif(customer.metadata->>'stateCode',''),left(nullif(customer.metadata->>'gstin',''),2),'')=doc->>'state';
    end if;
  end if;
  if cardinality(candidates)=0 then return jsonb_build_object('state','pending','parent',parent,'supplier',linked_supplier); end if;
  if exact_match then
    return jsonb_build_object('state','exists','id',candidates[1],'reason','The saved record already matches.');
  end if;
  return jsonb_build_object('state','correction','reason','An existing record shares this identity. Review it in Masters.');
end $$;

create function public.merchant_csv_read(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_kind text,p_id uuid,p_corrections boolean)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare job merchant_csv_imports%rowtype;
begin
  perform merchant_csv_scope(p_business,p_group,p_entity,p_actor,p_kind);
  select * into job from merchant_csv_imports where business_id=p_business and actor_id=p_actor and id=p_id
    and group_id=p_group and entity_id=p_entity and kind=p_kind;
  if not found then return null; end if;
  return jsonb_build_object('id',job.id,'kind',job.kind,'file',job.filename,'confirmed',job.confirmed,
    'headers',case when p_corrections then job.headers end,'rows',coalesce((select jsonb_agg(
      jsonb_build_object('number',r.row_number,'name',r.display_name,'state',case when job.confirmed and not r.finalized then 'pending' else r.state end,
        'reason',case when not job.confirmed or r.finalized then r.reason end,'id',case when not job.confirmed or r.finalized then r.master_id end)
      || case when p_corrections then jsonb_build_object('values',r.original_cells) else '{}'::jsonb end order by r.row_number)
    from merchant_csv_import_rows r where r.business_id=p_business and r.actor_id=p_actor and r.import_id=p_id
      and (not p_corrections or (r.state='correction' and r.finalized and job.confirmed))),'[]'::jsonb));
end $$;

create function public.merchant_csv_review(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_kind text,p_id uuid,
  p_file text,p_fingerprint text,p_headers jsonb,p_rows jsonb)
returns jsonb language plpgsql volatile security invoker set search_path=public,pg_temp as $$
declare job merchant_csv_imports%rowtype; line jsonb; checked jsonb; issue text;
begin
  perform merchant_csv_scope(p_business,p_group,p_entity,p_actor,p_kind);
  if p_kind not in ('items','supplier','customer') or jsonb_array_length(p_rows) not between 1 and 500
    or jsonb_array_length(p_headers) not between 1 and 16 then raise exception 'merchant_csv_invalid'; end if;
  insert into merchant_csv_imports(business_id,actor_id,id,group_id,entity_id,kind,filename,fingerprint,headers)
    values(p_business,p_actor,p_id,p_group,p_entity,p_kind,p_file,p_fingerprint,p_headers) on conflict do nothing;
  if not found then
    select * into job from merchant_csv_imports where business_id=p_business and actor_id=p_actor and id=p_id;
    if job.fingerprint<>p_fingerprint or job.group_id<>p_group or job.entity_id<>p_entity or job.kind<>p_kind then
      raise exception 'merchant_csv_changed';
    end if;
  else
    for line in select value from jsonb_array_elements(p_rows) loop
      issue:=line->>'issue';
      checked:=case when issue<>'' then jsonb_build_object('state','correction','reason',issue)
        else merchant_csv_check(p_business,p_group,p_entity,p_kind,line->'document') end;
      insert into merchant_csv_import_rows(business_id,actor_id,import_id,row_number,original_cells,display_name,document,finalized,state,reason,master_id)
        values(p_business,p_actor,p_id,(line->>'number')::integer,line->'values',line->>'name',line->'document',issue<>'',
          checked->>'state',checked->>'reason',(checked->>'id')::uuid);
    end loop;
  end if;
  return merchant_csv_read(p_business,p_group,p_entity,p_actor,p_kind,p_id,false);
end $$;

create function public.merchant_csv_confirm(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_kind text,p_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path=public,pg_temp as $$
declare job merchant_csv_imports%rowtype; line merchant_csv_import_rows%rowtype; doc jsonb; checked jsonb;
  saved jsonb; row_state text; row_reason text; master uuid; lock_key text;
begin
  perform merchant_csv_scope(p_business,p_group,p_entity,p_actor,p_kind);
  select * into job from merchant_csv_imports where business_id=p_business and actor_id=p_actor and id=p_id
    and group_id=p_group and entity_id=p_entity and kind=p_kind for update;
  if not found then return null; end if;
  -- Serialize competing imports and share the corresponding manual Masters locks.
  perform pg_advisory_xact_lock(hashtextextended(p_group::text||':merchant-csv:'||p_kind,0));
  if p_kind='items' then
    -- A supplier article linked during an import shares the Purchase writer's lock.
    perform pg_advisory_xact_lock(hashtextextended(p_business::text||':purchase-share-post',0));
    perform pg_advisory_xact_lock(hashtextextended(p_business::text||':catalogue-code',0));
  elsif p_kind='supplier' then perform pg_advisory_xact_lock(hashtextextended(p_group::text||':contacts',0)); end if;

  for line in select * from merchant_csv_import_rows r where r.business_id=p_business and r.actor_id=p_actor and r.import_id=p_id
    and not r.finalized order by r.row_number limit 20 loop
    doc:=line.document;
    if p_kind='supplier' then
      for lock_key in select key from unnest(array[
        'purchase_supplier_name:'||p_group::text||':'||lower(doc->>'name'),
        case when doc->>'gstin'<>'' then 'purchase_supplier_gstin:'||p_group::text||':'||(doc->>'gstin') end
      ]) as keys(key) where key is not null order by key loop
        perform pg_advisory_xact_lock(hashtextextended(lock_key,0));
      end loop;
    elsif p_kind='customer' and doc->>'phone'<>'' then
      perform pg_advisory_xact_lock(hashtextextended(p_group::text||':'||(doc->>'phone'),0));
    end if;
    checked:=merchant_csv_check(p_business,p_group,p_entity,p_kind,doc);
    row_state:=checked->>'state'; row_reason:=checked->>'reason'; master:=(checked->>'id')::uuid;
    if row_state='pending' and line.state<>'pending' then
      row_state:='correction'; row_reason:='The record changed after review. Upload this row again to review it.';
    end if;
    if row_state='pending' then
      begin
        if p_kind='items' then
          saved:=item_master_command(p_business,p_group,p_actor,p_entity,line.operation_id,
            (doc-array['parentCode','hsn','fabric','price','article','supplierName','supplierGstin'])||jsonb_build_object('action','create','parent',checked->'parent'));
          master:=(saved->>'id')::uuid;
          update products set supplier_id=(checked->>'supplier')::uuid, fabric=nullif(doc->>'fabric',''),
            metadata=metadata||jsonb_strip_nulls(jsonb_build_object(
            'supplier_item_code',nullif(doc->>'article',''),
            'fabric',nullif(doc->>'fabric',''),'hsn_sac',nullif(doc->>'hsn',''),
            'gst_inclusive_retail_rate',nullif(doc->'price','null'::jsonb)))
            where id=master and business_group_id=p_group and current_entity_id=p_entity;
          if not found then raise exception 'merchant_csv_missing_product'; end if;
        elsif p_kind='supplier' then
          saved:=save_more_contact(p_business,p_group,p_entity,p_actor,line.operation_id,line.operation_id,'','supplier',
            doc-'supplierCode',nullif(doc->>'supplierCode',''),'[]'::jsonb);
          master:=(saved->>'id')::uuid;
        else
          saved:=customer_master_create(p_business,p_group,p_entity,p_actor,line.operation_id,doc);
          master:=(saved#>>'{customer,id}')::uuid;
        end if;
        if master is null then raise exception 'merchant_csv_missing_master'; end if;
        row_state:='created';
      exception when sqlstate 'P0001' then
        -- Unexpected errors roll back the batch and leave it resumable.
        if sqlerrm not in ('catalogue_code_in_use','catalogue_variant_in_use','catalogue_invalid','catalogue_not_found','contact_duplicates','invalid_customer_details') then raise; end if;
        row_state:='correction'; master:=null;
        row_reason:='The master could not be created. Review its code, identity and details.';
      end;
    end if;
    update merchant_csv_import_rows r set finalized=true,state=row_state,reason=row_reason,master_id=master
      where r.business_id=p_business and r.actor_id=p_actor and r.import_id=p_id and r.row_number=line.row_number;
  end loop;
  update merchant_csv_imports set confirmed=true where business_id=p_business and actor_id=p_actor and id=p_id and not confirmed;
  return merchant_csv_read(p_business,p_group,p_entity,p_actor,p_kind,p_id,false);
end $$;

-- Catalogue-only pages are sorted by immutable product ID. A page is one JSON
-- value, so a PostgREST row cap cannot silently shorten it.
create function public.merchant_csv_product_page(p_business uuid,p_group uuid,p_entity uuid,p_actor uuid,p_after uuid)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare result jsonb;
begin
  perform merchant_csv_scope(p_business,p_group,p_entity,p_actor,'export');
  with page as (
    select p.* from products p where p.business_group_id=p_group and p.status<>'archived'
      and (p_after is null or p.id>p_after)
      and not exists(select 1 from entity_access a where a.user_id=p_actor and a.company_entity_id=p.current_entity_id
        and (a.permissions->>'view'='false' or a.permissions->>'manage_permissions'='false' or a.permissions->>'view_product_passport'='false'))
    order by p.id limit 250
  ), visible as (
    select p.id, jsonb_build_array(
      p.id,coalesce(p.parent_product_id::text,nullif(p.metadata->>'catalogue_family_id',''),p.id::text),
      case when p.parent_product_id is not null then 'Variant' else 'Design / standalone item' end,
      p.current_entity_id,e.name,p.title,p.category,p.status,p.product_type,
      code.value,(select coalesce(jsonb_agg(a.code order by a.code),'[]') from item_colour_code_aliases a where a.business_id=p_business and a.product_id=p.id),
      coalesce(nullif(to_jsonb(p)->>'supplier_item_code',''),p.metadata->>'supplier_item_code',m.fields->>'supplier_item_code'),
      p.barcode,coalesce(nullif(m.fields->>'fabric',''),nullif(p.fabric,''),p.metadata->>'fabric'),
      coalesce(nullif(m.fields->>'colour',''),nullif(p.metadata->>'colour',''),nullif(to_jsonb(p)->>'color_note',''),p.color),
      coalesce(nullif(m.fields->>'size',''),nullif(p.metadata->>'size',''),to_jsonb(p)->>'size'),
      coalesce(nullif(m.fields->>'occasion',''),nullif(p.occasion,''),p.metadata->>'occasion'),
      coalesce(nullif(m.fields->>'hsn_sac',''),p.metadata->>'hsn_sac'),
      coalesce(nullif(m.fields->>'default_unit',''),nullif(p.metadata->>'unit',''),'pcs'),
      case when m.fields is not null then (m.fields->>'gst_inclusive_retail_rate')::numeric
        when p.metadata->>'gst_inclusive_retail_rate' ~ '^[0-9]+(\.[0-9]+)?$' then (p.metadata->>'gst_inclusive_retail_rate')::numeric
        else p.price end,
      coalesce((m.fields->>'wholesale_rate')::numeric,p.wholesale_rate),
      coalesce((m.fields->>'cost_rate')::numeric,(m.fields->>'default_rate')::numeric),p.item_master_id
    ) as fields
    from page p cross join lateral (select merchant_csv_legacy_master(p_group,p.item_master_id) as fields) m
    left join company_entities e on e.id=p.current_entity_id and e.business_group_id=p_group
    left join lateral (select candidate as value from unnest(array[
      to_jsonb(p)->>'business_product_code',p.metadata->>'business_product_code',m.fields->>'business_item_code',p.internal_code,p.sku,p.metadata->>'barcode_value',p.barcode
    ]) with ordinality as codes(candidate,priority) where nullif(btrim(candidate),'') is not null
      and candidate !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' order by priority limit 1) code on true
  )
  select jsonb_build_object('rows',coalesce(jsonb_agg(fields order by id),'[]'),
    'next',case when count(*)=250 then max(id::text) end) into result from visible;
  return result;
end $$;

revoke all on function public.merchant_csv_scope(uuid,uuid,uuid,uuid,text),public.merchant_csv_legacy_master(uuid,uuid),
  public.merchant_csv_check(uuid,uuid,uuid,text,jsonb),public.merchant_csv_read(uuid,uuid,uuid,uuid,text,uuid,boolean),
  public.merchant_csv_review(uuid,uuid,uuid,uuid,text,uuid,text,text,jsonb,jsonb),public.merchant_csv_confirm(uuid,uuid,uuid,uuid,text,uuid),
  public.merchant_csv_product_page(uuid,uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.merchant_csv_scope(uuid,uuid,uuid,uuid,text),public.merchant_csv_legacy_master(uuid,uuid),
  public.merchant_csv_check(uuid,uuid,uuid,text,jsonb),public.merchant_csv_read(uuid,uuid,uuid,uuid,text,uuid,boolean),
  public.merchant_csv_review(uuid,uuid,uuid,uuid,text,uuid,text,text,jsonb,jsonb),public.merchant_csv_confirm(uuid,uuid,uuid,uuid,text,uuid),
  public.merchant_csv_product_page(uuid,uuid,uuid,uuid,uuid) to service_role;

notify pgrst,'reload schema';
commit;
