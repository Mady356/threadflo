# A-SO-01 verification record

Scope: actual-item matching, original-reference traceability, a saved invoice proposal, partial/final invoice transaction and read-only order progress. This is not acceptance of Phase A or the application as a whole.

## Environment

- Isolated worktree `/private/tmp/threadflo-design-fidelity`, based on main `8a84da0cf467e9940937805f78420a1aab0f3da0`.
- Next.js 15.5.19; system Chrome through the repository's Playwright runner. Browser plugin was unavailable; no extra browser was installed.
- Browser actual-route fixtures: localhost 3192, 390×844 plus 360/412/1280px overflow checks; external requests blocked.
- Native PostgreSQL 17.11: disposable loopback cluster on 55491, database `threadflo_sales_20261001`; real APIs served on localhost 3193 with the existing **development-only fictional authentication adapter**. This is not hosted Supabase JWT/RLS verification.
- All fixtures are fictional. No hosted data transaction, Bridge posting, inference or manual deployment was performed for this increment. The prerequisite PR #15 was merged to main with the user's authority; this Phase A branch is not merged or released.

## Checks

| Check | Result and limits |
|---|---|
| TypeScript | Pass: `npx tsc --noEmit --incremental false --pretty false` |
| Production build | Pass: `npm run build`; pre-existing image/hook and stale Browserslist warnings remain. Build success is not visual acceptance. |
| Scoped ESLint | No errors. Existing native SVG/image warnings remain; the new unstable dependency warning was corrected with `useMemo`. Repository-wide legacy archive lint issues are not claimed fixed. |
| Existing demand SQL | Pass: `node --import tsx scripts/sales-order-tests.ts` |
| New migration / existing invoice SQL | Pass: `node --import tsx scripts/sales-order-fulfilment-tests.ts`, fresh isolated PGlite. Matching has no inventory effects; role/unit/CAS guards, partial/final commit, rollback, immutable source snapshots, original retry after completion and anon execute denial checked. |
| Native API → PostgreSQL | Pass: `scripts/sales-order-api-tests.ts`. Missing fixture token 401, cross-store 403, exact lot beyond the first 100 rows, invalid stock ID 400, authoritative customer/source, matching replay/no stock movement, save without issue, reviewed GST numbering, partial issue, exact replay, stale 409, competing final invoices **one 200 / one 409**, no duplicate stock deduction, completed demand zero eligibility. |
| Canonical controls/domain regressions | Pass: `npm run test:design-fidelity`; canonical action owner/legacy font/superseded/variant guards have no failures. Existing same-variant filters, price/availability, mixed original-unit receipt and atomic Production tests pass. Static audit counts are inventory, not automatic parity approval. |
| Actual-route browser | Pass: `scripts/sales-order-fulfilment-browser-tests.cjs`. Review and choose-another have no writes; lost matching acknowledgement → refresh → exact replay; staged quantities survive refresh; checkout saves one draft but never confirms; lost draft acknowledgement replays the same visit/event; state error/retry; populated/loading/empty/unavailable picker; partial progress; remaining-only selection; issued invoice navigation; no page exceptions or horizontal overflow. |
| Inventory reproduction | Pass: original 631 frames plus 11 additional current revisions = 642 entries. `scripts/completion-inventory.mjs` reproduces `STATE_MATRIX.jsonl`. No entry is automatically Complete. Most mappings remain explicitly unverified workflow candidates. |

The browser's only error console messages in the final run are the two deliberate connection resets and deliberate 503. They are listed in [browser-results.json](evidence/browser-results.json). Earlier failed test iterations are not counted as acceptance; the issued-record fixture initially omitted its required event kind, was corrected to the actual API schema, and the complete run passed.

## Release / data safety

New migration: `20261119083811_sales_order_actual_items.sql`. It has **not been applied to hosted Supabase**. It adds service-only, RLS-enabled source-match/invoice-link tables and wraps the installed invoice RPC so order demand and existing invoice/stock effects commit atomically. Non-order actions continue through the installed implementation. API and row-trigger tests reject detaching a saved order-linked checkout from its source. The application fails closed for order invoice confirmation if the capability is unavailable.

Before any hosted rollout: review the full migration against the target's installed migration history and function definition, take the normal backup, apply only with explicit authority, then verify hosted authentication/permissions and the connected transaction using an approved non-customer test scope. Do not infer authorization to apply it from this PR.

## Still open

Source advances and allocations/refunds, full customization media/versioning, exact new-order editor, complete Make/sourcing/receipt progress, source-specific exception screens, the user's forthcoming redesigned actions entry (no overflow, as instructed), remaining Sales flows, Phases B–F and the independent 27-finding checklist. All hosted/device/Bridge gates remain open. See [README.md](README.md) and [VISUAL_COMPARISONS.md](VISUAL_COMPARISONS.md).
