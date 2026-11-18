# Purchase and inventory release handoff for Madhavan

Date: 2026-10-13. Branch: `codex/purchase-inventory-workflows`.

The application code and the exact SQL migration files are included in this branch. **No hosted Supabase changes have been applied by this task. Madhavan owns applying and verifying the database changes.** Pushing this branch does not apply its SQL files.

The updated application requires all three migrations below. Apply and verify them before releasing this code to production. No automatic migration/deployment command has been added to the application build.

## Apply these files in order

| Order | SQL file | Database changes |
| --- | --- | --- |
| 1 | [061_colour_purchase_identity.sql](../supabase/migrations/061_colour_purchase_identity.sql) | Adds saved naming defaults/rules, the exact supplier/designer + product + design + colour identity registry, and designer sequences. Adds naming/identity previews. Wraps purchase posting to validate manually entered colour quantities, reuse known identities, and keep unknown colours separate. Saves each new item's naming snapshot. |
| 2 | [062_colour_inventory.sql](../supabase/migrations/062_colour_inventory.sql) | Adds inventory directory/history RPCs, photo-backed manual item creation with zero stock, and a scoped read of backend photo-colour measurements. |
| 3 | [063_resolve_item_colours.sql](../supabase/migrations/063_resolve_item_colours.sql) | Adds owner/admin colour preview and resolution, canonical identity links, old-code aliases and grouped stock/history projections. Records resolutions in the existing catalogue audit. |

Use the complete SQL files; adding only their tables or columns is insufficient. The application calls their functions and relies on their indexes, permissions and transactional behavior.

## Before applying

1. Reconcile the project's applied migration history with the base repository through migration 060. These files extend the existing schema; they do not bootstrap a new project. Key dependencies include the purchase lifecycle (019/026), capture and worker infrastructure (030/031/032), photo bindings (038), nonblocking purchase posting (047), and Item Master catalogue/audit (056).
2. Use a staging copy of the complete schema first. In particular, verify the existing `share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean)` function and the stock/accounting helpers it calls. Migration 061 renames the existing function to `share_post_purchase_legacy` and installs a wrapper with the original signature.
3. Apply **061 → 062 → 063** once each with the project's normal migration process, recording each applied version. If using the Supabase SQL editor, run each full file in order and reconcile the migration history afterwards. Each file has its own transaction. Stop if any file fails; do not continue to the next file.
4. These scripts are not intended for blind reruns: they create objects and rename a function. If a version or an object already exists, compare the installed definition with this branch before proceeding. Do not drop existing merchant data to make a rerun succeed.
5. Keep the supplied service-role grants and RLS restrictions. The Next.js API authenticates the caller and invokes these RPCs using the existing server-side Supabase client. Do not grant browser roles direct write/execute access or expose `SUPABASE_SERVICE_ROLE_KEY` in public environment variables. No new secret or storage bucket is introduced by this change.

The end of migration 063 requests a PostgREST schema reload. Check that the application can see the new RPCs after it completes.

## Read-only verification after applying

Run the following in the intended database. Every row should have a non-null function, `service_can_execute = true`, and both browser-role permissions `false`.

```sql
with required(signature) as (values
  ('public.item_naming_rule(uuid)'),
  ('public.save_item_naming_rule(uuid,uuid,jsonb,integer)'),
  ('public.preview_colour_purchase(uuid,uuid,jsonb)'),
  ('public.share_post_purchase(uuid,uuid,uuid,jsonb,jsonb,boolean)'),
  ('public.share_post_purchase_legacy(uuid,uuid,uuid,jsonb,jsonb,boolean)'),
  ('public.colour_inventory_directory(uuid,uuid,uuid,text,uuid,integer)'),
  ('public.create_colour_inventory_item(uuid,uuid,uuid,uuid,uuid,jsonb)'),
  ('public.colour_inventory_purchases(uuid,uuid,uuid)'),
  ('public.purchase_photo_colour_reads(uuid,uuid,uuid,jsonb)'),
  ('public.preview_item_colour_resolution(uuid,uuid,uuid,uuid,uuid,text)'),
  ('public.resolve_item_colour(uuid,uuid,uuid,uuid,uuid,jsonb)'),
  ('public.colour_inventory_group(uuid,uuid,uuid,uuid)')
), resolved as (
  select signature, to_regprocedure(signature) as function_name from required
)
select signature, function_name,
  has_function_privilege('service_role', function_name::oid, 'EXECUTE') as service_can_execute,
  has_function_privilege('anon', function_name::oid, 'EXECUTE') as anon_can_execute,
  has_function_privilege('authenticated', function_name::oid, 'EXECUTE') as authenticated_can_execute
from resolved;
```

