begin;
alter table public.vision_documents add column if not exists persistence_status text not null default 'ready' check(persistence_status in ('reserved','ready','failed'));
alter table public.document_extractions drop constraint if exists document_extractions_status_check;
alter table public.document_extractions add constraint document_extractions_status_check check(status in ('waiting_for_source','queued','processing','ready','needs_review','failed'));
create table public.invoice_ingestions (
 id uuid primary key, business_id uuid not null references businesses(id), user_id uuid not null references auth.users(id),
 target jsonb not null, descriptors jsonb not null, asset_ids uuid[] not null,
 upload_status text not null default 'reserved' check(upload_status in ('reserved','uploading','ready','failed')),
 created_at timestamptz not null default now(), source_ready_at timestamptz, queued_at timestamptz,
 next_check_at timestamptz not null default now(), error text,
 check(cardinality(asset_ids) between 1 and 8)
);
create index invoice_ingestions_recovery on public.invoice_ingestions(next_check_at) where queued_at is null;
alter table public.invoice_ingestions enable row level security;
revoke all on public.invoice_ingestions from public,anon,authenticated;
grant all on public.invoice_ingestions to service_role;

-- A single transaction owns identity, expected page order, sources and extraction.
create or replace function public.reserve_invoice_ingestion(p_id uuid,p_business uuid,p_user uuid,p_target jsonb,p_files jsonb,p_model text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare existing invoice_ingestions; f jsonb; ids uuid[]:='{}'; aid uuid; files jsonb:='[]'; path text;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,50));
 select * into existing from invoice_ingestions where id=p_id;
 if found then
  if existing.business_id<>p_business or existing.user_id<>p_user then raise exception 'Ingestion unavailable';end if;
  if existing.target<>p_target or existing.descriptors<>p_files then raise exception 'Ingestion source changed';end if;
  return to_jsonb(existing)||jsonb_build_object('replayed',true);
 end if;
 if jsonb_array_length(p_files) not between 1 and 8 then raise exception 'Invalid source count';end if;
 for f in select value from jsonb_array_elements(p_files) loop
  aid:=gen_random_uuid();ids:=array_append(ids,aid);
  path:='business/'||p_business||'/capture/'||aid||'/original';
  if not reserve_capture_asset(jsonb_build_object('id',aid,'business_id',p_business,'user_id',p_user,'entity_id',p_target->>'entity','mode','invoice','target_id',p_target->>'targetId','target_type','draft','line_id',null,'page_id',aid,'version',1,'capture_method','upload','original_path',path,'expected_size',f->'size','expected_mime',f->>'mime')) then raise exception 'Capture quota exceeded';end if;
  files:=files||jsonb_build_array(jsonb_build_object('path',path,'name',f->>'name','mime',f->>'mime','size',f->'size','hash',''));
 end loop;
 insert into vision_documents(id,business_id,kind,document_hash,files,page_count,uploaded_by,persistence_status)
 values(p_id,p_business,'purchase_invoice','ingestion:'||p_id,files,case when p_files->0->>'mime'='application/pdf' then null else jsonb_array_length(p_files) end,p_user,'reserved');
 insert into document_extractions(id,business_id,document_id,model,schema_version,prompt_version,status)
 values(p_id,p_business,p_id,p_model,'1.0.0','ingestion-v1','waiting_for_source');
 insert into invoice_ingestions(id,business_id,user_id,target,descriptors,asset_ids) values(p_id,p_business,p_user,p_target,p_files,ids) returning * into existing;
 return to_jsonb(existing);
end $$;
revoke all on function public.reserve_invoice_ingestion(uuid,uuid,uuid,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.reserve_invoice_ingestion(uuid,uuid,uuid,jsonb,jsonb,text) to service_role;

-- Mirror only fenced durable worker writes, not browser polling or request lifetime.
create function public.mirror_ingestion_extraction() returns trigger language plpgsql set search_path=public as $$
begin
 if new.capture_run_id is not null and new.job_input->>'kind'='invoice' and exists(select 1 from invoice_ingestions where id=new.capture_run_id and business_id=new.business_id and upload_status='ready') then
  update document_extractions set status=case new.status when 'needs_review' then 'needs_review' when 'processing' then 'processing' when 'failed' then 'failed' else 'queued' end,
   normalized_extraction_json=case when new.status='needs_review' then new.output->'invoice' else normalized_extraction_json end,
   raw_extraction_json=case when new.status='needs_review' then new.output->'invoice' else raw_extraction_json end,
   error=new.error,attempts=new.attempts,started_at=new.started_at,completed_at=new.completed_at
  where id=new.capture_run_id and business_id=new.business_id;
 end if;
 return new;
end $$;
create trigger mirror_ingestion_extraction after insert or update on public.visual_pipeline_runs for each row execute function public.mirror_ingestion_extraction();
notify pgrst,'reload schema';
commit;
