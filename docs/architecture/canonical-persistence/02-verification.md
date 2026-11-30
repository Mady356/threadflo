# Verification

Checked on a disposable PostgreSQL 17 cluster created with `initdb`. The cluster was removed after the run. No hosted database, merchant data, or operational migration was used.

`scripts/canonical/architecture-verification.ts` passed 32 checks. Those checks cover the in-memory contract and confirm the draft SQL stays out of `supabase/migrations`.

`scripts/canonical/persistence-verification.mts` passed 20 checks against `001_canon_draft.sql` and `002_transactions.sql`:

| Check | Result |
| --- | --- |
| One delivery stores an order and a line under one receipt | Two version rows, two current pointers, no raw payload column |
| A second order using the same normalizer | The first order's current source version stays |
| A second provider account with the same external id | Two identities |
| Equal source time on two source records | Current selection `ambiguous`, source version null |
| Synthetic delivery and a prefixed Tally native id | Refused, no version row |
| Same delivery again, then a different receipt | Replay, then conflict |
| Unchanged source version | Freshness, version count unchanged |
| Different hash for a stored source version | Conflict, no receipt |
| Commit, then roll back a new delivery | No inbox row |
| Older source time after a newer one | Current pointer unchanged, older row out of order |
| Cancellation, then deletion | State `deleted`, prior states `present, cancelled` |
| Revocation, then the same consent, then a new consent and a new source version | Blocked, then applied. The old source version is `not_new_collection` |
| Consent purge, restore by reinsert, later new source version | Reinsert raises `purged_version`. The new version applies |
| Tenant purge | That business is blocked. Another business still applies |
| Report session for the other business | Its rows are visible. The first business is not. A mismatched `open_report` raises. The report role cannot select `projection_current` |
| `canon_projection` insert into `public.sales_visits` | Permission denied. The function body names no operational ledger |
| Two concurrent deliveries | Both apply. A second allocation of 50 on top of 60 against a cap of 100 raises `allocation_exceeds_source` |
| Retention expiry | That consent is blocked. Clearing `purged_at` and calling `reapply_tombstones` marks the tenant-purged rows again |
| `canon_projection` calls `project_delivery` | Applied. `commit_delivery` is permission denied |
| Probabilistic `decide_link` to verified | Raises `probabilistic_not_verified` |

These checks show the transaction and lifecycle behavior on a local database. They do not show merchant accuracy, and they do not authorize installation.
