# Smart Capture migration recovery

Apply the corrected files in order: `022_vision_document_assets.sql`,
`023_draft_purchases.sql`, then `024_vision_usage.sql`.
Earlier migrations must already be installed, including 003 (external parties),
007 (businesses/auth), and 009 (vision documents and `vision_business_id()`).
Use the Supabase SQL editor with its database-owner role, not the application role.

The original migration 022 used `CREATE POLICY IF NOT EXISTS`, which PostgreSQL
does not support. The corrected migrations drop and recreate only their own read
policies. They can be rerun without dropping tables or purchase data. If your SQL
session reports an aborted transaction, run `ROLLBACK;` before retrying the whole
file. Do not skip errors or mark a failed migration as applied.

Rerun the corrected 024 even if its original version was applied: it now creates
the service-role-only `increment_ocr_usage(uuid, text)` function used by the OCR
API. It increments counters atomically instead of resetting them on every request.
Deploy the updated application after applying these migrations.

Local checks:

```sh
npm run test:smart-capture-migrations
npm run build
```

The migration test executes the exact three SQL files twice against an isolated
PostgreSQL-compatible database with prerequisite table fixtures. It checks counter
increments and tenant permissions. It does not connect to or modify production,
and does not replace checking that earlier migrations exist in your live project.
