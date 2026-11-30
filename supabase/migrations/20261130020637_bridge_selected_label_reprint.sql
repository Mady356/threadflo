begin;

alter table public.print_jobs
  add column reprint_of uuid references public.print_jobs(id),
  add column reprint_review_token timestamptz,
  add column reprint_selection bytea;
create unique index print_jobs_original_review_idx on public.print_jobs(reprint_of, reprint_review_token)
  where reprint_of is not null;

-- A source revision authorizes one exact subset. Copy the snapshot under the
-- same lock as the operator decision, so a lost acknowledgement is replayable.
create function public.bridge_reprint_selected_labels(
  p_business uuid, p_device uuid, p_actor uuid, p_job uuid, p_token timestamptz, p_selection text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  source public.print_jobs%rowtype;
  existing public.print_jobs%rowtype;
  selected bytea;
  rows_to_print jsonb;
  total integer;
  original_total integer;
  child uuid;
begin
  if p_selection is null or length(p_selection) not between 2 and 5000
    or length(p_selection) % 2 <> 0 or p_selection !~ '^[0-9a-f]+$' then
    raise exception 'Invalid label selection' using errcode='22023';
  end if;
  selected := decode(p_selection, 'hex');
  select j.* into source from public.print_jobs j
    join public.printers p on p.id=j.printer_id and p.business_id=j.business_id
    join public.bridge_devices d on d.id=p.device_id and d.business_id=j.business_id
    join public.user_profiles u on u.user_id=d.paired_by and u.business_id=d.business_id
    where j.id=p_job and j.business_id=p_business and j.kind='labels'
      and p.archived_at is null and d.id=p_device and d.revoked_at is null
      and d.paired_by=p_actor and u.role in ('owner','admin')
      and (d.location_id is null or ((p.location_id is null or p.location_id=d.location_id) and j.location_id=d.location_id))
    for update of j for share of d,p,u;
  if not found then raise exception 'Original label job unavailable' using errcode='42501'; end if;

  select * into existing from public.print_jobs where business_id=p_business and reprint_of=p_job and reprint_review_token=p_token;
  if found then
    if existing.reprint_selection is distinct from selected then raise exception 'This review already authorized different labels' using errcode='40001'; end if;
    return existing.id;
  end if;
  if source.updated_at is distinct from p_token or
     not (source.status='completed' or (source.status='failed' and source.operator_outcome is null)) then
    raise exception 'The original job changed. Reopen the current job.' using errcode='40001';
  end if;
  if length(selected) <> (source.quantity+7)/8 or exists (
    select 1 from generate_series(source.quantity,length(selected)*8-1) i where get_bit(selected,i)=1
  ) then raise exception 'Selection exceeds original job' using errcode='22023'; end if;

  with originals as (
    select row, ord, (row->>'copies')::integer as copies
    from jsonb_array_elements(source.payload) with ordinality as e(row,ord)
  ), indexed as (
    select *, (sum(copies) over(order by ord) - copies)::integer as start_at from originals
  ), picked as (
    select row, ord, copies, (select count(*) from generate_series(start_at,start_at+copies-1) i
      where i < source.quantity and get_bit(selected,i)=1) as selected_copies from indexed
  )
  select coalesce(sum(copies),0), coalesce(sum(selected_copies),0),
    jsonb_agg(jsonb_set(row,'{copies}',to_jsonb(selected_copies)) order by ord)
      filter(where selected_copies>0 and nullif(row->'fields'->>'barcode','') is not null)
    into original_total, total, rows_to_print from picked;
  if original_total <> source.quantity or total = 0 or total <> coalesce((
    select sum((r->>'copies')::integer) from jsonb_array_elements(rows_to_print) r),0)
    then raise exception 'Select original barcode labels' using errcode='22023'; end if;

  insert into public.print_jobs (business_id, location_id, kind, title, requested_by, requested_from,
    printer_id, template_id, template_snapshot, entity_type, entity_id, payload, quantity,
    reprint_of, reprint_review_token, reprint_selection)
    values (p_business,source.location_id,'labels',source.title,p_actor,'bridge_web',
      source.printer_id,source.template_id,source.template_snapshot,source.entity_type,source.entity_id,rows_to_print,total,
      source.id,p_token,selected) returning id into child;
  update public.print_jobs set operator_reviewed_at=case when source.status='failed' then clock_timestamp() else source.operator_reviewed_at end,
    operator_reviewed_by=case when source.status='failed' then p_actor else source.operator_reviewed_by end,
    operator_outcome=case when source.status='failed' then 'closed' else source.operator_outcome end
    where id=source.id;
  insert into public.bridge_events (business_id,kind,title,audit,actor_user_id,device_id,ref_type,ref_id,detail)
    values (p_business,'print_reprint_authorised','Selected original labels authorised for reprint',true,p_actor,p_device,
      'print_job',source.id::text,jsonb_build_object('jobId',child,'quantity',total));
  return child;
end;
$$;
revoke all on function public.bridge_reprint_selected_labels(uuid,uuid,uuid,uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.bridge_reprint_selected_labels(uuid,uuid,uuid,uuid,timestamptz,text) to service_role;
commit;
