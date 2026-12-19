# Persistent projection

The worker calls `canon.project_delivery(jsonb)` in `lib/canonical/persistence/002_transactions.sql`. This draft stays outside the operational migration chain. One business-level transaction commits observation rows, consent lineage, current pointers, issues and the delivery receipt. Only then can the worker acknowledge Connect. A repeated delivery must match its original request digest and receives the original receipt. The retired writer remains closed.

Connect stamps the payload read with the current consent and checks the same observation and consent again immediately before the canonical call. A database login has an explicit business and mode grant. Scoped polling skips held work and repeated failures are parked. An operator with the projection grant can call `canon.retry_delivery` after resolving the underlying failure. An existing commit receipt survives that reset.

A new consent must produce a fresh authorized collection. It can independently support the same immutable version. Withdrawal stops old-consent rows from contributing to reports. Privacy purge physically deletes the old, unshared bodies, ancillary evidence and derived entities, and retains tombstones against replay or restore. Tenant purge removes the business projection. Source cancellation and deletion are ordered by source time, with observation time used for dateless events. Report access authenticates through a separate business-scoped database login and reads the relational rows.

The hosted preview inspection uses a derived export from the fixture-only database acceptance. It supports date-window changes by running the same report code over that export. The preview requires Vercel SSO and has no dependency on a hosted canonical schema or merchant records.
