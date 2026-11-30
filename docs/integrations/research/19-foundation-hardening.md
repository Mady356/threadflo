# Foundation-only hardening delivery

This branch starts at reviewed foundation `dd2622ab10237f0591039d7d216effeafe3affe5`. It imports no provider branch, registers no additional provider, and leaves the original adapter index and reviewed adapter implementations unchanged. Shared changes were prepared on an isolated hardening branch and published to PR #45 independently of the separate seven-provider integration candidate.

## Shared behavior

- Authenticated multi-account OAuth grants remain worker-sealed until the researcher selects a provider-returned opaque choice. Selection is requester/tenant/provider-bound, expires after ten minutes, and revalidates the selected account before creating its permanent connection. Reauthorization binds the prior account, host and credential epoch.
- Callback evidence has typed standard, Shopify-signature and Zoho-region variants. Arbitrary callback URLs or organization identifiers cannot establish account identity. Provider-specific signature verifiers belong to the separately reviewed provider adapters.
- Worker operations and collection requests check their current lease, requester scope, connection state and credential epoch before outgoing calls. Revocation still reaches the provider after the requester's grant is removed. Missing local connectors fail closed through the shared registry; no production Bridge channel is registered here.
- Source inconsistency has its own `sourceChanged` result. It marks the affected scan incomplete and preserves earlier complete evidence. Long provider waits release the worker lease and preserve durable checkpoints/retry budgets.
- Endpoint policies select exactly one query-compatible rule. Ambiguous or undeclared calls fail before transport. Explicit, validated source-identifier declarations can avoid inappropriate numeric masking; sensitive names and paths retain priority.
- Each observation retains its own lossless collection provenance even when the source payload is unchanged. Original content-version deduplication and comparison version pins remain intact. Explorer record/version inspection exposes masked observation history.
- Next.js development request logging suppresses Research API URLs. Hosting/ingress callback-query redaction remains an infrastructure approval requirement.

See [18](18-shared-contract-changes.md) for contract semantics and [22](22-oauth-security-hardening.md) for security guarantees and exact unresolved risks.

## Migration and compatibility

Run `npm run research:dev` against a **local dedicated research store**. The existing migration runner applies `005_oauth_account_selection.sql` and `006_observation_provenance.sql` after migration 003. There is no required migration 004. Schema version becomes 6; contract version remains 1 because new fields and adapter methods are optional additions. Older adapters still operate unchanged.

Migration 005 adds worker-owned pending OAuth selections and lease-bound accessors; neither web nor collector login receives direct SELECT on the pending credential envelope. Completed or expired pending secrets are erased. Migration 006 adds immutable observation context; prior observations are honestly marked `legacy_unavailable` rather than inventing historical provenance. Apply both migrations before serving the updated generic API/Explorer. No operational Supabase migration is added.

This branch strips integration-candidate logistics report enrollment/cohort hooks from shared connection and collection code. Those hooks and provider-owned fixtures remain reviewed in the candidate. Named provider-secret environment checks are retained defensively, even though those providers are not registered here. No operational Purchase, Production, Sales, More or Bridge flow is changed.

## Local workflow and CI

`npm run research:dev` creates synthetic researchers, tenants, consent and grants only. It starts independent web/collector processes using separate database roles. Connect `synthetic.storefront` through its consent button, or connect `synthetic.ledger` with the publicly labeled development key `synthetic-ledger-key` and company `SYNCO`. The reusable exact-host fixture registry dispatches only these original providers. Fixture state preserves synthetic tokens, source edits and revocation across worker restart. Unknown hosts have no network fallback. Production, hosted preview and non-loopback fixture activation are refused.

`npm run test:research:ci` runs registered-provider coverage, foundation/adversarial acceptance, connector/fixture registration, OAuth security, collection hardening, provenance, the ordinary Explorer workflow, typecheck, lint and relevant operational regressions. Each PostgreSQL suite creates and destroys its own database cluster. Browser testing uses Playwright because the Browser plugin is unavailable; CI installs one Chromium build. No paid database or hosted service is used. Logs are local by default; diagnostic upload requires an explicit workflow-dispatch input and expires after three days.

The Research workflow has no PR base-branch filter, so stacked provider PRs targeting the foundation receive verification. A registered provider without a single identified acceptance-suite owner fails CI rather than receiving a partial green result. The provider suite map in this foundation branch does not import or execute absent provider code.

## Verification

Original focused results on the foundation-only tree (the later eleventh collection regression is recorded separately):

| Check | Result |
| --- | --- |
| Foundation and credential-isolation acceptance | 45/45 PASS |
| OAuth security | 18/18 PASS |
| Collection hardening | 10/10 PASS |
| Observation provenance | 5/5 PASS |
| Connector scoping | 7/7 PASS |
| Original fixture registration/restart | 4/4 PASS |
| Full repository TypeScript | PASS |
| Full repository lint | PASS; existing unrelated warnings |
| Operational accounting, Zoho and Bridge | PASS |

The worker-backed Explorer test starts with no provider connections or source records, performs ordinary local login/consent and connect controls, queues imports, observes the independent collector, inspects records/profiles, repeats unchanged imports, changes the synthetic source, resumes an interrupted run, compares datasets, verifies exact original upload/download bytes, disconnects both providers and verifies further collection is refused. It captures desktop and mobile evidence outside the repository. The final combined local pipeline passed all **14/14 suites**; [machine-readable evidence](evidence/foundation-hardening-results.json) records the exact scope. The interruption retained page1 and resumed to3 pages/all120 storefront records. Whole-repository lint reported163 existing warnings and zero errors. A first cold Next navigation required explicit target navigation after the ordinary login form established its local session; the test now proves that session before navigating. Local macOS PostgreSQL shared-memory exhaustion from stale concurrent stacks was resolved before the final sequential run. That local bundle makes no hosted CI claim; hosted results are recorded separately below.

Hosted research acceptance passed all14 suites at `73868b79f9a36568d40a2a0e8f7a1c86985ac56c`: [GitHub Actions run](https://github.com/Mady356/threadflo/actions/runs/46072975257). Final review then added a same-page contradictory-duplicate regression and fix: differing observations remain held, the affected scan is incomplete, and earlier complete evidence remains authoritative for comparisons. PR checks record verification of that later revision separately from this historical local bundle.

## Proposed Brain update

INT-RESEARCH-03: shared source-native research foundation hardened with authenticated account selection, worker-local connector registration, meaningful source-change reporting, deferred retries, endpoint ambiguity refusal, explicit provider identifier semantics, and per-observation provenance. Original synthetic adapters remain unchanged. Provider integration is a separate candidate requiring independent review. Research CI now covers stacked PRs and separate worker-backed application flows. Live access remains blocked pending the documented identity, infrastructure, document authorization, token rotation, provider review and merchant-consent approvals. No production deployment, hosted migration, real merchant connection or operational record adoption occurred.
