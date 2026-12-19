-- Pages are staged. They do not change merchant-visible observations until a run is published.
-- An older run cannot restore or insert variants after a newer run has been accepted.
-- An abandoned or superseded run cannot be finalized later, even with a different operation id.
-- A complete cursor with no usable variants is not an empty catalogue unless the provider
-- explicitly reported an empty catalogue (p_provider_empty).

alter table public.channel_sync_pages add column if not exists payload jsonb;

create or replace function public.record_channel_sync_page(
  p_business uuid, p_account text, p_run text, p_operation text, p_observed_at timestamptz, p_ordinal integer, p_variants jsonb)
returns jsonb language plpgsql set search_path = public, extensions as $$
declare
  hash text; ex channel_sync_operations%rowtype; run channel_sync_runs%rowtype; stored jsonb; ids text[];
begin
  if coalesce(p_account, '') = '' or p_run !~ '^[A-Za-z0-9_.:/-]{8,200}$' or p_operation !~ '^[A-Za-z0-9_.:/-]{8,200}$'
     or p_observed_at is null or jsonb_typeof(p_variants) <> 'array' or jsonb_array_length(p_variants) = 0 or coalesce(p_ordinal, 0) < 0 then
    raise exception 'channel_sync_invalid_page';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || '|shopify|' || p_account, 0));
  select coalesce(array_agg(elem->>'id' order by elem->>'id'), '{}') into ids from jsonb_array_elements(p_variants) elem;
  if array_length(ids, 1) is null or exists(select 1 from unnest(ids) as u(id) where coalesce(u.id, '') = '') then raise exception 'channel_sync_invalid_page'; end if;
  select md5(p_run || '|' || coalesce(p_ordinal::text, '') || '|' || p_observed_at::text || '|' || coalesce(string_agg(
      coalesce(elem->>'id','') || '|' || coalesce(elem->>'productId','') || '|' || coalesce(elem->>'inventoryItemId','') || '|' ||
      coalesce(elem->>'sku','') || '|' || coalesce(elem->>'productTitle','') || '|' || coalesce(elem->>'observedAt','') || '|' ||
      coalesce((select string_agg(opt.key || '=' || opt.value, ',' order by opt.key) from jsonb_each_text(case when jsonb_typeof(elem->'options') = 'object' then elem->'options' else '{}'::jsonb end) opt), ''),
      ';' order by elem->>'id'), '')) into hash from jsonb_array_elements(p_variants) elem;
  select * into ex from channel_sync_operations
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and operation_id = p_operation for update;
  if found then
    if ex.payload_hash is distinct from hash then raise exception 'channel_sync_payload_conflict'; end if;
    return ex.result || jsonb_build_object('replayed', true);
  end if;
  insert into channel_sync_runs(business_id, provider, provider_account_id, run_id, observed_at, status)
  values (p_business, 'shopify', p_account, p_run, p_observed_at, 'open')
  on conflict (business_id, provider, provider_account_id, run_id) do update
    set observed_at = greatest(channel_sync_runs.observed_at, excluded.observed_at)
    where channel_sync_runs.status = 'open';
  select * into run from channel_sync_runs
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run for update;
  if run.status <> 'open' then
    stored := jsonb_build_object('status', run.status, 'deleted', 0, 'late', true, 'published', false, 'replayed', false);
    insert into channel_sync_operations(business_id, provider, provider_account_id, operation_id, payload_hash, result)
    values (p_business, 'shopify', p_account, p_operation, hash, stored);
    return stored;
  end if;
  insert into channel_sync_pages(business_id, provider, provider_account_id, operation_id, run_id, page_ordinal, payload_hash, variant_ids, observed_at, payload)
  values (p_business, 'shopify', p_account, p_operation, p_run, p_ordinal, hash, ids, p_observed_at, p_variants);
  update channel_sync_runs set received_pages = received_pages + 1
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run;
  stored := jsonb_build_object('status', 'staged', 'deleted', 0, 'published', false, 'replayed', false, 'runId', p_run, 'ordinal', p_ordinal, 'count', jsonb_array_length(p_variants));
  insert into channel_sync_operations(business_id, provider, provider_account_id, operation_id, payload_hash, result)
  values (p_business, 'shopify', p_account, p_operation, hash, stored);
  return stored;
end $$;

create or replace function public.finalize_channel_sync_run(
  p_business uuid, p_account text, p_run text, p_operation text, p_observed_at timestamptz,
  p_expected integer, p_authoritative boolean, p_abandon boolean, p_provider_empty boolean)
returns jsonb language plpgsql set search_path = public, extensions as $$
declare
  hash text; ex channel_sync_operations%rowtype; run channel_sync_runs%rowtype; seen text[] := '{}';
  cur channel_variant_observations%rowtype; mapped channel_variant_mappings%rowtype; page record;
  deleted int := 0; active_n int := 0; deleted_n int := 0; result jsonb; gaps boolean := false;
