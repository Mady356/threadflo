# Remaining branch and local-work review — 24 October 2026

Reviewed against GitHub main `24e6636bc66811172156b950d048c0706333aedc`, after fetching and pruning origin references. The audit covers 37 pre-existing local branches, 22 remote branch references, every available registered worktree and the stash list (empty). Existing source edits and worktrees were left in place.

## Selected integration

Two local `.gitignore` additions remain useful beyond the newer main tree:

- Ignore Python bytecode in `scripts/vision_benchmark/candidates/__pycache__/`.
- Ignore root `.venv-benchmark-*/` environment directories.

These were added without replacing main's newer runtime-link, benchmark-data or private test-output exclusions.

Running the actual operational-security/onboarding runner exposed an existing test failure: its production password-reset assertion still supplied `www.threadflo.in`, although `c767863` moved production sign-in to `app.threadflo.in`. The assertion now uses the current app host and explicitly verifies that local/preview reset links retain their origins. Runtime authentication is unchanged. The complete security runner passes; invoking the exported test module by itself is not counted as test execution.

No application, accounting, authentication, UI, model, schema or release behavior changes in this integration.

## Branch decisions

| Branch / work | Evidence and decision |
| --- | --- |
| Tally / Bridge development branches | All completed functionality is reachable from main, or has an equivalent patch there. Preserve the tested 0.5.0 integration. |
| `origin/fix/bridge-identity-review-reason` | Its combined two-commit patch has the same stable patch ID as main `58b0071`. Already integrated. |
| `origin/cursor/smart-capture-audit-37fd` | Its combined five-commit patch has the same stable patch ID as main `2a35efd`. Already integrated. |
| `origin/fix/bridge-tally-guid-acceptance`, `origin/fix/tally-master-verification-sequence`, `origin/fix/tally-typed-xml-scalars` | Each outstanding branch commit is patch-equivalent to a commit on main (`git cherry`). Already integrated. |
| `feature/accounting-outbox` (`98e60a5`, local only) | Not merged. This is an unfinished September staging feature bundle: legacy accounting/Zoho outbox changes, phone onboarding and invitations with migrations 017/018. Its own implementation audit records unapplied SQL, missing provider validation and incomplete transactional coverage. Its Tally adapter explicitly never posts and returns `requires_review`; main now has the verified durable Bridge financial queues. Introducing a second Tally path or changing the current email-verified organization flow is not a relevant completion fix. Retain this branch as unshipped historical work; a future Zoho or invitation feature must be adapted and validated separately. |
| `feature/wireframe-fidelity` (`9965855`, local and remote) | Not merged. Its four commits include the same accounting bundle, a no-op comment, a lint correction, and the old `Desk.tsx` UI. It reroutes Purchase, Sales and Production to snapshot/local-storage screens, changes shared forms/CSS and imports the old team/business API. Main has newer PurchaseHome, SalesHome, ProductionWorkspace and server-backed workflows. Do not replace these with the old wireframe implementation. |
| All other pre-existing branch tips | Ancestors of main. Nothing remains to integrate from their committed history. |

The two intentionally unmerged feature branches overlap: four distinct commits in total, not five. Their existence is not a claim that those unshipped features are complete or supported.

## Local edits and worktrees

A byte comparison against main found **44 source/documentation files already identical**, including the grounded/design/fingerprint experiments, reports, review tools and tests. They appear untracked or modified only because the original checkout is on the older `harden/observability-production` tip. Main already contains their baseline (`11bc1c8`) and later quality fixes (`c595911`, `3d3f9d6`).

Four source/configuration files differ from main:

- `.gitignore`: retain the two additions above; preserve all newer main exclusions.
- `package.json`: keep main's private-scratch vision test runner, worker regression command, and complete Bridge/shop SQL test command. The local version would remove them.
- `scripts/vision_benchmark/bakeoff_tests.py`: keep main's additional valid-IoU matching regressions. The local version lacks those tests.
- `scripts/vision_benchmark/motif_v6.py`: keep main's independent-repeat/native-detail quality gate, candidate selector and versioned run ID. The local version predates those fixes.

No other reviewed source file is absent from main. Local editor/launch settings, `.next-comms` generated TypeScript paths, Python bytecode, Finder metadata, dependency/browser links, raw reviewed-image archives and benchmark outputs are local development artifacts; they are not product changes to merge. No source images, private archives or model weights were added. Stale/prunable worktree registrations were not removed.

## Validation

- Ignore-rule probes passed for both new patterns and every preserved main runtime/data/test-output pattern.
- Bridge: 62/62 service tests, migration checks, real local PostgreSQL-compatible guided setup/identity/shop tests and two-pass orchestration/device-isolation checks passed.
- Vision: all 138 deterministic tests passed through main's private-scratch runner, without model downloads or live data.
- Worker: successful/invalid semantic-stage publication and persistent subprocess isolation/reuse/abort/recovery regressions passed.
- Operational security/onboarding suite passed, including verified-owner provisioning/replay, rollback, role checks and the current production/local/preview reset URLs. The initial stale-domain failure is described above.
- All in-memory accounting integration tests passed; no provider requests or external books were used.
- Full application TypeScript (`--noEmit --incremental false`) passed.
- Full production build passed, including type/lint checks and generation of all 251 pages. Existing image/hook lint warnings and the Supabase Edge-runtime warning remain; no build errors occurred.
- Changed-file ESLint and whitespace validation passed. Final diff contains only the two ignore rules, the onboarding test correction and this audit record.
- The original dirty checkout was checked again and left unchanged. No production deployment, database migration, financial posting, scan, print or model inference was performed by this review.

This review does not change customer-release readiness. Signing, signed updates, Windows 10/11 and physical-printer/customer-shop acceptance remain separate gates documented in `docs/bridge/IMPLEMENTATION_STATUS.md`.
