-- Raw evidence remains in its original immutable rows. The app receives only
-- named projections. The collector keeps the privileges it needs to collect.
create table research.privacy_rules (
  provider text primary key,
  paths jsonb not null,
  identifiers jsonb not null
);
alter table research.privacy_rules enable row level security;
revoke all on research.privacy_rules from public, research_app, research_worker;

create function research.sensitive_name(v text) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select regexp_replace(lower(v), '[^a-z0-9]+', '_', 'g') ~
    '(^|_)(e?mail|phone|mobile|contact_no|whatsapp|address(_?line[0-9]?)?|street|pin_?code|zip|postal|pan|aadhaa?r|gstin|tax_?id|vat|ifsc|iban|account_?(no|number)|bank_?account|card(_?number)?|cvv|upi|vpa|password|secret|token|api_?key|authorization|cookie|ssn|dob|date_of_birth|first_name|last_name|full_name|customer_name|billing|shipping|ip_?address|latitude|longitude)($|_)'
$$;
create function research.sensitive_value(v text, path text, identifiers jsonb) returns boolean
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select not (v ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9:.]+)?(Z|[+-][0-9]{2}:?[0-9]{2})?$')
    and not (v ~ '^[0-9]{1,128}$' and exists (
      select from jsonb_array_elements(identifiers) i where i->>'path'=path and i->>'kind'='provider_id'
        and length(i->>'pattern') <= 120 and left(i->>'pattern',1)='^' and right(i->>'pattern',1)='$'
        and v ~ (i->>'pattern')))
    and (v ~ '[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+'
       or v ~ '^[+]?[0-9][0-9[:space:]-]{9,14}$'
       or v ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'
       or v ~ '^([0-9]{4}[[:space:]]?){2}[0-9]{4}$'
       or v ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'
       or v ~ '^([0-9][ -]?){13,19}$')
$$;
create function research.mask_evidence(v jsonb, paths jsonb, identifiers jsonb, path text, hidden boolean, depth int)
returns jsonb language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare k text; item jsonb; result jsonb; child text; sensitive_cell boolean;
begin
  if v is null or v = 'null'::jsonb then return v; end if;
  if depth > 55 then return '"‹masked nested value›"'::jsonb; end if;
  hidden := hidden or exists (select from jsonb_array_elements_text(paths) d where path = d);
  case jsonb_typeof(v)
  when 'object' then
    result := '{}'::jsonb;
    sensitive_cell := v ? 'raw' and research.sensitive_name(coalesce(v->>'header',''));
    for k, item in select * from jsonb_each(v) loop
      child := case when path='' then k else path||'.'||k end;
      result := result || jsonb_build_object(
        case when research.sensitive_value(k,'','[]') then 'masked_'||encode(sha256(convert_to(k,'UTF8')),'hex') else k end,
        research.mask_evidence(item,paths,identifiers,child,
          hidden or research.sensitive_name(k) or (sensitive_cell and k in ('raw','parsed','formula')),depth+1));
    end loop;
    return result;
  when 'array' then
    return (select coalesce(jsonb_agg(research.mask_evidence(x,paths,identifiers,path||'[]',hidden,depth+1) order by n),'[]'::jsonb)
      from jsonb_array_elements(v) with ordinality a(x,n));
  when 'boolean' then return v;
  else
    k := v #>> '{}';
    if hidden or research.sensitive_value(k,path,identifiers) then
      return to_jsonb('‹masked ' || case jsonb_typeof(v) when 'string' then 'text' else 'number' end || ' · ' || length(k) || ' chars›');
    end if;
    return v;
  end case;
end $$;

create function research.mask_for_provider(v jsonb, p text) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select research.mask_evidence(v,coalesce(r.paths,'[]'),coalesce(r.identifiers,'[]'),'',false,0)
  from (select 1) dummy left join research.privacy_rules r on r.provider=p
$$;

-- Emit identifier-only log entries as well as committed audit rows. A direct SQL
-- caller can roll back its transaction after observing data, so retain PostgreSQL
-- LOG messages on an administrator-controlled sink with parameters disabled.
create function research.log_restricted_read(t uuid, action text, target text) returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  raise log 'research restricted read actor=% tenant=% action=% target=%', research.actor(),t,action,target;
  insert into research.audit_events(actor,tenant_id,action,target) values (research.actor(),t,action,target);
