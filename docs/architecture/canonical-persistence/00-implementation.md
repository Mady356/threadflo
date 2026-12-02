# Canonical persistence

This is a local, migration-ready database for canonical projection. It is not installed, not on the operational migration chain, and not merchant-ready. Loading the schema is not approval to adopt stock, money, or historical data.

Apply these two files, in order, to a disposable database:

1. `lib/canonical/draft-schema/001_canon_draft.sql`
2. `lib/canonical/persistence/002_transactions.sql`

Do not copy either file into `supabase/migrations`.

## Where records live

Connect keeps the original provider payload. `research.evidence_source` is how a worker reads it. This database stores the normalized observation.

| Stored here | Table |
| --- | --- |
| Provider account | `canon.provider_accounts` |
| Scoped identity and its generation | `canon.external_identities` |
| Connection sighting | `canon.identity_sightings` |
| Normalized observation and its history | `canon.projection_versions.normalized_body` |
| Current observed entity | `canon.observed_entities` |
| Current-state pointer | `canon.projection_current` |
| Delivery receipt | `canon.transport_inbox`, `canon.projection_receipts` |
| Normalization issue | `canon.normalization_issues` |
| Consent grant, revocation, expiry, purge | `canon.consent_lineage` |
| Consent and tenant tombstones | `canon.privacy_tombstones` |
| Relationship and allocation | `canon.entity_links`, `canon.link_allocations` |
| Authority and intelligence | `canon.authority_policies`, `canon.intelligence_results` |

There is no raw payload column. A normalized evidence reference is the source version id, payload hash, and normalized body on the version row.

`canon.project_delivery` creates generation 1 when an identity is first seen and then attaches later observations to the current generation. It does not supersede or recycle an identifier. Reuse after a superseded generation still needs an explicit decision outside this transaction.

## What one call does

`canon.project_delivery(jsonb)` runs inside the caller's transaction. It does not commit. The caller commits on `applied`, `freshness`, and `replay`, and rolls back on `refused` or `conflict` if the function wrote anything. A raised database error rolls the transaction back and leaves no receipt.

For one observation or deletion the function:

1. Validates the business and delivery id.
2. Locks that delivery for the transaction.
3. Returns the stored receipt when the same delivery is repeated.
4. Refuses a tenant tombstone, synthetic evidence, a blocked consent, and a tombstoned source version.
5. Resolves one scoped identity per record.
6. Inserts every normalized record from that delivery.
7. Refreshes each identity's current pointer from source time, then version number inside one source record, then observation time.
8. Stores normalization issues and one destination receipt.

An order, its lines, and a refund in the same delivery share one receipt and one commit. A second order that uses the same normalizer gets its own identity and does not replace the first. A repeated observation of an unchanged source version refreshes freshness and does not insert another version.

Privacy events are the same function. Revocation and retention expiry block that consent id. A later consent id on the same account can store a newly collected source version. A privacy purge tombstones the source versions collected under that consent, and a new consent cannot bring those versions back. A tenant purge blocks that business only. None of these statements write sales, inventory, purchase, production, or accounting tables.

## Roles

| Role | May | May not |
| --- | --- | --- |
| `canon_projection` | Execute `canon.project_delivery` | Table writes, operational tables, `canon.commit_delivery` |
| `canon_report_reader` | `canon.open_report`, select `canon.merchant_current` | Base tables |
| `canon_reviewer` | `canon.open_report`, `canon.decide_link` | Verify a probabilistic link |
| `canon_privacy` | `canon.project_delivery`, `canon.reapply_tombstones` | Operational tables |

`canon.open_report` and `canon.read_projection` require the authenticated database login to have the requested business in `canon.business_access`. The report view uses the transaction-local business setting and verifies the same login grant. Functions use `search_path = canon, pg_temp`. There is no `service_role` grant.
