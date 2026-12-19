# Purchase audit · 12 December 2026

**Fix the original-invoice lookup first.** A shared item code returned no invoices in a local reproduction. Then test the date on a device outside India. Both issues can affect a return before confirmation. No hosted merchant transaction was attempted.

The review compares [the Living Map source](https://github.com/Mady356/threadflo/tree/a69a5265275280f251081154ece3102f385a956f) with the [consolidation candidate](https://github.com/Mady356/threadflo/tree/cd5a3d2c5757a9a9edccfa83e3993e455697ccf6). The candidate includes an earlier version of the map. This review changes only the founder branch. The evidence links below are pinned. Recheck them if the candidate, requirements or registered goals change. The live GitHub panel tracks its own linked PRs and does not refresh these findings.

## Suggested ratings

These are independent judgments of the stated goals. A 2 means a limited example works but a major gap remains. A 3 means the core path worked under known conditions. A 4 would require evidence of intended use on the target build. No rating was published. The [sidebar data](../../lib/living-map/purchase-audit.ts) includes the test to run for each recommendation.

| Brief | Suggested | What supports it | Check before raising it |
| --- | --- | --- | --- |
| Purchase | 3/5 | [16 + 4 received, two returned, one posting](../implementation/2026-11-27-v3/parity/verification.md#L186) | Reconcile 18 on hand and one credit through the real return picker on the candidate. |
| New purchase | 3/5 | [The original ₹9,240 bill and barcodes survived the second delivery](../implementation/2026-11-27-v3/parity/verification.md#L341) | Compare the draft, both receipts, Sales stock and supplier account together. |
| Add an invoice | 2/5 | [Typed reference and PDF survived reload](../implementation/2026-11-27-v3/parity/verification.md#L91) | Interrupt capture on a phone. Verify manual recovery and original bytes. Measure recognition separately. |
| Review purchase | 3/5 | [8 M + 4 L split, size reconfirmation, HSN guard](../implementation/2026-11-27-v3/parity/verification.md#L93-L94) | Review two suppliers sharing a code and mixed tax rates through posting. |
| Receive stock | 3/5 | [Later four Olive reached the right units and movements](https://github.com/Mady356/threadflo/blob/88f6d200663423ef30e042cc20a93e85b324ec61/docs/release/staging-reconcile/variants/reconciliation.json#L29-L47) | Retry the last two L across two locations. Reconcile movements by variant. |
| Confirm purchase | 3/5 | [Lost reply, one purchase and three pieces after retry](interruption-safety.md#L80-L81) | Repeat both failure points and verify the new saved-result message. |
| Purchase return | 2/5 | [Three specific pieces credited once](../implementation/2026-11-27-v3/parity/verification.md#L90) | Recheck code lookup, India date, two locations and supplier balance together. |
| Find the invoice | 2/5 | Invoice and supplier searches worked. A shared code failed in the fixture below. | Require choice between eligible original purchases with no change on cancel. |
| Choose pieces | 3/5 | The recorded stale request made no change. [SQL checks](../../scripts/purchase-return-safety-tests.ts) passed locally. | Reserve one selected piece concurrently and verify atomic rejection. |
| Confirm return | 3/5 | The original [₹1,575 credit survived replay](../implementation/2026-11-27-v3/parity/verification.md#L90). | Compare the preview with saved tax, credit, business date and remaining units. |
| Purchase records | 3/5 | [Corrections and credit notes reopened without extra movements](../implementation/2026-11-27-v3/parity/verification.md#L92) | Reopen after a value correction plus physical return. Attaching the note must create no extra credit. |

## What changed since the earlier review

- Brain 03 and 08 record DEC-012 and DEC-023 with one receiving location and no partial receipt. The later November 20 founder direction supports item-level invoiced, received and pending quantities and additional locations. The [two-location screen](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2873-92655) and the later implementation match that direction. This audit evaluates that behavior. The older Brain text still needs reconciliation. No Brain record was edited.
- The first **Receive stock** link now opens [the editable receipt](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2873-92665). **Confirm purchase** opens [the pre-posting review](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2882-62664). The old review and completed invoice remain in the galleries.
- The [earlier movement warning](merchant-day/README.md#L89) applied to an older implementation. The later #114 fixture verified the fix. The [candidate ledger](https://github.com/Mady356/threadflo/blob/cd5a3d2c5757a9a9edccfa83e3993e455697ccf6/docs/release/unified-integration/README.md#L12-L20) carries that change. Receive stock moves from 2 to 3. The return and source lookup now have enough evidence for limited suggestions. Neither scores nor counts confer approval.

## Reproduction 1 · Shared item code

DEC-022 calls for a source-linked choice. In a disposable browser fixture, mount Purchase Home in return mode with an authenticated test role. Supply two eligible posted invoices INV-11 and INV-12 from Fictional Caps, each containing CAP-7 on an item line only. Route the scan callback to the real Purchase Home handler and execute the worklist search against in-memory rows using its generated filter. The test replaced the camera, routing, authentication, UI primitives, network and database. It exercised the React state, worklist merge, server filter construction and summary projection. It did not exercise PostgREST, physical labels or a hosted session.

| Input | Expected eligible invoices | Observed |
| --- | ---: | ---: |
| Fictional | 2 | 2 |
| INV-11 | 1 | 1 |
| CAP-7 by scanner callback | 2 | 0 |

The [scan handler](../../components/threadflo/purchase-entry/PurchaseHome.tsx#L80-L85) populates text search. The [worklist](../../app/api/purchase-invoices/worklist/route.ts#L25-L38) first searches and then applies return eligibility. The [search predicate](../../lib/server/purchase-home-search.ts#L8-L22) covers only supplier name, bill number, voucher and ID. The summary removes lines. A later client filter cannot restore omitted matches. The [separate origin endpoint](../../app/api/purchase-invoices/return-origins/route.ts) finds candidates by product, with bounded reads. Treat those results as candidates only.

**Proposed fix** — Resolve product codes and exact piece identities inside the current store and permissions. Join eligible source invoices before pagination. Keep manual search. Never auto-select or mutate stock on scan. Check two invoices sharing a code, a uniquely traceable piece, an exhausted invoice, a different store, matches on later pages, cancellation and a stale selection.

## Reproduction 2 · Date shown before posting

Freeze the instant at 2026-12-12T18:45:00Z. Run [accountingToday](../../lib/threadflo/accounting-date.ts) in each device time zone. Kolkata returned 13 December. UTC and Los Angeles both returned 12 December. The [form](../../components/threadflo/retail/PurchaseReturn.tsx#L472) sends this date and the [route](../../app/api/purchase-invoices/return-batch/route.ts#L222) forwards it. Both sources and the date helper were identical on #116 and #124 at the audited revisions.

The [78 calendar checks](https://github.com/Mady356/threadflo/blob/88f6d200663423ef30e042cc20a93e85b324ec61/docs/release/staging-reconcile/checks/midnight.txt) cover several actions at the database and API layers. They do not establish what a user in another time zone sees. The test identified a default-date mismatch. Whether a complete submission is backdated, refused or held remains unverified.

**Proposed fix** — Use the business calendar for the initial return date. Preserve permitted intentional backdates and the original retry payload. Exercise an India and a UTC browser at 23:59 and 00:15 IST. Check the displayed date, submitted date, original invoice, returned pieces, supplier statement and replay together.

## Verification boundary

The historical [state registry](../implementation/2026-11-27-v3/parity/state-registry.json) contains 113 Purchase states across seven families. All 113 carry visual PASS and functional VERIFIED labels. 101 have at least one authenticated local capture in the actual field and 12 have fixture captures only. Production readiness is unassessed for 104 and unverified for nine. This audit counted the records and inspected the nine distinct primary Purchase frames plus the three receiving and confirmation alternatives in Figma. It did not rerun all 113 screens.

Run the following from the repository root with dependencies installed. These checks passed on the review source in isolation.

- `npm run test:atlas` includes the new [coverage, receipt and credit tests](../../scripts/purchase-audit-tests.ts).
- `node --import tsx scripts/purchase-source-tests.ts` checks matching and supplier defaults.
- `node --import tsx scripts/purchase-photo-sequence-tests.ts` checks saved and queued photos.
- `node --import tsx scripts/purchase-worklist-summary-tests.ts` checks migration 049 with PGlite.
- `node --import tsx scripts/purchase-return-safety-tests.ts` checks migrations 015 and 046 with PGlite.

The two PGlite tests exercise historical functions in small schemas. The [#124 release record](https://github.com/Mady356/threadflo/blob/cd5a3d2c5757a9a9edccfa83e3993e455697ccf6/docs/release/unified-integration/README.md#L43) attributes 31 merchant-day and 21 interruption passes to earlier work. Repeat those suites on the actual candidate with connected test services before relying on them. Physical camera, printer, hosted posting and external accounting acceptance remain open.
