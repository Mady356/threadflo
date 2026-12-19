# Migration ownership

Checked on disposable Postgres 17. Nothing here was applied to a hosted project.

## Operational chain

`supabase/migrations` has 207 files (118 numbered and 89 timestamped). The tree is identical to `b38dd7b25c2feb1cca88357579468a9069381047`.

| Check | Result |
| --- | --- |
| Fresh install, `npm run test:integration:migrations` | Pass. Canonical order on PG17. Historical SQL unchanged. RLS and role checks passed. |
| Upgrade, `node --import tsx scripts/integration/unified-migration-upgrade.mts` | Pass after the schema assertion moved from 17 to 20. Operational side: 191 historical migrations plus 16 later migrations, 310 original tables preserved. Research side: populated upgrade from 014 through 020, replay, retained tenant, zero trial approvals. |

## Research / Connect chain

`lib/research/migrations` has 19 files (`001`–`003`, `005`–`020`; there is no `004`). Identical to Connect `d6a0ac22`. These belong to the isolated research database. `migrate()` refuses a database that already has `public.businesses` or `auth.users`.

Connect enforcement (`npm run test:research:connect-enforcement`) passed on a disposable database, including the schema 20 closure.

## Proposed, not installed

These files are not in `supabase/migrations` and were not copied there:

- `lib/canonical/draft-schema/001_canon_draft.sql`
- `docs/architecture/product-operations-generalization/proposed-migrations/P01_product_variants.sql`
- `docs/architecture/product-operations-generalization/proposed-migrations/P02_receipt_tracking_mode.sql`
- `docs/architecture/category-independent-vision/sql/001_vision_protocols.draft.sql`

`npm run test:product-ops` applies P01 and P02 only on a throwaway cluster above the operational chain. That run passed. It is not an operational install.

Deferred historical stock and opening-balance adoption were not applied.
