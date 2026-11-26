# Zoho Books, GST and observability CI audit

Reviewed against main `8a84da0cf467e9940937805f78420a1aab0f3da0`. This audit changes runner scheduling only; it does not invoke the observability cleanup endpoint, a hosted database, or a deployment.

| Workflow | Before | After | Evidence retention |
| --- | --- | --- | --- |
| Zoho Books integration | Every PR targeting main; path-filtered pushes to main or `codex/zoho-books-bridge`; manual dispatch. Superseded PR runs continue. | Same events and paths. New commits cancel older runs of this workflow for the same PR. Pushes and manual runs remain independent. | Existing acceptance screenshots, server log and Playwright results remain 14 days. Upload failures remain blocking. |
| GST compliance unit tests | Path-filtered pushes to main and path-filtered PRs; manual dispatch. Superseded PR runs continue. | Same events and paths. New commits cancel older runs of this workflow for the same PR. Pushes and manual runs remain independent. | No artifact upload exists; no retention change. |
| Observability retention | Daily `17 2 * * *` schedule allocates an Ubuntu runner even when `OPS_PRUNE_ENABLED` is disabled; manual dispatch bypasses that setting. | Same schedule and dispatch. The equivalent job condition runs before runner allocation; disabled scheduled cleanup skips the job. Manual and enabled scheduled cleanup retain the same HTTP command and missing-secret behavior. | No artifact upload exists; no retention change. |

## Dependency and coverage findings

Zoho's `isolated-acceptance` is broader than its workflow name. It runs accounting and Zoho tests, installs every local migration using `scripts/intelligence-local-db.ts`, exercises capture/lease/reconciliation/permission/receipt replay, runs repository-wide TypeScript, tests both desktop layers, and starts the Next application for the browser suite. `tsconfig.json` includes repository-wide TypeScript and TSX. Removing all non-Zoho PRs would remove existing integration and regression coverage, so its main-target PR event remains unfiltered. Its existing push path list remains unchanged.

GST's reviewed suite imports tax classification/compliance, Purchase tax comparisons, Bridge vouchers and Tally XML, invoice PDF/raster generation, sharing policy, Sales visits and the retail SQL fixture. The fixture loads multiple Purchase, inventory and Sales migrations; the suite also applies migration 087. The workflow runs repository-wide TypeScript. The existing PR and push path lists differ: push includes all migrations and `lib/server/sales-*.ts`, while PR uses two explicit Sales server files and omits migrations. Neither list enumerates every transitive dependency or dependency manifest. This optimization preserves these lists and every test command; it does not claim the current filters provide complete dependency coverage. Narrowing them further would require splitting the repository-wide check and maintaining a conservative dependency classifier. A later coverage correction should widen missing inputs, not drop regression tests to fit a narrow filter.

No source-faithful migration workflow exists in this main snapshot's `.github/workflows/`; only the four audited workflows are present. A remote/unmerged workflow must be reviewed in its own PR and is outside this standalone branch's edits.

## Cancellation isolation

Both test workflows use a group containing the workflow name and `pr-<number>` for PR events. Only PR events set `cancel-in-progress: true`. Every non-PR event uses `run-<run_id>` instead, preventing a main push, manual invocation or any future release event from cancelling another run. Different PRs and different workflows have different groups. There are currently no release/tag triggers in these three workflow files; none are removed or added.

Observability has no PR event or expensive overlapping build; it receives no cancellation policy. Cancelling a running cleanup request would not reliably stop server-side work, so runner suppression is limited to the existing disabled schedule condition.

## Local verification

The edited YAML files parse with `js-yaml`. A local assertion script compared each parsed event map and job-name list with main. For Zoho and GST, the complete job definitions, including every test, environment, service and artifact option, are identical to main. For observability, the remaining prune step is identical after moving its gate to the job condition.

Five gate cases pass: a schedule with an unset/false setting skips, a schedule with `true` runs, and manual dispatch with unset/false settings runs. Concurrency cases pass for same-PR supersession, different-PR separation, different-workflow separation, and independent push/manual/release run IDs. These are deterministic configuration checks; no remote workflow was dispatched and no build was needed.

## Expected savings and retained limits

Each superseded Zoho or GST PR run now releases its remaining runner time when a newer commit starts. Savings depend on update frequency and how much execution remains. While observability scheduling is disabled, up to one Ubuntu runner allocation per scheduled day is avoided. The former runner-generated disabled message is replaced by the skipped job status; a skipped job creates no runner log. No historical run, cache or artifact is deleted.

The current full artifact quota is unaffected by new retention settings or cancellation alone. Zoho's 14-day evidence is retained because it records integration and permission checks. No release, security or migration artifact retention is shortened in these files.