Also confirm `item_colour_identities.canonical_product_id` and `item_colour_code_aliases` exist. The new naming/identity/alias tables must have RLS enabled, as declared in the scripts.

## Application acceptance checks in staging

| Check | Expected result |
| --- | --- |
| Open **More → Naming logic** as owner/admin, change a label/separator, save and reload. | Rules persist. Previously issued codes remain unchanged. Staff cannot change rules. |
| Capture an 11-piece invoice line with three colours. | Three separate photo rows; quantities start blank. Entering 4, 4, 2 blocks posting. Entering 4, 4, 3 allows posting when the other invoice/supplier checks pass, after the explicit confirmation. |
| Choose **6+** colours; also try a metre/kg line. | Exact-count entry opens. Measured units support decimal quantities that reconcile to the invoice. |
| Post an item with a backend-recognized colour; purchase the same supplier/product/design/colour again. | The second purchase increases the existing item's stock. Retrying the same post does not add stock twice. A different colour has a separate identity. |
| Post two different photographed colours that the backend cannot identify. | Both post without a colour suffix and retain separate product IDs, photos and quantities. There is no staff colour picker or mandatory retake. |
| Owner/admin opens **Inventory Master → item → Resolve colour** and selects a previously unused colour. | Preview shows the final code. Confirmation adds the colour to that item's code, preserving its saved naming format and all original stock/photo/history references. The other unknown item remains pending. |
| Resolve the other pending item to an already-known colour for the same supplier/product/design. | Preview explains the match. Inventory groups the linked items and sums their stock, without new stock movements or accounting entries. Both original item/photo references remain available. |
| Retry a colour save; try a stale preview or a staff account. | A retry is idempotent. Changed previews require review. Staff and explicitly denied branch users cannot resolve colours. |
| Search an old unsuffixed code after resolution; inspect a legacy inventory item. | Old codes still find the relevant items; ambiguous codes produce choices. Legacy items are not renamed or assigned guessed colours. |
| Add an item from its photo; set a permitted selling price; reopen its details. | The new item starts with zero stock; price persists. Purchase rate is displayed only to existing authorized roles. |
| Share a posted purchase containing photos and the added invoice fields. | PDF includes the invoice details and colour quantities. Shared photo copies carry the item code; original uploaded images remain unchanged. |

## Data behavior Madhavan should preserve

- New purchases are marked `h.item_identity_version = 2`. Legacy inventory is not backfilled or automatically renamed.
- Invoice/header additions remain in the existing JSON document/payload storage. They do not each require a new SQL column. Product colour, naming snapshots and display codes live in product metadata; identity matching lives in `item_colour_identities`.
- Known identities match by business, supplier/designer ID and kind, normalized product, design and colour. An unknown colour never matches another unknown colour. The registry's unique index only covers nonempty colour keys.
- Resolving an unknown item either fills its registry colour or links it to an existing known identity. Its original product ID, inventory units, movements, accounting rows and photo bindings are preserved. Only display labels on the new purchase records are updated with the resolved code/colour; original supplier codes, quantities and rates are preserved.
- Business-code aliases retain lookup for the previous unsuffixed code. Resolution audit entries use `catalogue_operations`; retries use the same operation ID. Keep these behaviors if adapting the SQL to an existing schema.

## Verification already completed

The production build, purchase regression tests, the corrected 10-test vision-provider suite, and the new colour SQL/browser suites passed before this handoff. SQL tests use an isolated in-memory PGlite fixture with the real migration functions and a fixture stock-delta helper. Browser tests use mocked API responses and exercise the actual components. Neither constitutes hosted Supabase integration verification; the staging checks above remain Madhavan's release step.

The focused tests are reproducible without modifying hosted Supabase:

```sh
node --import tsx scripts/colour-purchase-tests.ts
node --import tsx scripts/vision-provider-tests.ts
# Requires a local Chromium installation; set CHROMIUM_PATH if necessary.
node scripts/colour-purchase-browser-tests.mjs
npm run build
```

Keep this branch out of production until the database and staging checks are complete. If release validation fails, retain the current application release and investigate the failed migration/check. These migrations do not include a destructive down migration; reverting application code is not a reason to delete identity or audit data created by the new workflow.

## Reviewed HSN and GST

See [Reviewed GST and invoice rollout](REVIEWED_GST.md) for Item Master approvals, source-invoice comparison, immutable Sales tax snapshots and release gates.
