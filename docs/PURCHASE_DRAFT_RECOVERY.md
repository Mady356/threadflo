# Purchase draft recovery and rollout

Purchase draft saves use `/api/visual-decomposition/draft`. In a configured/hosted environment this now stores working copies in Supabase `voucher_drafts`, scoped to the authenticated business and user. It no longer writes ephemeral JSON files or claims a server-file write is cloud persistence. Development without Supabase retains the existing local-file adapter.

## Before deploying

1. Apply `supabase/migrations/028_voucher_drafts.sql` to the intended database. It is additive and rerunnable; it does not post stock, accounts or purchase records.
2. Confirm the existing Supabase URL, anon key and server-only service-role key target that environment. Do not expose the service-role key to browsers.
3. Deploy only after approval. Missing migration/configuration/authentication returns an actionable error, never a silent filesystem fallback.

The API authenticates using the existing operational actor and checks that the draft key belongs to that business/group and user. RLS is enabled; direct anon/authenticated table writes and RPC execution are denied. Only the server service role accesses the table. An atomic timestamp guard prevents delayed saves from overwriting newer snapshots; identical retries are safe. This is not a full cross-device merge system.

## Recover an existing on-device purchase

Use the same browser profile, application origin, account and branch; open the same purchase entry. Existing `threadflo:draft:v1:…` keys are unchanged. The local copy is compared with the cloud copy before autosaving. After migration/deployment, use **Retry cloud save**, or reconnect while the editor is open. Do not clear site data until the status says **Saved**.

There is no automatic background sync after closing the editor. Local-only drafts must be reopened to retry. Previous server-file-only drafts are not automatically migrated into user-owned database rows: ownership must not be inferred from an untrusted filename. Browser drafts and any retained filesystem backups should be preserved during rollout.

## Exit behavior

Purchase back saves locally, then attempts a bounded cloud save. On failure it offers **Leave with draft on this device**, **Retry cloud save & leave**, or **Keep editing**. Leaving locally rechecks that the current document can actually be written. If neither save works, the editor stays open and reports that failure; it never claims the draft is safe. If device storage fails but cloud succeeds, exiting is allowed.

Supplier/product checks and total differences remain receiving/posting validations, not draft-save requirements. Leaving never receives stock or posts accounts. Pending transient `blob:` photo uploads are not durable backups; keep the editor open if an original photograph has not finished uploading.

## Verification

Run `npx tsx scripts/voucher-draft-tests.ts` for migration/permissions, timestamp ordering, local recovery and cloud-error tests; `npx tsc --noEmit` for types. Browser regressions in `e2e/purchase-draft-recovery.spec.ts` run only on an isolated local server with Supabase disabled and mocked save responses, never against live business records.
