# Purchase final gap-closure report

Visual **131 PASS / 2 FAIL / 9 NOT VERIFIED**; functional **124 PASS / 0 FAIL / 18 NOT VERIFIED**. All **142** states remain individually mapped.

Purchase-owned observed defects are closed within the tested local boundary. Overall implementation and release remain incomplete: two shared master layouts, the open stock/view security dependency, external acceptance and a complete fresh Figma export remain unresolved. **Merge NO; hosted pilot NO-GO.**

[142-state gallery](evidence/purchase/final-acceptance-2026-11-24/index.html) · [machine matrix](purchase-state-matrix.json) · [commands and complete logs](purchase-test-report.md) · [exact exceptions](purchase-open-discrepancies.md) · [shared proposal](purchase-shared-contract-impact.md)

## A. Scope, baseline and evidence

Implementation commit `ce1cefbf272ae17bf59d5ba7f995858feff9687b` is on PR21's isolated `codex/purchase-consolidated-figma` worktree. The starting `4d59700` baseline was reproduced before application changes:126/2/14 visual and123/0/19 functional, all142 current Figma IDs, retained source/runtime hashes and paths checked, all comparison pairs inspected, and the unchanged warmed browser suite passed. The original cold-dev refresh failure and setup errors remain in the logs.

Live Figma page2386:62 and authoritative handoff2395:3622 were read.83 fresh screenshot exports are byte-identical to the retained approved sources. The Figma Education-plan MCP quota prevented59 further re-exports; their exact nodes are in [the source gate](evidence/purchase/final-acceptance-2026-11-24/source-export-gate.json). All142 retained source references are still available and visually reviewed. No fully fresh142-source export is claimed. Threadflo HQ returned404; the [attached explicit decisions A/B/C](evidence/purchase/final-acceptance-2026-11-24/approved-gap-closure-brief.txt) govern this pass.

The new gallery maps138 fresh390×844 operational browser captures, one fresh595×842 A4 render, and three native-share source-only states. Old2785 has an explicitly labelled approved replacement capture, not an invented old screen. The source's illustrative32px OS strip is excluded only for844px source frames; raw images remain unchanged. Shared-photo350×512 and standalone390×300 sources retain their native sizes. Coordinator visual inspection is separate from functional execution; no independent peer-review claim.

## B. Changes and approval mapping

| Files in ce1cefb | Nodes | Change and rationale | Verification |
|---|---|---|---|
| `components/threadflo/retail/PurchasePreparation.tsx` |1838,5612,6054 | Whitespace-only invoice/date and unresolved supplier name no longer satisfy the required-field guard. Existing supplier identity/default location rules stay intact. | Actual browser RED for whitespace; final eight field combinations, whitespace cases and branch-default resolution PASS. |
| `components/threadflo/purchase-entry/PurchaseEntry.tsx` |2785→2047 | Existing Receive at selector has a stable accessible name; no layout/workflow change. | Approved replacement's actual Invoice details sheet verifies invoice/date/location and Done navigation. |
| `scripts/purchase-final-state-scenarios.cjs`, `scripts/purchase-consolidated-browser-tests.cjs` |2785,5612,6054,7103 and linked errors | Exercise explicit A/B/C decisions, every existing reason and exact scoped session persistence, required fields and current Review editors. | Full browser suite PASS; selection alone makes zero return calls. |
| `scripts/purchase-capture-recovery-e2e.ts` |1838 | Check disabled entry and absence of Draft after actual private-source recovery, with date deliberately cleared. | Real local Auth/API/Storage; original byte hashes, anonymous refusal, same-draft reload and zero business posts PASS. |
| `scripts/purchase-home-tests.ts` |557/596–648 | Replace obsolete Home source assumptions with approved unfinished-only list, one photo-first start, inline single-source returns and canonical More records. Scope/tap/empty/error guards remain asserted. | Updated source contract and independent operational browser actions PASS. |
| `scripts/purchase-display-regression-tests.ts` |Purchase entry/document states | Follow PDF rendering's move from purchase-share to purchase-entry-pdf and current preview/full HTML branches. Supplier code values and OCR/branch-loading assertions remain checked. | Complete display suite and actual PDF, private share and connected document tests PASS. |

Five visual results are approval-based acceptance, not pixel-equivalence to obsolete/illustrative elements:

| Decision | Exact nodes | Preserved requirement |
|---|---|---|
| A — approved replacement |2387:2785→2387:2047 | Current item-first Review; Received items; source, supplier, invoice and item editing; inline validation; no obsolete separate-item escape. |
| B — approved difference |2387:1838,2387:5612,2387:6054 | Missing required fields disable Add invoice item; D05 removes Draft. |
| C — approved difference |2389:7103 | Incorrect goods and Damaged goods remain prominent; Short length, Sent more than ordered and Other remain under More reasons with unchanged values. |

### Complete P07 function mapping

