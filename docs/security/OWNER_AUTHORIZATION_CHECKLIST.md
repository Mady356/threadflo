# Owner decisions required before production remediation

**Authorization is NOT GRANTED.** This task authorizes preparation and read-only metadata review. It does not authorize production/staging SQL, hosted privilege changes, merges, deployments, flag changes, a pilot, or research approval.

Code ready for review, deployment approval, migration application, and independent production verification are separate milestones. The first can be achieved while the other three remain outstanding. Production exposure remains **OPEN** until the approved correction is actually applied and independently verified.

The owner must complete and approve one concrete change record containing:

- [ ] Production project `hedaspnaeqwekzdeuukd` and the fresh exact target metadata/hash baseline, with drift abort criteria.
- [ ] Only `20261124064921_production_stock_security_remediation.sql`, SHA-256 `aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930`; no 142-file rollout or history repair.
- [ ] The exact proposed execution script/tool and its final SHA-256, dependency/tool versions, boundary extraction and single-transaction history procedure from the [runbook](PRODUCTION_SECURITY_OPERATOR_RUNBOOK.md). A proposed tool is not an approved tool.
- [ ] An authorized deployment operator, separate metadata verification operator, and maintenance/change window with start/end timestamps.
- [ ] A provider backup/PITR restore-point identifier and UTC time, retention/coverage, verified recoverability evidence, a named backup verifier, and a named restore operator. Confirm how transactions after that point would be reconciled and who may authorize restoration. A catalog snapshot is not a data backup.
- [ ] Agreed five-second lock and sixty-second statement timeouts, total change window, stop/escalation criteria, and a path for a lost/ambiguous commit acknowledgment.
- [ ] Review of prospective global postgres function defaults and explicit grants required for future APIs; separate platform-owner handling of supabase_admin and non-public schema defaults.
- [ ] Required CI PASS evidence, including actual artifact uploads after the owner resolves the account storage block. The [CI recovery plan](CI_STORAGE_CLOSEOUT.md) proposes no deletion because the visible artifact inventory is empty and recoverable bytes are zero.
- [ ] Metadata-only postflight with client stock EXECUTE false, service true, both views invoker-secure, client table/column SELECT false, service SELECT true, intended defaults, exact history record and preserved controlled callers/definitions/policies.
- [ ] Any synthetic-only hosted smoke test separately specified and authorized, including synthetic scope, actor, cleanup and row invariants. No stock-changing production probe is part of this task.
- [ ] Incident recovery/escalation owners. A legitimate server-caller regression requires a narrow authorized repair that retains client denial. Restoring insecure client grants is not routine rollback.

Additional independent owner gates remain:

- [ ] Resolve GitHub account storage/budget visibility and, when capacity is confirmed, rerun affected failed checks. Any newly proposed artifact deletion needs exact IDs, retention/backup requirements, byte estimate and separate approval.
- [ ] Approve Vercel team inspection access for `team_X9ojBSiR6rCGtpB1viq9Uumg` so the earlier automatic check can be inspected. Current project/deployment GET requests return 403; both review branches keep Git deployment exclusions. This access decision does not authorize deployment.
- [ ] Authorize a representative backup/clone and isolated staging restoration plan, then review data-dependent historical-gap preconditions before packaging any deployable missing-only migrations. See [staging preparation](STAGING_PREPARATION_PLAN.md).
- [ ] Supply separately approved device camera, quiet intended-host and real-garment acceptance arrangements. Local signed-in Sales/Vision PASS does not satisfy these gates.

Until the exact change record is approved, backup readiness, deployment authorization, staging acceptance, controlled pilot and production activation remain blocked. Research remains `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.
