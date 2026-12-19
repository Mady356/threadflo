-- Research store v2: connection-specific hosts, account-dependent datasets, asynchronous pending reads,
-- and version-pinned comparison results. Applies only to the research database.

alter table research.connections add column account_host text, add column discovered_datasets jsonb;
-- One provider host belongs to one account per tenant; a host cannot silently move to another account.
create unique index connections_host_unique on research.connections(tenant_id, provider, account_host) where account_host is not null;
grant select (account_host, discovered_datasets) on research.connections to research_app;
grant update (discovered_datasets) on research.connections to research_app;

alter table research.import_runs add column pending_cursor jsonb, add column pending_since timestamptz;

-- Results keep the exact versions compared, so they stay interpretable after source records change.
alter table research.comparison_results
  add column left_version_ids uuid[] not null default '{}',
  add column right_version_ids uuid[] not null default '{}';

update research.store_meta set value = '2' where key = 'schema_version';
