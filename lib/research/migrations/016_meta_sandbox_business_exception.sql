-- Dedicated research database only. Owner-approved waiver of the Meta business-portfolio match for one
-- app-owned sandbox ad account. Meta returns an ad account's business/owner fields only to tokens holding
-- business_management (which the adapter forbids), and a sandbox account cannot join a portfolio. The waiver
-- must name the exact approved account, exists only for meta.ads, and is immutable like the rest of the row
-- (preserve_trial_scope compares the whole row).
alter table research.trial_provider_approvals
  add column business_check_exception text,
  add constraint trial_business_check_exception check (business_check_exception is null
    or (provider = 'meta.ads' and business_check_exception = 'meta-sandbox:' || external_account_id));

drop function research.trial_worker_policy(uuid,text,text,text);
create function research.trial_worker_policy(t uuid, p text, ref text, version text)
returns table(provider text, account_id text, origin text, auth_origin text, datasets text[], start_date text, end_date text,
              enrollment_open boolean, connection_id uuid, broad_exception text, business_exception text)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select provider, external_account_id, provider_origin, identity_origin, datasets, collection_start::text, collection_end::text,
         coalesce(enroll_until > statement_timestamp(), false), research_connection_id, broad_credential_exception, business_check_exception
    from research.active_trial(t,p,ref,version,false)
$$;
revoke all on function research.trial_worker_policy(uuid,text,text,text) from public;
grant execute on function research.trial_worker_policy(uuid,text,text,text) to research_worker;

update research.store_meta set value='16' where key='schema_version';
