# Completion assignment — working acceptance record

**Assignment not complete.** The full [user contract](CONTRACT.md), original 27 finding IDs and 630-state acceptance obligations remain in scope. This is the first Sales implementation increment, not a substitute audit or a full-system parity claim.

## Prerequisite and isolation

The user authorised verification/merge of PR #15. Fresh typecheck, canonical-control/domain/real SQL tests and actual-route fixture browser regression passed; GitHub's Vercel status was successful. PR #15 was merged to main as `8a84da0cf467e9940937805f78420a1aab0f3da0`. This work starts from that commit on `codex/complete-sales-phase-a` in `/private/tmp/threadflo-design-fidelity`. The original dirty experiment checkout is untouched.

The connected Notion HQ returned 404; newer HQ requirements could not be verified. The explicit supplied contract and accessible Figma are the authority for this work. Figma session `7e5e4afc-31bb-4880-be50-22dcdfa68458` inspected the consolidated page and exact affected nodes. No production database, live customer transaction, Bridge posting or manual deployment was performed.

## Working implementation inventory

Latest user clarification (19 November): keep the approved Order details frame unchanged; do **not** add an overflow Edit/Cancel entry. The user will redesign that entry. The proposed control and generic actions sheet were removed. Existing demand editing, cancellation and revision handling remain in `SalesOrders.tsx`, technically reachable at `/sales/orders?id=…&editor=1`, with no new visible entry. This preserves the implementation for connection to the future approved entry; discoverability and its final Figma flow remain a release gap, not a completed feature.

[`STATE_MATRIX.jsonl`](STATE_MATRIX.jsonl) contains 642 entries: every original 631 frame (630 app states plus one printable asset) and 11 additional current revisions. Each original entry retains its node, expected state, prototype actions/destinations, candidate operational component/route/API/records, finding ID, test candidates and open acceptance fields. `scripts/completion-inventory.mjs` reconciles these inputs and verifies component paths. **Heuristic workflow mappings are explicitly candidate mappings, not proof that every screen has been inspected or implemented.** The complete per-node visual/functional inspection remains work, and no entry is automatically marked Complete. The prior correction matrix remains an independent checklist.

## A-SO-01 — reference to actual stock to partial invoice

| Boundary | Actual implementation |
|---|---|
| `/sales/orders?id=…` | `SalesOrders.tsx` preserves the existing demand editor/recovery; saved orders use `OrderFulfilment.tsx` for separate order details and actual-item matching |
| Item selection and review | Figma `2188:23211`, `2188:23148`; scoped real catalogue, exact piece/lot picker, no purchase or stock creation; durable original matching request |
| `/api/sales/orders/matches` | Authorised GET and POST, validated entity/operation/request, stable scope/CAS errors, no sequential stock writes |
| Invoice quantities | Figma `2188:23281`; matches stay distinct, one selling location, quantity bounds, local refresh recovery, actual item/price/tax reload before checkout |
| Checkout handoff | Uses existing `/api/sales/visits` save and `/sales?visit=…`; one retained proposal identity. A save is not an invoice. Existing tax review/final explicit confirmation remains in force |
| Invoice transaction | New local migration wraps, rather than replaces, the installed invoice RPC. Locks source order, checks remaining demand/match/actual stock, then commits invoice, stock and invoiced quantities atomically. No advance or additional payment is invented |
| Traceability/history | Reference design/code and actual product/code/stock/source metadata are separate immutable snapshots; issued invoice links and immutable item summaries are retained; partially invoiced order shows progress and stays open, final fulfilment becomes completed |
| Recovery/permissions | Version gate fails closed on an older schema; exact request replay works after later revisions/completion; stale and competing confirmations cannot double-consume stock or demand; matched/invoiced references cannot be rewritten |

New shared capabilities are documented in `components/threadflo/design-system/component-map.ts`: approved 74px order header with native 21px Back, 50px order-picker search, and the existing Figma 28px selection square inside a 44px target. These were missing code capabilities, not invented button roles. Shared `Button`, `Sheet`, `TaskHeader`, `SearchInput` and existing exact-stock `PiecePicker` remain in use.

## Verification and reproduction

- `npx tsc --noEmit --incremental false --pretty false`.
- `node --import tsx scripts/sales-order-tests.ts`: existing demand/revision/cancellation SQL invariants.
- `node --import tsx scripts/sales-order-fulfilment-tests.ts`: real new migration + existing invoice SQL in isolated PGlite. Reference/actual identity, no-effect matching, partial/final issue, original replay, stock conflict rollback, role/CAS and privileges.
- `npm run test:design-fidelity`: canonical-control guards and existing catalogue/Production planning/atomic original-unit regressions.
- `CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' node scripts/sales-order-fulfilment-browser-tests.cjs`: actual localhost routes, fictional HTTP fixtures, external requests blocked. 390×844 plus 360/412/1280px bounds; matching review → lost acknowledgement → refresh/original retry → staged quantities/refresh → durable checkout draft → second lost acknowledgement/retry. No premature confirmation, no page exceptions.
- Native PostgreSQL 17.11 at loopback **55491**, database `threadflo_sales_20261001`, was created solely for these tests. `sales-order-api-fixture.ts` installs fictional data, existing invoice/GST functions and the new migration; it refuses hosted URLs or other databases. No hosted credentials are used.
- With the second local dev server on 3193 configured using only `THREADFLO_SALES_TEST_DATABASE_URL` for that disposable database and a fictional `THREADFLO_SALES_TEST_TOKEN`, `scripts/sales-order-api-tests.ts` makes real HTTP requests through the actual routes. It checks missing authentication 401, cross-store 403, an exact matched lot beyond the first 100 stock rows, authoritative customer/order identity, no-effect matching/replay, invoice draft with no issue, reviewed GST numbering, atomic partial issue/replay, stale 409 and concurrent final invoices (one 200, one 409). The test authentication adapter is not hosted Supabase/JWT acceptance.

Browser plugin was unavailable; existing Playwright/system Chrome was used. Test source, exact tested commit and final command results are recorded in the PR, with detailed limits in [TEST_RESULTS.md](TEST_RESULTS.md) and original comparisons in [VISUAL_COMPARISONS.md](VISUAL_COMPARISONS.md). Typecheck/build alone are not visual acceptance. Mixed-unit order details now retain separate unit families rather than displaying fabric as pieces; wholesale acceptance remains open.

## Remaining work — do not silently close

S-01 is still partial: source-specific advance collection/allocation/cancellation accounting; complete customization media/revisions; linked Production/purchase output discovery and sourcing progress; all ready/custom/multi-variant, mixed-unit and wholesale variants. The existing generic new-order/line editor is not yet exact visual parity. Selected known unit/stock/reference rules are tested; the entire Sales Order lifecycle is not accepted.

The rest of Phase A (checkout/issued records, no-stock amount correction, exchange/store credit, complete customer/draft acceptance), Phases B–E and full Phase F remain open in the contract and matrix. Connected hosted authentication/RLS, real camera/scanner/print/share, Windows Bridge/Tally and uncertain legal/tax requirements require their separate acceptance gates. No current tax classification was guessed or changed by this increment. The new migration has not been applied to hosted Supabase.
