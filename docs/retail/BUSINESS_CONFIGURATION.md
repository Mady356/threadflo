# Business naming and people configuration

This release includes the earlier purchase fixes (`aa8026b`) plus shared business naming and real people hydration. No production transaction, stock adjustment, account, Tally voucher, print job or remote migration was created while testing.

## Naming

- More → Naming logic stores an owner/admin policy per authenticated business. Product and colour labels can be added, renamed or removed. Supplier/designer aliases refer to saved identities.
- After migration 079, owners can choose one to four unique naming parts, their order, and a separator up to eight characters. Colour values remain optional. The initial four-part template remains compatible before the migration; flexible controls are gated on its capability.
- New purchase, manual item, capture, inventory and production naming previews use the same formatter/policy. Named supplier/designer shortcuts and the `SAT` brand fallback are removed. No new category code is forced from a closed abbreviation dictionary.
- Client formatting is checked against the actual SQL formatter. A business can choose a short rule, but a collision still requires review; it never silently creates or merges another design.
- New canonical product IDs are UUIDs independent of shop, person or category names. Per-piece receipt labels retain the existing immutable stock-row identity. Existing product codes and barcodes take precedence over new settings, code generation, moves and tagging. Existing Item Master code/barcode edits are rejected. Existing linked codes are reused; conflicting linked codes/barcodes require review.
- Historical PRD/PK parsing and stored legacy column names remain for lookup compatibility only. They do not name new products. No historical codes or barcodes are backfilled or rewritten.

## People and business facts

- Live stores start with empty record lists and the authenticated account identity, never the bundled demo employees, suppliers, roles or shop. Unscoped local/demo storage cannot initialize a live business.
- Operational refresh now reads names from business-scoped `user_profiles` and `person_profiles`. Owners/admins/managers receive their business directory; other staff receive only their own person/user rows. Auth user profile names take precedence over older linked profile names. The signed-in account is never silently replaced by the first user in a list.
- Published store data and screen/runtime keys include the business as well as the account. Switching businesses does not display the previous directory.
- Persona impersonation is demo-only. The unused old store with fixed owner/designer actors and the unused fake AI module were removed. The old local-only staff creation helper cannot pretend to create a live business account.
- Named marketing/ERP examples were replaced with neutral labels. Old sample finished-product names, amounts and an invented owner-approval note were removed from the legacy production form. The old fabricated purchase-draft helper is blocked for live businesses; real purchase capture/manual entry remains available.
- Existing saved owner names were verified read-only in Palki and Threadflo Testing fake. Each currently has one user profile and no Person Passport rows. The app shows those records rather than a sample workforce. This change does not invite, rename or delete accounts.
- Existing browser-local records are not deleted. They are not accepted as business-owned people data without an authenticated source. Historical demo fixtures remain isolated from live initialization.

## Migration

Apply the complete `supabase/migrations/079_business_naming_configuration.sql` after 076–078. It replaces only naming-policy validation/save and adds a service-role capability. It does not update products, inventory, accounts, names or vouchers. It retains owner/admin authorization, optimistic revisions, bounded labels and service-only RPC execution.

The release works with the existing four-part policy before 079; optional naming parts/custom separators become available after 079. The owner is applying hosted migrations separately. Do not change an issued label to resolve a collision: select the existing design or change the policy for a genuinely new design.

## Verification

- `npm run test:retail`: shared policy, custom labels/parts/separator, actual JS/SQL parity, role/tenant/revision rejection, unchanged issued-code snapshots, duplicate collision rollback, receipt/sale/Production replay and barcode preservation.
- `scripts/business-configuration-browser-tests.cjs`: actual local app with isolated APIs and live-store initialization. Poisoned demo storage and failed loading show no sample people; actual owner/employee rows load; settings save/reload; business switching does not retain another workforce. No remote API can be contacted by this harness.
- `npm run test:retail:browser`: Sales, Purchase and Item Master checks pass using their intended isolated local fixture. The Sales harness now waits for its visit URL identity before querying that record, avoiding an early null ID.
- `npm run test:purchase-source`: existing store/server source parity passes.
- `npm run test:bridge`: 62/62 plus bootstrap, migration, identity, shop-import SQL and orchestration checks pass.
- Read-only production people checks: names match the saved owner profiles in both tested businesses. No private names are logged by the check.
- TypeScript and scoped ESLint pass (existing hook/image warnings remain). The final production build passes.

Tests use fictional transactions in isolated databases and API fixtures. The real saved purchase previously found to be already posted was not resubmitted. No new installer or VM voucher is required for these web/store changes.