begin
  if coalesce(p_account, '') = '' or p_run !~ '^[A-Za-z0-9_.:/-]{8,200}$' or p_operation !~ '^[A-Za-z0-9_.:/-]{8,200}$' or p_observed_at is null then
    raise exception 'channel_sync_invalid_page';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || '|shopify|' || p_account, 0));
  hash := md5(p_run || '|finalize|' || coalesce(p_expected::text, '') || '|' || p_authoritative::text || '|' || p_abandon::text || '|' || p_provider_empty::text);
  select * into ex from channel_sync_operations
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and operation_id = p_operation for update;
  if found then
    if ex.payload_hash is distinct from hash then raise exception 'channel_sync_payload_conflict'; end if;
    return ex.result || jsonb_build_object('replayed', true);
  end if;
  if p_authoritative is not true then
    if p_abandon then
      update channel_sync_runs set status = 'abandoned', closed_at = now()
        where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run and status = 'open';
      result := jsonb_build_object('status', 'abandoned', 'deleted', 0, 'published', false, 'replayed', false);
      insert into channel_sync_operations(business_id, provider, provider_account_id, operation_id, payload_hash, result)
      values (p_business, 'shopify', p_account, p_operation, hash, result);
      return result;
    end if;
    return jsonb_build_object('status', 'open', 'deleted', 0, 'published', false, 'replayed', false, 'reason', 'not_authoritative');
  end if;
  insert into channel_sync_runs(business_id, provider, provider_account_id, run_id, observed_at, status)
  values (p_business, 'shopify', p_account, p_run, p_observed_at, 'open')
  on conflict (business_id, provider, provider_account_id, run_id) do nothing;
  select * into run from channel_sync_runs
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run for update;
  if run.status is distinct from 'open' then
    return jsonb_build_object('status', coalesce(run.status, 'missing'), 'deleted', 0, 'published', false, 'replayed', false, 'reason', 'terminal');
  end if;
  if exists(select 1 from channel_sync_runs other
      where other.business_id = p_business and other.provider = 'shopify' and other.provider_account_id = p_account
        and other.run_id <> p_run and other.observed_at > run.observed_at and other.status in ('open', 'finalized')) then
    update channel_sync_runs set status = 'abandoned', closed_at = now()
      where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run and status = 'open';
    result := jsonb_build_object('status', 'superseded', 'deleted', 0, 'published', false, 'replayed', false);
    insert into channel_sync_operations(business_id, provider, provider_account_id, operation_id, payload_hash, result)
    values (p_business, 'shopify', p_account, p_operation, hash, result);
    return result;
  end if;
  if coalesce(p_expected, -1) = 0 and p_provider_empty is not true then
    return jsonb_build_object('status', 'refused', 'deleted', 0, 'published', false, 'replayed', false, 'reason', 'missing_empty_evidence');
  end if;
  if p_expected is null or run.received_pages <> p_expected then
    return jsonb_build_object('status', 'incomplete', 'deleted', 0, 'published', false, 'received', run.received_pages, 'expected', p_expected, 'replayed', false);
  end if;
  if p_expected > 0 and exists(select 1 from channel_sync_pages where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run and page_ordinal is null) then
    gaps := true;
  elsif p_expected > 0 and (
      (select count(distinct page_ordinal) from channel_sync_pages where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run) <> p_expected
      or (select min(page_ordinal) from channel_sync_pages where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run) <> 0
      or (select max(page_ordinal) from channel_sync_pages where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run) <> p_expected - 1) then
    gaps := true;
  end if;
  if gaps then return jsonb_build_object('status', 'incomplete', 'deleted', 0, 'published', false, 'reason', 'missing_page', 'replayed', false); end if;
  for page in select payload, observed_at from channel_sync_pages
      where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run and payload is not null
      order by page_ordinal loop
    perform record_channel_variant_observations(p_business, 'shopify', p_account, page.observed_at, false, page.payload);
  end loop;
  select coalesce(array_agg(distinct vid), '{}') into seen from (
    select unnest(variant_ids) vid from channel_sync_pages
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run) ids;
  for cur in select * from channel_variant_observations
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account
      and deleted_at is null and not (external_variant_id = any(seen)) and observed_at <= run.observed_at for update loop
    update channel_variant_observations set deleted_at = run.observed_at
      where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and external_variant_id = cur.external_variant_id;
    deleted := deleted + 1;
    select * into mapped from channel_variant_mappings
      where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and external_variant_id = cur.external_variant_id;
    if mapped.decision is not null then
      insert into channel_variant_mapping_events(business_id, provider, provider_account_id, external_variant_id, action, from_product_id, fingerprint)
      values (p_business, 'shopify', p_account, cur.external_variant_id, 'shopify_deleted', mapped.product_id, cur.fingerprint);
    end if;
  end loop;
  update channel_sync_runs set status = 'finalized', closed_at = now()
    where business_id = p_business and provider = 'shopify' and provider_account_id = p_account and run_id = p_run;
  select count(*) filter (where deleted_at is null)::int, count(*) filter (where deleted_at is not null)::int into active_n, deleted_n
    from channel_variant_observations where business_id = p_business and provider = 'shopify' and provider_account_id = p_account;
  result := jsonb_build_object('status', 'finalized', 'deleted', deleted, 'active', active_n, 'deletedTotal', deleted_n, 'variants', coalesce(array_length(seen, 1), 0), 'published', true, 'replayed', false);
  insert into channel_sync_operations(business_id, provider, provider_account_id, operation_id, payload_hash, result)
  values (p_business, 'shopify', p_account, p_operation, hash, result);
  return result;
end $$;

create or replace function public.finalize_channel_sync_run(
  p_business uuid, p_account text, p_run text, p_operation text, p_observed_at timestamptz,
  p_expected integer, p_authoritative boolean, p_abandon boolean)
returns jsonb language sql set search_path = public as $$
  select public.finalize_channel_sync_run(p_business, p_account, p_run, p_operation, p_observed_at, p_expected, p_authoritative, p_abandon, false);
$$;

revoke all on function public.finalize_channel_sync_run(uuid, text, text, text, timestamptz, integer, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.finalize_channel_sync_run(uuid, text, text, text, timestamptz, integer, boolean, boolean, boolean) to service_role;
