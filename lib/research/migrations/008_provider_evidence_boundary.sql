-- Browser SQL can request a provider import. It can create evidence only under the
-- upload connection, which is never registered as a provider-backed connection.
create function research.guard_web_evidence() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  is_upload boolean;
  valid_run boolean;
  run uuid;
begin
  -- current_user is the invoker; audited owner purge and worker ledger writes
  -- use their own roles. SET ROLE cannot be used to gain those memberships.
  if not pg_has_role(current_user, 'research_app', 'MEMBER')
     or pg_has_role(current_user, 'research_worker', 'MEMBER') then return new; end if;

  case tg_table_name
  when 'connections' then
    if tg_op = 'INSERT' and (new.provider <> 'file.upload' or new.auth_method <> 'file_upload'
       or new.external_account_id <> 'uploads' or new.created_by <> research.actor()) then
      raise exception 'row-level security: only the current research upload connection can be created' using errcode = '42501';
    end if;
    return new;
  when 'datasets', 'import_runs', 'source_records', 'documents' then
    select c.provider = 'file.upload' and c.auth_method = 'file_upload' into is_upload
      from research.connections c where c.id = new.connection_id and c.tenant_id = new.tenant_id;
    -- RLS handles other-tenant rows without revealing whether the connection exists.
    if is_upload is null then
      raise exception 'row-level security: evidence connection is outside the authorized tenant' using errcode = '42501';
    end if;
    if tg_table_name in ('import_runs','source_records') then
      if not exists (select from research.datasets d where d.id = new.dataset_id and d.tenant_id = new.tenant_id
        and d.connection_id = new.connection_id) then
        raise exception 'row-level security: evidence dataset does not match the connection' using errcode = '42501';
      end if;
    end if;
    if tg_table_name = 'datasets' then
      if tg_op = 'INSERT' and new.last_run_id is null and new.last_complete_run_id is null
         and new.last_complete_at is null and new.sync_token is null then return new; end if;
      if tg_op = 'UPDATE' and not is_upload and
        (to_jsonb(new) - 'descriptor') = (to_jsonb(old) - 'descriptor') then return new; end if;
      if tg_op = 'UPDATE' and is_upload and new.sync_token is null
         and (to_jsonb(new) - array['last_run_id','last_complete_run_id','last_complete_at','descriptor'])
           = (to_jsonb(old) - array['last_run_id','last_complete_run_id','last_complete_at','descriptor'])
         and new.last_run_id = new.last_complete_run_id and exists (select from research.import_runs r
           where r.id = new.last_complete_run_id and r.dataset_id = new.id and r.tenant_id = new.tenant_id
             and r.mode = 'file' and r.status = 'completed') then return new; end if;
    elsif tg_table_name = 'import_runs' then
      if tg_op = 'INSERT' and new.requested_by = research.actor() and new.lease_owner is null and new.lease_token is null
          and new.lease_expires_at is null and new.heartbeat_at is null
          and (not is_upload and new.mode <> 'file' and new.status = 'queued' and not new.cancel_requested
               and new.attempt = 0 and new.issues = '[]' and new.expected_count is null and new.pages = 0
               and new.retrieved_count = 0 and new.distinct_count = 0 and new.versions_created = 0
               and new.error is null and new.started_at is null and new.finished_at is null
               and not (new.params ?| array['checkpoint_sync_token','source_observation','lease_token'])
             or is_upload and new.mode = 'file' and new.status = 'completed' and exists (
               select from research.documents d where d.id::text = new.params->>'document_id'
                 and d.connection_id = new.connection_id and d.tenant_id = new.tenant_id and d.origin = 'upload'
                 and d.uploaded_by = research.actor())) then return new; end if;
      if tg_op = 'UPDATE' and not is_upload then
        if old.status in ('queued','running') and new.cancel_requested
          and new.status = (case when old.status = 'queued' then 'cancelled' else 'running' end)
          and (to_jsonb(new) - array['status','finished_at','cancel_requested'])
            = (to_jsonb(old) - array['status','finished_at','cancel_requested'])
          and (old.status = 'queued' or new.finished_at is not distinct from old.finished_at) then return new; end if;
        if old.status in ('interrupted','failed','authorization_required') and old.requested_by = research.actor()
          and new.status = 'queued' and new.attempt = 0 and not new.cancel_requested
          and new.error is null and new.finished_at is null
          and (to_jsonb(new) - array['status','next_attempt_at','attempt','error','cancel_requested','finished_at','issues'])
            = (to_jsonb(old) - array['status','next_attempt_at','attempt','error','cancel_requested','finished_at','issues'])
          and (new.issues - (jsonb_array_length(new.issues) - 1)) = old.issues
          and new.issues->-1->>'code' = 'manual_retry' then return new; end if;
      end if;
      if tg_op = 'UPDATE' and is_upload and old.mode = 'file'
         and (to_jsonb(new) - 'versions_created') = (to_jsonb(old) - 'versions_created') then return new; end if;
    elsif tg_table_name = 'source_records' and is_upload then
      if tg_op = 'UPDATE' and
         (to_jsonb(new) - array['current_version_id','state_version_id','source_state','last_seen_at','last_seen_run_id'])
          <> (to_jsonb(old) - array['current_version_id','state_version_id','source_state','last_seen_at','last_seen_run_id']) then
        raise exception 'uploaded evidence identity cannot be reassigned' using errcode = '42501';
      end if;
      if (new.current_version_id is null or exists (select from research.record_versions v
           where v.id=new.current_version_id and v.record_id=new.id and v.tenant_id=new.tenant_id))
         and (new.state_version_id is null or exists (select from research.record_versions v
           where v.id=new.state_version_id and v.record_id=new.id and v.tenant_id=new.tenant_id))
         and (new.last_seen_run_id is null or exists (select from research.import_runs r where r.id=new.last_seen_run_id
           and r.tenant_id=new.tenant_id and r.dataset_id=new.dataset_id and r.mode='file')) then return new; end if;
    elsif tg_table_name = 'documents' then
      if is_upload and new.origin = 'upload' and new.record_id is null and new.uploaded_by = research.actor()
        then return new; end if;
    end if;
  when 'record_versions', 'record_observations' then
    if tg_table_name = 'record_versions' then run := new.first_run_id; else run := new.run_id; end if;
    select exists (select from research.source_records s
      join research.connections c on c.id=s.connection_id and c.tenant_id=s.tenant_id
      join research.import_runs r on r.id=run and r.dataset_id=s.dataset_id and r.connection_id=c.id and r.tenant_id=s.tenant_id
      where s.id=new.record_id and s.tenant_id=new.tenant_id and c.provider='file.upload' and c.auth_method='file_upload'
        and r.mode='file' and r.requested_by=research.actor()) into valid_run;
    if valid_run then
      if tg_table_name = 'record_versions' then
        if new.previous_version_id is null or exists (select from research.record_versions v
          where v.id=new.previous_version_id and v.record_id=new.record_id and v.tenant_id=new.tenant_id)
          then return new; end if;
      elsif exists (select from research.record_versions v
        where v.id=new.version_id and v.record_id=new.record_id and v.tenant_id=new.tenant_id) then return new;
      end if;
    end if;
  else null;
  end case;
  raise exception 'row-level security: write requires the provider collector or a bound upload' using errcode = '42501';
end $$;

do $$ declare relation text; begin
  foreach relation in array array['connections','datasets','import_runs','source_records','record_versions','record_observations','documents'] loop
    execute format('create trigger guard_web_origin before insert or update on research.%I for each row execute function research.guard_web_evidence()', relation);
  end loop;
end $$;
revoke all on function research.guard_web_evidence() from public;
revoke insert on research.import_checkpoints from research_app;
grant insert on research.import_checkpoints to research_worker;

-- Discovered provider metadata belongs to the collector. Allow the application to
-- prepare the descriptor for a requested dataset, with data and checkpoint fields guarded above.
revoke update (discovered_datasets) on research.connections from research_app;