| Retained old2785 function | Current approved access and proof |
|---|---|
| Invoice number/date/receiving location |2047 → Invoice and delivery details → Edit invoice details. Actual invoice/date/Receive at values and Done are asserted in browser-release; [editor capture](evidence/purchase/final-acceptance-2026-11-24/runtime/browser-release/approved-p07-invoice-editor-390.png). |
| Supplier identity/contact/GST |2047 supplier card → existing Supplier selection/new-supplier editor. Populated search, staged cancellation, same-UUID creation/replay and canonical selected identity have separate browser and actual API/database proofs. No duplicate supplier is invented. |
| Existing/new item, supplier article, colours/sizes, photos |2047 item cards → existing item/variant controls; exact supplier-scoped matching and ambiguity protection retained. Manual existing/new posting and private photograph binding/reopening pass. Actual camera acceptance remains separately unverified. |
| Invoice amounts, discounts, GST and original source | Current Discounts, charges & GST, inline HSN/GST confirmation1764, missing-tax3027 and actual source viewer8161. Full9240 liability is retained; missing GST is Not set, not inferred zero. |
| Apply tax details / validation |1698/1764 explicit item confirmation,3027 tax review and6913 source allocation error replace the old action. Opening an editor does not clear uncertainty; actual explicit confirmation persists without a stock/ledger event. Preview remains blocked until valid. |
| Receipt/preview/draft continuation | Current Received items4277/4286/4295, explicit variant allocation, preview3058/3283/3431 and Save draft. Later4671/4680 keeps the same Purchase and posts only the stock delta. |

The old whole-frame hierarchy is explicitly replaced by user decision A. Its142-row mapping remains; [old versus approved replacement](evidence/purchase/final-acceptance-2026-11-24/comparisons/2387-2785.png) and [approved composition versus current error state](evidence/purchase/final-acceptance-2026-11-24/approved-current-review-comparison.png) are labelled. Normal current Review is compared separately at2047. No required function is discarded or inferred from a screenshot alone.

## C. Transaction correctness

Fresh real browser→local Auth/API/Postgres/private Storage verifies20 invoiced,16 received and later4 with the same original Purchase and full₹9,240 liability. Stock is created only for actual receipts. Permanent original piece identities survive receipt/post/print replay; all20 and remaining18 label selections use those IDs. Two-location returns are atomic and bounded; stale, foreign and invalid requests fail. The retained-unit₹105 correction creates no stock movement. Private original/return/correction credit evidence links and supplier reconciliation remain separate from stock returns.

Six fresh native PostgreSQL suites verify receiving, finance, design identity, supplier concurrency, retail and atomic returns. Prior task databases were preserved, not dropped; [actual preserved names](evidence/purchase/final-acceptance-2026-11-24/native-provisioning.json) account for PostgreSQL's63-byte identifier limit. All114 starting migration files remain unchanged. Build and actual executed source hashes match ce1cefb:1444 application files and1908 executed-source files. [Exact provenance](evidence/purchase/final-acceptance-2026-11-24/release-provenance.json).

The current Purchase APIs retain authenticated business/entity/role checks, canonical snapshots, source ownership, actor attribution, idempotency and concurrency. Read-only previews, reason selection, source views, sharing and label reprints do not silently create financial or stock transactions. Alternate operational routes were inspected: generic mutation still requires its operational actor, operation role, business/entity/product guards and replay protocol; legacy return calls the controlled source-linked return wrapper. The legacy aggregated inward contract is separate from consolidated receipt posting; universal legacy tax/physical-identity equivalence is not asserted. Shared backend owners must retain these boundaries when integrating. Direct database client exposure remains the explicit security blocker below; authenticated UI tests do not close it.

## D. Shared integration and security

More PR33 is still draft/open at `854628c727dc05551ae560ff639c1484514b02d6` (`codex/more-approved-redesign`). The Purchase-linked shared Item/Supplier pages still FAIL visual parity at2389:7048 and2389:7090. Canonical IDs/navigation and permissions pass. More's current MoreItemOverview already supplies canonical catalogue/stock/edit handlers; Supplier still uses ContactMasterDetail. Importing the whole branch or overwriting those defaults is inappropriate.

The original additive renderer proposal was reviewed, not applied blindly. The [v2 proposal](evidence/purchase/final-acceptance-2026-11-24/more-33-purchase-reference-v2.patch) supports existing section/edit callbacks as well as real canonical links; it removes invented edit/deep-link assumptions. Syntax and apply checks pass. It is unwired and **not integrated/runtime-certified**. [Exact owner wiring, data contracts and regression requirements](purchase-shared-contract-impact.md). No other agent's branch was edited, imported, merged or messaged.

Security PR37 is draft/open at `0859733c4f32a3e49ba71104039f45e561d1e4cf`. Its current report explicitly says privileged stock/view exposure remains OPEN, migration not applied, owner authorization not granted and pilot NO-GO. This pass independently read the isolated local catalog: apply_stock_delta is SECURITY DEFINER with anon/authenticated EXECUTE; stock_by_location_view and product_current_status_view have owner-rights options and client SELECT. [Actual metadata](evidence/purchase/final-acceptance-2026-11-24/local-security-catalog.json). No privileged stock invocation or hosted mutation was made. This confirms a real shared security gate; PR37's local SQL tests or current Purchase successes do not establish hosted remediation. Production metadata was not freshly queried in this Purchase pass. Security owner must perform the separately approved remediation and independent verification before any hosted pilot.

