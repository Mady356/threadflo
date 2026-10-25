# Retail cutover and rollback

## Current environment status

Implementation and isolated tests only. No remote migration, production/preview deployment, real OTP/message, live financial posting or actual print dispatch was performed. Existing Azure/Tally transactions were untouched. The branch started from main `35d2db4`; the supplied package's `dec38a1` baseline was not used to overwrite newer code.

## Apply only after environment-specific approval

1. Back up the target database and retain the current application artifact. Confirm migrations through 075 are installed and the current purchase/Sales functions match the supported predecessor chain.
2. Apply complete migrations in order, through the normal migration mechanism: `076_retail_purchase_identity.sql`, `077_retail_sale_allocations.sql`, `078_retail_customer_verification.sql`. Each file is transactional. Do not run a partial selected fragment or manually rename/drop its compatibility functions.
3. Verify service-role capabilities `retail_workflow_version()`, `retail_sales_version()`, `retail_customer_version()` each return 1; authenticated/anon cannot call the privileged commands or read the new private tables. Verify the native barcode unique index and existing staff/store grants.
4. Deploy the candidate to approved staging. Use fixture identities and a dedicated test printer/provider account. Run real authenticated route tests, multi-device visit/retry tests, and a no-duplicate purchase → receipt → label → sale → alteration → collection → held return cycle. Match invoice quantity, actual accepted/held stock, original payable and exact barcode lineage.
5. Test physical invoice/garment camera permission denial, multi-page retake/reorder/corners, native file retention on mobile interruption, upload retries and original-image fidelity. Local browser media fixtures are not physical-device acceptance.
6. Configure an authorised label printer for the purchase's actual inventory location in Bridge. Physically inspect label sizing, print quality/scannability and queue/output. A completed spool job is not proof of physical output. Use the original batch for uncertain-output review/reprint; do not recreate a purchase.
7. Validate existing automatic accounting queues in the approved test business, including partial-receipt gating and the explicit account policy for paid walk-ins. Do not resend already-posted acceptance vouchers.
8. Only then approve production migration/deployment. Monitor purchase and visit errors, idempotency conflicts and unresolved financial/print jobs using existing observability. No automatic backfill is included.

## Verification provider

`lib/server/customer-verification.ts` deliberately returns no configured provider. It cannot be enabled by a client request, hardcoded code or demo flag.

Required before enabling customer OTP in an environment:

- Approve and implement a server-only `CustomerCodeProvider.send(phone, code)` adapter for the chosen service; configure its protected credentials and approved sender/template according to that service's current requirements.
- Set `THREADFLO_CUSTOMER_VERIFICATION_SECRET` to a managed random secret of at least 32 characters. Never put it or provider credentials in `NEXT_PUBLIC_*`, logs, screenshots or source control.
- Review delivery errors, abuse limits, data retention/cleanup for expired challenge records, shared/recycled numbers and consent wording. Do not sign customers up or send messages during an unapproved test.
- Test actual delivery, expiry, five-attempt exhaustion, resend/rate limits, replay, tenant/store/operator isolation, registration idempotency and provider failure in the approved sandbox. Existing isolated tests inject a provider only into the test factory.

Until configured, the app truthfully offers paid walk-in and authorised staff lookup. Staff lookup remains distinct from verification; unverified requests cannot opt in through the scoped permission RPC.

## Compatibility and rollback

- Existing products, labels, aliases, issued documents and version-2 receipt handlers are retained. No quantity-to-piece backfill, fuzzy merge, historical reclassification or voucher regeneration is performed.
- Receipt/Sales operation identities and exact barcode allocation survive retries. Existing Production and Bridge transports remain the canonical services. Keep originals and operation evidence when investigating a partial failure.
- The SQL patches check exact predecessor anchors and fail the transaction if installed functions differ. Investigate that mismatch; do not weaken the check or replace a newer function blindly.
- Prefer a forward repair after any new piece has been received. Rolling back application code must retain the new tables, immutable identities, operation results and SQL guards. Older product-level screens must not consume serialized stock.
- During an application rollback, suspend affected new receipt/allocation/permission operations and retain version-3 drafts for the supported candidate. Never downgrade documents to version 2 or remove identity guards to make an old client accept them. Continue supported read-only/history and legacy-lot paths as appropriate.
- Restoring a pre-cutover database after business writes requires a separately approved reconciliation/restore plan. Dropping these migrations is not a safe routine rollback.

## Bridge customer release

This redesign does not replace the earlier Bridge release gates: trusted Windows signing, supported Windows desktop installer/update testing, physical printer acceptance, and approved real-shop/Tally migration/reconciliation acceptance remain separate requirements. No customer-ready claim is made from local fixtures.
