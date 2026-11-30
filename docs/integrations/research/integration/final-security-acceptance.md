# Final research security acceptance

For the later combined security, Bridge and first-trial gate results, see [First-trial acceptance](first-trial-acceptance.md).

27 November 2026 · INT-RESEARCH-01–07 · Fixture and disposable PostgreSQL verification

## S01–S25

| ID | Result | Evidence and acceptance scope |
| --- | --- | --- |
| S01 | PASS | Direct SQL with the web login could neither select its asserted researcher nor forge a broker ticket. The same login activated an independently verified fixture session. |
| S02 | PASS | ES256 Supabase-style JWKS fixture refused a changed signature, foreign issuer and foreign audience. |
| S03 | PASS | Expired identity, disabled researcher, expired ticket and revoked grant were refused. |
| S04 | PASS | Verified identity could not read a foreign tenant or be rebound to a different researcher by the web caller. |
| S05 | PASS | A committed ticket could not be reused, its identity did not leak to a later pooled transaction, and a foreign dataset/connection intent was refused. Rollback may permit bounded reuse before expiry. |
| S06 | PASS | Real web SQL could create a queued request and was denied a provider record or a pre-completed provider run. |
| S07 | PASS | Direct web writes of a fabricated provider version and observation were refused. |
| S08 | PASS | Direct checkpoint insert and manipulation of the run and dataset completion state were refused. |
| S09 | PASS | Provider-origin upload attempt was refused. Authenticated file ingestion retained the file origin. |
| S10 | PASS | Direct payload and provenance reads were denied. The scoped masked SQL projection preserved an allowed identifier. |
| S11 | PASS | Direct original content was denied. A foreign tenant got no rows from the original function. |
| S12 | PASS | A real app role with read and export could get neither raw native data nor original bytes without sensitive scope. |
| S13 | PASS | Authorized raw and original functions emitted auditable events with no payload excerpt. Hosted database log delivery remains unverified. |
| S14 | PASS | Two real collector database sessions raced for a renewal and got one reservation. The other saw busy. |
| S15 | PASS | Two synthetic connections with the same opaque grant were fenced across tenants. Provider aliases that cannot be identified still require live semantics review. |
| S16 | PASS | Disconnect and stale lease fenced credential writes and new reservation. An ambiguous remote issuance remained recorded as uncertain. OAuth O13–O14 exercise follow-up requests in fixtures. |
| S17 | PASS | A failed revocation produced an explicit local state for manual reconciliation. O15 exercised fixture provider revoke after grant removal. |
| S18 | PASS | OAuth O01–O08 and the registered provider suites rejected false account scope, stale reauthorization and untrusted callback account fields. |
| S19 | PASS | OAuth O03, O07 and provider callback cases rejected replay, expired choices, duplicate fields and invalid provider signatures. |
| S20 | PASS | Foundation A22/B17 and OAuth O18 checked supported application outputs and logs. OAuth code-free redirects and development request suppression were reviewed. Hosted proxy/ingress redaction and operational log retention are BLOCKED pending an approved target and canary. |
| S21 | PASS | Fixture registry and pinned transport tests established closed real egress. Explorer uses separate standard processes and verifies no external browser traffic. |
| S22 | PASS | Expired and revoked tenant consent denied read and import authorization in PostgreSQL. Collection and operation paths use that authorization before egress. |
| S23 | PASS | Foundation B16 refused a reference set only in the environment and missing tenant approval. The test revoked the tenant approval while a run was queued. The worker rejected it with zero pages. |
| S24 | PASS | Ordinary Explorer with the separate worker exercised all seven families, including first and repeated collection, source revisions, checkpoint interruption/recovery, profiles, originals, comparison and disconnect. The contract suites exercised all eight Zoho regions. |
| S25 | PASS | Foundation A30, request/transport tests and disposable operational Sales, Production, Bridge, Zoho and accounting regressions checked research-only separation. |

## Code and hosted evidence

The exact foundation passed **15/15** local suite categories. The exact integrated candidate passed **25/25**, including all registered provider families and regional variants, the independent-lifecycle SQL cases, standard Explorer, source observations and recovery, permissioned originals and exports, comparison, TypeScript, lint and operational regressions. [Machine-readable suite and runner evidence](evidence/final-security-acceptance.json).

- The final shared code was tested at `411aa00c90cb546bbbbdb8b51e8b4a66a4af1acb` on [PR #45](https://github.com/Mady356/threadflo/pull/45). The final integrated code was tested at `dee08bd0ae1e83ffe2cf400e8de8ee481c0f0772` on [draft PR #50](https://github.com/Mady356/threadflo/pull/50).
- The final Explorer run reported seven provider families, two viewports, 12 screenshots, zero page errors and zero external browser requests. All covered actions used test credentials and simulated provider responses.
- Hosted runs for the exact foundation and integrated code ended before any runner step. GitHub reported an account payment failure or spending limit. The installer check also stopped before selection and skipped Windows. No billing settings were changed. [Foundation run](https://github.com/Mady356/threadflo/actions/runs/46105587384) · [Integrated run](https://github.com/Mady356/threadflo/actions/runs/46105671440) · [Installer run](https://github.com/Mady356/threadflo/actions/runs/46105587517).
- The preceding hosted 24/24 result remains valid specifically for the pinned baseline `5002ed890cbe0a47c43f9b4af00611e480d5d502`. The separate Bridge transport draft remains at its review head. [Baseline hosted evidence](https://github.com/Mady356/threadflo/actions/runs/46074562104) · [Tally transport review](https://github.com/Mady356/threadflo/pull/51).

## Reproduction

Run from the respective reviewed checkout with Node 22, PostgreSQL 17 binaries, npm dependencies and Chrome or Playwright Chromium. Each run creates disposable clusters. The browser uses an ordinary Explorer login with no pre-seeded provider connections or records and a separate worker. The signature test uses an in-process test JWKS and an independently scoped PostgreSQL broker login.

```sh
git rev-parse HEAD
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH RESEARCH_ACCEPTANCE_OUTPUT_DIR=/tmp/threadflo-verified-security npm run test:research:ci
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/research/final-security-tests.mts
```

See the [security audit and migration rollback](../23-final-security-review.md), [provider sandbox matrix](provider-sandbox-readiness.md), and [isolated environment and cost proposal](isolated-research-environment.md).