## E. External acceptance

| Boundary | Result | Available passing local evidence | Required owner/action |
|---|---|---|---|
| Physical invoice/garment cameras |NOT VERIFIED| Browser permission-denial/readiness/retake/track cleanup, gallery input, private-byte retention and variant context | Device QA: actual target capture/gallery/orientation/retake/reload for1047 and each of2601/2615/2635/2649/2669/2679; retain originals/hashes. |
| Hosted OCR |NOT VERIFIED| Real private multi-page ingestion/retention and interrupted-response recovery; explicit uncertainty/manual confirmation | OCR owner: separately authorized provider extraction on actual test invoices, uncertainty/accuracy/source-page review and durable retry. No provider success is fabricated. |
| Optical barcode decoding |NOT VERIFIED| Actual authenticated permanent-barcode lookup, supplier/original-source scoping, ambiguity and explicit confirmation | Device QA: physical labels + target scanner/camera; foreign/ambiguous/ineligible/missing refusals for9970/9981/9992. |
| Physical printing/scan-back |NOT VERIFIED| Actual original identities,20/18 scope, queue/replay, immutable previews and stock/ledger invariance | Device QA: approved printer/paper, inspect output and scan every issued ID back for7604/7622/7640/8480. |
| Native sharing |NOT VERIFIED| Actual selected generated/original files, preview/download/private hashes; no fake OS sheet | Mobile QA: native opening/cancel/destination delivery and destination byte hashes for6889/6907/6994; verify unchanged stock/accounting. |
| Live ERP |NOT VERIFIED| Existing Bridge authorization, mappings, queue/replay/failure-contract suites pass locally | Integration owner: authorized test connection, mapping/readback and recovery. Separate authorization required for live financial posting. |

## F. Regression results

Optimized build, canonical TypeScript, changed-file ESLint0 errors/8 inherited warnings, inventory, accounting, Purchase source/receiving/returns/finance, retail, workflow, Bridge, capture-v2, smart capture, sharing, photo finalization, Home/display, full Purchase browser, camera lifecycle, durable label browser, fresh A4/nine-page PDF, connected transactions and six fresh PostgreSQL suites PASS within their documented environments. Full repository lint remains FAIL:2 unchanged errors in archived design_handoff_purchase_invoice/support.js and163 warnings. Those unrelated generated-source errors were not hidden or disabled.

There are48 wrapped executions:35 exit0 and13 failed checkpoints, **not48 unique passing suites**. They include an invalid npm script invocation, absent default Playwright executable, cold-dev full reload, baseline source failures, required-field RED, a test's mistaken blank-location assumption, interim renderer assertions and new selector/storage test corrections. Every failed command/source checkpoint is retained. Final focused/connected executions pass; full lint is the remaining executed regression gate. Historical helper-fixture refusals remain historical, not converted to PASS. [Complete command/result/log table](purchase-test-report.md).

### Browser QA boundary

| Check | Result and evidence |
|---|---|
| Page identity / meaningful content | PASS for cited routes; each raw capture retains route, title, heading and viewport metadata. |
| Framework overlay | None in mapped browser capture metadata. |
| Console / runtime health | Actual connected local diagnostics contain0 page errors,0 console errors and0 failed responses. Deliberate transport/unknown-response tests are labelled separately. |
| Interaction proof | Explicit required-field combinations, invoice editor, every reason, source recovery and complete transactions are executed; screenshots do not certify hardware. |
| Artifact gallery |142 cards,281 decoded images; fail/NV/search filters pass; no page errors. This certifies gallery integrity only. |

## G. Separate release verdicts

| Milestone | Verdict |
|---|---|
| Purchase-owned implementation |Observed safely reproducible defects closed; exact overall integration incomplete |
| All142 states accounted for |YES — every row has status, source, evidence/boundary and next action |
| Visually verified |NO —131 accepted (five explicit decisions),2 shared FAIL,9 device/native NOT VERIFIED;59 source re-exports additionally quota-blocked |
| Functionally verified |NO —124 local PASS,18 external NOT VERIFIED |
| Shared integration complete |NO — More Item/Supplier owner wiring and security remediation pending |
| Externally acceptance-tested |NO — camera/OCR/scanner/printer/native sharing/ERP not executed |
| Regression safety |NOT VERIFIED — full lint still fails in unchanged archive |
| Safe for authorized hosted pilot |NO-GO — known stock/view exposure remains open; external acceptance gates still apply |
| Ready for merge |NO |

No deployment, hosted migration, live ERP posting or merge was performed. The branch-specific Vercel Git deployment exclusion remains active. The original dirty checkout and Sales, Production, More, Integration and Security branches were not modified by this work.
