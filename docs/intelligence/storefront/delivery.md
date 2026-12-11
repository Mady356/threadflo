# Storefront V1 delivery and observed verification

Implemented on `codex/storefront-conversion-agent-v1`, based on `aee4c1d7fd702cd8a0c91f7dc2ec3ac422363939` from PR #92. The exact final commit and draft PR are reported in the delivery message and PR metadata. The PR targets `codex/cash-reconciliation-agent-v2`; it remains draft, unmerged and undeployed.

## Try it

```sh
npm run dev:storefront
```

Open the random local sign-in link printed by the command. In **Intelligence → Storefront**, choose a page, edit the objective and run an investigation. Try the original/proposed/Compare views, colourway selection, filter and test cart. Open investigation details for sources, actions, missing information and verification. Review the local preview, restore an accepted original, or reopen history. **Inspect only** performs the same observation without editing.

Requirements: installed repository Node dependencies, PostgreSQL 17 binaries and installed Chrome. The wrapper seeds and removes a disposable loopback database and blanks hosted auth/model configuration. It does not connect a merchant store. Stop it normally with Ctrl-C. Never commit its temporary `local-session.json`.

## Shopping-task comparison

All products and shopper tasks below are fictional controlled fixtures. Interaction counts include recorded regression actions; they are not customer-behaviour measurements.

| Shopping task | Original result | Problem detected | Proposed change | Preview result | Independent verification | Remaining uncertainty |
| --- | --- | --- | --- | --- | --- | --- |
| Determine whether the selected cap fits a 60 cm head | Cannot determine on desktop/mobile | Exact selected-colourway measurement omitted | Add sourced 56–62 cm range beside purchase controls | Task completes on both viewports; variant selection and cart work | Same objective before/after; 5 recorded interactions per run; actual visible range, source, stock and price checked | No evidence of customer frequency, lost sales or conversion impact |
| Find an available adjustable cap on mobile | Baseline task fails; 18 recorded interactions on each viewport | No verified closure/availability discovery control | Working adjustable + available filter using exact eligible colourways | Task completes; 9 recorded interactions; unknown, fixed and sold-out variants excluded | Mobile and desktop real browser; price, available/reserved quantities, keyboard, selection and cart checked | Technical journey only; physical handset and live traffic not evaluated |
| Fit evidence missing, unverified, another colourway or stale | Fit cannot be established | Necessary exact verified measurement unavailable | Specific merchant evidence request; no factual edit | No unsupported preview released | Domain, browser and signed-in UI negative cases pass | Merchant must confirm current exact-colourway measurement |
| Range excludes 60 cm; correct range already visible; conflicting sources | Unsuitable / already answerable / unresolved respectively | No positive-fit basis / no change needed / source conflict | Withhold positive claim / no change / request resolution | No invented fit claim | Same fixture architecture and independent task checks | Conflicts need merchant resolution; no inference from photos or “adjustable” |
| Deliberately wrong range, unknown filter member, sold-out claim or price | Fault injected into a proposed document | Proposal contradicts independent authorized truth | Verification rejects proposal | Acceptance blocked | Independent inspector catches each fault; signed-in UI repeats incorrect-range rejection | Verification covers the supported local renderer, not an external theme |

## Verification evidence

| Check | Observed result |
| --- | --- |
| Repository-wide `npx tsc --noEmit --pretty false` | Passed, exit 0 |
| Relevant ESLint checks across all new/changed TS/TSX/MTS files | Passed, no warnings |
| `npm run test:storefront:domain` | 10/10 groups passed |
| `npm run test:storefront:evidence` | 9/9 groups passed |
| `npm run test:storefront:db` | 10/10 groups passed, including native Passport, scope/role isolation, receipt/content concurrency, stale evidence, restart, review/restore and paused-inspector review races |
| `npm run test:storefront:inspection` | 11/11 real-Chrome cases passed, including deliberate faults and denied redirects/subrequests/WebSockets |
| `npm run test:storefront:browser` with demo running | 12/12 signed-in acceptance groups passed; two additional comparison/mobile-filter checks passed |
| `npm run test:intelligence:v4` | Passed; fixture planner 34/34 passed |
| `node --import tsx scripts/intelligence-tests.ts` | Passed |
| `node --import tsx scripts/intelligence-workspace-tests.ts` | Passed |

The storage suite uses an explicitly labelled deterministic verifier double to isolate transaction/replay behaviour. It is not browser evidence. The inspector suite and signed-in acceptance run actual Chrome through Playwright. The final concurrency fix was independently reviewed and then exercised by the 10-group database suite. The browser UI source was unchanged after its final successful run. The main TypeScript configuration now explicitly includes the new `.mts` demo/database harnesses; their environment annotation was corrected and the repository-wide check repeated.

The signed-in run recorded no page exceptions or external requests. It recorded six unrelated `/api/item-naming` 503 responses from existing shell bootstrap; these are retained in the report rather than hidden. There were no Storefront task failures. Desktop was 1440×1100 and mobile 390×844; inspector witnesses use desktop 1440×1000 and mobile 390×844. Technical performance checks are bounded local checks, not production latency benchmarks.

Sanitized evidence: [signed-in report](evidence/browser-results.json), [independent inspector report](evidence/inspection-results.json), [database report](evidence/database-results.json), [original/proposed comparison](evidence/storefront-compare-desktop.png), [mobile filter](evidence/storefront-discovery-filter-mobile.png), [mobile product and cart](evidence/storefront-discovery-mobile.png), [wrong preview rejection](evidence/storefront-faulty-preview-rejected.png) and [stale review](evidence/storefront-stale-review-mobile.png).

## Present capabilities and limits

**Works end to end:** ordinary local sign-in, store-scoped page/objective input, durable investigation, real original observation before proposal release, exact-variant evidence, both structured editing operations, interactive comparison, independent reinspection, owner/admin review, rejection/revision, restoration, history, read-only mode and stale/concurrent/replayed-request guards.

**Simulated:** fictional merchant, caps, measurements, stock, storefront pages and cart. The cart creates no order. All saved proposal/review changes remain in disposable local preview records. No real customer behaviour, commercial impact, revenue or margin improvement was measured.

**Model/provider access:** zero model calls were made. `local-rules-v1` records deterministic execution. A provider-independent interpretation seam and synthetic callback tests exist; a pretrained provider still needs separately authorized connection and held-out evaluation. Model output cannot grant authority or supply measurements, stock, price or executable edits.

**Merchant evidence:** an actual product/store/colourway mapping, confirmed head measurements, current reviewed attributes, stock/price references and conflict resolution remain necessary for a merchant deployment. The default shared Product Passport reader is tested against a local database. PR #102/#104 compatibility is typed and tested; neither independent merchant branch was merged or deployed.

**Before Shopify publication:** implement a separately authorized external inspection adapter; map a real product/collection/theme; inspect theme capabilities; obtain appropriate scopes and Shopify theme-write eligibility where required; build isolated draft creation, approval-gated apply, version conflicts and restoration receipts; verify on an actual authorized theme. Consented outcome instrumentation and baseline/comparison data require separate work. Read-only access must continue independently. See [Shopify boundary](shopify-boundary.md).

No live Shopify writes, customer messages, real purchases, new paid services, tracking deployment, production deployment or Brain edits were performed.
