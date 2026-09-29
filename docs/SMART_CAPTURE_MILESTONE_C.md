# Milestone C — draft review and recovery

Implemented the core invoice review → durable draft → explicit purchase post path.
Apply `025_invoice_draft_review.sql` after migrations 022–024 before using it.
The migration adds revision, updated time, and correction provenance without
deleting existing drafts. No production migration or deployment has been performed.

## Behavior

- Saved drafts can be listed, reopened, edited and saved to the same identifier.
- Save draft & Home navigates only after the server acknowledges the save.
- A draft can retain unresolved totals and missing matches without posting stock.
- Reopening restores corrected invoice values, supplier, item links and original
  document URLs. Session recovery stores only the draft reference.
- Revision checks reject stale edits from another tab instead of overwriting them.
- The server verifies document, extraction and supplier ownership. It bounds and
  validates the payload; item links are retained as review selections, not new stock.
- Field history retains original values and marks corrections, confident extraction,
  or uncertainty. The provider does not identify inference separately, so uncertain
  values are deliberately not advertised as proven extracted facts.
- Posting first saves the reviewed draft, then uses the existing purchase operation
  with a stable draft-specific idempotency key. No atomic posting functions changed.
- Only a committed operational ledger entry can mark a draft posted. If the final
  acknowledgement is lost, reopening checks that ledger and prevents another post.
- Existing supplier/item matching, duplicate warnings and discrepancy checks remain
  active; changed item selections require review again.
- OCR now consumes cleaned pages in original page order, retaining untouched pages
  and original evidence. Cleanup revisions create distinct extraction cache keys.
- The extraction prompt explicitly handles continued tables and repeated headers.

## Local verification

```sh
node scripts/smart-capture-migration-tests.mjs
node --import tsx scripts/invoice-draft-tests.ts
node --import tsx scripts/vision-tests.ts
node --import tsx scripts/vision-provider-tests.ts
node --import tsx scripts/vision-storage-tests.ts
node --import tsx scripts/voucher-calculation-tests.ts
npm run build
```

## Hosted acceptance still required

Use a staging tenant, never production invoices as test writes:

1. Upload a multi-page invoice, clean one image page, and verify its extracted rows.
2. Correct a quantity while leaving totals unresolved. Save draft & Home, reopen,
   and verify both the correction and originals remain available.
3. Open the draft in two tabs: save one, then verify the stale tab cannot overwrite it.
4. Resolve totals and matches, explicitly review, and confirm once. Verify one purchase,
   stock movement set, Passport linkage and accounting result through existing rules.
5. Reopen after a simulated lost posting response: it must show already posted.
6. Try another tenant's document/extraction/supplier identifiers: they must be rejected.

This is not a claim of production acceptance or a representative OCR accuracy
benchmark. Garment processing (D), manufacturer sharing (E), and the broader
invoice/lighting validation corpus remain separate work.
