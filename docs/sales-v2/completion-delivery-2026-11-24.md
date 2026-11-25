# Sales V2 completion delivery — 24 November 2026

**Later connected checkpoint:** see
[Production amendment integration](production-amendments-checkpoint-2026-11-24.md)
for the tested controlled merge of Production `290ef97`, the newly approved
six-screen contract, actual linked-allocation guard reconciliation, 159-migration
rehearsal and complete two-order → Production → invoice/payment/handover run.
The tested commits/counts below remain historical evidence, not a certification
of full current-head Sales/Production parity.

This is the current continuation of [PR29](https://github.com/Mady356/threadflo/pull/29),
on `codex/sales-v2-consolidated`, based on the unchanged Production PR23 branch.
It supersedes older checkpoint limitations **only for the exact work and evidence
named here**. The original dirty worktree, Purchase21, More33 and Production PR
head were not modified. Nothing was merged, deployed or applied to hosted Supabase.

## Latest owner-approved Manage Advance workflow

The new [ADV01–29 source](manage-advance-source.json) explicitly supersedes the
earlier instruction to leave the ledger unchanged until its design existed.
The operational destination is still
`/sales/orders/fulfilment?id=:order&entity=:entity&view=advance`.
There is no additional application route or invented settlement screen.

`SalesAdvanceManagement` uses the canonical TaskHeader, Button, Field and Sheet
components, existing Manrope/Ajrakh tokens, and the approved compact variants.
The component map records the exact new Figma nodes and superseded I32 presentation.

- Original advance receipts stay immutable. Transfers create linked funding
  allocations/root-receipt traces, **not another cash receipt**, SI or stock move.
- Targets are eligible open Sales Orders of the same customer and entity;
  source and target revisions are rechecked under locks.
- Refund due remains a liability until a separately recorded actual Cash, UPI
  or Bank payout. The approved review records the staff's actual-payout
  attestation; Threadflo does not initiate a bank/UPI transfer.
- Partial refunds, partial payouts, multiple source receipts and retransfers
  preserve paise balances and original method/reference/date. A partially due
  refund remains reachable from its existing event card while other advance
  remains available.
- Cancelled demand can still resolve its existing advance without reopening
  demand. Other stock/reservation/demand locks remain unchanged.
- Manager authorization is enforced at API and SQL boundaries. Unknown results,
  later denials, malformed retained data and stale acknowledgements cannot
  erase or replace the original operation. Recovery uses its exact saved request.
- Posting is atomic/idempotent. Concurrent invoice application/refund/transfer,
  opposite-direction transfers and payout races cannot consume one balance twice.

## Other completion fixes retained in this review

- **Partly paid physical returns:** unpaid balance first, only excess refundable
  or creditable; full physical/tax/SR value and original SI remain unchanged.
  Contradictory zero-excess payouts roll back. Mixed unpaid Exchange remains
  safely blocked pending its separate approved allocation contract.
- **Source/Make aggregate lots:** explicit3-of20 holds retain genuine Purchase
  match or actual JR/plan lineage; invoice1/release2 conserves20, sold custody
  cannot be released, and identified physical pieces cannot be split.
- **Customer-owned worker slip:** protected read-only immutable JI-source PDF;
  no merchant stock, financial event, fake barcode or number-on-read.
- **Collections:** review resets the underlying form scroll and waits for decoded
  assets, preserving the approved native header/Close and source context.
- **Reviewed follow-ups:** bounded PR35 guards, PR36 known authorization rollback
  classification and PR38 canonical-schema Sales fixtures are reconciled in
  [followup-reconciliation.md](followup-reconciliation.md). Vision and PR37
  production-security work were not silently ported.

## Verification boundaries and reproducibility

The complete registry now has 425 references: 415 merchant-facing and 10 reviewer
utilities. The historical 396-frame inventory remains traceable. Native frames
are not automatically approved merely because an application screenshot exists.

Use [state-matrix.md](state-matrix.md) for the per-state visual/functional verdict,
exact node, operational route, tested behavior and unresolved difference.
The [comparison index](evidence/artifact-index.json) identifies the packaged,
unscaled native-left/application-right PNGs and their hashes. Figma's32px status
strip is illustrative device chrome, not an extra app header. Actual source
references, dates, balances and payment facts are not replaced with sample data.

The final per-reference local matrix records 392 visual PASS/21 FAIL/2 NOT
VERIFIED and 404 scoped functional PASS/3 FAIL/8 NOT VERIFIED. These counts are
not full-workflow or release certificates: exact asserted behavior and limits
remain on each row. All 29 new ADV states pass their named visual/UI checks.
There are 413 current runtime captures and one retained historical I32 pair;
414 packaged comparison references do not mean 414 current workflows.

The [operational manifest](evidence/tested-code-manifest.json) records exact tested
source/assets/config/tests/migration bytes independently of documentation changes.
The PR records the tested functional commit and evidence commit. A passing build
does not certify visual parity, all roles, hosted migration safety or merchant
acceptance.

### Exact tested source and final checks

- Tested functional commit: `d9c53e653677e11062d5ef556dc520c467860b17`.
- Operational manifest: 2,281 source/asset/config/test/migration files;
  SHA256 `2bebd2a6e87548c596be3d46e5ca67b8b264d87811d7cd882e09135323d1fa7e`.
  `node scripts/sales-v2-code-manifest.cjs --check` passes. Documentation and
  screenshot packaging do not change that operational fingerprint.
- Optimized `npm run build`: PASS `current-final-optimized-build-1.log`.
  No hosted credentials or deployment were used. Generated task-specific Next
  metadata was restored afterward; direct baseline TypeScript passes in
  `current-final-baseline-types-3.log`.
- Global `npm run lint`: PASS, 0 errors/137 warnings,
  `current-final-global-lint-3.log`. No lint suppression or dependency update.
- ADV01–29 native visual/UI check: PASS, 29 native states/15 supplemental cases,
  `current-advance-management-browser-8.log`; separate independent review
  inspected all 29 exact pairs and closed all five recorded visual findings.
- Real browser→Next→native PostgreSQL: PASS,
  `current-final-advance-management-live-clean-5.log`; 100 original UPI receipt,
  50 deferred refund, deliberately lost response and recovery of the same
  operation, 50 actual Cash payout, 50 transfer to an eligible same-customer SO.
  Original receipt stayed byte-identical; no SI/stock effects or extra command.
  Bootstrap and optional profile/naming/ERP reads alone were mocked.
- Full Sales domain chain and the final seven-test completion chain pass;
  current native/actual API/concurrency, worker PDF and shared design checks
  are enumerated in [test-results.md](test-results.md).

Earlier failed runs are retained: final real-browser attempt4 could not launch
the absent default Playwright executable; attempt5 used already-installed
Chrome and passed without installing anything. Earlier hot-update failures
were followed by frozen-source clean-server reruns, not weakened assertions.

Real local API/native PostgreSQL tests use fictional records and the authorized
development actor. They prove actual scoped source/stock/receipt/liability
persistence, not real GoTrue/JWT, hosted RLS configuration, device delivery or
external accounting export. The focused non-demo native advance tests also
assert actual refund accounting-transaction totals. Demo return API fixtures
are not described as posted-journal/export proof.

## Genuine remaining gates

- **O29 `2464:15066`:** no owner-approved Order-actions entry. The owner rejected
  the proposed header overflow; it was not reintroduced to inflate coverage.
- **Later additional advance receipt entry:** ADV01–29 has no such entry; it
  replaces the old ledger's extra receipt button. The existing approved initial
  order advance and backend receipt command remain; checkout applies previously
  received funding, not a new receipt. No extra button/hidden route was invented
  to restore later collection within these exact frames. Its navigation requires
  an explicit owner design decision before claiming every former receipt-entry
  workflow is preserved.
- **O18/O19 and linked-PRD Edit O28/O38/O43:** original issued work is immutable
  and review obligations are recorded, but reconciliation/Edit transaction
  semantics remain undefined. See the exact
  [Production dependency handoff](production-dependency-handoff.md).
- Older cart/reference contradictions and essential actual-money/split/recovery
  controls remain explicitly listed in the state matrix, not certified against
  incompatible sample frames.
- Configurable non-SI document-series behavior lacks an agreed configuration
  contract. Existing genuine entity/FY SI/RC/ADJ/SC/SR/RF identities and historical
  references are preserved; no sample reference or advertised setting is fabricated.
- Restored hosted schema/history rehearsal, PR37 security remediation, real
  Auth/role-by-route deployment checks, production-scale load, physical printers,
  native sharing/device codecs and merchant sign-off remain separate release gates.
- The earlier27-point full-app checklist and630-state legacy ledger remain
  separate. The legacy implementation-package browser test still expects rejected
  Purchase tabs/heading; Purchase was not changed to make that obsolete test green.

## Full Sales/system verdict

| Required verdict | Result |
| --- | --- |
| VISUAL PARITY | FAIL — exact remaining differences are recorded per state |
| FUNCTIONAL PARITY | FAIL — genuine approved-entry/Production contract gates remain |
| FINANCIAL CORRECTNESS | PASS within the named local SQL/API transaction assertions, not hosted/export certification |
| INVENTORY CORRECTNESS | PASS within the named local exact-source/lot/bridge/concurrency assertions |
| REGRESSION SAFETY | NOT VERIFIED for full-system/device/hosted scope |
| PRODUCTION DEPENDENCIES | OPEN |
| READY FOR MERGE | NO |

These broader verdicts do not turn the completed, explicitly tested Manage
Advance workflow into an unresolved design question. They prevent a local Sales
implementation from being misrepresented as full-system release approval.
