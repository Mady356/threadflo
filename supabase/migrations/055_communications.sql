-- Threadflo Communications (WhatsApp Bridge), v1.
--
-- WhatsApp is the conversation channel; Threadflo stays the source of truth.
-- Nothing here creates stock movements, receipts, payments or accounting
-- records. Contacts map a WhatsApp identity onto existing masters
-- (external_parties) rather than duplicating them.
--
-- All access is server-side with the service role. RLS is enabled with no
-- policies, so anon/authenticated clients can neither read nor write.
-- Additive and replay-safe.

-- ---------------------------------------------------------------------------
-- Connections: one business-scoped sending identity, independent of how the
-- number was onboarded (new number, existing number, coexistence).
-- ---------------------------------------------------------------------------
create table if not exists comms_connections (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  provider text not null check (provider in ('whatsapp_cloud', 'local_test')),
  mode text not null check (mode in ('local_test', 'meta_test', 'live')),
  status text not null default 'pending' check (status in ('pending', 'active', 'disabled', 'error')),
  -- Cloud API: the phone number ID inbound webhooks carry in metadata.phone_number_id.
  sender_id text not null,
  display_phone text,
  verified_name text,
  waba_id text,
  quality_rating text,
  status_detail text,
  last_checked_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, sender_id)
);
create unique index if not exists comms_connections_one_current
  on comms_connections(business_group_id) where status in ('pending', 'active', 'error');

-- ---------------------------------------------------------------------------
-- Contacts: a WhatsApp identity within one business, optionally verified as an
-- existing master record. Phone may be absent (WhatsApp usernames / BSUIDs).
-- ---------------------------------------------------------------------------
create table if not exists comms_contacts (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  wa_phone text check (wa_phone is null or wa_phone ~ '^[1-9][0-9]{7,14}$'),
  wa_user_id text check (wa_user_id is null or char_length(wa_user_id) <= 160),
  profile_name text check (profile_name is null or char_length(profile_name) <= 200),
  party_id uuid references external_parties(id) on delete set null,
  party_kind text check (party_kind is null or party_kind in ('job_worker', 'supplier', 'customer', 'other')),
  match_status text not null default 'unknown' check (match_status in ('unknown', 'suggested', 'verified', 'rejected')),
  suggested_party_id uuid references external_parties(id) on delete set null,
  match_note text,
  matched_by uuid,
  matched_at timestamptz,
  consent_status text not null default 'unknown' check (consent_status in ('unknown', 'opted_in', 'opted_out')),
  consent_source text,
  consent_recorded_by uuid,
  consent_at timestamptz,
  language text not null default 'en',
  last_inbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (wa_phone is not null or wa_user_id is not null),
  check (match_status <> 'verified' or party_id is not null)
);
-- NULLs are distinct, so these also allow contacts known only by phone or only by BSUID.
create unique index if not exists comms_contacts_phone on comms_contacts(business_group_id, wa_phone);
create unique index if not exists comms_contacts_user on comms_contacts(business_group_id, wa_user_id);
create unique index if not exists comms_contacts_one_verified_party
  on comms_contacts(business_group_id, party_id) where party_id is not null and match_status = 'verified';

