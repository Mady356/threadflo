-- Shopify variant confirmation: suggested matches, owner-approved mappings with history, and who is believed for stock.
--
-- Nothing here connects to Shopify. A sync job (or a test) hands this migration's functions what it observed about each
-- Shopify variant; the owner then confirms, rejects or remaps. Shopify stock for a Threadflo colourway is only believed
-- when (a) the owner has confirmed that mapping against the variant's current colour, size, SKU and inventory item, and
-- (b) channel_stock_authority says that Shopify account owns stock at that location (lib/canonical/authority.ts rules).
--
-- Identity: a Shopify variant is its id within one shop (provider_account_id), never its SKU or title. A Threadflo
-- variant is a colourway product (products.parent_product_id = design). A reconnect of the same shop keeps every
-- decision; a different shop starts empty.
--
-- Additive only: new tables and functions, no change to existing rows. Rollback: drop the objects listed at the end.

create table public.channel_variant_observations (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shopify')),
  provider_account_id text not null check (length(provider_account_id) between 1 and 200),
  external_variant_id text not null check (length(external_variant_id) between 1 and 200),
  external_product_id text check (length(external_product_id) <= 200),
  inventory_item_id text check (length(inventory_item_id) <= 200),
  product_title text check (length(product_title) <= 500),
  options jsonb not null default '{}'::jsonb check (jsonb_typeof(options) = 'object'),
  sku text check (length(sku) <= 200),
  -- What the owner confirms: colour, size, SKU and inventory item. A change here needs a fresh confirmation.
  fingerprint text not null,
  -- Product title and option wording. A change here alone (a rename) keeps the confirmation.
  label_fingerprint text not null,
  observed_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (business_id, provider, provider_account_id, external_variant_id)
);

create table public.channel_variant_mappings (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('shopify')),
  provider_account_id text not null,
  external_variant_id text not null,
  decision text not null check (decision in ('confirmed', 'rejected')),
  product_id uuid references public.products(id),
  decided_fingerprint text not null,
  revision integer not null default 1 check (revision > 0),
  decided_by uuid not null references auth.users(id),
  decided_at timestamptz not null default now(),
  primary key (business_id, provider, provider_account_id, external_variant_id),
  foreign key (business_id, provider, provider_account_id, external_variant_id)
    references public.channel_variant_observations(business_id, provider, provider_account_id, external_variant_id),
  check ((decision = 'confirmed') = (product_id is not null))
);
-- One Shopify variant per Threadflo colourway per shop, so Shopify stock is never counted twice for a colourway.
create unique index channel_variant_mappings_one_per_product
  on public.channel_variant_mappings (business_id, provider, provider_account_id, product_id) where decision = 'confirmed';

create table public.channel_variant_mapping_events (
  id bigserial primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null,
  provider_account_id text not null,
  external_variant_id text not null,
  action text not null check (action in ('confirm', 'reconfirm', 'remap', 'reject', 'unlink', 'shopify_changed', 'shopify_renamed', 'shopify_deleted', 'shopify_restored')),
  from_product_id uuid,
  to_product_id uuid,
  fingerprint text,
  detail jsonb not null default '{}'::jsonb,
  actor_id uuid references auth.users(id),
  operation_id uuid,
  created_at timestamptz not null default now()
);
create index channel_variant_mapping_events_variant
  on public.channel_variant_mapping_events (business_id, provider, provider_account_id, external_variant_id, id);

create table public.channel_variant_operations (
  business_id uuid not null references public.businesses(id) on delete cascade,
  operation_id uuid not null,
  actor_id uuid not null references auth.users(id),
  request_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (business_id, operation_id)
);

-- Who is believed for stock, per business and optionally per location. Same shape as canon.authority_policies
-- (authority_kind 'inventory'), restricted to what the owner can set from the phone.
create table public.channel_stock_authority (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  location_id uuid references public.inventory_locations(id),
  role text not null check (role in ('primary', 'approved_fallback')),
  source text not null check (source in ('threadflo', 'provider_account')),
  provider text check (provider in ('shopify')),
  provider_account_id text,
  max_age_ms bigint check (max_age_ms > 0),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id),
  check ((source = 'provider_account') = (provider is not null and provider_account_id is not null))
);
create unique index channel_stock_authority_active
  on public.channel_stock_authority (business_id, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid), role)
  where revoked_at is null;