end $$;

create function research.version_data(v uuid, section text, unmasked boolean default false) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare held record;
begin
  if section not in ('payload','provenance','changed_paths') then return null; end if;
  select r.tenant_id, r.id as record_id, c.provider, case section when 'payload' then x.payload when 'provenance' then x.provenance else to_jsonb(x.changed_paths) end as data
    into held from research.record_versions x join research.source_records r on r.id=x.record_id and r.tenant_id=x.tenant_id
    join research.connections c on c.id=r.connection_id and c.tenant_id=r.tenant_id where x.id=v;
  if not found or not research.can(held.tenant_id,'read') then return null; end if;
  if unmasked then
    if not research.can(held.tenant_id,'sensitive') then return null; end if;
    perform research.log_restricted_read(held.tenant_id,'sensitive_record_viewed',held.record_id::text);
    return held.data;
  end if;
  return research.mask_for_provider(held.data,held.provider);
end $$;
create function research.observation_data(o bigint, unmasked boolean default false) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare held record;
begin
  select r.tenant_id,c.provider,x.provenance into held from research.record_observations x
    join research.source_records r on r.id=x.record_id and r.tenant_id=x.tenant_id
    join research.connections c on c.id=r.connection_id and c.tenant_id=r.tenant_id where x.id=o;
  if not found or not research.can(held.tenant_id,'read') then return null; end if;
  if unmasked then
    if not research.can(held.tenant_id,'sensitive') then return null; end if;
    perform research.log_restricted_read(held.tenant_id,'sensitive_observation_viewed',o::text);
    return held.provenance;
  end if;
  return research.mask_for_provider(held.provenance,held.provider);
end $$;
create function research.original_document(d uuid, purpose text default 'export')
returns table(filename text, media_type text, content bytea, sha256 text)
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare held research.documents%rowtype;
begin
  select * into held from research.documents x where x.id=d;
  if not found or not research.can(held.tenant_id,'read') or not research.can(held.tenant_id,'sensitive') then return; end if;
  if purpose = 'export' and research.can(held.tenant_id,'export') then
    perform research.log_restricted_read(held.tenant_id,'document_downloaded',d::text);
  elsif purpose = 'interpret_upload' and research.can(held.tenant_id,'import') and held.origin='upload' then
    perform research.log_restricted_read(held.tenant_id,'document_interpreted',d::text);
  else return; end if;
  return query select held.filename,held.media_type,held.content,held.sha256;
end $$;
create function research.document_info(d uuid) returns jsonb
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select research.mask_for_provider(jsonb_build_object('provenance',x.provenance,'extraction_notes',x.extraction_notes),c.provider)
    from research.documents x join research.connections c on c.id=x.connection_id and c.tenant_id=x.tenant_id
    where x.id=d and research.can(x.tenant_id,'read')
$$;

create function research.comparison_config(c uuid, unmasked boolean default false) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare held research.comparisons%rowtype;
begin
  select * into held from research.comparisons where id=c;
  if not found or not research.can(held.tenant_id,'read') then return null; end if;
  if unmasked then
    if not research.can(held.tenant_id,'sensitive') then return null; end if;
    perform research.log_restricted_read(held.tenant_id,'sensitive_comparison_viewed',c::text);
    return held.config;
  end if;
  return held.config #- '{left,filter,equals}' #- '{right,filter,equals}';
