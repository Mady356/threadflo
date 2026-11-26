# Threadflo GitHub Actions cost and storage optimization

This standalone branch is based on current main `8a84da0cf467e9940937805f78420a1aab0f3da0`. It prevents unrelated source/test-script changes from packaging a Windows installer, cancels superseded PR runs within each workflow/PR, and shortens future development installer retention to seven days. Application code, existing feature/security PRs, hosted databases, deployed applications and historical workflow/cache/artifact data are untouched. The final publication commit and standalone PR are recorded in the PR description/delivery response.

## Before-and-after trigger matrix

| Workflow/event | Before | After |
| --- | --- | --- |
| Bridge Windows / PR to main | Whole workflow selected by broad paths, including PurchaseEntry/SalesWorkspace and any root package.json edit; every selected run starts Windows. | Always-visible lightweight `installer` status. Conditional Windows selection uses both Git revisions' real Bridge/source/fixture dependencies and material npm fields/scripts. Unrelated source receives Ubuntu TypeScript without native packaging. |
| Bridge Windows / main push | Same broad path filters; matching updates start Windows. | Cheap selector on main pushes; only genuine installer/Bridge/shared inputs start the unchanged Windows workload. Source-only changes keep the global type check on Ubuntu. |
| Bridge Windows / manual | Always builds/tests/packages the development installer. | Preserved, unconditional full Windows validation. |
| Bridge Windows / tag or release | No tag/release event exists on main. | No trigger removed or invented. Manual tag refs always select Windows; the existing fourteen-day baseline is retained for those refs and a future declared release event. No signing/publishing pipeline is added. |
| Zoho Books | Every main-targeted PR; filtered main/feature pushes; manual; concurrent superseded runs continue. | Identical tests/events/paths. Superseded runs cancel only within the same PR/workflow. Important evidence stays fourteen days. |
| GST compliance | Existing path-filtered PR/push; manual; concurrent superseded runs continue. | Identical tests/events/paths; same-PR cancellation. Existing coverage gaps are documented, without narrowing tests. No active required check depends on a skipped GST workflow. |
| Observability retention | Daily schedule allocates a runner even when disabled; manual bypass retained. | Equivalent enable/manual condition evaluated before runner allocation. Same cleanup request and missing-secret handling; it is never invoked by this audit. |
| Source-faithful migration | Remote workflow on a separate unmerged feature branch, absent from main. | Read-only review only. Existing PR untouched; no feature workflow is imported/activated. Recommend same-PR cancellation and fourteen-day important migration evidence when that feature is separately integrated. |

All three PR-triggered workflows use a group containing workflow name and PR number, with PR-only cancellation. Every non-PR event gets its own run-ID group. This prevents a main/manual/release run from cancelling another running **or pending** non-PR invocation. There is no cross-PR or cross-workflow cancellation. Existing push/manual coverage stays intact; Zoho's feature push plus open PR can still duplicate coverage, retained here rather than removing integration tests or adding an access-dependent PR lookup.

## Why this selection is safe

The [dependency audit](BRIDGE_INSTALLER_DEPENDENCIES.md) follows PowerShell → root npm scripts → Bridge regression/SQL fixtures → Rust → desktop unit/browser/Electron tests → x64 NSIS packaging. The executable selector scans both revisions' transitive local imports, embedded browser-fixture imports, CSS, invoked script roots, extended configs and literal SQL/file inputs. Conservative native/desktop/Bridge contract prefixes remain material. Missing comparison data, unresolved imports or computed/missing invoked script paths select the full Windows validation.

Root npm dependencies, lockfiles, metadata, lifecycle hooks, invoked Bridge scripts, Rust toolchain/workspace configuration and packaging remain material. Unrelated npm test-script additions alone are ignored. This directly addresses PR37 without dropping its security tests: those remain in its own acceptance/local test processes, while unrelated native packaging is avoided. The [independent review](CLASSIFIER_INDEPENDENT_REVIEW.md) verifies all separately audited shared dependencies and eleven SQL fixtures remain selected.

Policy-only workflow changes compare equal Windows workloads: every original checkout/setup/toolchain/build/regression/checksum/upload step, runner and timeout is preserved. The seven-day retention setting, scheduling conditions and job name do not require rebuilding an identical installer. A changed execution step/toolchain/runner or unrecognized layout selects Windows. The optimization PR itself selects no Windows build.