alter table public.channel_variant_observations enable row level security;
alter table public.channel_variant_mappings enable row level security;
alter table public.channel_variant_mapping_events enable row level security;
alter table public.channel_variant_operations enable row level security;
alter table public.channel_stock_authority enable row level security;
revoke all on public.channel_variant_observations, public.channel_variant_mappings, public.channel_variant_mapping_events,
  public.channel_variant_operations, public.channel_stock_authority from public, anon, authenticated;
revoke all on sequence public.channel_variant_mapping_events_id_seq from public, anon, authenticated;
grant select, insert, update on public.channel_variant_observations, public.channel_variant_mappings, public.channel_stock_authority to service_role;
grant delete on public.channel_variant_mappings to service_role;
grant select, insert on public.channel_variant_mapping_events, public.channel_variant_operations to service_role;
grant usage on sequence public.channel_variant_mapping_events_id_seq to service_role;

create function public.channel_variant_fingerprints(p_title text, p_options jsonb, p_sku text, p_inventory_item text)
returns text[] language sql immutable set search_path = public, extensions as $$
  select array[
    md5(jsonb_build_array(
      colourway_label(coalesce(p_options->>'color', p_options->>'colour')),
      colourway_label(p_options->>'size'),
      colourway_label(p_sku),
      coalesce(p_inventory_item, ''))::text),
    md5(jsonb_build_array(colourway_label(p_title), p_options)::text)]
$$;

create function public.channel_variant_access(p_business uuid, p_group uuid, p_actor uuid) returns void
language plpgsql stable set search_path = public as $$
begin
  if not exists(select 1 from user_profiles where business_id = p_business and user_id = p_actor and role in ('owner', 'admin'))
     or not exists(select 1 from business_groups where id = p_group and (id = p_business or auth_business_id = p_business)) then
    raise exception 'channel_variant_access_denied' using errcode = '42501';
  end if;
end $$;

-- Sync side. p_complete = true means p_variants is every variant the shop has now (a full sync, e.g. after a reconnect):
-- variants not in it are marked deleted. An observation older than the stored one (a replayed or late webhook) is ignored.
create function public.record_channel_variant_observations(
  p_business uuid, p_provider text, p_account text, p_observed_at timestamptz, p_complete boolean, p_variants jsonb)
returns jsonb language plpgsql set search_path = public, extensions as $$
declare
  v jsonb; opts jsonb; fp text[]; cur channel_variant_observations%rowtype; mapped channel_variant_mappings%rowtype;
  seen text[] := '{}'; at timestamptz; inserted int := 0; changed int := 0; renamed int := 0; stale int := 0;
  unchanged int := 0; restored int := 0; deleted int := 0; id text;
