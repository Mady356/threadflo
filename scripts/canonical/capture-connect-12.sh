#!/bin/sh
# Emit Connect 1.2 envelopes from Agent 1's migrations and the observation trigger.
# Writes lib/canonical/fixtures/connect-1.2-envelopes.json. Does not touch a hosted database.
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
sha=647ff7a76d2c1b7452280c1b6f55e38a78966e9e
work=$(mktemp -d /tmp/canon-connect-XXXX)
out="$root/lib/canonical/fixtures/connect-1.2-envelopes.json"
port=54341
cleanup() {
  pg_ctl -D "$work/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
git -C "$root" archive "$sha" lib/research/migrations | tar -x -C "$work"
initdb -D "$work/data" -U postgres -A trust --no-sync >/dev/null
pg_ctl -D "$work/data" -o "-p $port -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp" -l "$work/log" -w start >/dev/null
psql -h /tmp -p "$port" -U postgres -d postgres -v ON_ERROR_STOP=1 -c "create database connect12"
for file in "$work"/lib/research/migrations/*.sql; do
  psql -h /tmp -p "$port" -U postgres -d connect12 -v ON_ERROR_STOP=1 -f "$file" >/dev/null
done
psql -h /tmp -p "$port" -U postgres -d connect12 -v ON_ERROR_STOP=1 <<'SQL'
update research.store_meta set value = 'connect' where key = 'integration_environment';
insert into research.researchers(external_user_id, display_name) values ('canon-capture', 'Canon capture') returning id \gset researcher_
insert into research.tenants(label, consent_reference, consent_recorded_at, operational_business_id)
values ('Synthetic capture', 'SYNTHETIC-CAPTURE', now(), '11111111-1111-4111-8111-111111111111') returning id \gset tenant_
insert into research.grants(researcher_id, tenant_id, scopes, granted_by, reason)
values (:'researcher_id', :'tenant_id', '{read,import,export,sensitive,manage,delete}', 'capture', 'synthetic');

insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by)
values (:'tenant_id', 'shopify', '1', '1', 'shop_a', 'Shop A', 'api_key', :'researcher_id') returning id \gset shop_
insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor)
values (:'tenant_id', :'shop_id', 'orders', '{"identity":{"scope":"account"},"businessCapabilities":[{"capability":"commerce.orders","support":"declared"}]}');
insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by)
values (:'tenant_id', '11111111-1111-4111-8111-111111111111', 'shopify', 'shop_a', '{orders}', '{commerce.orders}', 'orders', '2027-12-31', '1', 'capture');

insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by)
values (:'tenant_id', 'synthetic.ledger', '1', '1', 'syn-company-0001', 'Synthetic', 'api_key', :'researcher_id') returning id \gset syn_
insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor)
values (:'tenant_id', :'syn_id', 'vouchers', '{"identity":{"scope":"account"},"businessCapabilities":[{"capability":"accounting.books","support":"declared"}]}');
insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by)
values (:'tenant_id', '11111111-1111-4111-8111-111111111111', 'synthetic.ledger', 'syn-company-0001', '{vouchers}', '{accounting.books}', 'books', '2027-12-31', '1', 'capture');

insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by)
values (:'tenant_id', 'tally.bridge', '1', '1', 'company-guid', 'Tally', 'api_key', :'researcher_id') returning id \gset tally_
insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor)
values (:'tenant_id', :'tally_id', 'vouchers', '{"identity":{"scope":"parent"},"businessCapabilities":[{"capability":"accounting.books","support":"declared"}]}');
insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by)
values (:'tenant_id', '11111111-1111-4111-8111-111111111111', 'tally.bridge', 'company-guid', '{vouchers}', '{accounting.books}', 'books', '2027-12-31', '1', 'capture');

insert into research.connections(tenant_id, provider, adapter_version, contract_version, external_account_id, display_name, auth_method, created_by)
values (:'tenant_id', 'file.upload', '1', '1', 'file-opening', 'Opening file', 'api_key', :'researcher_id') returning id \gset file_
insert into research.datasets(tenant_id, connection_id, dataset_key, descriptor)
values (:'tenant_id', :'file_id', 'file:opening-stock', '{"identity":{"scope":"dataset"},"businessCapabilities":[{"capability":"commerce.catalog","support":"declared"}]}');
insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by)
values (:'tenant_id', '11111111-1111-4111-8111-111111111111', 'file.upload', 'file-opening', '{file:opening-stock}', '{commerce.catalog}', 'file', '2027-12-31', '1', 'capture');

insert into research.import_runs(tenant_id, connection_id, dataset_id, mode, status, requested_by, finished_at)
select d.tenant_id, d.connection_id, d.id, 'full', 'completed', :'researcher_id', now() from research.datasets d;
SQL
psql -h /tmp -p "$port" -U postgres -d connect12 -v ON_ERROR_STOP=1 <<'SQL'
insert into research.source_records(tenant_id, connection_id, dataset_id, object_type, external_id)
select d.tenant_id, d.connection_id, d.id, 'order', 'gid://shopify/Order/1'
from research.datasets d join research.connections c on c.id = d.connection_id
where c.provider = 'shopify';
insert into research.source_records(tenant_id, connection_id, dataset_id, object_type, external_id)
select d.tenant_id, d.connection_id, d.id, 'order', 'gid://shopify/Order/2'
from research.datasets d join research.connections c on c.id = d.connection_id
where c.provider = 'shopify';
insert into research.source_records(tenant_id, connection_id, dataset_id, object_type, external_id)
select d.tenant_id, d.connection_id, d.id, 'voucher', 'syn-1'
from research.datasets d join research.connections c on c.id = d.connection_id
where c.provider = 'synthetic.ledger';
insert into research.source_records(tenant_id, connection_id, dataset_id, object_type, external_id)
select d.tenant_id, d.connection_id, d.id, 'bill', 'ledger_1:bill_9'
from research.datasets d join research.connections c on c.id = d.connection_id
where c.provider = 'tally.bridge';
insert into research.source_records(tenant_id, connection_id, dataset_id, object_type, external_id)
select d.tenant_id, d.connection_id, d.id, 'spreadsheet_row', '1'
from research.datasets d join research.connections c on c.id = d.connection_id
where c.provider = 'file.upload';

insert into research.record_versions(tenant_id, record_id, version_no, completeness, completeness_rank, payload, payload_hash, payload_bytes, source_updated_at, provenance)
select r.tenant_id, r.id, 1, 'detail', 3, '{"fixture":true}'::jsonb, 'hash-' || r.external_id, 16, '2026-11-03T00:00:00Z',
  case when c.provider = 'tally.bridge' then '{"parentGuid":"ledger_1"}'::jsonb else '{}'::jsonb end
from research.source_records r join research.connections c on c.id = r.connection_id;
insert into research.record_versions(tenant_id, record_id, version_no, completeness, completeness_rank, payload, payload_hash, payload_bytes, source_updated_at, provenance)
select r.tenant_id, r.id, 2, 'detail', 3, '{"fixture":"revision"}'::jsonb, 'hash-file-rev', 18, '2026-11-05T00:00:00Z', '{}'::jsonb
from research.source_records r join research.connections c on c.id = r.connection_id
where c.provider = 'file.upload';
update research.source_records r set current_version_id = v.id, state_version_id = v.id
from research.record_versions v
where v.record_id = r.id and v.version_no = 1;

insert into research.record_observations(tenant_id, record_id, version_id, run_id, observed_at)
select r.tenant_id, r.id, v.id, run.id, '2026-11-04T00:00:00Z'
from research.source_records r
join research.record_versions v on v.record_id = r.id and v.version_no = 1
join research.import_runs run on run.dataset_id = r.dataset_id;
insert into research.record_observations(tenant_id, record_id, version_id, run_id, observed_at)
select r.tenant_id, r.id, v.id, run.id, '2026-11-05T00:00:00Z'
from research.source_records r
join research.connections c on c.id = r.connection_id and c.provider = 'file.upload'
join research.record_versions v on v.record_id = r.id and v.version_no = 2
join research.import_runs run on run.dataset_id = r.dataset_id;

update research.source_records r set source_state = 'cancelled'
from research.connections c where c.id = r.connection_id and c.provider = 'shopify' and r.external_id = 'gid://shopify/Order/2';
update research.source_records r set source_state = 'deleted'
from research.connections c where c.id = r.connection_id and c.provider = 'shopify' and r.external_id = 'gid://shopify/Order/2';
SQL
psql -h /tmp -p "$port" -U postgres -d connect12 -v ON_ERROR_STOP=1 <<'SQL'
insert into research.merchant_consents(tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, consent_version, granted_by, granted_at)
select tenant_id, business_id, provider, account_id, datasets, capabilities, purpose, retention_until, '2', granted_by, granted_at + interval '1 minute'
from research.merchant_consents where provider = 'shopify' and consent_version = '1';
begin;
select set_config('research.actor', (select id::text from research.researchers where external_user_id = 'canon-capture'), true);
select research.revoke_merchant_consent(id, 'capture') from research.merchant_consents where provider = 'shopify' and consent_version = '1';
commit;
insert into research.record_versions(tenant_id, record_id, version_no, completeness, completeness_rank, payload, payload_hash, payload_bytes, source_updated_at)
select r.tenant_id, r.id, 2, 'detail', 3, '{"fixture":"reconnect"}'::jsonb, 'hash-reconnect', 20, '2026-11-08T00:00:00Z'
from research.source_records r join research.connections c on c.id = r.connection_id
where c.provider = 'shopify' and r.external_id = 'gid://shopify/Order/1';
insert into research.record_observations(tenant_id, record_id, version_id, run_id, observed_at)
select r.tenant_id, r.id, v.id, run.id, '2026-11-08T00:00:00Z'
from research.source_records r
join research.connections c on c.id = r.connection_id and c.provider = 'shopify' and r.external_id = 'gid://shopify/Order/1'
join research.record_versions v on v.record_id = r.id and v.version_no = 2
join research.import_runs run on run.dataset_id = r.dataset_id;
update research.merchant_consents set retention_until = current_date - 1
where provider = 'synthetic.ledger' and purged_at is null;
select research.apply_consent_retention();
insert into research.tenants(label, consent_reference, consent_recorded_at, operational_business_id, retention_until)
values ('Purge tenant', 'SYNTHETIC-PURGE', now(), '22222222-2222-4222-8222-222222222222', current_date - 1);
select research.apply_retention();
SQL
psql -h /tmp -p "$port" -U postgres -d connect12 -v ON_ERROR_STOP=1 -At -c "select jsonb_pretty(jsonb_build_object('sourceCommit', '$sha', 'emittedBy', 'research.evidence_outbox', 'envelopes', coalesce(jsonb_agg(envelope order by id), '[]'::jsonb))) from research.evidence_outbox" > "$out"
echo "wrote $out"
