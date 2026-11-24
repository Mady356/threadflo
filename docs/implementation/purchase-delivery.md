# Purchase delivery · strict audit · 24 November 2026

This audit supersedes the acceptance statements in the archived 20 November record below. It started from verified PR [#21](https://github.com/Mady356/threadflo/pull/21) head `16c7af60cd6b7690e3587a8d357f1bf4f91c715a` on `codex/purchase-consolidated-figma`, using isolated worktree `/private/tmp/threadflo-purchase-figma`. The live PR head was rechecked before preparing the update. The original dirty experiment checkout and other module branches were not modified.

**Ready for merge: NO.** The current connected Figma page still contains the same142 source-derived states. The final matrix has 51 visual PASS states and 91 NOT VERIFIED states; no confirmed visual FAIL remains after the correction pass. No142/142, pixel-perfect or production-readiness claim is made.

- [Exhaustive nine-column matrix](purchase-figma-parity.md) and [structured142-state records](purchase-state-matrix.json).
- [Changed-files, contract and separate migration review](purchase-completion-review.md).
- [Exact commands, environments, source hashes, results and baseline failures](purchase-test-report.md).
- [Every unresolved state, route, observed/expected behavior, severity and safe correction](purchase-open-discrepancies.md).
- [Current comparison manifest](evidence/purchase/comparison-manifest.json), raw screenshots and per-image provenance. Fixture-backed browser captures are distinguished from actual local Auth/API/Postgres/private Storage execution.

The correction pass also fixes the draft-save/confirmation race, keeps action appearance in the canonical stylesheet, and fixes the flat Purchase Records list using scoped original-record summaries, the empty manual-draft item-matching request, exact expanded inline item editing/Apply behavior, compact capture/return/note/credit layouts and the complete measured HTML A4 fit preview. It covers Home search/selection/empty states, original invoice/date/amount identity, compact receiving cards and explicit allocations, manual item rates/details, retained-page recovery, staged notes, linked history, source colour markers, actual document actions, compact A4 HSN columns, exact table/footer spacing and actual inline page counts. Native supplier creation races now use an atomic Purchase-only RPC. Supplier credit-note references and authorized private attachments can link to the actual original Purchase, return or correction; evidence linking adds no financial credit, settlement or stock movement.

The original seven Purchase migrations remain unchanged. Two additional CLI-generated Purchase-only migrations were separately reviewed before local execution: `20261124072348_purchase_supplier_creation.sql` and `20261124073226_purchase_credit_evidence_targets.sql`. The isolated local chain contains113 versions. These additions require explicit integration/deployment review. No hosted migration, main merge, deployment or live ERP write occurred.

Known repository failures remain visible: full lint has the same two archived support.js errors; aggregate retail browser testing stops in the unchanged legacy Sales `.sv-products` assertion; two older Purchase source-text assertions also fail. Dedicated Purchase/browser/domain/native tests are reported separately without deleting or weakening those assertions. Real camera hardware, physical printing/scanning, OS sharing, hosted OCR and live ERP remain unverified. Remaining gaps also include locally testable exact states such as populated item selection, uncertainty/tax recovery, duplicate states, long/full previews and contextual photo/share/return variants; they are not all external limitations.

The rebuilt local operational app is at `http://127.0.0.1:3195/purchase`, backed only by isolated local Supabase and fictional data. Local-only restart/login instructions appear in the archived record and test report. The fixture-only server on 3194 was stopped after its final successful checks; the optimized local review app remains on 3195.


## Final readiness verdict

| Category | Result | Evidence boundary |
|---|---|---|
| VISUAL PARITY | **NOT VERIFIED** | 51 PASS, 0 FAIL, 91 NOT VERIFIED across 142 mapped states. |
| FUNCTIONAL PARITY | **NOT VERIFIED** | 57 exact/bounded states PASS; 85 NOT VERIFIED. Core domain, native race and full local browser/API flows pass. |
| DATA INTEGRITY | **PASS** |Verified isolated local SQL/API/Storage invariants and unchanged full financial/stock/source snapshots; hosted systems were not tested or modified. |
| REGRESSION SAFETY | **NOT VERIFIED** |Scoped tests pass; full lint, two legacy source assertions and aggregate Sales browser checks retain reported failures. |
| READY FOR MERGE | **NO** | Complete remaining exact-state and external acceptance gaps before merging. |

Application implementation: `84fd8367282a044315b718e7ffed40d28b2cc895`. Final test-harness revision: `26e9d12321c4a111836d6d37c4ae4d7d9496863d`, with one hydration wait before unchanged regression assertions. Its application/assets are byte-identical to the passing optimized build at `84fd8367`, manifest SHA `143c1ff9446c2f1087698b681f0a151fe65457b59f6d3c85de5698a08024aa75`. Build, actual API, fixture and test executions keep their own revisions in the test report. The native PDF generator is unchanged from its passing `a5fd7d52` execution. Both original seven migrations and separate branch boundaries remain preserved.

---

# Archived implementation record · 20 November 2026

The following is historical context. Its screenshot counts, code revisions and acceptance statements are not current evidence; use the strict audit links above.

# Purchase delivery · 20 November 2026

Branch: `codex/purchase-consolidated-figma`, base `8a84da0`. Tested code commit: `a68b30d23891ab11266ca1cea5a4cac5d5c209e2`. The following report update changes documentation only. Original dirty worktrees and the separate Sales draft are untouched. No hosted migrations or production transactions were performed.

## Scope and component inventory

- `/purchase`: `PurchaseHome` unfinished-only workspace, independent saved drafts, search and inline one-source return selection. Recorded history remains `/more/purchases`.
- `/purchase/purchase-entry?draft=…` and `/r/…`: durable ordered capture, interrupted reading/manual continuation, supplier/item preparation and matching, item-first review, variants/photos/notes/tax, receiving, A4 preview, record, later receipts, share, labels and linked history.
- `/purchase/purchase-returns?purchase=…`: goods return; `mode=correction`: stock-free adjustment; `event=…`: the saved event.
- Added APIs: `purchase-invoices/{receiving,return-batch,adjustments,supplier-credit,credit-file,linked-records}`. Updated source/worklist/matching/share-post and `retail/purchase-labels`.
- Canonical React/Figma registry: `components/threadflo/design-system/component-map.ts`. Headers, search, fields, buttons, sheets and action bars reuse approved controls. EditableActionField is the existing 62px label/value field with its full area as a native selector. NavigationAction only arranges the existing navigation variant's title/outcome; no new appearance family.

## Operational guarantees implemented

Initial receiving retains full invoice liability but creates only accepted stock. Later receiving locks/revisions the same purchase and appends only the delta, without another invoice or accounting entry. Explicit variant allocations are required for ambiguous partial receipts. Returns are atomic and trace original source, variant and current custody. Credit-note attachments are private evidence, not another credit/refund settlement.

Price corrections apply to units kept (original quantity minus posted returns), including sold/transferred kept units. Original documents and stock remain unchanged. Later returns use the corrected remaining financial basis. Competing corrections/returns share a version fence. Supplier balances distinguish original purchases, posted returns and signed financial adjustments.

One supplier + printed article is one item across colours. Colour/size quantities and original invoice lines remain distinct. Different suppliers remain separate; ambiguous historical product mappings need an explicit choice. Existing Item Master metadata is not overwritten by later OCR or receipt descriptions.

Configured, approved Tally amount corrections use ledger-only notes with original bill identity, no stock payload, read-back reconciliation and no blind resend. Unsupported provider/mapping combinations remain needs-attention. Queueing is not acknowledgment.

## Database review

Seven prepared migrations, all tested with the complete existing 001–104 chain on isolated local Supabase:

1. `20261120194245_purchase_receiving_completion.sql`
2. `20261120195352_purchase_return_batches.sql`
3. `20261120202305_purchase_financial_adjustments.sql`
4. `20261120221005_purchase_supplier_design_grouping.sql`
5. `20261120222635_purchase_retained_unit_financial_basis.sql`
6. `20261120230039_purchase_amount_accounting_export.sql`
7. `20261120233720_purchase_item_details_and_colours.sql`

Review/deploy these together. No hosted application is claimed updated. Explicit loopback SQL verified all six new event/evidence tables have RLS and no anon/authenticated direct privileges; eight new RPCs are invoker-only with no public/member execute. CLI security advisors were not run: automatic safety review rejected their ambiguous default target; local grants/RLS checks were used instead.

## Verification

| Check | Observed result |
|---|---|
| Production build / TypeScript | Pass; existing repository warnings retained. |
| Focused changed Purchase/shared files ESLint | Pass, zero errors; native-image advisories. |
| Full `npm run lint` | Fails on two unchanged archived `design_handoff_purchase_invoice/support.js` errors: deprecated ReactDOM.render and module assignment; 155 warnings. Not suppressed. |
| `test:design-fidelity`, `test:design-fidelity:browser` | Pass; canonical actions/fonts and operational shared-UI regression checks. |
| `test:retail`, `test:retail:concurrency` | Pass; isolated PostgreSQL only. |
| Dedicated Purchase browser suites | Pass: review/manual, matching, variants, partial/multiple-location receiving, later receipts, return/correction/credit, lost acknowledgments, capture recovery, genuine PDF and labels. |
| Aggregate `test:retail:browser` | Fails before Purchase in unchanged Sales test expecting obsolete `.sv-products`; dedicated Purchase suite run separately. |
| `test:smart-capture`, `test:purchase-source`, `test:inventory`, `test:share`, `test:accounting` | Pass; mocked/local provider behavior as documented by each suite. |
| New receipt/partition/return/financial tests | Pass, including original GST/charges/cumulative cents, zero-value cases, immutable stock, supplier balances, private evidence and role/replay guards. |
| New native PostgreSQL races | Pass: receiving/returns, same-article Blue/Red purchases, shared financial revisions and exact-event replay. |
| Bridge / accounting automation SQL | Pass, 64 Bridge tests plus actual isolated SQL staging/orchestration; no live ERP writes. |
| Real browser → API → local Auth/Postgres/Storage | Pass without substituted API responses: original private bytes, partial stock/full liability, later receipts, repeated article, returns, kept-unit corrections, credit evidence, roles/CSRF/stale guards and offline print queue. |
| A4 PDF | Pass: literal source articles, GST-inclusive amounts, independent freight/discount, bounds and nine-page long-item pagination; Poppler render inspected. |

Automated browser tests use existing Playwright because the dedicated Browser plugin/skill is absent. Available Playwright MCP was also used for manual inspection. At 390×844, inspected side-by-side source/runtime evidence is in [the comparison manifest](evidence/purchase/comparison-manifest.json); responsive overflow checks cover 320, 360, 430 and 1440. A passing build is not used as visual acceptance.

## Visual review / remaining differences

The [142-frame matrix](purchase-figma-parity.md) preserves the pre-work baseline and separately records current implementation/evidence. There are 16 primary/important-state comparisons plus A4. Other copied states are mapped to parameterized operational components but are **not independently screenshot-certified**. No 142/142 or full-system visual-parity claim is made. The earlier 27-point cross-module audit remains separate and is not closed here.

Visual corrections included the old label dialog, oversized supplier selector, return review grouping, incorrect preserved scroll, recorded summary grouping and screenshots taken before approved SVGs/fonts loaded.

Intentional exceptions:

- Runtime omits Figma's 32px preview-only OS strip. Current 48px primary controls and 44px minimum targets supersede older copied instances.
- `2387:2326`: latest user rule removes creating another item for the same supplier/article. `2387:2484`: existing quantities can be reconciled inline before adding a colour; Add photo commits the explicit variant and returns through the existing camera/review path.
- `2387:4286/4295`: partial multi-variant receipts use explicit inline size/colour allocation, never guessed proportions or a new wizard.
- `2387:7640`: dynamic permanent UF piece barcodes replace illustrative Figma variant-code barcodes. Collapsed details expose distinct IDs and the actual paper layout. Existing paper choices do not change global printer settings; narrow paper that would clip an identity is rejected. Staff must load selected paper. Physical print/scan quality remains unverified.
- Missing manual originals/photos are never fabricated. Accounting states reflect actual configuration, not Figma's illustrative Queued text. Fictional values/selected states are not pixel-equality assertions.
- Shared Item Master/Passport and general More destinations were preserved, not independently redesigned.

Open visual differences: `2387:10041` illustrates a separate “Supplier adjustment · Awaiting” row; `AmountCorrection.tsx` displays the saved correction and actual accounting state but does not fabricate a supplier acknowledgment state. The A4 `D01` HSN-table column spacing is not pixel-identical; source article references, financial values, typography, page size and pagination are verified. These differences remain explicit review items, not claimed visual parity.

Remaining external acceptance: real mobile cameras/OS sharing, physical printing/scanning, hosted OCR/provider configuration, live configured ERP reconciliation, plus individual visual verification of all copied state variants. Complex original purchase exports retain existing unsupported-provider/mapping guards rather than inventing ledger allocations.

## Local review

Open `http://127.0.0.1:3195/purchase`. This is the real operational application using **only** isolated local Supabase Auth/Postgres/private Storage and a fictional workspace, not the dev-auth fixture server on 3194.

Local-only login: `owner@purchase.threadflo.test`, password `LocalPurchaseReview-2026!`. Restart with `SUPABASE_LOCAL_CLI=<installed CLI JavaScript entry> node scripts/purchase-local-review.mjs --production` after starting this checkout's local Supabase stack. This builds an optimized local preview; `--no-build` reuses that build. No hosted keys, real documents, cloud inference, live ERP or physical printer agent is configured by the launcher.

Parallel development-server rebuilds caused cold-route request timeouts during earlier repeat runs. Saved-draft restoration stays bounded and safely retryable without blank overwrites; its timeout is now 30 seconds. The handoff uses one optimized local production build instead of competing development rebuild loops. Test diagnostics redact request cookies.

Final optimized-preview repeat passed after the fresh-browser test explicitly waited for login hydration and verified the password-visibility control before entering credentials. The earlier fast click hit static SSR markup; it was a test readiness race, not a rejected login or a cookie/security bypass.

Additional targeted commands: `node --import tsx scripts/purchase-receiving-tests.ts`, `scripts/purchase-return-batch-tests.ts`, `scripts/purchase-financial-adjustment-tests.ts`, `scripts/purchase-entry-pdf-tests.ts` (same runner); `node scripts/purchase-consolidated-browser-tests.cjs`. The full-stack local script is `SUPABASE_LOCAL_CLI=<installed CLI JavaScript entry> CHROMIUM_PATH=<Chrome executable> node --import tsx scripts/purchase-local-e2e.ts`; it refuses anything except the explicit loopback local stack and creates fictional test transactions only.