begin
  if p_provider is distinct from 'shopify' or coalesce(p_account, '') = '' or jsonb_typeof(p_variants) <> 'array' or p_observed_at is null then
    raise exception 'channel_variant_invalid_observation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || '|' || p_provider || '|' || p_account, 0));
  for v in select * from jsonb_array_elements(p_variants) loop
    id := v->>'id';
    if coalesce(id, '') = '' then raise exception 'channel_variant_invalid_observation'; end if;
    seen := seen || id;
    at := coalesce((v->>'observedAt')::timestamptz, p_observed_at);
    select coalesce(jsonb_object_agg(colourway_label(key), btrim(value)), '{}'::jsonb) into opts
      from jsonb_each_text(case when jsonb_typeof(v->'options') = 'object' then v->'options' else '{}'::jsonb end)
      where colourway_label(key) <> '';
    fp := channel_variant_fingerprints(v->>'productTitle', opts, nullif(btrim(v->>'sku'), ''), nullif(v->>'inventoryItemId', ''));
    select * into cur from channel_variant_observations
      where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = id for update;
    if not found then
      insert into channel_variant_observations(business_id, provider, provider_account_id, external_variant_id, external_product_id,
        inventory_item_id, product_title, options, sku, fingerprint, label_fingerprint, observed_at)
      values (p_business, p_provider, p_account, id, nullif(v->>'productId', ''), nullif(v->>'inventoryItemId', ''),
        v->>'productTitle', opts, nullif(btrim(v->>'sku'), ''), fp[1], fp[2], at);
      inserted := inserted + 1; continue;
    end if;
    if at < cur.observed_at then stale := stale + 1; continue; end if;
    select * into mapped from channel_variant_mappings
      where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = id;
    if cur.fingerprint = fp[1] and cur.label_fingerprint = fp[2] and cur.deleted_at is null then
      update channel_variant_observations set observed_at = at
        where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = id;
      unchanged := unchanged + 1; continue;
    end if;
    update channel_variant_observations set external_product_id = nullif(v->>'productId', ''), inventory_item_id = nullif(v->>'inventoryItemId', ''),
        product_title = v->>'productTitle', options = opts, sku = nullif(btrim(v->>'sku'), ''), fingerprint = fp[1], label_fingerprint = fp[2],
        observed_at = at, deleted_at = null, changed_at = case when cur.fingerprint <> fp[1] or cur.label_fingerprint <> fp[2] then now() else changed_at end
      where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = id;
    if cur.deleted_at is not null then
      restored := restored + 1;
      if mapped.decision is not null then
        insert into channel_variant_mapping_events(business_id, provider, provider_account_id, external_variant_id, action, from_product_id, fingerprint)
        values (p_business, p_provider, p_account, id, 'shopify_restored', mapped.product_id, fp[1]);
      end if;
    end if;
    if cur.fingerprint <> fp[1] then
      changed := changed + 1;
      if mapped.decision is not null then
        insert into channel_variant_mapping_events(business_id, provider, provider_account_id, external_variant_id, action, from_product_id, fingerprint, detail)
        values (p_business, p_provider, p_account, id, 'shopify_changed', mapped.product_id, fp[1],
          jsonb_build_object('before', jsonb_build_object('options', cur.options, 'sku', cur.sku, 'inventoryItemId', cur.inventory_item_id),
                             'after', jsonb_build_object('options', opts, 'sku', nullif(btrim(v->>'sku'), ''), 'inventoryItemId', nullif(v->>'inventoryItemId', ''))));
      end if;
    elsif cur.label_fingerprint <> fp[2] then
      renamed := renamed + 1;
      if mapped.decision is not null then
        insert into channel_variant_mapping_events(business_id, provider, provider_account_id, external_variant_id, action, from_product_id, fingerprint, detail)
        values (p_business, p_provider, p_account, id, 'shopify_renamed', mapped.product_id, fp[1],
          jsonb_build_object('before', cur.product_title, 'after', v->>'productTitle'));
      end if;
    end if;
  end loop;
  if p_complete then
    for cur in select * from channel_variant_observations
      where business_id = p_business and provider = p_provider and provider_account_id = p_account
        and deleted_at is null and not (external_variant_id = any(seen)) and observed_at <= p_observed_at for update loop
      update channel_variant_observations set deleted_at = p_observed_at
        where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = cur.external_variant_id;
      deleted := deleted + 1;
      select * into mapped from channel_variant_mappings
        where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = cur.external_variant_id;
      if mapped.decision is not null then
        insert into channel_variant_mapping_events(business_id, provider, provider_account_id, external_variant_id, action, from_product_id, fingerprint)
        values (p_business, p_provider, p_account, cur.external_variant_id, 'shopify_deleted', mapped.product_id, cur.fingerprint);
      end if;
    end loop;
  end if;
  return jsonb_build_object('inserted', inserted, 'changed', changed, 'renamed', renamed, 'restored', restored,
    'deleted', deleted, 'unchanged', unchanged, 'stale', stale);
end $$;

