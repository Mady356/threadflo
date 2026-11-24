# PR37 CI and artifact storage closeout

Status: **BLOCKED**. This is an account storage recovery issue, and CI is not green. No artifact deletion, billing change, credential scope expansion, manual rerun, workflow edit, or deployment was performed for this investigation.

Reviewed PR head: `c8078ee0f60afc73ada66d843009653688c5ab99`. The acceptance job actually checked out GitHub's synthetic PR merge `efa9e0b4f457834a17a680bb4e339dcf0d5b217d` (that head merged into base `8a84da0cf467e9940937805f78420a1aab0f3da0`); this was a test checkout, not a repository merge. Evidence reads began at 2026-11-24 08:00 UTC; snapshots carry their own timestamps. The final closeout document records any later head and check results.

| Check | Run / job | Observed result |
| --- | --- | --- |
| Zoho Books integration / isolated-acceptance | [45351074862](https://github.com/Mady356/threadflo/actions/runs/45351074862), job 138297365625 | **FAIL**: artifact creation quota error after all application/test steps passed |
| Bridge Windows installer / installer | [45351075915](https://github.com/Mady356/threadflo/actions/runs/45351075915), job 138297370727 | **FAIL**, completed 2026-11-24 08:12:13 UTC: build/tests and checksums passed, artifact upload failed on storage quota |
| TypeScript | isolated-acceptance step 10 | **PASS**: `npx tsc --noEmit --incremental false` |
| Candidate SQL installation in CI | isolated-acceptance step 7 | **PASS**: log records `Applied 20261124064921_production_stock_security_remediation.sql` |
| Dedicated stock security adversarial test in CI | No workflow step at this head invokes `npm run test:security:stock-db` | **NOT RUN IN CI**; fresh disposable PostgreSQL test results are recorded separately |

The failed acceptance job has a complete decoded log in [evidence/ci-closeout/45351074862-isolated-acceptance-complete.log](evidence/ci-closeout/45351074862-isolated-acceptance-complete.log). Steps 1–14 succeeded. Accounting/Zoho contracts, full disposable schema installation, database capture/leases/reconciliation/permissions/receipt replay, TypeScript, desktop UI/unit tests, server startup, and all three Playwright cases passed. Step 15 is the sole failing step: `actions/upload-artifact@v4` reports that artifact storage quota was hit. Post-checkout, disposable container teardown, and completion succeeded. The setup-node post step was skipped following the failed upload.

The PostgreSQL teardown log includes intentional negative test errors: operation conflict, expired lease/approval, owner denial, organization history lock, connection scope lock, identity conflict, and unauthorized local identity. These correspond to `assert.rejects` / deliberate concurrent conflict cases in `scripts/zoho-bridge-db-tests.ts`; the database test step itself succeeded. They are not additional unexplained failing commands.

The installer also has a [complete decoded job log](evidence/ci-closeout/45351075915-installer-complete.log) and [terminal step snapshot](evidence/ci-closeout/45351075915-installer-final-jobs.json). Its build/test step and checksum step succeeded. The log records 62/62 bridge tests, 19/19 Rust tests, desktop/UI/Electron smoke checks, release packaging with `--publish never`, and the runner-produced installer SHA256 `eabcf2ff576459af527bafc947f651fb9aa5440c525147f39cbbc1b984afeacc`. That digest is a runner log observation; no uploaded installer was available for independent download verification. Upload found the intended two files and failed exclusively at CreateArtifact with the same quota error. No additional command or test failure was found. Nonfatal output includes the root 19-vulnerability report, a separate desktop report of 9 vulnerabilities (7 moderate, 2 high; do not sum overlapping reports), Rust dead-code warnings, and action/runtime deprecation warnings. The packaging log says application signing was skipped and also contains installer/uninstaller signtool messages; this audit does not infer a verified signing identity or signed release from those lines.

Nonfatal output also reports 19 npm dependency vulnerabilities (2 low, 9 moderate, 7 high, 1 critical), deprecated packages, Node punycode/url.parse warnings, and the GitHub action Node 20 deprecation warning while the runner forces Node 24. Those warnings are preserved; this audit does not claim to have triaged or fixed the dependency vulnerability report. They did not cause this run to fail. A dependency upgrade is outside this narrow SQL/storage closeout and must retain the operational regressions.

## Inventory and retention

Existing GitHub connector tools can inspect runs, jobs, logs, and per-run artifacts, but do not expose account billing usage or a full paginated account inventory. The existing authenticated `gh api` credential was therefore used for these read-only metadata endpoints. No token was printed, refreshed, or broadened.

At 2026-11-24T08:05:14.611341Z, all **25 owner-affiliated repositories visible to the existing credential had zero stored artifacts**. The PR37 repository likewise returned `total_count: 0, artifacts: []`, independently consistent with the connector's empty artifact list for the failed run. See [owner-artifact-inventory.json](evidence/ci-closeout/owner-artifact-inventory.json) and [repository-ci-metadata.json](evidence/ci-closeout/repository-ci-metadata.json). Names of unrelated empty repositories are omitted from the saved aggregate.

| Deletion candidate inventory | Value |
| --- | --- |
| Stored artifact IDs / names | None visible |
| Expiry timestamps / current retention ages | Not applicable: no stored objects |
| Bytes recoverable from deleting the inventoried artifacts | **0 bytes** |
| Exact shared-artifact deletion proposal | **None** |
| Retention requirements authorized for change | None; keep current configured durations |
| Existing repository artifact/log retention | **90 days**, maximum allowed 400 |
| Zoho evidence artifact retention | **14 days**, `if: always()`, missing files ignored |
| Windows development installer artifact retention | **14 days**, missing files are an error |
| Explicit compression level in either relevant workflow | Absent; v4 action default **6** |
| Exact account current storage, included allowance, budget/payment state | **UNVERIFIED**: billing API returned 404; credential needs unavailable `user` scope |
| GitHub Packages / package-version storage | **UNVERIFIED**: package inventory read returned 403 requiring unavailable `read:packages` scope; no credential change |

Empty artifact inventory does **not** prove that the account's quota accounting is current or that an upload can now succeed. It also does not prove when or why artifacts became absent, what other inaccessible resources exist, or which billing condition caused the rejection. We did not infer that anyone deleted artifacts. The owner subsequently confirmed that storage is full and requested cleanup guidance; no exact artifact/package deletion was authorized. An attempted read-only browser fallback could not attach because the desktop browser integration requires an unavailable network policy; no billing page was read or changed. Exact account usage and the billable storage breakdown remain unverified.

The user's question about freeing storage does not authorize deletion. Actions artifacts share a pooled allowance with GitHub Packages, while Actions caches have a separate allowance; clearing caches is not a remedy for this artifact quota. Check the actual billable SKU in the owner billing view. Package metadata could not be inspected with existing access: the read-only container-package list returned 403, and other package ecosystems remain unverified. See [packages-access.json](evidence/ci-closeout/packages-access.json). Current [GitHub Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages) says Container registry image storage/bandwidth is free, so do not assume deleting container images would recover billable quota. No package names, versions, byte sizes, or recovery amount can be claimed from the failed read.

GitHub documents that current artifact storage reporting can take **6–12 hours** to update; deleting artifacts changes current storage but does not undo accrued billing-cycle usage. The owner must distinguish these numbers. See [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions). Changing retention applies to newly created objects and does not retroactively prune existing objects; see [repository Actions retention settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository). GitHub's [v4 action definition](https://github.com/actions/upload-artifact/blob/v4/action.yml) documents the default compression and retention inputs.

## Smallest safe recovery procedure

1. The account owner opens **GitHub Settings → Billing and licensing → Usage**, filters Actions and Packages by storage SKU, and checks current storage, accrued usage, included allowance, budget/stop settings, payment state, and last recalculation. Record the timestamp and relevant values without exposing billing credentials. GitHub's [usage guide](https://docs.github.com/en/billing/tutorials/gather-insights) describes this read-only view. For any billed private package, list its exact registry/package/version IDs, byte sizes, release/runtime dependencies, required retention, backup/download hash, and proposed recoverable bytes. Obtain separate owner approval before deleting any specific versions; preserve versions still required for deployment or rollback.
2. Because the accessible exact inventory currently has no deletion candidates and would recover zero bytes, **do not delete workflow runs, logs, caches, or unrelated project data speculatively**. If the owner finds additional artifacts outside the visible inventory, first prepare exact repository/run/artifact IDs, names, byte sizes, expiry, required retention, a verified backup/download hash where needed, and total proposed recovered bytes. Obtain separate approval for that exact deletion set before any deletion.
3. If billing still reports blocked storage despite an empty authoritative owner inventory, the owner waits for the documented recalculation window from any known preceding storage change, or asks GitHub Support to resolve the discrepancy. If a budget/plan/payment change is needed, only the owner approves and performs it; no purchase or increased spending is authorized by this audit. The cause is currently unverified, so elapsed time alone is not a quota-available signal.
4. Confirm account storage is available for both the Zoho evidence and development installer uploads. The failed run's upload never yielded a stored artifact, so its would-be archive size is unavailable; do not invent a required recovery byte estimate. Reserve enough verified headroom based on the owner-side usage report and prior comparable installer/evidence sizes if available.
5. Only then rerun the affected failed jobs on the intended review head. For the recorded failures, the precise commands are `gh run rerun 45351074862 --failed --repo Mady356/threadflo` and `gh run rerun 45351075915 --failed --repo Mady356/threadflo`. Both complete logs have been inspected and no build/test failure was found; the quota failure still needs owner resolution first. Do not rerun a successful job to probe quota. If a later review commit has a failed run, use that head's run ID instead of rerunning obsolete evidence.
6. Verify the new run completes **PASS**, including artifact upload, inspect all step results and logs, record the resulting artifact IDs/digests/expiry, and bind the evidence to the exact current PR head. An upload warning or a successful local test is insufficient for a CI PASS.

No workflow change is recommended as an immediate quota fix. `compression-level: 9` can reduce future text archive size but cannot make a denied CreateArtifact request succeed; most screenshots/installers may compress little. Shortening 14-day retention would change review evidence availability and would not free the currently inventoried zero bytes. Do not use `continue-on-error`, conditional omission of required uploads, or disabled tests to produce a green check. Current upload failure propagation remains intact.

## Owner actions still required

- [ ] Account owner verifies the billing/storage discrepancy and supplies a timestamped quota-available result or a support resolution.
- [ ] Owner checks billable Packages usage and exact required package versions; package inventory is currently unverified and no deletion is authorized.
- [ ] Any proposed budget/payment/plan change receives explicit owner approval.
- [ ] If new deletion candidates appear, review their exact inventory, retention/backup requirements, and recovered bytes, then obtain separate authorization.
- [ ] Once storage is available, rerun only the affected failed checks; require installer and isolated-acceptance PASS on the current review head.
- [ ] Preserve dedicated disposable stock security and TypeScript results with their command, head/hash, and logs; do not relabel an unexecuted CI security suite as CI-tested.

Until those actions are complete, **Security CI remains BLOCKED**. Both the recorded isolated-acceptance and installer jobs are **FAIL** due to artifact storage quota, despite successful application/build/test/checksum steps. No production authorization or release readiness follows from those successful steps.