end $$;
create function research.comparison_values(c uuid, n int, unmasked boolean default false) returns jsonb
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare held record; key_is_sensitive boolean; x jsonb; vals jsonb := '[]'; idx int; rule boolean;
begin
  select r.tenant_id,r.match_key,r.discrepancies,s.config,s.summary,
         s.left_marker->>'provider' as lp,s.right_marker->>'provider' as rp
    into held from research.comparison_results r join research.comparisons s on s.id=r.comparison_id and s.tenant_id=r.tenant_id
    where r.comparison_id=c and r.seq=n;
  if not found or not research.can(held.tenant_id,'read') then return null; end if;
  if unmasked then
    if not research.can(held.tenant_id,'sensitive') then return null; end if;
    perform research.log_restricted_read(held.tenant_id,'sensitive_comparison_row_viewed',c::text||'/'||n::text);
    return jsonb_build_object('match_key',held.match_key,'discrepancies',held.discrepancies);
  end if;
  key_is_sensitive := coalesce(held.summary #>> '{sensitivity,leftKey}','true')='true'
    or coalesce(held.summary #>> '{sensitivity,rightKey}','true')='true'
    or coalesce(held.summary #>> '{sensitivity,keyValuesLookPersonal}','true')='true';
  if jsonb_typeof(held.discrepancies)='array' then
    for x in select * from jsonb_array_elements(held.discrepancies) loop
      select ord::int-1 into idx from jsonb_array_elements(held.config->'fields') with ordinality f(value,ord)
        where value->>'left'=x->>'left' and value->>'right'=x->>'right' limit 1;
      rule := coalesce(held.summary->'sensitivity'->'fields'->>idx,'true')='true';
      vals := vals || jsonb_build_array(jsonb_build_object('left',x->'left','right',x->'right',
        'leftValue',research.mask_evidence(x->'leftValue','[]',coalesce((select identifiers from research.privacy_rules where provider=held.lp),'[]'),x->>'left',rule,0),
        'rightValue',research.mask_evidence(x->'rightValue','[]',coalesce((select identifiers from research.privacy_rules where provider=held.rp),'[]'),x->>'right',rule,0)));
    end loop;
  else vals := null; end if;
  return jsonb_build_object('match_key',research.mask_evidence(to_jsonb(held.match_key),'[]',
    coalesce((select identifiers from research.privacy_rules where provider=held.lp),'[]'),held.config #>> '{left,keyPath}',key_is_sensitive,0),
    'discrepancies',vals);
end $$;

-- Narrow metadata privileges keep raw data unreadable even for a research_app
-- caller who has a real identity. Reads of originals/reveals use the audited entry points.
revoke select on research.record_versions,research.record_observations,research.documents,research.comparisons,research.comparison_results from research_app;
grant select on research.record_versions,research.record_observations,research.documents to research_worker;
grant select (id,tenant_id,record_id,version_no,completeness,completeness_rank,payload_hash,payload_bytes,source_state,
  source_created_at,source_updated_at,source_version,api_version,previous_version_id,out_of_order,first_run_id,first_observed_at) on research.record_versions to research_app;
grant select (id,tenant_id,record_id,version_id,run_id,observed_at,api_version,source_version,source_created_at,source_updated_at,
  metadata_hash,metadata_state) on research.record_observations to research_app;
grant select (id,tenant_id,connection_id,record_id,filename,media_type,sha256,byte_size,origin,extraction_status,uploaded_by,created_at) on research.documents to research_app;
grant select (id,tenant_id,left_dataset_id,right_dataset_id,left_marker,right_marker,summary,duration_ms,created_by,created_at) on research.comparisons to research_app;
grant select (comparison_id,tenant_id,seq,category,left_record_ids,right_record_ids,left_version_ids,right_version_ids) on research.comparison_results to research_app;

revoke all on function research.sensitive_name(text),research.sensitive_value(text,text,jsonb),research.mask_evidence(jsonb,jsonb,jsonb,text,boolean,int),
  research.mask_for_provider(jsonb,text),research.log_restricted_read(uuid,text,text),
  research.version_data(uuid,text,boolean),research.observation_data(bigint,boolean),research.original_document(uuid,text),
  research.document_info(uuid),research.comparison_config(uuid,boolean),research.comparison_values(uuid,int,boolean) from public;
grant execute on function research.version_data(uuid,text,boolean),research.observation_data(bigint,boolean),research.original_document(uuid,text),
  research.document_info(uuid),research.comparison_config(uuid,boolean),research.comparison_values(uuid,int,boolean) to research_app;

-- Raw-evidence access events are emitted by the disclosure functions. The web
-- may append ordinary UI events but may not impersonate the collector's ledger.
drop policy audit_append on research.audit_events;
create policy audit_append on research.audit_events for insert to research_app
with check (actor=research.actor() and
 (current_user='research_worker' or (research.can(tenant_id,'read') and action in
  ('records_searched','record_viewed','report_exported','file_ingested','import_requested',
   'import_cancel_requested','import_retry','profile_computed','comparison_run'))));
