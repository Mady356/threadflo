-- Preserve the history of previously issued research approvals and close their authority.
update research.trial_provider_approvals
set revoked_at = statement_timestamp()
where business_check_exception is not null and revoked_at is null;

alter table research.trial_provider_approvals
  add constraint trial_requires_business_verification
  check (business_check_exception is null or revoked_at is not null);

update research.store_meta set value = '17' where key = 'schema_version';
