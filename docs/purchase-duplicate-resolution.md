# Duplicate purchase resolution

When Share & Post detects an existing supplier/invoice number, its response includes
the matching purchase identities and saved receipt documents, after business and
branch authorization. The UI opens a comparison dialog without leaving the draft.
The original source and saved purchase can be opened separately.

- **Keep both:** explicitly acknowledge that the new purchase adds stock and accounting again.
- **Replace:** use the existing stock-return/supplier-credit confirmation for each
  match, then review and post the replacement. Original invoices, photos, payments
  and accounting history remain. Payment reconciliation remains separate.
- Reversal and replacement posting are separate actions, not an atomic exchange.
  If posting fails, the reversal remains recorded and the new draft remains available.

Apply migration **051_purchase_duplicate_resolution.sql** before enabling these
choices in production. It changes only the duplicate guard inside the existing
lifecycle transaction, preserving its lock, financial calculations and idempotency.
The decision and exact acknowledged identities are retained in the receipt header.
Replacement is rejected unless posted returns cover all original product quantities.
A newly appearing duplicate or revoked branch permission requires review again.

No production migration is applied by this code change.

Local verification: `node --import tsx scripts/purchase-duplicate-tests.ts`
executes the migration and authorization/reversal cases in isolated PGlite.
