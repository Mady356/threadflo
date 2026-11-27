# 03 Database schema and identity model

Migrations: [`001_research_foundation.sql`](../../../lib/research/migrations/001_research_foundation.sql) and [`002_hosts_pending_versions.sql`](../../../lib/research/migrations/002_hosts_pending_versions.sql). Migration 002 adds:

- `connections.account_host`, unique per tenant and provider;
- `connections.discovered_datasets`;
- `import_runs.pending_cursor` and `pending_since`;
- `comparison_results.left_version_ids` and `right_version_ids`. It applies **only** to the database named by `RESEARCH_DATABASE_URL`. It is deliberately not in `supabase/migrations`, and no hosted migration was applied.

## Isolation

- A separate PostgreSQL database with schema `research`. `research.store_meta` marks it (`store = threadflo_research`). `db.ts` refuses a pool when:
  - the URL's host contains the operational Supabase project ref (from `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_DB_URL` or `DATABASE_URL`), or the URL equals `DATABASE_URL`;
  - the database lacks the marker, or also contains `public.businesses` (an operational database);
  - it runs in production as a superuser.
- Roles: `research_app` is used by the web process; `research_worker` is used by collection and is a member of `research_app`. Both are NOLOGIN. Production uses two LOGIN roles granted to them (see [05](05-security.md)).
- Development and tests use throwaway local PostgreSQL 17 clusters: `.research-dev/` for the Explorer, temp directories for tests and benchmarks. For a separately authorized research environment, set `RESEARCH_DATABASE_URL` to its own database and run `npm run research:admin -- migrate`.

## Tables (suggested names kept, prefixed by schema)

| Table | Purpose | Key identity |
|---|---|---|
| `researchers` | research identities mapped from Threadflo user ids | `external_user_id` unique |
| `tenants` | research tenant = one authorized business, with consent reference, consent time and retention date | `id` |
| `grants` | explicit per-tenant scopes: read, import, export, sensitive, manage, delete; plus granted_by, reason, expiry and revocation | `(researcher_id, tenant_id)` |
| `connections` | provider account per tenant; encrypted credentials; status; granted permissions | `(tenant_id, provider, external_account_id)` |
| `oauth_states` | single-use, 10-minute, researcher-bound OAuth state with PKCE verifier | `state_hash` |
| `datasets` | provider dataset per connection, or one uploaded file sheet; descriptor snapshot; sync token; last complete run | `(connection_id, dataset_key)` |
| `import_runs` | collection jobs with lease, attempts, counts, issues and status | one live run per dataset (partial unique index) |
| `import_checkpoints` | append-only page commits: cursor in/out, page hash, record count | `(run_id, seq)`, `(run_id, cursor_hash)` |
| `source_records` | logical source object | `(dataset_id, object_type, external_id)` |
| `record_versions` | immutable content versions: lossless jsonb payload, hash, completeness, source timestamps, changed paths, provenance | `(record_id, version_no)` |
| `record_observations` | every sighting of a version by a run (scan provenance) | `(version_id, run_id)` |
| `documents` | original bytes (bytea), sha256, origin, extraction status | `(connection_id, sha256)` |
| `field_profiles` | profile snapshots, kept as history | `id` |
| `comparisons`, `comparison_results` | comparison configuration, dataset markers, summary, candidate rows | `(comparison_id, seq)` |
| `audit_events` | append-only actions; no payload values | `id` |

Every tenant-owned table carries `tenant_id` so row-level security can filter it without a join.

## Identity model

Connection-specific hosts, such as a Shopify shop domain, are part of a connection's identity. A host is unique per tenant and provider. An account cannot be re-bound to a different host, and the provider must confirm the host on every validation.

`external_id` is unique within its **dataset**. A dataset belongs to exactly one connection, and a connection is one `(tenant, provider, external account)`. So the same external id in two businesses, two accounts, two providers or two datasets gives separate logical records. Test A03 covers this with the same storefront account connected to two tenants.

## Per-record fields

| Required | Where |
|---|---|
| Business or research tenant | `tenant_id` |
| Provider, external account | via `connection_id` (`provider`, `external_account_id`) |
| Dataset, object type | `dataset_id`, `object_type` |
| Stable external id | `external_id` (text; leading zeros and large digits kept) |
| Original payload | `record_versions.payload` (jsonb, lossless) |
| Source created/modified | `source_created_at`, `source_updated_at` (the original text stays in the payload) |
| Retrieval timestamp | `first_observed_at` plus `record_observations.observed_at` |
| Import run | `first_run_id`, observations |
| Payload hash | `payload_hash` (sha256 of canonical JSON, see [06](06-completeness-and-versioning.md)) |
| Source version | `source_version` |
| Completeness and provenance | `completeness`, `provenance` |
| API version | `api_version` |

**Lossless values.** `parseLossless` keeps any number whose text would not round-trip, and any integer outside ±2^53, as `RawNumber(source)`. jsonb `numeric` keeps the digits and scale (`1.50` stays `1.50`). The pg type parser re-reads jsonb losslessly. Browsers receive `{"$rawNumber":"…"}` so the UI never rounds. Missing keys and explicit `null` are different in jsonb, and profiling reports them separately.

## Index strategy and query patterns

| Query | Index |
|---|---|
| Record page or keyset scan of a dataset (Explorer, profiling, comparison) | `source_records_dataset_page (dataset_id, id)` |
| Look up an identifier across a tenant | `source_records_external (tenant_id, external_id)` |
| Load versions of records in a page (versioning) | `record_versions_record (record_id, completeness_rank, version_no desc)` |
| Distinct records of a run, dedupe of sightings | `record_observations_run (run_id, record_id)`, unique `(version_id, run_id)` |
| Worker claim | `import_runs_claim (next_attempt_at) where status in (queued, running)` |
| Run history | `import_runs_dataset (dataset_id, created_at desc)` |
| Latest profile; comparison rows by category | `field_profiles_dataset`, `comparison_results_category` |

Explorer free-text search scans `payload::text`. That is acceptable at research scale (see benchmark) and deliberately not indexed yet. Add a trigram or jsonb_path index only after real query patterns are known.

## Retention and migration approach

- `tenants.retention_until`: the worker runs `research.apply_retention()` hourly and purges expired tenants. This is audited with a null actor.
- `research.purge(tenant, connection?)` is the only delete path. It needs the `delete` scope, removes all research rows in that scope (records, versions, documents, profiles, comparisons, runs, checkpoints) and keeps a payload-free audit event. Versions, checkpoints and audit rows are otherwise immutable: an `UPDATE` or `DELETE` raises an error even for the database owner.
- Migrations are numbered files in `lib/research/migrations/`, applied in order inside a transaction and recorded in `public.research_migrations` of the research database (`npm run research:admin -- migrate`). Never edit an applied file; add `002_…`.
