# Sales v3 implementation and verification

## Scope

Sales now opens a persistent visit with connected Show items / Bill views. Mobile uses
switchable views and focused sheets; desktop shows catalogue and bill side by side.
Customer identity is optional while browsing. Explicit visit context is required only
at confirmation/no-purchase closure, with Unknown / not shared available.

Existing Purchase work was preserved. No hosted migrations, live business records,
production deployment, or external payment-provider operations were performed.

## Design evidence and intentional differences

The user's 29 September wireframe board is the visual reference. The implementation
also inspected Figma frames 4:55, 4:285, 4:392, 4:582, 4:636, 4:793 and 4:841.
Figma's Starter-plan tool limit blocked the remaining requested frames; they were not
claimed as inspected.

| Reference | Implemented | Difference / reason |
| --- | --- | --- |
| Sales home: New sale, returns, resume, recent | Same action hierarchy and real scoped records | Existing app navigation retained; no fake phone chrome |
| Photo-led two-column catalogue | Actual product photos, availability, separate Like / Pass / Add | Development seed imagery is not replaced with fabricated stock photos |
| Customer and visit summary above catalogue | Compact editable context, location, Show items / Bill | One persistent workspace instead of ten independent routes |
| Editable bill and alteration details | Shared bill state; quantity, variant, authorised rate/discount, notes, service instructions/date/photo | Alteration task created only by confirmation |
| Payment and completion | Staff-recorded split payments, change, outstanding balance and independent handover | ₹6,900 + ₹2,400 remains ₹9,300 inclusive, not the board's ₹9,765 |
| Returns and exchange | Original saved prices, handed quantities, condition, explicit resolution and linked replacement | No hardcoded customer, automatic refund, or invented manual-return policy |

Copy intentionally follows the approved brief: “Show items”, “Bill”, “Complete sale”,
“Resume later”, “No purchase today”. Provider verification is never implied for manually
recorded UPI/Card receipts. “Saved on this device” and “Sync pending” reflect real
device persistence; “Saved” requires a server response.

## Storage and security

- Migration **027_sales_workspace.sql** adds visit snapshots, issued line snapshots,
  events, receipts, handovers and return resolutions. All direct browser table access
  is revoked; authenticated API routes enforce business/entity access and roles.
- Stock uses the existing locked stock-delta function. Drafts, likes, requests and
  no-purchase closure never deduct stock or create invoices/receipts/tasks.
- Confirmation, receipts, handover and returns have stable event IDs and revision
  checks. Uncertain financial operations are persisted before sending; refresh checks
  committed event history. Replays check prior success before mutable stock checks.
- Service tasks are created once at confirmation. Later handover does not deduct
  stock a second time. Required service completion must be explicitly acknowledged.
- Returns use original allocated net values and already-handed quantity. Repair and
  damaged returns enter quarantine, not sellable stock.
- Exchange/store credit is customer-bound and locked during allocation. Replacement
  confirmation cannot reuse consumed credit. Exchange is two resumable operations:
  record the return credit, then choose/confirm replacement items.
- Same-phone customer creation is serialised in the database to avoid duplicate
  identities from concurrent submissions.
- Sales v3 invoices carry a link to their canonical visit. Legacy voucher/print paths
  route to that snapshot rather than adding GST again. Older-format drafts remain
  accessible from Sales home without rewriting their stored price basis.

## Validation

Commands run:

```sh
node --import tsx scripts/sales-workspace-tests.ts
node --import tsx scripts/voucher-calculation-tests.ts
node --import tsx scripts/purchase-invoice-lifecycle-tests.ts
node_modules/.bin/tsc --noEmit
node_modules/.bin/eslint components/threadflo/sales lib/server/sales-workspace.ts lib/threadflo/sales-visit.ts app/api/sales app/print/sales-visit scripts/sales-workspace-tests.ts --ext .ts,.tsx
NEXT_DIST_DIR=.next-sales-build npm run build
```

Database tests use isolated PGlite, the real migration 015 stock function and migration
027 (applied twice). They cover ₹9,300 total / ₹7,000 paid / ₹2,300 remaining,
cash change, independent reactions, duplicate piece rejection, context validation,
draft/no-purchase safety, atomic stock failure, exactly-once confirmation/tasks,
revision conflicts, independent payments/collection, original-price returns,
quarantine, ₹6,900 credit + ₹600 cash on a ₹7,500 replacement, duplicate customers
and denied authenticated direct table/RPC access. They are not a hosted Supabase test.

Browser flow: Sales → catalogue → add item → bill → edit custom item → reload draft →
payment → interrupted confirmation → reload → recorded sale → return → interrupted
response → reload/reconcile. API responses in this test are isolated mocks; financial
SQL correctness is tested separately, not claimed as browser-to-hosted-database E2E.

Browser plugin / agent-browser unavailable; used installed Playwright Chromium.
Local URL: http://127.0.0.1:3101. Viewports: 390×844, 320×740, 390×490, 1280×900.
The 490px height tests keyboard-sized layout, not a real iOS software keyboard.
Screenshots are outside the repository in /private/tmp/threadflo-sales-qa.

Re-run the browser suite only with a local dev server whose hosted credentials are
blanked and development authentication is enabled. The script blocks all unmocked
API and external network requests:

```sh
env NEXT_DIST_DIR=.next-sales-qa NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY= SUPABASE_SERVICE_ROLE_KEY= NEXT_PUBLIC_OPERATIONAL_BACKEND=local npm run dev -- --hostname 127.0.0.1 --port 3101
node scripts/sales-workspace-browser.cjs
```

Set CHROMIUM_PATH if the installed browser is elsewhere. Existing repository lint
warnings remain; new Sales components pass the targeted lint check.

## Remaining rollout gates / limitations

1. **Migration 027 has not been applied to hosted Supabase.** Apply in staging only
   after reviewing it against that environment, then validate with two real operators,
   real tenant roles, real customer data and real storage policies.
2. **External accounting export is deliberately blocked for Sales v3 invoices.**
   Its legacy mapper assumes exclusive rates and cannot faithfully represent these
   charges/custom lines/credit allocations. Internal accounting rows are recorded.
   Receipts are staff-recorded, not bank/provider-verified.
3. Old sales remain readable; historical returns without the new paid/handover
   snapshots are not automatically converted. No legacy payment or collection
   history is invented. A reviewed migration/reconciliation policy is still needed
   for those returns and pre-Threadflo sales.
4. Current visit/customer lists are bounded (200 recent visits, 1,000 customers);
   unlimited historical search/pagination remains to be added. Older account balance
   shown in payment is explicitly scoped to available Sales v3 records, not a claimed
   full accounting balance.
5. Delivery captures plans/instructions and explicit handover; there is no courier
   dispatch integration. Custom-order returns require review rather than fabricated
   stock. Provider messaging, invoice email and automatic print are not triggered.
6. Real barcode camera permissions, alteration photo upload against hosted storage,
   real mobile Safari keyboards, external accounting and live cross-device concurrent
   usage remain unverified. Do not treat isolated test success as production sign-off.
