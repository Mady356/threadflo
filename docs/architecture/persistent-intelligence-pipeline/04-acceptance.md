# Acceptance

`npm run test:persistent-intelligence` runs three files:

| File | What it proves |
| --- | --- |
| `scripts/provider-normalizers/lifecycle-tests.mts` | Reauthorization, consent purge, stale deletion, tenant boundary, missing ack, ambiguous normalizer, held head-of-line. Uses the simulator. |
| `scripts/provider-normalizers/report-semantics-tests.mts` | Empty data is not zero. Mixed currency is not summed. COD and missing gateway coverage are not unpaid. |
| `scripts/provider-normalizers/persistent-acceptance.mts` | Collector, Connect database, outbox, database transport, normalizer, canon functions, and `readMerchantReports` on a local disposable Postgres cluster. |

The database run compares sales, inventory, payment status, settlements, delivery, and identity review with `lib/provider-normalizers/fixtures/golden-results.json`. Those figures were prepared from the fixtures. They are synthetic.

The same run also checks collector restart, worker restart, duplicate observation, lost acknowledgement, an older source version, account reconnection without a new identity, revocation, a later consent, privacy purge, `pg_dump` / `pg_restore`, a second business, and a products-only collection that must not report zero sales. `commit_delivery` of a tombstoned source version raises `purged_data_cannot_be_restored`.

`connect_projection` cannot select `research.connections`. `canon_projection` cannot select `canon.worker_snapshots` or `canon.projection_versions`. Both roles execute the security-definer functions.

`npm run test:provider-normalizers` still runs the in-memory acceptance. That file is not the persistent proof.
