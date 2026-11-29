-- Register rows expose only the names, quantities and locations shown on the page.
create or replace function public.more_production_register(
  p_business uuid, p_group uuid, p_entity uuid, p_tab text, p_query text, p_offset integer
) returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
  with records as (
    select o.id, 'order' as kind, o.document->>'reference' as reference,
      coalesce(nullif(o.document->>'name',''), nullif(o.document->>'workType',''), 'Production order') as title,
      o.document->>'status' as status, o.created_at as at, o.document->'items' as lines,
      null::text as job_reference, null::text as worker, null::text as origin, null::text as destination,
      '/more/production/source/order/' || o.id as href
    from production_orders o
    where p_tab='orders' and o.business_id=p_business and o.business_group_id=p_group and o.company_entity_id=p_entity
    union all
    select doc.id, doc.kind, doc.reference, coalesce(nullif(j.workspace->>'name',''), j.workspace->>'process', 'Work record'),
      coalesce(nullif(j.workspace->>'status',''), j.status::text), doc.at, doc.lines, j.workspace->>'reference', w.name, null, null, '/r/' || doc.id
    from production_jobs j
    join lateral (
      select i.id, 'issue' as kind, i.slip_number as reference, i.created_at as at, i.workspace_lines as lines
      from job_issue_slips i where i.job_id=j.id
      union all
      select r.id, 'receipt', 'JR/' || upper(replace(r.id::text,'-','')), r.created_at, r.workspace_lines
      from job_receive_records r where r.job_id=j.id
    ) doc on true
    left join external_parties w on w.business_group_id=p_group and w.id::text=coalesce(nullif(j.workspace->>'worker',''),to_jsonb(j)->>'assigned_party_id')
    where p_tab='issues' and j.business_group_id=p_group and j.company_entity_id=p_entity
    union all
    select t.id, 'transfer', t.document->>'reference', 'Godown transfer', t.document->>'status', t.created_at, t.document->'lines',
      null, null, src.name, dst.name, '/more/production/source/transfer/' || t.id
    from godown_transfers t
    left join inventory_locations src on src.company_entity_id=p_entity and src.id::text=t.document->>'from'
    left join inventory_locations dst on dst.company_entity_id=p_entity and dst.id::text=t.document->>'to'
    where p_tab='transfers' and t.business_id=p_business and t.business_group_id=p_group and t.company_entity_id=p_entity and t.status<>'draft'
  ), chosen as (
    select * from records
    where p_query='' or position(lower(p_query) in lower(concat_ws(' ',reference,title,status,job_reference,worker,origin,destination,lines::text)))>0
    order by at desc,id desc limit 41 offset p_offset
  ), page as (
    select * from chosen order by at desc,id desc limit 40
  ), display as (
    select p.id,p.kind,p.reference,p.title,p.status,p.at,p.href,p.worker,p.origin,p.destination,
      coalesce((
        select jsonb_agg(jsonb_build_object('name',coalesce(line->>'name',line->>'description'),'quantity',line->'quantity','unit',line->>'unit') order by ord)
        from jsonb_array_elements(case when jsonb_typeof(p.lines)='array' then p.lines else '[]'::jsonb end) with ordinality as e(line,ord)
        where jsonb_typeof(line->'quantity')='number' and (p.kind<>'receipt' or (line->>'kind') is distinct from 'consumed')
      ),'[]'::jsonb) as quantities
    from page p
  )
  select jsonb_build_object(
    'rows',coalesce((select jsonb_agg(to_jsonb(d) order by d.at desc,d.id desc) from display d),'[]'::jsonb),
    'next',case when (select count(*) from chosen)>40 then p_offset+40 else null end
  );
$$;
revoke all on function public.more_production_register(uuid,uuid,uuid,text,text,integer) from public,anon,authenticated;
grant execute on function public.more_production_register(uuid,uuid,uuid,text,text,integer) to service_role;
