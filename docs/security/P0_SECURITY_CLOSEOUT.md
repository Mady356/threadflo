# Threadflo P0 security closeout — BLOCKED

The standalone security correction is ready for owner review. **Deployment approval is not granted, the migration has not been applied, and production security closure has not been independently verified.** Fresh production metadata still confirms the P0 exposure is open. No hosted mutation, merchant-row read, stock invocation, merge, deployment/promotion, feature activation or shared evidence deletion was performed.

## Source identity and exact candidate

The latest remote heads were fetched before work and checked through GitHub: PR37 `c8078ee0f60afc73ada66d843009653688c5ab99`; PR38 `f86ad2a6ffb747bc9dac945044dcb9111cbefc26`; PR36 `4367e0cff402768e4b8448490491e7b14fff107e`; PR34 `d7ab9fb8c49d8166300717f6a8438544bedad3ca`. All remain draft/open/unmerged. [Initial PR evidence](evidence/closeout-initial-pr-state.json). The final publication commit is recorded in PR37's description and the owner-facing delivery response; this file cannot contain its own Git commit hash.

PR37 retains main base `8a84da0cf467e9940937805f78420a1aab0f3da0` and its original ancestry. The reviewed migration's bytes remain unchanged:

```text
supabase/migrations/20261124064921_production_stock_security_remediation.sql
SHA-256 aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930
```

The closeout adds audit evidence and proposed operator tooling, with no application feature changes or migration-content changes. PR38's findings and original PR36/34 branches remain intact. [The closeout hash manifest](evidence/closeout-sha256.json) records exact saved artifacts and proposed tool hashes; the owner must approve those final bytes before execution. Normal PR publication may start new GitHub checks; their current-head state is recorded in the PR description/delivery response. The completed runs below are bound to the earlier inspected head and are not represented as current-head PASS. No manual failed-job rerun is attempted while storage remains blocked.

## Decision gates

| Gate | Result |
| --- | --- |
| Security SQL review | **PASS**, independent review plus atomic/inherited/column-ACL rehearsal |
| SQL hash verification | **PASS**, exact supplied SHA-256 |
| Security CI | **BLOCKED**, both required jobs fail artifact upload despite passing build/test steps |
| Disposable security tests | **PASS**, fresh PostgreSQL17.11; broader baseline catalogue FAIL remains explicit |
| Production exposure | **OPEN**, fresh catalog; remediation absent |
| Production backup readiness | **BLOCKED**, restore point and verifier/operator unverified |
| Deployment procedure | **BLOCKED** for execution; executable/rehearsed proposal ready for owner/tool/backup/window review |
| Staging reconciliation | **BLOCKED**, inactive hosted staging and unreviewed data-dependent gap prerequisites |
| Owner authorization | **NOT GRANTED** |
| Controlled pilot | **NO-GO** |
| Production activation | **NO-GO** |

## Required review packet

1. [CI/storage closeout](CI_STORAGE_CLOSEOUT.md): isolated-acceptance `45351074862` and installer `45351075915`; complete logs, exact failing upload steps, retained nonfatal warnings, retention90/14days and zero-artifact inventory. No workflow weakening or speculative rerun/deletion. The owner reports full storage. Exact account usage/Packages remain access-limited. Follow the owner billing/storage recovery procedure before rerunning affected failed checks; current local results do not make CI green.
2. [Independent SQL review](INDEPENDENT_SQL_CLOSEOUT_REVIEW.md): exact targets, PUBLIC/inherited privileges, client column grants, existing wrappers and creator-default implications. PostgreSQL17 operator rehearsal adds inherited EXECUTE/column SELECT failure-atomicity and history-insert rollback tests.
3. [Disposable verification](DISPOSABLE_CLOSEOUT_VERIFICATION.md): fresh native security, operational security, Inventory, Purchase, Production and Sales results with exact commands, frozen heads, raw logs and hashes. PR38 integration and target-shaped reconciliation are supplementary evidence. TypeScript for the newly added tooling is separately recorded in [root verification](evidence/security-closeout-root-verification.json), including any earlier failed attempt.
4. [Fresh production review](PRODUCTION_CLOSEOUT_METADATA_REVIEW.md): project identity/status verified before catalog queries; stock/view exact hashes, effective ACLs and columns, roles/membership, defaults, history and candidate absence. No drift from the compared security preconditions was detected. Local tests are not production verification.
5. [Exact proposed operator runbook](PRODUCTION_SECURITY_OPERATOR_RUNBOOK.md): hash-pinned source, one transaction for unchanged SQL body plus exact-source history, preflight/timeout/abort checks, metadata-only postflight, failure/recovery handling and operator checklist. **Do not execute it under this task.**
6. [Owner authorization checklist](OWNER_AUTHORIZATION_CHECKLIST.md): missing backup/PITR evidence, backup verifier, restore owner, deployment/verification operators, approved execution tool and change window. These are not invented or satisfied by a JSON template.
7. [Staging preparation](STAGING_PREPARATION_PLAN.md): preserve16 submission hashes, 017 accounting gaps, 020 index/default differences,54 extra RLS protections, function/view parity and platform grants/extensions. Only after authorized representative restore, platform verification and data-impact review may a missing-only forward package be created. No deployable gap migration is created here.

The additional catalogue failure is explained, not suppressed: the original test expects a barcode where unchanged code prefers an existing SKU. It fails identically on fresh main104 without the security SQL. Later catalogue assertions do not execute. This does not negate the targeted security proof or make the broader regression green.

The postgres global function PUBLIC default must be changed to remove the built-in default; the public-schema correction also removes explicit client defaults. Future client APIs therefore require explicit reviewed grants. Existing objects and CREATE OR REPLACE privileges are preserved. Explicit postgres `storage` grants and supabase_admin-owned defaults remain separate platform concerns; this patch does not harden every creator/schema.

## Deployment visibility and separate release blockers

Both review heads retain exact Git deployment exclusions: `codex/production-stock-security-remediation:false` on PR37 and `codex/post-phase7-release-readiness:false` on PR38, with region `sin1` unchanged. Read-only team listing returns no teams, and explicit project/deployment GET requests for `team_X9ojBSiR6rCGtpB1viq9Uumg` return403. The earlier automatic Vercel check at `f14aadf5262cddb455cd4666ff45f1b5061ee963` remains **UNVERIFIED**; an access request link was supplied to the owner, and no protection/exclusion was removed or deployment triggered to investigate. [Boundary evidence](evidence/closeout-operational-boundaries.json).

Local authenticated Sales and Vision acceptance remain PASS in PR38. Hosted staging is BLOCKED; actual camera capture is NOT RUN; quiet intended-host performance is BLOCKED; real-saree empirical evaluation is NOT RUN. Qwen completed, but the original `colour.primary = green` assertion failed and later garment assertions did not run. Garment semantic readiness remains BLOCKED. The narrow next step is provenance-backed association of a reviewed garment/component region with observed colour candidates, then independent mixed-background fixtures, preserving the original assertions.

Research remains **NOT_EVALUATED — insufficient independently reviewed real-garment evidence**. No Phase8 work or change to research approval is included. Stop at owner review; no production execution is authorized.
