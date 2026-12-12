# Repository storage audit (12 Dec 2026)

Non-destructive. Nothing in the repository, on any branch, or on any machine was deleted, moved or rewritten. Audited from a fresh cloud clone of `main` at `12b1b97` plus all 133 remote branches and the 63 open pull requests. This was **not** run on the founder's Mac; the local utility below is for that.

## Findings

| Area | Measured | Classification |
|---|---|---|
| Git object store (all branches fetched) | 342.5 MB packed; 220 MB for `main` alone | History. Only shrinks with a history rewrite, which is not recommended while 63 PRs are open. |
| Tracked at `main` HEAD | 8,480 files, 288.7 MB; 5,657 files under `docs/` | 169 MB is PNG evidence (3,076 files), 44 MB JSON, 28 MB in three `.tar.gz` |
| Largest tracked files | `docs/implementation/evidence/purchase/*/tests/execution-bundle.tar.gz` (16.8, 6.6, 4.5 MB) | Unique test evidence. Keep. Candidate for an external evidence store plus checksum manifest. |
| History churn | `docs/implementation/2026-11-27-v3/parity/state-registry.json` committed 99 times on 28 and 29 Nov (92 MB uncompressed), but git delta-compresses text, so all 99 versions take **0.8 MB on disk**. It is hand-curated (no test writes it; `scripts/verify-v3-parity.mjs` only reads it) and has not changed since 29 Nov. | Corrected 12 Dec: not a real storage cost. The real history cost is PNG screenshots: **244 MB of the 337 MB on disk**, because images do not delta-compress. |
| Identical content tracked more than once | 583 groups, 32.3 MB of extra copies | Mostly the same Inter / Tiro Devanagari fonts in `public/fonts/threadflo/` and both `design_handoff_*/_ds/` folders (about 5.3 MB), the same product photos in `fixtures/`, `public/visual-decomposition/`, `public/uploads/` and `design_handoff_threadflo_mobile/assets/`, and screenshots repeated across the three purchase evidence folders. Git stores each blob once, so this costs checkout space, not history. Keep; design handoffs are reference material. |
| Generated files tracked by mistake (fixed 12 Dec) | `scripts/.demo-oracle.bundle.cjs` (416 KB), `scripts/.owner-test.bundle.cjs` (59 KB), `scripts/.inventory-test.bundle.cjs` (18 KB), root `.DS_Store` (10 KB) | Already ignored by `.gitignore` but committed earlier, so every `npm run test:inventory`, `test:owner` and `test:demo-oracle` dirties the tree. No open PR touches them. Recommended follow-up: `git rm --cached` these four (files stay on disk). Not done here. |
| Test scripts writing into tracked `docs/` | About 26 scripts write screenshots or JSON into `docs/**/evidence`, `docs/sales-v2/*.json`, `docs/design-review/screenshots` by default | Every local run produces diffs that tend to get committed. Recommended: default output to an ignored folder and write to `docs/` only with an explicit `--evidence` flag. Not changed here to avoid conflicts with active branches. |
| Temp folders without cleanup | `mkdtemp` with no `rm` in `scripts/garment-worker-integration-diagnosis.ts`, `scripts/surface-model-trace.ts`, `scripts/surface-first-tests.ts`, `scripts/release/apply-release-package-tests.ts` | Leave folders in the OS temp directory after each run. Small fix per file; not changed here. |
| Build directories | `next build` into `.next`, `preview` into `.next-preview`, `dev:design-review` into `.next-design-review`, plus `.next-phase7-acceptance`; 13 esbuild bundles in `scripts/`; Tauri `target/` | All ignored. Each `.next-*` is typically hundreds of MB on a dev machine and accumulates per worktree. The utility below finds and quarantines them. |
| Duplicate dependencies | 519 packages in the lockfile, 16 with two versions (`ajv`, `minimatch`, `semver`, `postcss`, ...) | All transitive through ESLint and Next. Normal; no action. |
| Branch growth | Each open PR branch carries 85 to 105 MB of file content that differs from `main` (mostly shared, because many branches started from older bases) | Running the new storage guard against all 63 open PR heads: **0 failures**. 61 warnings across those PRs, covering 11 distinct files of 1 to 4 MB (6 JSON evidence files, 5 PNG screenshots; largest `docs/intelligence/storefront-v2/evidence/benchmark-raw.json`, 4.0 MB on #108). Warnings do not block a PR. |

Nothing was classified as obsolete. Every evidence folder is referenced by docs or by an open branch, and the brief excludes removing unique testing evidence.

## What this PR adds

1. **`scripts/storage-audit.mjs`** (`npm run storage:audit`): local audit across the repository and every `git worktree`. Dry run by default. Classes:
   - *protected*, never moved: `models/`, `datasets/`, `external/`, `.venv*`, `.data/`, `.threadflo-local/`, `benchmarks/`, backups, `.env*`, databases (`.db`, `.sqlite`, dumps), model weights (`.onnx`, `.pt`, `.safetensors`, ...), data files (`.csv`, `.parquet`, `.jsonl`, ...), keys, and **any untracked, non-ignored file** (uncommitted work)
   - *regenerable*: `.next`, `.next-*`, `test-results*`, `playwright-report`, `scripts/.*.bundle.*`, Tauri `target/`, `__pycache__`, `*.tsbuildinfo`
   - *dependencies*: `node_modules`, only with `--include-deps`
   - *review*: everything else, reported only
   - A regenerable folder drops to *review* if it changed in the last 24 hours (may be in use by a running dev server), contains a symlink, contains a protected file, or sits in a locked worktree.
   - Worktrees are listed with modified files, untracked files and unpushed commits.
   - `--tracked` adds the tracked-file, duplicate and history report above. `--home-caches` adds report-only sizes of npm, Playwright, pip, Hugging Face (protected) and Xcode caches.
   - `--json plan.json` writes a plan. `--apply plan.json` shows what would move, still a dry run. `--apply plan.json --yes` re-checks every entry (still ignored, not tracked, unchanged since the plan, inside its worktree, not recent) and **moves** it into `<worktree>/.storage-quarantine/<timestamp>/` with a manifest. It never deletes and never copies across disks. `--restore <quarantine folder>` puts everything back. Deleting a quarantine folder is left to the person.
2. **`scripts/check-tracked-storage.mjs`** (`npm run storage:check`) and **`.github/workflows/storage-guard.yml`**: on every PR, fails on added or changed bundles, build or test output, `.DS_Store`, `node_modules`, weights, databases, env files, or any file over 5 MB; warns over 1 MB and on rewrites of large files. Exceptions go in `.storage-allowlist` with a reason. Read only, no install, no secrets, under a minute.
3. **`scripts/storage-audit-tests.mjs`** (`npm run test:storage-audit`): 8 tests on throwaway repositories (dry run leaves the tree byte-identical; protected and uncommitted files are never moved; recent, symlinked and data-containing folders are downgraded; apply re-checks catch entries that changed, became tracked or vanished; a tampered plan cannot reach outside the worktree; worktrees with unpushed commits are reported; restore round-trips). The tests remove their own temp folders and warn if any remain.
4. `.gitignore`: `.DS_Store`, `.storage-quarantine/`, `blob-report/`, `__pycache__/`, `*.pyc`, `.eslintcache`.

## Running it on the Mac

```
cd <threadflo checkout>
npm run storage:audit -- --tracked --home-caches        # read only
node scripts/storage-audit.mjs --json /tmp/tf-plan.json  # write a plan
node scripts/storage-audit.mjs --apply /tmp/tf-plan.json # still a dry run
node scripts/storage-audit.mjs --apply /tmp/tf-plan.json --yes   # quarantine
node scripts/storage-audit.mjs --restore <worktree>/.storage-quarantine/<timestamp>
```

Run it from the main checkout; it finds the other worktrees itself.

## Recommended follow-ups (need a decision, not done)

1. Untrack the four generated files (`git rm --cached`), keeping them on disk.
2. ~~Stop committing the V3 parity registry~~: withdrawn, see the corrected history row. The real growth is screenshots; prefer committing a contact sheet or a small set of PNGs per evidence run and keeping full screenshot sets outside git.
3. Move the three `execution-bundle.tar.gz` files (28 MB) and future raw benchmark JSON to an external evidence store with checksums in git. Removing them from history would need a rewrite of all branches, so only consider it after the open PRs settle.
4. Point evidence-writing test scripts at an ignored folder by default.
5. Add `rm` cleanup to the four `mkdtemp` scripts.

## Follow-ups done on 12 Dec (approved)

1. Untracked `.DS_Store` and the three `scripts/.*.bundle.cjs` files with `git rm --cached`. They are already ignored and are rebuilt by `npm run test:owner`, `test:inventory` and `test:demo-oracle`. Note: after this merges, `git pull` removes them from other checkouts' working trees; the next test run recreates them.
2. Moved the three purchase `execution-bundle.tar.gz` archives (28 MB) out of the tree. `docs/evidence-archives/manifest.json` records each path, size, SHA-256 and the commit that holds it (`12b1b97`). `node scripts/restore-evidence-archives.mjs` restores them from git history and verifies the hash (`--check` only checks). A second copy is in the project's shared files under `evidence-archive/purchase-2026-11-24/`. The two SHA-256 values already listed in the gap-closure and final-acceptance `published-file-hashes.json` match. Links in `purchase-test-report.md` and the completion `tests/README.md` point to the restore step. The archives are ignored at their old paths so a restored copy is not committed again. History was not rewritten, so clone size is unchanged; checkout size drops by 28 MB.
3. Registry item withdrawn after measuring compressed size (see above).
