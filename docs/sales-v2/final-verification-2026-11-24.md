# Sales V2 — earlier local verification checkpoint

The [completion delivery](completion-delivery-2026-11-24.md) and
[current per-state matrix](state-matrix.md) supersede this checkpoint for the
later approved ADV01–29 workflow and named completion/regression evidence.
The working-copy identity/counts and open items below are historical snapshots,
not a claim about the final published PR head. No earlier evidence is erased.

This report supersedes earlier checkpoint limitations **only for the named evidence below**. It does not declare full-system, hosted, device or merchant acceptance.

## Exact working copy

- Branch: `codex/sales-v2-consolidated`.
- Worktree: `/private/tmp/threadflo-sales-v2`.
- Last committed baseline: `6680ad5f33fe7671dd740887f3ddbdff6af21fa4`.
- The continuation is **uncommitted**. Neither main nor the existing draft PR contains all of this working copy. No commit, push, hosted migration or deployment was performed in this continuation.
- The original dirty worktree is untouched. Production PR #23 remains an unmerged dependency; this is not an assertion that main includes it.
- Exact tested operational-code/asset/test manifest after the font-packaging approval: [343-file local digest](/private/tmp/threadflo-sales-v2-qa/approved-font-worktree-code-manifest.json), SHA-256 `4cb842de4d192709de3514d05ef5d94573d300a0df11a51c0e74d80429203266`. This is a working-copy fingerprint, **not a commit SHA**; Markdown documentation and ignored/generated cache metadata are excluded. All included source/binary bytes equal the tested pre-approval snapshot; this follow-up changes packaging permission/provenance documentation only.

## State inventory and visual review

The canonical inventory contains **386 merchant reference frames**: **385 active runtime representations plus I27's source-only explanation preview**. Ten reviewer utilities are excluded from operational routes, including I42. Native exports exist for all reference frames. No invented runtime route was added for I27.

All 385 active native/application pairs received independent human visual triage, using unscaled pairs and full-size inspection of suspect frames:

| Reviewer scope | States |
| --- | ---: |
| Sell, checkout and invoice family — S/C/I | 105 |
| Orders, customer account and amount correction — O/N/A | 113 |
| Fulfilment and exchange — F/X | 70 |
| Merchandise return, store credit and exception/service navigation — M/SC/T | 97 |

The local [comparison gallery](/private/tmp/threadflo-sales-v2-qa/state-review.html), [per-state checklist](/private/tmp/threadflo-sales-v2-qa/SALES_STATE_CHECKLIST.md) and [machine-readable review](/private/tmp/threadflo-sales-v2-qa/state-review.json) distinguish route representation, passing test evidence, human review and unresolved differences. Screenshot generation and the historical registry classifications are not visual approval. Result packets for191 states do not store an actual URL; this missing metadata remains labelled alongside the exact node/test source, not assigned fabricated URLs.

## Corrections made after visual and interaction review

- Owner-approved invoice search: **Open invoice** primary, **Clear search** secondary; Section 7's simple **No matching invoices** message replaces the conflicting bordered card. No invoice-history scanner or invented Other actions entry.
- Native Manrope typography, heading weights, source icons, sheet geometry, task width, footer positioning and spacing use the canonical shared controls. Conflicting legacy source-selection and review-footer rules were removed rather than covered with another reset.
- Cart resume captures the actual cart. Quantity updates distinguish an existing returned line from a new price-specific line. Product counts use actual product identities, not price groups.
- Credit-only payment selection, event-specific split receipt grouping, wholesale captions, native order canvas/chips and actual source matching follow inspected source frames without changing recorded financial facts.
- Compact fulfilment review preserves source rates, stock, advance identity and original unknown operations. Recovery never substitutes a changed remote basket for the original confirmation.
- Draft save/leave can proceed after durable local retention when cloud save is unavailable; failed local retention blocks leaving visibly. No false cloud-saved acknowledgement.
- Invoice/receipt/share/account links retain real immutable references and actual payment provenance. Customer garment work remains discoverable until physical handover, independently of financial completion.

## Operational routes and component ownership

| Route / context | Main components |
| --- | --- |
| `/sales` and its cart/checkout/issued visit states | `SalesWorkspace`, `SalesCatalogue`, `SalesCartSheet`, `SalesCheckout`, `IssuedInvoiceRecord` |
| `/sales/orders` | Order worklist/editor/actions, linked source and planning components |
| `/sales/orders/fulfilment` | Fulfilment overview, exact piece/source selection, held delivery, advance and compact checkout |
| `/sales/history`, invoice/payment/receipt states and More entry | Invoice index, immutable details, collection and receipt/share components |
| `/sales/sales-returns`, `/sales/corrections` and replacement checkout | Original-source return/QC, correction, credit, exchange and recovery components |
| `/sales/services` / More → Alteration services | Customer-owned intake, worker custody, physical return, service invoice and handover |
| `/production?section=orders` | Actual multi-source planning and reviewed issue/receive bridge |

The canonical component/node/variant map remains [component-map.ts](../../components/threadflo/design-system/component-map.ts) and [source-authority.md](source-authority.md). Appearance belongs to the approved shared system; feature styles own layout and documented source-specific instances. Existing essential transaction safety is not removed to imitate sample-only data.

## Current final regression results

All log paths below are under `/private/tmp/threadflo-sales-v2-qa/logs`. Browser captures use actual operational React routes with fictional HTTP fixtures unless explicitly labelled real API/native PostgreSQL. They do not prove database persistence by themselves.

