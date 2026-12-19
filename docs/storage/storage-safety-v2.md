# Storage safety V2 (12 Dec 2026)

Continues #113 and #118 (both branches' commits are included here). Everything stays dry-run first. Nothing was run on the founder's Mac, and no scheduled deletion exists.

## Defect fixed: partial `lsof` output was trusted

**Reproduced** on #118's head (`75797408`): a fake `lsof` that prints one process and exits 1 produced `{"cwds":["/somewhere/else"],"files":[]}`, a snapshot treated as complete. An open dev server missing from that partial list would not stop its `.next` folder from being quarantined.

**Now** `activitySnapshot()` returns `{ complete, problems, cwds, files, processes }` and is complete only if `lsof` ran, exited 0, was not killed or timed out (killed with SIGKILL at the timeout), was not cut off by the output buffer, ended on a whole record, and listed at least one process. Anything else holds every regenerable entry for review, at audit time and again at apply time. A bare `{ cwds, files }` object without `complete: true` is not trusted either.

The same fail-closed rule now covers the other checks:

| Check | Before | Now |
|---|---|---|
| `lsof` exit non-zero with output | accepted | review |
| `lsof` timeout after partial output | accepted (exception carried stdout) | review |
| Folder or file that cannot be read during the size walk | silently skipped | review ("could not read N entries") |
| `git ls-files` / `git check-ignore` failing to run at apply time | read as "not tracked" | skipped ("could not check") |
| Symlink scan that fails to list a worktree | skipped that worktree | review for everything |
| Process starting after the apply snapshot | not seen | `lsof` read again right before each move |
| Contents changed deep inside an entry | only the top folder's mtime compared | entries, allocated and logical bytes, newest mtime and newest ctime compared (ctime cannot be set back with `touch`) |
| Worktree checked out to another branch, moved HEAD or gained files after the plan | not checked | every entry in that worktree skipped |
| Symlinks into the repository from outside it | not seen | folders next to the repository (two levels) and any `--link-scan <dir>` scanned; a capped or failed scan forces review |
| A git repository inside an ignored folder (unregistered clone) | could be quarantined | protected |
| Scripts or notes (`.sh .md .py .sql .yml .toml ...`) inside `.next*` generated subtrees, test output or other build output | missed inside `.next/server`, `.next/cache` and test output | review |
| Deployment and release evidence (`deployments/`, `releases/`, `provenance*`, `rollback*`, `*provenance*.json`, `published-file-hashes*.json`, `release-manifest*.json`, `.sig`, `.sbom`) | not recognised | protected, or review when inside a generated folder |

## Read-only health report

`npm run storage:health` (or `node scripts/storage-audit.mjs --health [--json out.json]`) shows free disk against the policy thresholds, every worktree (generated and ignored bytes, modified, untracked, unpushed, merged, last commit age), ignored and generated files by kind with bytes written in the last 7 days, test output and leftover test temp folders, tool caches, and a projection of days until 40 GiB and 15 GiB free. Without history the growth rate is an upper bound (files written in the last 7 and 30 days that still exist). `--record <file>` appends one line per run to that file and then uses the measured change in free space. That file is the only thing it writes. On this cloud checkout it ran in 0.18 s.

## Test harness cleanup

`scripts/lib/temp-workspace.mjs` (`makeTempDir(prefix)`) removes a test's temp folder when the process exits 0. On a failure, uncaught error, Ctrl-C or SIGTERM it first copies diagnostics (screenshots, videos, traces, logs, JSON, SQL, HTML, Markdown; up to 200 MB) to `.test-diagnostics/<folder>/` (ignored by git, protected by the audit), then removes the folder. If that copy fails, the whole folder is kept and its path printed. `THREADFLO_KEEP_TEMP=1` keeps everything.

Adopted in `scripts/surface-first-tests.ts` and `scripts/release/apply-release-package-tests.ts`, which previously left a folder in the temp directory on every run. Verified: `node --import tsx scripts/surface-first-tests.ts` passed and left no `threadflo-surface-tests-*` folder. Not changed: `scripts/surface-model-trace.ts` and `scripts/garment-worker-integration-diagnosis.ts`, whose temp output is the diagnostic a person reads after the run.

## Retention policy review

`docs/storage/storage-retention-policy.md`: the recommendation to cap Docker Desktop's disk image size is withdrawn (shrinking it can delete all volumes); it now requires verified backups and explicit approval. Tool-cache cleanups moved from "safe" to "approval". Review notes added: no timers delete anything, "safe" depends on complete checks, worktrees are never removed by tooling.

## Tests

- `node scripts/storage-audit-tests.mjs`: 24 passed (14 existing, 10 new: partial `lsof` with exit 1 at audit and at apply; timeout after partial output with a real slow `lsof`, truncation, missing `lsof`, empty output, signal, thrown error; file opened after the audit; process starting between audit and move; external symlinks next to the repo and via `--link-scan`; unregistered clones; hand-written files in `.next`, test output and Tauri `target`; deployment evidence; worktree changes after the audit (deep content change, branch switch, new untracked file); health report is read only and projects correctly).
- `node scripts/temp-workspace-tests.mjs`: 6 passed (pass, fail, uncaught error, copy failure keeps everything, keep flag, SIGTERM mid-run).
- `npx tsc --noEmit` on the two changed test harnesses: passed.
- `node --import tsx scripts/surface-first-tests.ts`: passed, no temp folder left.
- Not run: `scripts/release/apply-release-package-tests.ts` (needs a local Postgres); only its temp-folder line changed.

## Verification

```
node scripts/storage-audit-tests.mjs
node scripts/temp-workspace-tests.mjs
npm run storage:health
mkdir -p /tmp/fakebin && printf '#!/bin/sh\nprintf "p1\\nfcwd\\nn/x\\n"; exit 1\n' > /tmp/fakebin/lsof && chmod +x /tmp/fakebin/lsof
PATH=/tmp/fakebin:$PATH npm run storage:audit    # every regenerable entry shows "process inspection incomplete (lsof exited 1)"
```

## Limits

- On macOS `lsof` may exit 1 whenever it cannot read some process. Then nothing is offered for quarantine. That is deliberate; run the audit with dev servers and agents stopped, and check the "Checks" line.
- Symlinks from anywhere other than folders next to the repository or a `--link-scan` folder cannot be seen. Hard links are not detected.
- A file rewritten with the same size, mtime and ctime cannot be detected without hashing every file.
- A process that opens a file in the instant between the final `lsof` and the rename is not caught. The move is a rename into quarantine, so `--restore` undoes it.