-- ---------------------------------------------------------------------------
-- Conversations and messages
-- ---------------------------------------------------------------------------
create table if not exists comms_conversations (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  contact_id uuid not null unique references comms_contacts(id) on delete cascade,
  module text not null default 'general' check (module in ('production', 'purchase', 'sales', 'general')),
  last_message_at timestamptz,
  last_preview text,
  last_direction text check (last_direction is null or last_direction in ('inbound', 'outbound')),
  unread_count integer not null default 0 check (unread_count >= 0),
  needs_action boolean not null default false,
  action_reason text,
  seen_at timestamptz,
  seen_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists comms_conversations_inbox on comms_conversations(business_group_id, last_message_at desc);

create table if not exists comms_messages (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  conversation_id uuid not null references comms_conversations(id) on delete cascade,
  connection_id uuid references comms_connections(id) on delete set null,
  direction text not null check (direction in ('inbound', 'outbound')),
  kind text not null check (kind in ('text', 'template', 'interactive', 'button', 'media', 'unsupported')),
  body text check (body is null or char_length(body) <= 4096),
  template_name text,
  template_language text,
  payload jsonb not null default '{}'::jsonb,
  provider_message_id text,
  -- Provider delivery state. Never conflated with the shop having seen it.
  status text not null check (status in ('received', 'queued', 'submitted', 'sent', 'delivered', 'read', 'failed', 'uncertain', 'suppressed')),
  status_detail text,
  error_code text,
  pricing_category text,
  rule_key text,
  sent_by uuid,
  provider_timestamp timestamptz,
  status_updated_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists comms_messages_provider_id on comms_messages(connection_id, provider_message_id);
create index if not exists comms_messages_conversation on comms_messages(conversation_id, created_at);

-- Links between conversations/messages and the Threadflo records they concern.
create table if not exists comms_record_links (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  conversation_id uuid references comms_conversations(id) on delete cascade,
  message_id uuid references comms_messages(id) on delete cascade,
  record_type text not null check (record_type in ('production_job', 'purchase', 'sale', 'sales_alteration')),
  record_id uuid not null,
  reference text,
  relation text not null,
  dedupe_key text unique,
  created_at timestamptz not null default now()
);
create index if not exists comms_record_links_record on comms_record_links(business_group_id, record_type, record_id);
create index if not exists comms_record_links_conversation on comms_record_links(conversation_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Declarations: structured statements interpreted from messages. A readiness
-- declaration is NOT a receipt, acceptance, stock movement or payable.
-- ---------------------------------------------------------------------------
create table if not exists comms_declarations (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  kind text not null check (kind in ('ready_for_pickup')),
  contact_id uuid not null references comms_contacts(id) on delete cascade,
  party_id uuid references external_parties(id) on delete set null,
  conversation_id uuid not null references comms_conversations(id) on delete cascade,
  source_message_id uuid not null unique references comms_messages(id) on delete cascade,
  job_id uuid references production_jobs(id) on delete set null,
  job_reference text,
  output_id text,
  -- What the sender said, and how it was read.
  declared_quantity numeric check (declared_quantity is null or declared_quantity > 0),
  scope text check (scope is null or scope in ('additional', 'total', 'all_remaining', 'unspecified')),
  -- Net new pieces this declaration adds to the job's open readiness.
  quantity numeric check (quantity is null or quantity > 0),
  unit text,
  previously_reported numeric not null default 0,
  status text not null check (status in ('needs_job', 'needs_scope', 'confirmed', 'rejected', 'cancelled')),
  options jsonb not null default '[]'::jsonb,
  interpretation jsonb not null default '{}'::jsonb,
  fulfilled_quantity numeric not null default 0 check (fulfilled_quantity >= 0),
  closed_at timestamptz,
  shop_seen_at timestamptz,
  shop_seen_by uuid,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'confirmed' or (job_id is not null and quantity is not null))
);
create index if not exists comms_declarations_job on comms_declarations(job_id, status) where closed_at is null;
create index if not exists comms_declarations_conversation on comms_declarations(conversation_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Automations and provider templates
-- ---------------------------------------------------------------------------
create table if not exists comms_automation_rules (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  rule_key text not null check (rule_key in ('production.job_issued', 'production.ready_declared', 'production.receipt_recorded')),
  enabled boolean not null default false,
  template_name text,
  template_language text not null default 'en',
  last_error text,
  last_error_at timestamptz,
  last_run_at timestamptz,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (business_group_id, rule_key)
);

create table if not exists comms_templates (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references comms_connections(id) on delete cascade,
  name text not null,
  language text not null,
  category text,
  status text not null,
  parameter_count integer not null default 0,
  body_preview text,
  synced_at timestamptz not null default now(),
  unique (connection_id, name, language)
);

-- ---------------------------------------------------------------------------
-- Durable execution: projected business events, outbox, webhook receipts
-- ---------------------------------------------------------------------------
-- One row per business event Communications has handled (e.g. a Production
-- event id). The event itself stays in its own module.
create table if not exists comms_source_events (
  id uuid primary key,
  business_group_id uuid not null references business_groups(id) on delete cascade,
  source_type text not null,
  record_id uuid,
  outcome text,
  created_at timestamptz not null default now()
);

create table if not exists comms_outbox (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  connection_id uuid references comms_connections(id) on delete set null,
  contact_id uuid references comms_contacts(id) on delete set null,
  conversation_id uuid references comms_conversations(id) on delete set null,
  message_id uuid references comms_messages(id) on delete set null,
  party_id uuid references external_parties(id) on delete set null,
  rule_key text,
  purpose text not null check (purpose in ('automation', 'reply', 'clarification', 'acknowledgment', 'opt_out_confirmation')),
  dedupe_key text not null unique,
  record_type text,
  record_id uuid,
  record_reference text,
  spec jsonb not null,
  status text not null check (status in ('ready', 'submitting', 'submitted', 'failed', 'uncertain', 'suppressed', 'cancelled')),
  reason text,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  next_attempt_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  last_error_code text,
  last_error text,
  provider_message_id text,
  resolved_at timestamptz,
  resolved_by uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists comms_outbox_due on comms_outbox(next_attempt_at) where status = 'ready';
create index if not exists comms_outbox_record on comms_outbox(business_group_id, record_type, record_id);
create index if not exists comms_outbox_attention on comms_outbox(conversation_id) where status in ('failed', 'uncertain') and resolved_at is null;

create table if not exists comms_webhook_receipts (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  sender_id text,
  connection_id uuid references comms_connections(id) on delete set null,
  -- Stable provider identity scoped to the receiving number, e.g. "<phone_number_id>:msg:<wamid>".
  event_key text not null unique,
  kind text not null check (kind in ('message', 'status', 'unknown')),
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'processing', 'processed', 'ignored', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  result text,
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists comms_webhook_receipts_due on comms_webhook_receipts(next_attempt_at) where status in ('pending', 'processing');

create table if not exists comms_audit (
  id uuid primary key default gen_random_uuid(),
  business_group_id uuid not null references business_groups(id) on delete cascade,
  actor_user_id uuid,
  action text not null,
  target_type text,
  target_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists comms_audit_group on comms_audit(business_group_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Atomic operations
-- ---------------------------------------------------------------------------

-- Claims due outbox rows. A row is marked 'submitting' before any provider call;
-- a submitting row whose lease lapsed may already have reached WhatsApp, so it
-- becomes 'uncertain' and is never resent automatically.
create or replace function comms_claim_outbox(p_worker text, p_limit integer, p_lease_seconds integer)
returns setof comms_outbox language plpgsql set search_path = public as $$
begin
  with lapsed as (
    update comms_outbox set status = 'uncertain', reason = 'lease_expired_during_submit',
      lease_owner = null, lease_expires_at = null, updated_at = now()
    where status = 'submitting' and lease_expires_at < now()
    returning message_id
  )
  update comms_messages m set status = 'uncertain', status_detail = 'lease_expired_during_submit', status_updated_at = now()
  from lapsed where m.id = lapsed.message_id and m.status in ('queued', 'submitted');

  return query
  with due as (
    select id from comms_outbox
    where status = 'ready' and next_attempt_at <= now()
    order by next_attempt_at, created_at
    limit greatest(1, least(p_limit, 50))
    for update skip locked
  )
  update comms_outbox o set status = 'submitting', attempts = o.attempts + 1, lease_owner = p_worker,
    lease_expires_at = now() + make_interval(secs => greatest(10, p_lease_seconds)), updated_at = now()
  from due where o.id = due.id
  returning o.*;
end $$;

-- Claims webhook receipts. Processing is idempotent (message/declaration
-- uniqueness), so a lapsed lease is simply reclaimed.
create or replace function comms_claim_webhook_receipts(p_worker text, p_limit integer, p_lease_seconds integer)
returns setof comms_webhook_receipts language plpgsql set search_path = public as $$
begin
  return query
  with due as (
    select id from comms_webhook_receipts
    where (status = 'pending' and next_attempt_at <= now())
       or (status = 'processing' and lease_expires_at < now())
    order by received_at
    limit greatest(1, least(p_limit, 100))
    for update skip locked
  )
  update comms_webhook_receipts r set status = 'processing', attempts = r.attempts + 1, lease_owner = p_worker,
    lease_expires_at = now() + make_interval(secs => greatest(10, p_lease_seconds))
  from due where r.id = due.id
  returning r.*;
end $$;

-- Updates a conversation's summary without lost increments.
create or replace function comms_touch_conversation(
  p_id uuid, p_at timestamptz, p_preview text, p_direction text, p_unread integer, p_needs_action boolean, p_reason text
) returns void language sql set search_path = public as $$
  update comms_conversations set
    last_message_at = greatest(coalesce(last_message_at, p_at), p_at),
    last_preview = case when last_message_at is null or p_at >= last_message_at then left(p_preview, 240) else last_preview end,
    last_direction = case when last_message_at is null or p_at >= last_message_at then p_direction else last_direction end,
    unread_count = unread_count + greatest(0, p_unread),
    needs_action = needs_action or p_needs_action,
    action_reason = case when p_needs_action then p_reason else action_reason end,
    updated_at = now()
  where id = p_id;
$$;

-- Applies a recorded Production receipt to open readiness declarations
-- (oldest first) exactly once per Production event.
create or replace function comms_apply_production_receipt(
  p_event_id uuid, p_group uuid, p_job uuid, p_received numeric
) returns boolean language plpgsql set search_path = public as $$
declare
  remaining numeric := greatest(0, coalesce(p_received, 0));
  d record;
  take numeric;
begin
  insert into comms_source_events(id, business_group_id, source_type, record_id, outcome)
  values (p_event_id, p_group, 'production.receive', p_job, 'applied')
  on conflict (id) do nothing;
  if not found then return false; end if;
  for d in
    select id, quantity, fulfilled_quantity from comms_declarations
    where business_group_id = p_group and job_id = p_job and status = 'confirmed' and closed_at is null
    order by created_at for update
  loop
    exit when remaining <= 0;
    take := least(remaining, d.quantity - d.fulfilled_quantity);
    update comms_declarations set fulfilled_quantity = fulfilled_quantity + take,
      closed_at = case when fulfilled_quantity + take >= quantity then now() else null end,
      updated_at = now()
    where id = d.id;
    remaining := remaining - take;
  end loop;
  return true;
end $$;

-- Production events Communications has not projected yet (catch-up sweep).
create or replace function comms_unprojected_production_events(p_since timestamptz, p_limit integer)
returns table (event_id uuid, event_type text, event_data jsonb, created_at timestamptz, job_id uuid, business_group_id uuid, workspace jsonb)
language sql stable set search_path = public as $$
  select e.id, e.event_type, e.event_data, e.created_at, j.id, j.business_group_id, j.workspace
  from production_job_events e
  join production_jobs j on j.id = e.production_job_id
  where e.event_type in ('issue', 'receive') and j.workspace is not null and e.created_at >= p_since
    and not exists (select 1 from comms_source_events s where s.id = e.id)
  order by e.created_at
  limit greatest(1, least(p_limit, 200));
$$;

-- Inbox rows for one business.
create or replace function comms_inbox(p_group uuid, p_needs_action boolean, p_query text, p_limit integer)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.sort_at desc nulls last), '[]'::jsonb) from (
    select c.id, c.module, c.last_message_at, c.last_preview, c.last_direction, c.unread_count, c.needs_action,
      c.action_reason, c.seen_at, coalesce(c.last_message_at, c.created_at) sort_at,
      k.id contact_id, k.match_status, k.consent_status, k.party_kind, k.profile_name, k.wa_phone,
      p.id party_id, p.name party_name, p.party_type,
      sp.name suggested_party_name,
      (select jsonb_build_object('record_id', l.record_id, 'reference', l.reference, 'record_type', l.record_type)
         from comms_record_links l where l.conversation_id = c.id order by l.created_at desc limit 1) linked,
      (select jsonb_build_object('id', d.id, 'status', d.status, 'declared_quantity', d.declared_quantity, 'quantity', d.quantity,
                                 'unit', d.unit, 'job_reference', d.job_reference, 'job_id', d.job_id, 'created_at', d.created_at)
         from comms_declarations d where d.conversation_id = c.id and d.shop_seen_at is null and d.status <> 'cancelled'
         order by d.created_at desc limit 1) declaration,
      (select count(*) from comms_outbox o where o.conversation_id = c.id and o.status in ('failed', 'uncertain') and o.resolved_at is null) attention
    from comms_conversations c
    join comms_contacts k on k.id = c.contact_id
    left join external_parties p on p.id = k.party_id and k.match_status = 'verified'
    left join external_parties sp on sp.id = k.suggested_party_id
    where c.business_group_id = p_group
      and (not p_needs_action or c.needs_action or c.unread_count > 0
           or exists (select 1 from comms_outbox o where o.conversation_id = c.id and o.status in ('failed', 'uncertain') and o.resolved_at is null))
      and (coalesce(p_query, '') = '' or lower(concat_ws(' ', p.name, k.profile_name, c.last_preview,
            (select string_agg(l.reference, ' ') from comms_record_links l where l.conversation_id = c.id))) like '%' || lower(p_query) || '%')
    order by coalesce(c.last_message_at, c.created_at) desc
    limit greatest(1, least(p_limit, 200))
  ) x;
$$;

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['comms_connections', 'comms_contacts', 'comms_conversations', 'comms_messages',
    'comms_record_links', 'comms_declarations', 'comms_automation_rules', 'comms_templates',
    'comms_source_events', 'comms_outbox', 'comms_webhook_receipts', 'comms_audit'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on table %I to service_role', t);
  end loop;
end $$;

revoke all on function comms_claim_outbox(text, integer, integer) from public, anon, authenticated;
revoke all on function comms_claim_webhook_receipts(text, integer, integer) from public, anon, authenticated;
revoke all on function comms_touch_conversation(uuid, timestamptz, text, text, integer, boolean, text) from public, anon, authenticated;
revoke all on function comms_apply_production_receipt(uuid, uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function comms_unprojected_production_events(timestamptz, integer) from public, anon, authenticated;
revoke all on function comms_inbox(uuid, boolean, text, integer) from public, anon, authenticated;
grant execute on function comms_claim_outbox(text, integer, integer) to service_role;
grant execute on function comms_claim_webhook_receipts(text, integer, integer) to service_role;
grant execute on function comms_touch_conversation(uuid, timestamptz, text, text, integer, boolean, text) to service_role;
grant execute on function comms_apply_production_receipt(uuid, uuid, uuid, numeric) to service_role;
grant execute on function comms_unprojected_production_events(timestamptz, integer) to service_role;
grant execute on function comms_inbox(uuid, boolean, text, integer) to service_role;

notify pgrst, 'reload schema';