-- Owner decisions. p_items: [{variant, action: confirm|reject|unlink, product?, fingerprint, revision?}]
--   fingerprint: the fingerprint the owner was shown; refused as changed_since_shown if Shopify changed since.
--   revision:    the mapping revision the owner was shown (0 = none); refused as decided_elsewhere if someone else decided.
-- Each item gets its own outcome; the accepted ones are saved together. Replaying p_operation returns the saved result.
create function public.decide_channel_variant_mappings(
  p_business uuid, p_group uuid, p_actor uuid, p_operation uuid, p_provider text, p_account text, p_items jsonb)
returns jsonb language plpgsql set search_path = public, extensions as $$
declare
  item jsonb; obs channel_variant_observations%rowtype; cur channel_variant_mappings%rowtype; target uuid; act text;
  outcome text; ev text; results jsonb := '[]'::jsonb; applied int := 0; hash text; prior channel_variant_operations%rowtype;
  result jsonb; id text; found_cur boolean;
begin
  perform channel_variant_access(p_business, p_group, p_actor);
  if p_operation is null or p_provider is distinct from 'shopify' or coalesce(p_account, '') = ''
     or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 500 then
    raise exception 'channel_variant_invalid_request';
  end if;
  hash := md5(jsonb_build_array(p_provider, p_account, p_items)::text);
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || '|' || p_provider || '|' || p_account, 0));
  select * into prior from channel_variant_operations where business_id = p_business and operation_id = p_operation;
  if found then
    if prior.actor_id <> p_actor or prior.request_hash <> hash then raise exception 'channel_variant_operation_reused'; end if;
    return prior.result || jsonb_build_object('replayed', true);
  end if;
  for item in select * from jsonb_array_elements(p_items) loop
    id := item->>'variant'; act := item->>'action'; target := null; outcome := null;
    if act not in ('confirm', 'reject', 'unlink') or coalesce(id, '') = '' then raise exception 'channel_variant_invalid_request'; end if;
    if act = 'confirm' then
      if coalesce(item->>'product', '') !~* '^[0-9a-f-]{36}$' then raise exception 'channel_variant_invalid_request'; end if;
      target := (item->>'product')::uuid;
    end if;
    select * into obs from channel_variant_observations
      where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = id;
    select * into cur from channel_variant_mappings
      where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = id for update;
    found_cur := found;
    if obs.external_variant_id is null then outcome := 'unknown_variant';
    elsif obs.deleted_at is not null and act = 'confirm' then outcome := 'variant_deleted_in_shopify';
    elsif item ? 'fingerprint' and item->>'fingerprint' is distinct from obs.fingerprint then outcome := 'changed_since_shown';
    elsif item ? 'revision' and coalesce((item->>'revision')::int, 0) <> coalesce(cur.revision, 0) then outcome := 'decided_elsewhere';
    elsif act = 'confirm' and not exists(
        select 1 from products c join products d on d.id = c.parent_product_id
        where c.id = target and c.business_group_id = p_group and c.status <> 'archived' and d.status <> 'archived') then
      outcome := 'not_an_active_colourway';
    elsif act = 'confirm' and exists(select 1 from channel_variant_mappings m where m.business_id = p_business and m.provider = p_provider
        and m.provider_account_id = p_account and m.decision = 'confirmed' and m.product_id = target and m.external_variant_id <> id) then
      outcome := 'colourway_already_mapped';
    elsif act = 'confirm' and found_cur and cur.decision = 'confirmed' and cur.product_id = target and cur.decided_fingerprint = obs.fingerprint then
      outcome := 'unchanged';
    elsif act = 'reject' and found_cur and cur.decision = 'rejected' and cur.decided_fingerprint = obs.fingerprint then
      outcome := 'unchanged';
    elsif act = 'unlink' and not found_cur then outcome := 'unchanged';
    end if;
    if outcome is null then
      if act = 'unlink' then
        delete from channel_variant_mappings
          where business_id = p_business and provider = p_provider and provider_account_id = p_account and external_variant_id = id;
        ev := 'unlink';
      else
        ev := case when act = 'reject' then 'reject'
                   when found_cur and cur.decision = 'confirmed' and cur.product_id <> target then 'remap'
                   when found_cur and cur.decision = 'confirmed' then 'reconfirm' else 'confirm' end;
        insert into channel_variant_mappings(business_id, provider, provider_account_id, external_variant_id, decision, product_id,
          decided_fingerprint, revision, decided_by, decided_at)
        values (p_business, p_provider, p_account, id, case when act = 'reject' then 'rejected' else 'confirmed' end, target, obs.fingerprint, 1, p_actor, now())
        on conflict (business_id, provider, provider_account_id, external_variant_id) do update
          set decision = excluded.decision, product_id = excluded.product_id, decided_fingerprint = excluded.decided_fingerprint,
              revision = channel_variant_mappings.revision + 1, decided_by = excluded.decided_by, decided_at = excluded.decided_at;
      end if;
      insert into channel_variant_mapping_events(business_id, provider, provider_account_id, external_variant_id, action,
        from_product_id, to_product_id, fingerprint, actor_id, operation_id, detail)
      values (p_business, p_provider, p_account, id, ev, cur.product_id, target, obs.fingerprint, p_actor, p_operation,
        jsonb_build_object('reason', item->>'reason'));
      applied := applied + 1; outcome := ev;
    end if;
    results := results || jsonb_build_object('variant', id, 'outcome', outcome,
      'revision', (select revision from channel_variant_mappings where business_id = p_business and provider = p_provider
                   and provider_account_id = p_account and external_variant_id = id));
  end loop;
  result := jsonb_build_object('operationId', p_operation, 'applied', applied, 'results', results);
  insert into channel_variant_operations(business_id, operation_id, actor_id, request_hash, result) values (p_business, p_operation, p_actor, hash, result);
  return result;
