-- Dedicated research database only. Extends the owner-only first-trial authority from Tally and Zoho
-- to five more reviewed providers. Each provider keeps an exact account format, a fixed origin and a
-- provider-specific verified-binding check. No generic live switch is added.

alter table research.trial_provider_approvals
  add column broad_credential_exception text
    check (broad_credential_exception is null or length(btrim(broad_credential_exception)) between 6 and 200);

do $$ declare c record; begin
  for c in select conname from pg_constraint
    where conrelid = 'research.trial_provider_approvals'::regclass and contype = 'c'
      and conname <> 'trial_provider_approvals_broad_credential_exception_check'
  loop execute format('alter table research.trial_provider_approvals drop constraint %I', c.conname); end loop;
end $$;

alter table research.trial_provider_approvals
  add constraint trial_provider_known check (provider in ('tally.bridge','shopify.research','razorpay.research','shiprocket','delhivery.staging','meta.ads')
    or provider ~ '^zoho[.]books[.](in|com|eu|au|jp|ca|sa|ae)$'),
  add constraint trial_account_length check (length(btrim(external_account_id)) between 1 and 100),
  add constraint trial_origin_https check (provider_origin ~ '^https://[a-z0-9.-]+$' and (identity_origin is null or identity_origin ~ '^https://[a-z0-9.-]+$')),
  add constraint trial_datasets_present check (cardinality(datasets) > 0),
  add constraint trial_enroll_before_expiry check (enroll_until is null or enroll_until <= expires_at),
  add constraint trial_company_guid check (company_guid is null or company_guid ~ '^[A-Za-z0-9-]{1,100}$'),
  add constraint trial_window check ((collection_start is null and collection_end is null) or
    (collection_start is not null and collection_end is not null and collection_start <= collection_end)),
  add constraint trial_device_fields check (case when provider = 'tally.bridge'
    then erp_connection_id is not null and device_id is not null and company_guid is not null and tally_as_of is not null
    else erp_connection_id is null and device_id is null and company_guid is null and tally_as_of is null end),
  -- A token whose read-only scope cannot be proven needs an explicit owner exception, and only then.
  add constraint trial_broad_exception check ((provider in ('shiprocket','delhivery.staging')) = (broad_credential_exception is not null)),
  add constraint trial_provider_shape check (case
    when provider = 'tally.bridge' then research_connection_id is not null and company_guid = external_account_id
      and tally_as_of >= date '1900-01-01' and identity_origin is null and enroll_until is null and collection_start is null
    when provider like 'zoho.books.%' then identity_origin is not null and external_account_id ~ '^[0-9]{1,30}$'
    when provider = 'shopify.research' then external_account_id ~ '^gid://shopify/Shop/[0-9]{1,20}$'
      and provider_origin ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.]myshopify[.]com$' and identity_origin = provider_origin
    when provider = 'razorpay.research' then external_account_id ~ '^acc_[A-Za-z0-9]{6,40}$'
      and provider_origin = 'https://api.razorpay.com' and identity_origin = 'https://auth.razorpay.com'
    when provider = 'shiprocket' then external_account_id ~ '^[0-9]{1,20}$'
      and provider_origin = 'https://apiv2.shiprocket.in' and identity_origin is null
    when provider = 'delhivery.staging' then length(btrim(external_account_id)) between 1 and 100
      and provider_origin = 'https://staging-express.delhivery.com' and identity_origin is null and collection_start is null
    when provider = 'meta.ads' then external_account_id ~ '^act_[0-9]{1,30}$'
      and provider_origin = 'https://graph.facebook.com' and identity_origin is null
  end);

-- Filling a verified connection remains the one permitted transition. Each provider states what a
-- verified first-trial enrollment looks like; anything broader needs a new, separately reviewed approval.
create or replace function research.preserve_trial_scope() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if (to_jsonb(new) - array['revoked_at','expires_at','research_connection_id']) <>
     (to_jsonb(old) - array['revoked_at','expires_at','research_connection_id'])
     or (new.research_connection_id is distinct from old.research_connection_id
          and (old.provider='tally.bridge' or old.research_connection_id is not null or new.research_connection_id is null))
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
     or new.expires_at > old.expires_at
  then raise exception 'replace the revoked first-trial approval to change its scope' using errcode='42501';
  end if;
  if new.research_connection_id is distinct from old.research_connection_id and not exists (
    select from research.connections c where c.id=new.research_connection_id and c.tenant_id=new.tenant_id
      and c.provider=new.provider and c.external_account_id=new.external_account_id and c.adapter_version=new.adapter_version
      and c.status='active' and case
        when new.provider like 'zoho.books.%' then c.granted_permissions=array['ZohoBooks.settings.READ']
        when new.provider='shopify.research' then cardinality(c.granted_permissions) > 0
          and c.granted_permissions <@ array['read_products','read_orders','read_locations','read_inventory']
        when new.provider='razorpay.research' then c.granted_permissions=array['read_only']
        when new.provider='meta.ads' then 'ads_read'=any(c.granted_permissions)
          and c.granted_permissions <@ array['ads_read','public_profile']
        when new.provider in ('shiprocket','delhivery.staging') then cardinality(c.granted_permissions)=0
        else false end)
  then raise exception 'the approved provider identity enrollment was not confirmed' using errcode='42501';
  end if;
  return new;
end $$;

-- Live intent for every trial provider requires a broker-verified researcher.
create or replace function research.capture_trial_intent() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare provider_id text;
begin
  if tg_table_name='import_runs' then
    select c.provider,c.credential_epoch into provider_id,new.intent_credential_epoch
      from research.connections c where c.id=new.connection_id and c.tenant_id=new.tenant_id;
  else
    provider_id := new.provider;
    if new.kind='revoke' then return new; end if;
  end if;
  if (provider_id in ('tally.bridge','shopify.research','razorpay.research','shiprocket','delhivery.staging','meta.ads')
      or provider_id like 'zoho.books.%')
    and not exists (select from research.store_meta where key='fixture_identity')
    and not exists (select from pg_namespace n where n.nspname='research' and pg_has_role(session_user,n.nspowner,'MEMBER'))
    and not exists (select from research.actor_transactions a where a.transaction_id=pg_current_xact_id_if_assigned()
      and a.backend_id=pg_backend_pid() and a.researcher_id=new.requested_by and a.expires_at > statement_timestamp())
  then raise exception 'research provider intent requires a verified researcher' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function research.capture_trial_intent() from public;

-- The worker policy now names its provider and any owner-approved credential exception.
drop function research.trial_worker_policy(uuid,text,text,text);
create function research.trial_worker_policy(t uuid, p text, ref text, version text)
returns table(provider text, account_id text, origin text, auth_origin text, datasets text[], start_date text, end_date text,
              enrollment_open boolean, connection_id uuid, broad_exception text)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select provider, external_account_id, provider_origin, identity_origin, datasets, collection_start::text, collection_end::text,
         coalesce(enroll_until > statement_timestamp(), false), research_connection_id, broad_credential_exception
    from research.active_trial(t,p,ref,version,false)
$$;
revoke all on function research.trial_worker_policy(uuid,text,text,text) from public;
grant execute on function research.trial_worker_policy(uuid,text,text,text) to research_worker;

update research.store_meta set value='15' where key='schema_version';
