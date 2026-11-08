# Interactive purchase invoice

For the newer colour-based purchase/inventory workflow, see the [release handoff for Madhavan](PURCHASE_INVENTORY_SUPABASE_HANDOFF.md). It supersedes this document's review-screen behavior and lists the additional required migrations 061–063. The notes below describe the earlier invoice implementation.

Implements the approved `design_handoff_purchase_invoice` in the existing purchase-entry route. Other voucher forms keep their existing workflow.

## What changed

- Shared A4 document for screen and print: supplier, buyer, items, transport, tax summary, charges and signatures.
- Tap a section to zoom and edit; Done returns to the fitted page. Inputs use 16px text to avoid mobile browser focus zoom. The keyboard/visual viewport and narrow screens are accounted for.
- Local draft persistence is immediate; cloud saves are serialized. The Purchase back action waits for cloud confirmation. A failed cloud save retains the local draft and reports the failure rather than silently leaving.
- Supplier, agent and transporter search/create use tenant-scoped saved records. Product linking preserves invoice quantities, discounts and the line identity.
- Receive adds stock once, without accounting. Post requires reconciliation and an owner/admin/manager, creates accounting once, and locks the posted document. Quantities, product identities, supplier and receiving location cannot change after receipt.
- Received purchases are listed under Accounts pending on the Purchase launcher. Deferring a discrepancy does not bypass posting validation or send an external notification.
- PDF uses the same document, excluding editors, flags, watermark, notes, total comparison, app navigation and transient toasts.

## Database prerequisite

Apply `supabase/migrations/026_purchase_invoice_lifecycle.sql` after the existing migrations, in staging first. It adds the receipt boundary, tenant read policy and service-only transactional RPC; it reuses the existing `commit_purchase_inward` function. No migration or deployment was run against a hosted environment as part of this change.

## Local verification

- `node --import tsx scripts/voucher-calculation-tests.ts`: passed, including discount-before-GST and taxable freight.
- `node --import tsx scripts/purchase-invoice-lifecycle-tests.ts`: PostgreSQL-compatible PGlite test with the existing purchase function; verifies repeatable migration, stock-once/accounting-once, receive with discrepancy, rejection of unreconciled post, stock identity locks, duplicate invoice rejection, cross-tenant rollback and RPC permissions. The inventory delta helper is a transactional fixture, not a hosted Supabase integration test.
- Production Next.js build and TypeScript check passed. ESLint reports existing warnings and image/hook warnings in touched components; these are not a clean-lint certification.
- Isolated Chromium browser, mocked persistence/lifecycle endpoints: checked 390×844, 320×740 and desktop; no document-level horizontal overflow, footer stayed in the viewport, charge correction survived reload, supplier selection worked, mismatch allowed Receive but blocked Post, correction enabled Post, and private notes were hidden for print. No browser runtime exceptions.

## Design comparison

Compared against the supplied rendered HTML reference: (1) fitted A4 proportions and canvas, (2) Ajrakh palette and invoice typography, (3) supplier/details and nine-column items layout, (4) lower tax/charges/net hierarchy, and (5) checks strip and fixed Done/Receive/Post controls.

Intentional differences: real business/user/invoice data replaces prototype copy; native browser chrome is not recreated; editing inputs are larger for phones; stage/error messages describe actual save/receive/post results. Long invoices flow beyond one page instead of shrinking item text further.

## Before production

Validate with real staging users and representative OCR/photos, hosted Supabase RLS and stock helpers, mobile Safari/Android keyboards, long-invoice print pagination, and the configured external accounting connector. Browser API mocks do not establish that those integrations work in a deployed environment. Financial corrections after receipt do not revalue stock already sold or issue retrospective inventory-cost adjustments.

## Reviewed HSN and GST

See [Reviewed GST and invoice rollout](REVIEWED_GST.md) for Item Master approvals, source-invoice comparison, immutable Sales tax snapshots and release gates.