end $$;

-- Owner sets who is believed for stock. p_source: 'threadflo' or 'provider_account'. p_fallback: Threadflo is used
-- while the chosen Shopify account is disconnected or stale (only meaningful when p_source = 'provider_account').
create function public.set_channel_stock_authority(
  p_business uuid, p_group uuid, p_actor uuid, p_location uuid, p_source text, p_provider text, p_account text, p_fallback boolean, p_max_age_ms bigint default null)
returns jsonb language plpgsql set search_path = public as $$
declare primary_id uuid;
begin
  perform channel_variant_access(p_business, p_group, p_actor);
  if p_source not in ('threadflo', 'provider_account') or (p_source = 'provider_account' and (p_provider is distinct from 'shopify' or coalesce(p_account, '') = '')) then
    raise exception 'channel_variant_invalid_request';
  end if;
  if p_location is not null and not exists(select 1 from inventory_locations l join company_entities e on e.id = l.company_entity_id
      where l.id = p_location and e.business_group_id = p_group) then
    raise exception 'channel_variant_invalid_request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || '|stock_authority', 0));
  update channel_stock_authority set revoked_at = now(), revoked_by = p_actor
    where business_id = p_business and location_id is not distinct from p_location and revoked_at is null;
  insert into channel_stock_authority(business_id, location_id, role, source, provider, provider_account_id, max_age_ms, created_by)
  values (p_business, p_location, 'primary', p_source, case when p_source = 'provider_account' then p_provider end,
          case when p_source = 'provider_account' then p_account end, p_max_age_ms, p_actor)
  returning id into primary_id;
  if p_source = 'provider_account' and p_fallback then
    insert into channel_stock_authority(business_id, location_id, role, source, created_by) values (p_business, p_location, 'approved_fallback', 'threadflo', p_actor);
  end if;
  return jsonb_build_object('policy', primary_id);
end $$;