| Check | Current result |
| --- | --- |
| Full offline Sales V2 chain | PASS, `current-sales-domain-final-7.log`; six chained suites, including source, accounting, recovery, custody and privilege checks |
| S/C complete state suite | PASS, `current-sales-worklist-checkout-final-5.log`; 62 native states plus edge captures, loaded Manrope/native geometry, actual control interactions, no unexpected console/page errors |
| Fulfilment compact checkout | PASS21, `order-checkout-browser-18.log`; seven native states, source/advance/payment/review/unknown recovery, 320px and capped 1024px task |
| Exchange | PASS51, `current-exchange-browser-11.log`; all 30 native states, explicit atomic fixture commits and source/recovery guards |
| Orders / source | PASS33, `current-orders-native-final-3.log`; O29 actual open remainder, current canvas/chip, decoded assets. PASS15 final source-card cleanup, `current-source-orders-native-final-4.log`, exact74px/neutral card/native placeholder |
| Amount correction | PASS34 plus edges, `current-amount-correction-nowrap-final-2.log` |
| Store credit / checkout recovery / custody | PASS30, PASS28, PASS28 respectively; `sc23-final-store-credit-browser.log`, `current-checkout-recovery-after-base-css.log`, `t11-final-custody-browser.log` |
| Standard collections / issued source records / draft retention | PASS34, PASS29 and PASS3; `current-collections-final-11.log`, `current-issued-final-9.log`, `current-keep-draft-retention-5.log` |
| Shared operational design regression | PASS20, `current-test-design-fidelity-browser-final-10.log`; master directories/editors, loading/error/retry, Settings/admin/logout, real-data Sales edge cases, staged filters/focus, zero mocked command writes/page errors |
| Full app lint | PASS, `current-entire-app-lint-final-10.log`: **0 errors, 137 warnings**. Warnings are disclosed, not suppressed or called zero issues |
| Static shared design / existing Production SQL regression | PASS, `current-static-design-final-10.log`; canonical action ownership and actual SQL/replay/partial receipt checks, not screenshot approval |
| Final optimized build | PASS, `current-sales-final-state-build-10.log`; optimized compilation, lint/type validation and route generation. Build9 caught two missing types in test callbacks; both were corrected without changing application behavior, and the failed log is retained |
| Direct TypeScript | PASS, `current-types-final-10.log` and `current-types-restored-config-final-11.log`; original tracked Next environment/tsconfig restored after stopping the owned UI test server, no task-specific build-directory edits left |
| Gallery structural check | PASS, `current-state-review-gallery-4.log`;385 runtime pairs/385 human-review records, I27 source-only, no missing native exports or fabricated recorded URLs |

Independent real local API/native PostgreSQL evidence is retained: two SOs → one reviewed JI → partial/final JR → both SIs → both physical handovers; exact reviewed UUID/barcodes; five sold pieces, zero produced pieces remaining, 15m raw material remaining, ₹5,250 actual receipts. Actual-money collection, original-operation replay, kept-unit correction/return, exact-piece conflict, private attachment and default-deny checks are separately named in [test-results.md](test-results.md). No hosted merchant data was used.

The bounded legacy `implementation-package` browser run is **not passing**: `current-test-implementation-package-browser-final-7.log` stops at its obsolete singular Purchase heading; later assertions still expect removed Recorded/Drafts tabs. This establishes a stale cross-module test contract, not a reproduced product failure. Purchase was not changed to restore rejected tabs. The separate 630-state acceptance ledger also remains unaccepted.

## Explicit exceptions and release gates

1. **Conflicting older cart references:** S09/S12 omit For later and say Go to checkout; later C01 supplies the shared cart/order entry. Both cannot be literal pixel parity for the same context. The later operational component is retained and the conflict is documented.
2. **Order actions entry:** the owner expressly declined a new header overflow. O29's destination is implemented/tested, but no unapproved entry is invented. Native PRD Edit and issued-work impact resolution lack approved transaction semantics; originals remain read-only and review obligations visible.
3. **Truthful data and essential controls:** real immutable references/barcodes, long names, actual staff-recorded bank receipts, split-payment access, recovery/physical handover controls and existing essential navigation can differ from sample illustrations. They are not silently certified pixel-identical or falsified.
4. **Receipt font packaging resolved, 24 November:** the owner explicitly approved including only the two generated Manrope400/600 receipt instances. They are present in the local change set with the existing OFL attribution and documented source hashes; this is a narrow exception, not permission for other font downloads/binaries. UI typography is unchanged. Files remain uncommitted with the rest of the continuation. Physical printer/native share/device codec delivery remains unverified.
5. **Hosted/release:** forward migrations are local-only; hosted schema/history reconciliation, staging rehearsal, production role/load coverage and merchant sign-off remain separate. No production migration or deployment is implied.
6. **Other business extensions:** dedicated unapplied-advance refund/transfer, undefined Production-impact resolution, custom partial-lot holds and production-scale pool/load work are not invented by a visual parity task. Unsupported states remain explicit/fail-closed.
7. **Full-system audit:** the earlier [27-point correction matrix](../implementation/2026-11-18/CORRECTION_MATRIX.md) and legacy 630-state acceptance ledger stay separate. They are not closed by Sales' 385 reviewed pairs.

This is a reviewable local implementation and exact evidence handoff, **not a full-system parity or deployment certificate**.
