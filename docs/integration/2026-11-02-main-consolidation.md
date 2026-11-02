# Main consolidation — 2 November 2026

Starting remote main: `f7a1fbd`.

Included the complete visual review (`769988b`), committed all outstanding sharing/Tally source and editor configuration (`b2a7d39`), and reconciled every local and remote branch tip that was outside main. The older accounting branch is an ancestor of the employee wireframe branch, so that merge includes both.

## Conflict decisions

- Retained the current marketing/home routing, hydrated workspace context, connected Purchase, Production and Sales workspaces, and approved design foundation. Older Desk and onboarding components remain available as source rather than replacing these newer flows.
- Retained current email verification, JWT verification, recovery, middleware access boundaries and login routing. The older `/welcome` entry redirects to `/login`. Optional phone metadata comes from verified claims; no route was made public.
- Retained the reviewed Zoho Bridge setup and OAuth callback validation. The older Zoho settings page redirects to `/more/settings/bridge/zoho`. Existing invoice/bill lookup and reuse safeguards remain intact.
- Carried forward accounting attempt history, awaiting-connection bookkeeping, report-cache utilities and bounded retries. Stale recovery keeps the current business filter in both memory and database backends. Hosted writes continue through the existing Bridge flow and its production worker gate.
- Retained health-check-first Tally GUID verification, ledger/shop reads, typed XML scalars and nested parser records, identity review reasons, and broader regression coverage. These fixes had already been incorporated into main under newer commits.
- Retained durable revisioned invoice drafts, upload recovery, field provenance, processed-page cleanup and atomic OCR counters. The older remote smart-capture branch contains earlier versions of these features.
- Fixed PDF.js canvas factory typings and the desktop purchase fixture's repository alias. Updated the financial fixture for the shared Accounting status labels while retaining its payment recovery and no-repost assertions.

## Other worktrees and stash

Inspected all 15 registered worktrees. Five stale registrations contain no remaining checkout source; existing worktrees outside the primary checkout contain only generated Next route hints, caches and dependency/browser links. No additional uncommitted source was found there.

The existing vision stash was already incorporated: 44 of its 48 changed files match exactly, and the remaining four retain newer ignore rules, test commands, matching tests and motif quality fixes. The stash itself was preserved.

Generated `.DS_Store`, Python bytecode, dependency/browser links, nested worktree directories and per-run Next build paths were excluded. All outstanding source and intentional configuration was included.

## Validation

- Exact package-lock dependencies installed; repository TypeScript check and production Next.js build passed. The build reports existing image and hook lint warnings.
- Accounting integration checks, including cross-business stale-recovery isolation; auth onboarding/session/recovery and invitation policy checks.
- 62 Bridge checks plus migration, service-to-SQL bootstrap, identity, guided setup and shop orchestration checks.
- All five desktop UI fixtures passed: guided renderer, identity review, purchase export, financial recovery, and shop import. Four desktop IPC/security/version policy checks passed.
- Zoho transport/security/planning and retail naming, receipt, sales, and Production suites.
- Nine sharing v2 checks, six sharing server/authorization checks using an isolated local Postgres database, and 36 visual review domain checks.
- Accounting/onboarding SQL migration smoke test in a separate isolated local database: schema, trigger, owner workspace, membership and idempotent replay.

No hosted database migrations, live accounting transactions or physical printer operations were run during consolidation.
