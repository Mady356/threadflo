# Unified V3 release candidate

The candidate is under founder review in [draft PR #53](https://github.com/Mady356/threadflo/pull/53). The completion pass below supersedes the earlier verdicts. The final tested source is [98f365fe](https://github.com/Mady356/threadflo/commit/98f365fe). The PR body names the evidence-only tip that follows it. The earlier record at `50c00ab5` and `d8eefd4c` is kept below unchanged as historical evidence.

## Completion pass (30 November 2026)

### Commits

| Role | Commit |
| --- | --- |
| Starting point (published candidate, unchanged on GitHub at start) | `d8eefd4cb5d955b757b15b9da3cd8535c26d8dec` |
| Regression adaptations recovered from the previous agent | `7797c9fb` |
| Sanitized PR #52 launcher and trial findings | `8d2a611f` |
| Invoice page sharing defect fix (first attempt, externalized PDF.js; broke the production build) | `bbeb31ec` |
| Production cold-start allowance in one spec | `56807d9e` |
| Second attempt: pre-minified PDF.js, external setting reverted (build passed, but the dev server still failed to locate the PDF.js worker) | `ab2413fe` |
| PDF.js worker preloaded for server-side invoice page images | `038e93fa` |
| Deterministic reproduction of Finalize during an in-flight autosave (fails on the unfixed code) | `924fca97` |
| **Final tested source**: Finalize no longer reports a replayed autosave as the issued invoice | `98f365fe` |
| Main / approved V3 baselines (unchanged) | `12b1b97d` / `fac462aa` |

Application runtime code differs from the earlier tested `50c00ab5` only in `lib/server/share/sales-invoice.ts` (how PDF.js and its worker are loaded) and `components/threadflo/sales/useSalesVisit.ts` (command handling while an autosave is in flight). The other changes are tests, documentation, one npm script and the sanitized launcher.

### Recovered unpublished work

The previous agent's worktree `.claude/worktrees/threadflo-unified-v3` held uncommitted work. It was left untouched. Its full state is snapshotted verbatim as commit `e3223bed` on branch [`recovery/unified-v3-wip-20261129`](https://github.com/Mady356/threadflo/tree/recovery/unified-v3-wip-20261129). It contained two things:

1. **Regression adaptations for checks A–D.** These were recovered into `7797c9fb`. In D, the scoped fixture responses the previous agent had added for item naming and catalogue profiles were removed and replaced by the strict classification described below.
2. **An in-progress merge of `codex/source-faithful-migration`.** All ten conflicts are resolved in content. It adds a database-administered per-business enrollment gate (`bridge_migration_enabled`) and renumbers the seven migrations to `20261130060401`–`…407`. It was **not** adopted, because this task forbids operational adoption of imported stock and balances. It remains on the recovery branch as the recommended starting point for that later review.

### Original failures and verified resolutions

All four ran on a **fresh PostgreSQL 17 cluster**. The schema was built from all 207 migrations of the tested commit, the database connection limit was 100, and the harness ran the same seeding suites as the original matrix. Results are in [completion/final-results.json](completion/final-results.json). The original failed results remain in [regressions.json](regressions.json).

| Check | Original result | Resolution | Final result |
| --- | --- | --- | --- |
| **A** `playwright test e2e/sales-connected.spec.ts --workers=1` | FAIL: waited for the removed **New sale** link, and nothing after it ever ran | The spec starts from the approved catalogue. It keeps and runs every original functional assertion: autosave persistence across reload, required checkout details, one confirmation with recovery after a lost response, the PDF invoice, the share sheet (including a cancelled native sheet), collection eligibility, return review and the exchange draft. It adds stock, layout and record checks. Running it for the first time exposed a **genuine defect**, now fixed: the invoice page sharing route always returned 503 under Next, because bundled PDF.js threw `Object.defineProperty called on non-object` on import. | **PASS 2/2** |
| **B** `playwright test e2e/production-workspace.spec.ts e2e/production-worker-rows.spec.ts --workers=1` | FAIL: three cases expected worker rows on the Production home | The specs navigate the approved Active jobs, Workers and Accounts screens through a shared fixture helper (`e2e/helpers/production-fixture.ts`). They keep worker creation, autosave, the single workspace POST, receipt count, reconciliation, the exact customer piece, issue, scan, receipt cancellation and stock invariance. The first check allows 45 s for the dev server's initial compile. | **PASS 3/3** |
| **C** `node --import tsx scripts/sales-v2-custody-receipt-api-tests.ts` | FAIL: fixture insert omitted the required `instructions` | The fixture permanently supplies fictional `instructions`. The database constraint is unchanged. The full original suite ran: collision, immutability, rollback, replay, scope and payload mismatch. | **PASS**, plus 21/21 sibling Sales HTTP suites |
| **D** `scripts/sales-v2-production-bridge-connected-browser-tests.cjs` | FAIL: obsolete **Confirm physical handover** heading | Locators now use **Record handover** and **Order fulfillment**. The legacy amendment-navigation block runs through the approved workflow: open the linked Production Order from the Sales order, assert its exact `order`, `entity` and `returnTo`, and confirm that viewing, Edit and Back change no persisted state. Original totals are kept. | **PASS**: 2 invoices (₹2,100 + ₹3,150 = ₹5,250, fully paid), 5 sold serialized pieces, 1 job issue, 2 receipts, 15 raw units remaining, 0 page errors, and native replay preserved the totals |

### HTTP error investigation

| Response | Classification | Evidence and handling |
| --- | --- | --- |
| `/api/item-naming` 503 (28 in the final run) | **Fixture configuration: optional service absent.** These routes need the Supabase service client. The native PostgreSQL fixture has none, so `requireOperationalActor` returns `503 Operational backend is not configured.` | The harness no longer intercepts these routes. It fails on any 503 unless it is a GET to exactly these two routes with exactly that body. Under that condition the flow completes with correct names and money and zero page errors, which shows the intended degradation. The configured path is covered by the Supabase-backed naming suites (`business-naming-tests`, `test:more`, the authenticated More suite). |
| `/api/capture/profiles` 503 (3) | Same as above | Same as above |
| `/api/sales/visits?id=…` 404 (4 in the final run, 2 per first lookup) | **Intended application protocol.** `useSalesVisit` reconciles a client-created draft with the server on mount. A 404 means "not saved yet" and is handled. | Accepted only when that exact draft is later saved, confirmed and handed over for the original customer in the actual database. Every other 4xx/5xx fails the run. The final run had **0 unexpected responses**. |
| `/api/sales/visits/[id]/invoice/pages` 503 (found in A) | **Genuine defect** | Fixed in `038e93fa`. The route uses the pre-minified PDF.js entry, the approach the client preview already used, and preloads the PDF.js worker through `globalThis.pdfjsWorker`. Externalizing the package (`bbeb31ec`) was rejected because it broke the production build. Verified on the dev server (A), in plain Node (two pages), and on a **production server** (`next build` + `next start`, real local Supabase sign-in, `scripts/integration/v3-invoice-pages-route.cjs`): a signed-in user received a correct one-page PNG of an invoice issued through the authenticated checkout, and a signed-out read was refused. The same check on the unfixed `d8eefd4c` returned the 503, so the defect affected production builds too. |
| No confirm request after **Finalize invoice** (found in D, 1 of 6 runs) | **Genuine defect** | If Finalize was pressed while an autosave was on the wire, `useSalesVisit.command` treated that save as a retained operation. It re-sent the save (same event ID, captured in the failing run) and returned success, so Sales showed the issued view although no invoice was confirmed. Nothing incorrect was posted. Fixed in `98f365fe`: a command waits for an in-flight autosave, and reports success only for the operation it sent. Spec A now holds that autosave and presses Finalize while it is in flight; it fails on `924fca97` (unfixed) and passes on `98f365fe`. |
| Intermediate connection-limit 503s (`Could not verify location access`) | **Test-cluster limit.** Each compiled dev-server route can open its own Sales pool of up to 6 connections, which exceeded the fixture's earlier 40-connection cap | Final harness uses `max_connections=100`. No "too many clients" errors occurred in the final run. |

### PR dispositions

PR heads #43–#52 were rechecked and match the recorded inventory: `1ab95e8d`, `c2819d3d`, `411aa00c`, `c6feff51`, `2914050f`, `61c9a49a`, `781262ab`, `a2af4ca9`, `c985989b` (#51, merged into #50) and `ce7db1e4`. The dispositions in the earlier table below stand. No PR was closed and no branch was deleted.

**PR #52 held files**

| File | Disposition | Reason |
| --- | --- | --- |
| `scripts/research/research-local.mts` | **Incorporated, sanitized** as `npm run research:local-env` | Reusable init, release, session, web, stop, emergency-stop, backup and status tooling. Removed: the live-mode and authorization pass-through, provider client secrets, and the hard-coded production identity project. A Keychain `identity-environment` of `staging` or `development` is now required. Secrets stay in Keychain and the compose file still pins live access to `disabled` on internal networks. |
| `scripts/research/provider-test-data/seed-token.mts` | **Held** on source branch | Exchanges a Zoho grant code for a live write-scoped seeding token. Live provider write tooling, outside fixture-only defaults. |
| `docs/.../meta-sandbox-first-trial.md` | **Held**; findings summarized | Account, app and campaign identifiers, an exception approval record and live-probe records. |
| `docs/.../shopify-first-trial.md` | **Held**; findings summarized | App client IDs, store identity and live trial approval records. |
| `docs/.../zoho-us-first-trial.md` | **Held**; findings summarized | Organization ID, live trial records, and an exposed-secret record that still needs owner clean-up. |
| `docs/.../pilot-applications.md` | **Held** | Drafts for production provider access (Meta Advanced Access, Razorpay Technology Partner) in Threadflo's name. Production access is out of scope. Its open Meta business-field risk is carried into the findings page. |

Sanitized summary: [first-trial-findings.md](../../integrations/research/provider-trials/first-trial-findings.md). It contains no identifiers. Every adapter fix it mentions is confirmed present in this candidate.

**Other branches**

- **`codex/source-faithful-migration` (`23c52089`, unchanged).** Audit findings:
  - It adds 7 migrations, 35 security-definer functions, all within files that set `search_path` and revoke public execute (18 revoke statements); a per-function grant review is still due, and about 11,800 lines.
  - **Integration risks:**
    1. Migration timestamps `20261122…` sort before 79 later candidate migrations.
    2. It redefines `retail_stock_rows` and `party_account_read` with `create or replace`. V3 later redefines both, so a fresh install silently drops its version, while an already-upgraded database would regress V3's.
    3. Triggers on `sales_visits.paid` and `purchase_payments` inserts couple it into operational write paths.
    4. Opening activation inserts and updates `inventory_units` and `inventory_movements`.
    5. Seven files conflict with the candidate.
  - **Recommendation:** after founder merge of this candidate, open a separate PR from `recovery/unified-v3-wip-20261129`. Keep the enrollment gate default-off. Keep the renumbered migrations, and rebase the two function redefinitions onto the V3 bodies. Rerun its 145 PostgreSQL assertions, its three browser flows and this matrix. Do not adopt historical stock or balances until the founder sets source-of-truth policy, which is the planned configurable-authority work. The branch is preserved.
- **Vision prototype `3c108b35`** (`codex/vision-phase1-foundation-20261119`). This single file, `lib/vision/capture-foundation.ts`, is **superseded**. `lib/vision/capture-session.ts` defines every one of its contracts (views, workflow, coverage, processing and review states, submission decision, missing views, next correction, task eligibility) and extends them. Nothing references the prototype. Not merged.

### Final local results on `98f365fe`

All on `98f365fee353d6b6270b079133a3b0453fbc053c`, sequential, with exit status, duration and log hash per command in [completion/final-results.json](completion/final-results.json).

| Group | Result |
| --- | --- |
| Fresh-cluster regression set: 207-migration schema, A, B, C with all 22 Sales HTTP suites, D seed/HTTP/browser/replay, plus their seeding suites (36 commands) | **36/36** in the full run, plus **4/4** additional D runs. Before the second fix, D had failed intermittently (1 of 6 runs at `038e93fa`); the cause is the defect above. |
| Combined matrix (84 commands): research acceptance, TypeScript, lint, fresh and populated migration upgrade, V3 registry, six Bridge suites, label pages, Zoho DB and 69 domain suites | **84/84** |
| Research acceptance (nested in the combined matrix) | **28/28 suites**, 7 providers through the ordinary Explorer and the separate worker |
| TypeScript / lint | Pass / 0 errors, 181 warnings (unchanged) |
| Production build (`next build`, clean archive) | Pass |
| Production server (`next start`, local Supabase): authenticated checkout, then invoice pages route on `e45ee884` (test-only commit after `98f365fe`) | Pass: 1 PNG page, signed-out read refused. Fails with 503 on the unfixed candidate. |
| Rust (Bridge agent) | 28 passed |
| V3 registry | 595 states, 34 families, 706 renders verified |
| D HTTP responses (final passing run) | 0 unexpected. Only the classified enrichment 503s and pre-save draft lookups occurred, with 0 page errors |

**Authenticated Supabase suites on the final source:** on `b1ed2827` (application code identical to `98f365fe`), a fresh local Supabase project installed all 207 migrations and served a production build with real GoTrue sign-in. The main authenticated group passed **10/10**: migration roles, provisioning, RLS and tenant isolation, production build, two worker payment flows, owner Zoho review, the More suite and two-role signed-in UI. The supplementary workflows passed **6/6**: scanner, checkout, return ledger, exact-piece Purchase return, two-order job issue and stock transfer.

**Remaining native browser group on the final source:** on `399a8365` (application code identical to `98f365fe`), a fresh amendment cluster ran **35/35**. That covers the five amendment suites and their seed; the native More, Production, Sales catalogue, Intelligence and release suites; eight supplemental suites; hardened stock, replay and RLS; and the Purchase, Zoho, final-layout, design-fidelity, three retail, refunds, customer-account, workflow-correction and Production completion browser suites.

**Coverage:** every command of the earlier 169-command matrix now has a result on the final application source. The original failed results stay in [regressions.json](regressions.json).

### Security and migration verification

- **Tenant isolation, RLS, stock authorization:** final Sales and Production suites (scope rejections leave stock, visits, money and audit rows unchanged), the combined RLS and security suites, and the earlier real-Supabase RLS results (unchanged code).
- **Financial integrity and idempotency:** custody collision and replay, single invoice confirmation under a lost response, advance and refund suites, two-order money totals and native replay.
- **Migrations:** all 207 operational migrations applied on a fresh cluster. The populated upgrade (191 + 16) preserved all 310 original tables. Research migrations 014→017 were upgraded and replayed. Research and operational ledgers stay separate.
- **Research:** Docker egress isolation, credential leases, retry, replay, checkpoint recovery, worker restart, and all seven providers through the ordinary Explorer and the separate worker.
- **Bridge:** IPC, renderer, device DB, label identity, deferred refunds, native restart recovery and 28 Rust tests.

### Hosted CI

Still **BLOCKED**. On `d8eefd4c` (05:48 UTC, 30 Nov) GitHub refused to start every job with the annotation *"The job was not started because recent account payments have failed or your spending limit needs to be increased."* The result on the final tip is recorded in the PR body. Billing was not modified, and nothing skipped is presented as passing.

### Verdicts

| Area | Verdict |
| --- | --- |
| Repository consolidation complete | **YES**. Every PR and held file has a disposition. The source-faithful branch is deliberately deferred and preserved with a recommendation. |
| Operational application regression acceptance | **YES** (local). The four original failures are resolved and the affected workflows rerun. Two genuine defects were found and fixed: invoice page sharing, and Finalize during an autosave. The authenticated Supabase suites were rerun on the final source: 10/10 plus 6/6. |
| V3 design preservation | **YES**. 595 states, 34 families, registry verifier passing. |
| Bridge local acceptance | **YES**. Installed Windows and physical printer checks remain external. |
| Research platform local acceptance | **YES**. 28/28 suites. |
| Migration compatibility | **YES** |
| Hosted CI acceptance | **BLOCKED** (GitHub billing) |
| Ready for founder merge review | **YES**, with hosted CI acceptance outstanding |
| Ready for production deployment | **NO**. Deployment hold, hosted CI, staging restore rehearsal, Windows/hardware and provider acceptance are outstanding. |

### Remaining blockers

- **External:** GitHub billing for hosted CI.
- **Physical:** signed Windows installer on Windows, installed Bridge restart and pairing, physical label printers.
- **Provider:** Meta live reads are unverified and the business-field risk is open. The Shopify `@include` query is unvalidated against the live schema. Zoho owner clean-up of the exposed test client secret is still due. Razorpay and Delhivery access is pending. All live access stays disabled.

### Founder actions

1. Resolve GitHub billing or spending limit, then rerun the PR #53 checks and review them.
2. Review PR #53 at the final tested source, especially the PDF.js fix, the HTTP classification in D and the held-file dispositions. Approve or decline the merge into main. The deployment hold stays in place.
3. Decide when to open the source-faithful PR from the recovery branch, and set the opening-balance source-of-truth policy.
4. Separately authorize a staging rehearsal with backups and verified restores, Windows and printer acceptance, and any provider sandbox under its release controls.
5. Complete the provider clean-up listed in the PR #52 trial records.

## Earlier record (tested source `50c00ab5`, published `d8eefd4c`)

### Acceptance verdicts at `50c00ab5` (superseded)

| Area | Verdict | Evidence or outstanding decision |
| --- | --- | --- |
| Unified repository | **PARTIAL** | The approved application, Bridge, research foundation and seven adapters are integrated. Six PR #52 artifacts remain held. The separate stock and opening-balance adoption branch awaits review. [Source ledger](source-ledger.json) |
| Operational application | **PARTIAL** | Purchase, Production, Sales and More passed the current authenticated workflows. Four original checks remain red as detailed below. [Regression ledger](regressions.json) |
| V3 visual preservation | **PASS** | All 595 states across 34 families retain the approved evidence tree. Thirteen fresh authenticated captures were compared directly. [Visual comparison](visual-rechecks.json) |
| Bridge | **PASS** | Local software passed the desktop IPC, renderer, device database, label identity, deferred-refund, native recovery and 28 Rust tests. Installed Windows and physical printer checks remain open. [Selected output](verified-output.txt) |
| Research platform | **PASS** | All 28 isolated suites passed, including seven synthetic provider families, separate worker collection, Explorer, authorization and Docker egress isolation. Live access remains disabled. [Research results](regressions.json) |
| Migration compatibility | **PASS** | All 207 operational migrations installed on local Supabase. The populated upgrade preserved the original data across 310 tables. Fresh and incremental installations passed for the separate research store. [Migration inventory](migration-inventory.json) |
| Ready to merge into main | **NO** | Founder review, disposition of the outstanding test cases and hosted CI acceptance are pending. |
| Ready for production deployment | **NO** | The deployment hold remains active. Staging restore rehearsal, installed Windows, hardware and applicable provider acceptance are outstanding. |

### Local checks on the tested source

**165 of 169 top-level commands passed.** This includes fixture preparation, build and static analysis. The combined group passed 84/84, authenticated setup and workflows 10/10, connected and browser checks 65/69, and six further authenticated workflows 6/6. The 28 nested research suites are counted once under their parent command. TypeScript and the production build passed. Lint reported zero errors and 181 warnings. [Command ledger](regressions.json) · [Output excerpts](verified-output.txt)

| Original check | Where it stopped | Current evidence |
| --- | --- | --- |
| Connected Sales browser | The older Sales home spec waits for a **New sale** link. The approved home opens the catalogue. The remainder of this original spec did not execute. | Authenticated scanner, checkout, invoice, payment and return-ledger workflows passed. [Paid invoice](evidence/sales-paid-invoice.png) |
| Production worker browser | Three cases across two older Playwright specs expect worker rows on the Production landing screen. V3 opens Active jobs. | Current job issue, worker reads, stock transfer, amendment and sequential reissue passed. [Job issue slip](evidence/production-issue-slip.png) |
| Sales custody receipt API | A direct fixture insert for a Production slip omits the required `instructions` value. PostgreSQL rejects the setup for the collision case. | A separate run supplied fictional instructions to just that insert and completed every original assertion, including collision, immutability, rollback, replay and scope. |
| Two-order Sales/Production browser | After issuing the first invoice, the original spec waits for the former **Confirm physical handover** heading. V3 shows **Record handover**. | A scoped browser continuation used the current handover and fulfillment headings. It verified two invoices totaling ₹5,250, handover of all five original serials, one job issue, two receipts and 15 units of raw stock remaining. Post-invoice native replay preserved these totals. The legacy amendment-navigation assertions in this spec remain unverified. Independent amendment checks passed. |

The last continuation ran against native PostgreSQL through the local Sales and Production APIs. Its 13 captures and zero page exceptions accompany 18 HTTP responses recorded by the browser. These included fourteen 503s from item naming, two 503s from capture profiles and two 404s from Sales visit lookups. The isolated financial fixture does not configure the supplemental enrichment services. The transaction assertions passed. Error-free HTTP coverage remains open for this flow. [Cross-module ledger](cross-module-verification.json) · [Completed order](evidence/production-order-fulfilled.png)

### Source and design baseline

| Revision | Commit |
| --- | --- |
| Main at integration | `12b1b97dd1343a275cb4ce44cc80c397bffe25cc` |
| Approved V3 | `fac462aa10ae216d56b570ec9a7b2826efad964d` |
| Bridge correctness and design ancestry | `f59a1e2c`, `df5befe5` |
| Research foundation and combined providers | `c559a2b0`, `fa457473` |
| Isolated trial infrastructure and acceptance corrections | `60b8bc18`, `83e764ae`, `d5bf934c`, `7fd3e66e`, `07a6baf9`, `50c00ab5` |

Main is an ancestor of V3, and V3 is an ancestor of the tested candidate. Integration used its own worktree, dependency installation and browser binaries. Each consolidated test phase used an archive of the same Git revision and its own generated output. Database work used local, isolated test projects. Read-only inspection covered 38 worktrees including this candidate. Fifteen other worktrees contained changes at the inventory recheck. The inventory records remote heads, merge bases, prior GitHub checks, individual provider files, and Bridge patch IDs. [Source ledger](source-ledger.json) · [Worktree inventory](worktree-inventory.json)

The V3 registry, its screenshots and prior reports have the identical Git tree ID `6bef8bbdc7ced499123573e85283aaa5b57889ef` on both revisions. The verifier checked 595 native Figma references, 706 rendered images and three separate assessments per state. The approved distribution is 113 Purchase, 71 Production, 156 Sales, 203 More and 52 Bridge states, across 34 families. The registry records 595 visual passes and 595 functional verifications within their recorded scopes. Its production-readiness field remains unassessed for 527 states and unverified for 68. The 92-check V3 report remains available as historical evidence. The ordinary operational layouts and Bridge renderer retain their approved implementations. The shell gained the internal Research Explorer route. Dedicated research-web mode bypasses operational workspace bootstrap. [V3 family registry and evidence](../../implementation/2026-11-27-v3/parity/README.md)

Thirteen new authenticated worker and Zoho captures were also compared pixel by pixel with approved application renders. Eight matched exactly. Three differed by at most 12 pixels out of 329,160. The other two differed only in the displayed fixture record identifiers. [Visual rechecks](visual-rechecks.json)

### Integration decisions

| PR | Inspected tip | Disposition |
| --- | --- | --- |
| [43](https://github.com/Mady356/threadflo/pull/43) | `1ab95e8d` | Merged first. A deferred payout resolves the originating return and the verified credit note within the business, company and visit. The payout keeps its own idempotency identity. The native journal persists the replacement before it clears interrupted work. |
| [44](https://github.com/Mady356/threadflo/pull/44) | `c2819d3d` | Both redesign commits already had patch-equivalent V3 implementations. File-by-file checks covered 39 paths and all 22 conflicts. The ancestry merge changes no file relative to the #43 merge. The two-tab renderer, original-label reprints, discovery, queue/history, print uncertainty and owner connection flows remain intact. |
| [45](https://github.com/Mady356/threadflo/pull/45) | `411aa00c` | Merged the dedicated research store, scoped web and worker roles, OAuth, collection, record history, documents and Explorer. Moved the locked PostgreSQL driver into runtime dependencies. |
| [46](https://github.com/Mady356/threadflo/pull/46) | `c6feff51` | Shiprocket and Delhivery are registered through #50. The logistics correction fixture patch matches `ad0bfd6f`. |
| [47](https://github.com/Mady356/threadflo/pull/47) | `2914050f` | Reconciled Tally and Zoho fixtures, eight regional callback origins, supported date-range selection and historical evidence. The common simulator/fixture registry replaces three dedicated accounting fixture modules. #51 supplies the reviewed transport and quarantine tests. |
| [48](https://github.com/Mady356/threadflo/pull/48) | `61c9a49a` | Shopify and Razorpay are included in #50. The persistent-generation and opt-in cross-provider fixture patches match `e32a72db` and `255a44ac`. |
| [49](https://github.com/Mady356/threadflo/pull/49) | `781262ab` | Reconciled the Meta adapter, fixture evidence, privacy/error handling and branch deployment hold through #50. Shared provenance handling supplies source-native identifier hints. |
| [50](https://github.com/Mady356/threadflo/pull/50) | `a2af4ca9` | Merged the combined provider implementation. All seven provider families use the same collection worker, credential leases, durable checkpoints, immutable observations, document history and ordinary Explorer. |
| [51](https://github.com/Mady356/threadflo/pull/51) | `c985989b` | Already merged into #50 at `1fda54840e9c95e55616bc717b47d3fc1a26392f`. Retained read-only Tally intents bound to tenant, business, device, company and credential version, with separate operational accounting paths. |
| [52](https://github.com/Mady356/threadflo/pull/52) | `ce7db1e4` | Reviewed all 73 changed paths. Integrated the account-specific authority model, offline test data, pinned release build, isolated Docker configuration and gated Meta implementation. Six paths remain release-blocked on this source branch. |

Two branches outside the named PR stack require an explicit disposition. The five commits ending at `23c52089` implement operational adoption of historical balances and stock, including seven migrations and new financial write workflows. They remain on `codex/source-faithful-migration` for separate review. The unused `3c108b35` Vision prototype remains on its source branch. V3 uses the later capture-session pipeline. Historical closed PRs and their branches are recorded in the source ledger.

### Shared files and release controls

- **Bridge and native recovery.** Resolved the redesign overlap per patch and per file. Kept version 0.5.1 aligned across desktop, installer metadata, Rust manifest/lock and Tauri configuration. The new native research dispatcher coexists with durable restart recovery and the existing print/ERP protocols.
- **Packages and web runtime.** Combined the test scripts and dependency changes, and retained V3 build and development settings. Next request logging suppresses research and Meta OAuth callback URLs. Middleware permits the three named public legal pages. The default connection directory retains its approved V3 controls.
- **Merchant Meta and live research.** All five operational Meta routes and the merchant page are release-gated. The offline seeder requires an injected fixture transport. The collector's live mode is disabled, the proxy's destination set is empty, and both collector/proxy networks are internal. The runtime verifier checks network isolation and refuses live authorization or unexpected configuration.
- **Held #52 materials.** The live local launcher, token-backed seeder, pilot-applications document and the three merchant trial records for Shopify, Zoho and Meta remain at the original Git ref. None serves as evidence of authorization. The Meta business-verification exception remains closed.
- **Deployment.** The candidate and main both have explicit `false` entries under `git.deploymentEnabled` in `vercel.json`. The original PRs and branches remain available. No hosted database change, account activation, physical print, accounting write to a provider, or financial transaction was part of verification.

### Database compatibility

The [complete ordered inventory](migration-inventory.json) gives every path, version, Git blob and SHA-256. There are **207 operational migrations** and **16 research migration files** through schema version 17. Research version 004 has no file in the source history. The two ledgers have separate targets, roles and migration runners.

- The 191 operational files on the main baseline remain byte-identical. The 16 additions comprise 14 approved V3 migrations, the #51 transport and the #52 Meta connection store. The populated-upgrade test compares the original column values and row sets across 310 pre-existing tables. Its witnesses include stock, permanent barcode identity, invoice, customer account, payment and worker balance.
- Fresh Supabase installation exposed an ownership-grant failure hidden by the native superuser fixture. The unreleased #51 migration temporarily grants its limited NOLOGIN owner to the migration user within its transaction and revokes that grant before commit. On real local Supabase, the non-superuser migration role, authenticated role and service role all lacked SET access afterward. Supabase recorded all 207 files. The standalone native fixture only reuses matching restricted roles on sibling fixture databases. [PostgreSQL 17 role-creation grant behavior](https://www.postgresql.org/docs/17/runtime-config-client.html#GUC-CREATEROLE-SELF-GRANT)
- Research installations preserve the original 015 and 016 bytes. Forward migration 017 retains historical approvals, revokes active business-check exceptions and rejects new ones. The populated 014-to-017 test checks tenant preservation, ledger timestamps across replay and zero active trials. The research migration runner refuses an operational target before creating its ledger table.

### Evidence and test environments

- **Authenticated operational application.** A separate local Supabase project on ports 55821/55822 installed the complete schema, then served real GoTrue sign-in, PostgREST, tenant RLS and owner/employee workflows. The production Next build served worker payments with and without prior allocation and owner Zoho review. Provider discovery used a loopback fixture. The More suite combined authenticated navigation with deterministic response/recovery fixtures across six viewport widths and 162 captures. A separate signed-in browser check loaded 11 screens against real Auth/PostgREST with two roles. Six further authenticated tests exercised the scanner, checkout and receipt ledger, customer return, exact-piece Purchase return, two-order job issue and stock transfer. [Purchase piece selection](evidence/purchase-return-pieces.png) · [Production issue slip](evidence/production-issue-slip.png) · [Paid Sales invoice](evidence/sales-paid-invoice.png). [Payment receipt](evidence/worker-advance-receipt.png) · [Owner Zoho review](evidence/zoho-owner-review.png)
- **Research.** The acceptance command was `node scripts/ci/research-acceptance.mjs`. Each of its 28 suites passed. Seven synthetic provider accounts were authorized through the normal interface and collected by a separate worker. The browser covered record inspection, profiles, unchanged repeats, changed versions, interrupted and resumed checkpoints, original documents, comparison, disconnection and worker restart. The run recorded 12 screenshots, zero page errors, zero failed HTTP responses and zero operational-shell requests. Docker E07 exercised real network isolation using an isolated fixture. E06 produced identical collector and proxy bundles from two independent builds. [Original source record](evidence/explorer-tally.png) · [Report interpretation](evidence/explorer-report.png) · [Cross-provider comparison](evidence/cross-provider-comparison.png)
- **Fresh and populated migrations.** Run `node --import tsx scripts/integration/unified-migration-upgrade.mts` with native PostgreSQL 17 tools on PATH and access to the baseline Git object. Its harness creates and stops its own clusters. Native test scaffolding represents vector data as arrays. The separate local Supabase install used the actual Supabase platform and extensions.
- **Bridge.** Run `npm run test:bridge`, `npm run test:sales-refunds`, `npm run test:bridge:device-db`, `npm --prefix bridge-desktop test`, `npm --prefix bridge-desktop run test:ui`, then `cargo test --locked -j 1 --manifest-path bridge-agent/src-tauri/Cargo.toml -- --test-threads=1`. Original-label verification uses `scripts/bridge-desktop-print-tests.ts`. Each suite ran separately on macOS. Physical output, Windows installation and issuing a real voucher remain separate release checks. [Desktop ERP connection fixture](evidence/bridge-erp-connections.png)
- **Regression record.** The machine-readable result includes exit status, duration and log hash for each top-level check and each nested research suite. Parent and child counts are reported separately. Screenshots published here use fictional records. The HTTP financial fixtures and supplementary signed-in cases use the repository tests with their legacy fixed loopback port literals redirected to this candidate’s isolated ports. Historical fixed screenshot destinations were redirected into the run directory. Application code, transaction assertions and tenant boundaries used the final source. The protected-schema stock checks exercise the current privileges, atomic rollback and replay. The test project retains private authentication data and full local diagnostics outside Git. [Test results](regressions.json) · [Selected test output](verified-output.txt) · [Screenshot manifest](evidence/index.json)

### Hosted checks and release gates

On the tested source, GitHub recorded failed jobs for change detection, GST review, research acceptance, isolated acceptance and the installer. Each job annotation states that billing or the spending limit prevented the job from starting. Application types and the downstream installer build were skipped. The PR has zero GitHub deployment records for this branch at verification. Neither the draft PR nor the local results establish hosted CI acceptance. [Draft PR checks](https://github.com/Mady356/threadflo/pull/53/checks)

No live provider or actual external payment, installed Windows client, physical printer, or device-level sharing workflow was exercised. External account ownership, production secret management, public OAuth/proxy log redaction and a verified restore remain release gates. Trial approval and egress remain closed.

### Promotion and rollback

1. Review this draft against its tested SHA, particularly Bridge recovery, scoped transport ownership and the held provider files. Review final hosted CI and the outstanding checks in the acceptance table. Reconcile any later advancement of main in a separate reviewed candidate and rerun affected tests.
2. Obtain founder approval to merge. Keep the deployment hold through the repository merge. Separately authorize and rehearse any release against a staging copy with representative data, backups for both databases, verified restores and a reviewed forward migration manifest.
3. Before authorizing customer rollout, verify the signed Windows installer on Windows, installed Bridge restart and pairing, exact-piece reprinting with physical printers, device trust, and any separately approved provider sandbox against its release controls. Review worker/role separation, secret custody and operational monitoring in that environment.
4. To withdraw this draft, retain its branch and evidence. Following any future merge, revert the merge through a reviewed PR and keep deployment disabled. After any separately authorized database rollout, keep provider gates closed and pause affected workers. Preserve queue journals, idempotency records and observation history. Prefer a reviewed forward correction. Restore a verified backup only under a coordinated recovery decision that accounts for subsequent legitimate transactions. Never auto-resend an uncertain print or payout.