-- Everything the review screen needs for one shop, in one read.
create function public.channel_variant_review_data(p_business uuid, p_group uuid, p_actor uuid, p_provider text, p_account text)
returns jsonb language plpgsql stable set search_path = public as $$
begin
  perform channel_variant_access(p_business, p_group, p_actor);
  return jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(distinct o.provider_account_id) from channel_variant_observations o
      where o.business_id = p_business and o.provider = p_provider), '[]'),
    'observations', coalesce((select jsonb_agg(jsonb_build_object('id', o.external_variant_id, 'productId', o.external_product_id,
        'inventoryItemId', o.inventory_item_id, 'productTitle', o.product_title, 'options', o.options, 'sku', o.sku,
        'fingerprint', o.fingerprint, 'observedAt', o.observed_at, 'deletedAt', o.deleted_at, 'changedAt', o.changed_at) order by o.external_variant_id)
      from channel_variant_observations o where o.business_id = p_business and o.provider = p_provider and o.provider_account_id = p_account), '[]'),
    'mappings', coalesce((select jsonb_agg(jsonb_build_object('variant', m.external_variant_id, 'decision', m.decision, 'product', m.product_id,
        'fingerprint', m.decided_fingerprint, 'revision', m.revision, 'decidedAt', m.decided_at) order by m.external_variant_id)
      from channel_variant_mappings m where m.business_id = p_business and m.provider = p_provider and m.provider_account_id = p_account), '[]'),
    'catalogue', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'designId', d.id, 'design', d.title,
        'colour', coalesce(nullif(c.metadata->>'colour', ''), c.color), 'size', nullif(c.metadata->>'size', ''), 'sku', c.sku,
        'archived', c.status = 'archived' or d.status = 'archived') order by d.title, c.id)
      from products c join products d on d.id = c.parent_product_id
      -- Archived colourways are included so a Shopify SKU that names one can say so; they are never suggested.
      where c.business_group_id = p_group and d.business_group_id = p_group), '[]'),
    'events', coalesce((select jsonb_agg(e order by e.id desc) from (
        select id, external_variant_id as variant, action, from_product_id as "fromProduct", to_product_id as "toProduct", detail, created_at as at
        from channel_variant_mapping_events where business_id = p_business and provider = p_provider and provider_account_id = p_account
        order by id desc limit 300) e), '[]'),
    'authority', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'location', a.location_id, 'role', a.role, 'source', a.source,
        'provider', a.provider, 'account', a.provider_account_id, 'maxAgeMs', a.max_age_ms, 'from', a.created_at))
      from channel_stock_authority a where a.business_id = p_business and a.revoked_at is null), '[]'));
end $$;

revoke all on function public.channel_variant_fingerprints(text, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.channel_variant_access(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.record_channel_variant_observations(uuid, text, text, timestamptz, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.decide_channel_variant_mappings(uuid, uuid, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.set_channel_stock_authority(uuid, uuid, uuid, uuid, text, text, text, boolean, bigint) from public, anon, authenticated;
revoke all on function public.channel_variant_review_data(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.channel_variant_fingerprints(text, jsonb, text, text), public.channel_variant_access(uuid, uuid, uuid),
  public.record_channel_variant_observations(uuid, text, text, timestamptz, boolean, jsonb),
  public.decide_channel_variant_mappings(uuid, uuid, uuid, uuid, text, text, jsonb),
  public.set_channel_stock_authority(uuid, uuid, uuid, uuid, text, text, text, boolean, bigint),
  public.channel_variant_review_data(uuid, uuid, uuid, text, text) to service_role;

-- Rollback (no data outside these objects is touched):
--   drop function public.channel_variant_review_data(uuid, uuid, uuid, text, text), public.set_channel_stock_authority(uuid, uuid, uuid, uuid, text, text, text, boolean, bigint),
--     public.decide_channel_variant_mappings(uuid, uuid, uuid, uuid, text, text, jsonb), public.record_channel_variant_observations(uuid, text, text, timestamptz, boolean, jsonb),
--     public.channel_variant_access(uuid, uuid, uuid), public.channel_variant_fingerprints(text, jsonb, text, text);
--   drop table public.channel_stock_authority, public.channel_variant_operations, public.channel_variant_mapping_events,
--     public.channel_variant_mappings, public.channel_variant_observations;