The stable `installer` job uses `always()` and explicit results, so failed selection, failed required Windows work or failed selected typechecks cannot turn into a passing aggregate. It passes an intentional Windows skip only after successful selection and applicable typechecks. Main metadata explicitly reports unprotected/no required checks; detailed rulesets/protection are plan-restricted403 and remain unverified. Existing check names stay intact. GST's existing filtered check should not be made universally required without a separate always-present gate. No protection setting or merge-queue configuration is changed. [Governance evidence](GITHUB_ACTIONS_GOVERNANCE.md).

## Evidence and estimated savings

- **14 classifier groups PASS**: unrelated Purchase/Sales paths, security-script-only manifests, both revisions' dependencies, shared styles/SQL, install hooks/nested scripts, missing/computed inputs, policy-only versus execution changes, and unconditional manual/tag/release selection. [Raw log](evidence/classifier-unit-tests.log).
- **17 policy checks PASS**: twelve actual aggregate-shell outcomes plus four YAML/event/test-step equivalence checks and concurrency isolation. Bash snippets pass `bash -n`. All workflows pass official actionlint **1.7.12**; shellcheck/pyflakes were disabled because those external tools were not used. This does not claim PowerShell/Windows execution. [Policy results](evidence/workflow-policy-validation.json).
- **146 dependency inputs, zero unresolved, zero missing audited inputs.** [Full selection matrix/replay](evidence/workflow-selection-validation.json); reproducible with `node scripts/ci/audit-workflow-selection.mjs` after fetching its named historical PR objects. That command reads metadata/files only.
- **Actual full PR37 replay: Windows true → false; global typecheck retained.** Isolated PurchaseEntry/SalesWorkspace changes also change true → false. Shared Purchase export/payment/Tally components, native code, architecture/signing configuration and all eleven SQL fixtures remain eligible. Actual PR14/15/21 stay true because they contain genuine Bridge/shared changes; they are not counted as avoidable.
- Avoid approximately **21–24 Windows runner minutes per unrelated update**, with Ubuntu selection/status and source typechecking replacing it. The captured four completed security runs total **91.4 elapsed minutes** of potential avoidable Windows work; elapsed metadata is not a billing statement. A ten-update scenario avoids roughly **210–240 Windows minutes** before subtracting cheaper checks. Actual future savings depend on update frequency and runner timing; no monthly percentage or dollar estimate is asserted.
- Seven versus fourteen days reduces the development artifact class's steady retained byte-days by **50%** for equal size/output rate. Important test evidence remains fourteen days, and no historical/release/security evidence is deleted or shortened. New retention settings do not erase accrued monthly usage or immediately fix the existing account quota block.
- Disabled observability saves one scheduled runner allocation per day while its existing enable variable remains false. PR cancellation additionally saves remaining superseded runtime; overlap estimates are not added to path-selection savings to avoid double counting.

The existing Windows build script, signing configuration, PE/x64 validation, dependency files and application tests are unchanged. No Windows/Cargo/installer build, manual workflow dispatch, database operation or deployment was used for validation. Ordinary lightweight/test CI may run when this standalone PR is published; it must show the expensive job skipped. Existing account artifact quota failures remain visible and are not bypassed.

## Changed files and review boundaries

| Files | Change |
| --- | --- |
| `.github/workflows/bridge-windows.yml` | Dependency selection, preserved Windows workload, Ubuntu type lane/stable status, PR concurrency, development retention7 |
| `.github/workflows/zoho-books.yml`, `gst-compliance.yml` | PR-only concurrency; all jobs/tests/events unchanged |
| `.github/workflows/observability-retention.yml` | Move existing enable/manual condition before runner allocation |
| `scripts/ci/bridge-installer-inputs.mjs` | Dependency-free selector using complete local Git diffs, without API file-count truncation |
| `scripts/ci/bridge-installer-inputs.test.mjs` | Lightweight selection/failure regression tests |
| `scripts/ci/audit-workflow-selection.mjs` | Offline, reproducible before/after historical replay |
| `vercel.json` | Exact automatic Git deployment exclusion for this new review branch only; region/default behavior preserved |
| `docs/ci/*.md`, `docs/ci/evidence/*` | Trigger matrix, dependency/governance/other-workflow/independent reviews and hashed read-only validation evidence |

The branch-specific Vercel exclusion was installed before first publication to honor the no-deployment instruction. It does not disable protections or change other branches. No existing feature/security branch, PR, workflow run, artifact or cache is modified. No merge is requested or performed.
