# Standalone production security operator runbook

**BLOCKED for execution.** The SQL and transaction envelope are prepared for owner review. No production execution tool, backup/PITR point, backup verifier, deployment operator, restore owner, change window, or deployment authorization has been approved or supplied. This document does not grant them. The production exposure remains **OPEN** in the fresh metadata evidence.

This procedure applies one security correction to Supabase project `hedaspnaeqwekzdeuukd`, `ap-southeast-1`, direct database host `db.hedaspnaeqwekzdeuukd.supabase.co`, database/user `postgres`, PostgreSQL17. It does not apply a feature release, replay history, repair history, restore a project, or enable flags. All hosted commands below are future operator instructions; they were not executed in this task.

## Reviewed artifacts and target

| Artifact | Exact value |
|---|---|
| Migration | `supabase/migrations/20261124064921_production_stock_security_remediation.sql` |
| Version / history name | `20261124064921` / `production_stock_security_remediation` |
| Source SHA-256 | `aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930` |
| Execution-body SHA-256 | `7f8f3b3688af4c7459ff4423bb885c7d46b255a4b820c53f5d75159c732c6ac9` |
| Proposed tool | `node-pg-one-transaction-v1`, [operator](../../scripts/security-closeout-operator.ts), repository-pinned `pg`/`tsx` dependencies |
| Operator SHA-256 | `546e9632252b2d7bb58772fde6461cc6b8265e74cb0cda24b210cfacb1f56119` |
| Metadata-query SHA-256 | `c8b81a73ae6ffeb4497a2a1906452493251ac2c259e7480a9c8412d283c7876c` |
| Exact stock signature | `public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)` |
| Stock `prosrc` MD5 / full definition MD5 | `c7fa1b6127200d495808b6e7fb565331` / `28f09885289d5b0957194864e65163ee` |
| `product_current_status_view` definition MD5 | `78d73e5d8e8f99862a648cb457482c52` |
| `stock_by_location_view` definition MD5 | `96dba379109448c9c8d76c558f3e2ad8` |

The [fresh review baseline](evidence/production-closeout-operator-baseline.json), SHA-256 `5106e162383eac21be0c07a54ce8a36a3f24820e1f7429b3b59d4222f0d41043`, contains metadata for236 public functions,233 other public relations,79 public/Storage policies,24 default-ACL entries, and16 historical submissions. It is review evidence, not a perpetual deployment token. The runtime procedure requires a newly reviewed baseline and identity proof no older than15 minutes; the transaction compares the complete live metadata snapshot with that approved baseline before DDL. Unexpected drift is a stop, not permission to update the expected values silently.

Observed preflight: postgres owns the exact three objects; the stock function is SECURITY DEFINER with `search_path=public`; anon/authenticated/service have effective stock EXECUTE; both views have no invoker option and anon/authenticated/service table SELECT; the candidate version is absent. Current/session executor is postgres, server version17.6. The baseline records role flags/memberships, independent column ACLs, function bodies/configuration/effective EXECUTE, relation RLS/ACLs, policies, defaults, extensions and history schema. In particular, the real history table is postgres-owned and has `version text PRIMARY KEY`, `statements text[]`, `name text`, `created_by text`, `idempotency_key text UNIQUE`, `rollback text[]`; postgres has USAGE/SELECT/INSERT. Only version/name/statements are inserted by this procedure; other columns retain NULL defaults.

## Transaction design and limits

The reviewed source already contains outer `BEGIN/COMMIT`. Running it through a generic wrapper and recording history later can commit security DDL without its history row. PostgreSQL also warns that psql `--single-transaction` does not provide the expected envelope when the input contains transaction control. No generic Supabase MCP/CLI migration transaction behavior is assumed here. [PostgreSQL psql documentation](https://www.postgresql.org/docs/17/app-psql.html).

The proposed operator first verifies every source byte against the pinned SHA-256. It removes only the uniquely pinned outer `begin;` and terminal `commit;` lines in memory; all remaining SQL bytes, including comments, remain unchanged. It then uses a **fresh idle connection** and exactly one transaction for:

1. `BEGIN`, local `lock_timeout='5s'`, `statement_timeout='60s'`, `idle_in_transaction_session_timeout='60s'`, and a transaction-scoped advisory lock keyed by version20261124064921.
2. Metadata preflight, absence/collision check and exact approved-baseline equality.
3. The unchanged security body, including its effective inherited-access assertions.
4. One INSERT of the candidate version/name, with `statements` containing **one text[] element equal to the complete original reviewed SQL file, including its BEGIN/COMMIT**. It archives the reviewed source, while this runbook and the two hashes record how its outer boundaries were executed. Historical rows are not altered.
5. Metadata postconditions and exact source archive equality, followed by the sole `COMMIT`.

This explicitly approved boundary adaptation is part of the tool proposal. If the owner requires a different history statement representation or execution mechanism, stop for a new reviewed/rehearsed envelope; do not substitute it during the change. `applyAtomically` is not a general utility for an already-open transaction. The CLI always creates its own connection. The advisory lock coordinates this tool only; it does not prevent unrelated operators from changing the catalog. The maintenance window must exclude concurrent schema/privilege/history changes. PostgreSQL timeouts abort on unexpected contention rather than waiting indefinitely.

The [disposable rehearsal](evidence/security-closeout-operator-results.json) proves success, exact history recording, direct view column revocation, inherited stock and inherited view-column assertion failures, forced precommit failure, history INSERT failure, drift/collision refusal and full catalog rollback on PostgreSQL17.11. This is a local protocol rehearsal using synthetic data and platform stand-ins, not a production restore or production execution. The original security regression separately verifies complete reconstructed application-row hashes and legitimate Purchase/Production/Sales/idempotency behavior.

## Owner authorization prerequisites

The change owner must resolve all of the following before the execution command is used:

- Approve the exact project, source hash, execution-body hash, operator/query hashes, proposed tool, one-row history representation and metadata-only verification procedure. Confirm the final PR37 commit being reviewed. Required CI remains an independent gate; a storage-quota failure is not a deployment waiver.
- Name the authorized deployment operator, independent verification operator, backup verification operator and restore owner. An actual owner decision must be preserved as an immutable file/ticket; the operator manually verifies its authenticity and authority. Manifest text and its SHA-256 identify that decision; this script does **not** authenticate a person's identity or manufacture approval.
- Identify an available provider backup or PITR point for this exact project, its timestamp/retention and recovery coverage; have the backup verifier verify usability, restore permissions, recovery procedure and acceptable loss window. Record evidence and the restore owner. Backup availability, restore authorization and a successful representative restore are distinct facts. None is currently established by this audit.
- Account for external assets/credentials in the recovery plan. Supabase database backups include Storage metadata, not the Storage object bytes; verify relevant external asset recovery separately rather than inferring it from a database backup. [Supabase database backups](https://supabase.com/docs/guides/platform/backups.md).
- Approve a dated maintenance/change window and incident contacts. Exclude concurrent DDL/role/default/history changes, pause affected operations if required by the owner, and record expected server callers/monitoring. Do not invoke production stock merely to test the fix.
- Review the postgres global future-function default and intended future API grants. Obtain separate platform-owner review for supabase_admin and any other creator/schema defaults; this migration changes none of those roles/ownerships.
- Verify direct database connectivity with TLS certificate/hostname verification and an owner-supplied trusted CA. Credentials come from the operator's approved secret mechanism and are never pasted into command arguments, logs or committed files. A pooler/other host needs a separately reviewed identity procedure; the tool intentionally accepts only the exact direct host.

Unknown operator/backup/window/tool/approval fields remain **BLOCKED**. The rehearsal's synthetic authorization manifests confer no authority.

## Exact operator checklist

The following commands assume an operator-approved checkout, pinned dependencies already installed and a private change-evidence directory. Set the two path variables to approved absolute paths; do not use the shared original dirty workspace. All evidence files must be new paths and retained according to the owner's incident/change policy.

```sh
export THREADFLO_REVIEW_CHECKOUT=/ABSOLUTE/APPROVED/threadflo-checkout
export THREADFLO_CHANGE_EVIDENCE=/ABSOLUTE/PRIVATE/change-evidence
cd "$THREADFLO_REVIEW_CHECKOUT"
shasum -a 256 supabase/migrations/20261124064921_production_stock_security_remediation.sql scripts/security-closeout-operator.ts docs/security/security-closeout-catalog.sql
```

1. Confirm all prerequisite approvals and backup evidence above. Verify the reported hashes against this runbook and the owner's decision. Rehearse the current exact operator/source on fresh disposable PG17 if anything changed. Stop for any mismatch.
2. **Immediately before any target metadata query**, use the approved read-only Supabase project lookup for `hedaspnaeqwekzdeuukd`. Confirm ID/ref, ACTIVE_HEALTHY, region, direct host, PostgreSQL17 and expected organization/project ownership. Save its raw result and UTC capture timestamp. The existing committed `production-closeout-operator-identity.json` is an MCP envelope and is historical evidence; the CLI requires the unwrapped project JSON.
3. To unwrap a newly obtained MCP envelope into the required input (this does not contact a service):

```sh
python3 - "$THREADFLO_CHANGE_EVIDENCE/get-project.raw.json" "$THREADFLO_CHANGE_EVIDENCE/project-proof.json" <<'PY'
import json, sys
raw = json.load(open(sys.argv[1]))
proof = json.loads(next(block['text'] for block in raw['content'] if block['type'] == 'text'))
assert proof['id'] == 'hedaspnaeqwekzdeuukd'
assert proof['status'] == 'ACTIVE_HEALTHY'
assert proof['database']['host'] == 'db.hedaspnaeqwekzdeuukd.supabase.co'
with open(sys.argv[2], 'x') as out:
    out.write(json.dumps(proof, indent=2) + '\n')
PY
```

4. In the operator's task shell set the exact PG connection identity below. Supply the database password through the approved protected environment/password mechanism. Set the capture timestamp from step2 and the trusted CA path. Do not substitute a merchant API key or service-role key for a database credential.

```sh
export PGHOST=db.hedaspnaeqwekzdeuukd.supabase.co
export PGPORT=5432
export PGDATABASE=postgres
export PGUSER=postgres
unset DATABASE_URL PGSERVICE
export THREADFLO_PROJECT_PROOF_CAPTURED_AT=REQUIRED_UTC_TIMESTAMP_FROM_STEP_2
export THREADFLO_TRUSTED_CA=/ABSOLUTE/APPROVED/supabase-ca.crt
node --import tsx scripts/security-closeout-operator.ts --capture \
  --project-proof "$THREADFLO_CHANGE_EVIDENCE/project-proof.json" \
  --project-proof-captured-at "$THREADFLO_PROJECT_PROOF_CAPTURED_AT" \
  --ssl-root-cert "$THREADFLO_TRUSTED_CA" \
  --output "$THREADFLO_CHANGE_EVIDENCE/baseline.json"
```

5. Have the owner/verifier compare that metadata to the reviewed baseline and the exact object hashes above. Abort on changed bodies, signatures, owners, modes, view definitions/options, client/service rights, role inheritance, default ACLs, RLS/policies, extensions, history schema or version collision. Verify all historical hashes still agree; do not infer missing migrations from the short history. Any approved adjustment needs renewed review and rehearsal. Current expectations are candidate absent, all16 historical rows unchanged and postgres able to insert the candidate history row.
6. Compute hashes of the newly captured baseline/proof and immutable actual owner decision. Have the owner approve those exact inputs and fill `authorization.json` below. Both project proof and baseline capture timestamps must be no older than15 minutes at execution; their UTC timestamps are operator attestations and must agree with the retained lookup/capture evidence. If review expires the window, recapture, re-review and renew the input hashes/decision. Do not change approval content silently.

```json
{
  "decision": "NOT_GRANTED",
  "projectId": "hedaspnaeqwekzdeuukd",
  "migrationVersion": "20261124064921",
  "sourceSha256": "aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930",
  "tool": "node-pg-one-transaction-v1",
  "operatorScriptSha256": "546e9632252b2d7bb58772fde6461cc6b8265e74cb0cda24b210cfacb1f56119",
  "catalogQuerySha256": "c8b81a73ae6ffeb4497a2a1906452493251ac2c259e7480a9c8412d283c7876c",
  "baselineSha256": "REQUIRED_HASH_OF_NEW_REVIEWED_BASELINE_BYTES",
  "projectProofSha256": "REQUIRED_HASH_OF_UNWRAPPED_PROJECT_PROOF_BYTES",
  "ownerDecisionSha256": "REQUIRED_HASH_OF_ACTUAL_OWNER_DECISION_FILE",
  "ownerIdentity": "BLOCKED",
  "ownerDecisionReference": "BLOCKED",
  "ownerApprovedAt": "BLOCKED",
  "deploymentOperator": "BLOCKED",
  "verificationOperator": "BLOCKED",
  "backupVerificationOperator": "BLOCKED",
  "restoreOwner": "BLOCKED",
  "backupOrPitrId": "BLOCKED",
  "backupRestorePointAt": "BLOCKED",
  "backupVerifiedAt": "BLOCKED",
  "backupVerificationEvidence": "BLOCKED",
  "toolApprovalReference": "BLOCKED",
  "changeWindowReference": "BLOCKED",
  "windowStartsAt": "BLOCKED",
  "windowEndsAt": "BLOCKED",
  "projectProofCapturedAt": "BLOCKED",
  "baselineCapturedAt": "BLOCKED",
  "lockTimeout": "5s",
  "statementTimeout": "60s",
  "historyRepresentation": "one text[] element containing exact reviewed source file including BEGIN/COMMIT"
}
```

Only an actual owner decision may replace `NOT_GRANTED` with `AUTHORIZED_PRODUCTION_EXECUTION` and fill the unresolved fields. The template intentionally cannot pass. Hashes must be computed from exact retained bytes (`shasum -a 256`); the tool checks each before connecting. The authorization manifest must be stored and reviewed together with the owner decision and recovery evidence.

7. At the authorized time, the named operator confirms the change freeze, current identity/status, backup/verifier signoff, approved window and that a fresh output filename is available. Then, and only then, the operator may run this exact standalone command:

```sh
export THREADFLO_AUTHORIZED_OPERATOR_ID=REQUIRED_EXACT_APPROVED_OPERATOR_ID
node --import tsx scripts/security-closeout-operator.ts --apply \
  --project-proof "$THREADFLO_CHANGE_EVIDENCE/project-proof.json" \
  --project-proof-captured-at "$THREADFLO_PROJECT_PROOF_CAPTURED_AT" \
  --ssl-root-cert "$THREADFLO_TRUSTED_CA" \
  --baseline "$THREADFLO_CHANGE_EVIDENCE/baseline.json" \
  --authorization "$THREADFLO_CHANGE_EVIDENCE/authorization.json" \
  --owner-decision "$THREADFLO_CHANGE_EVIDENCE/owner-decision.txt" \
  --output "$THREADFLO_CHANGE_EVIDENCE/apply-result.json"
```

Do not run directory-wide `db push`, `migration up`, history repair, application deployment or feature activation around this command. The source file itself remains unchanged. The transaction inserts only this candidate version; no historical entries are invented or renamed. A collision is a stop.

## Metadata-only postflight

The independent verifier first repeats project identity/status lookup, then runs [the exact catalog query](security-closeout-catalog.sql) in a read-only transaction and retains its timestamped output. Compare it with the approved preflight and tool output. The tool itself performs these assertions before commit and repeats them after commit; independent verification remains a separate required milestone.

Required outcomes: stock anon/authenticated effective EXECUTE false, service true; both views invoker true and both client table/any-column SELECT false, service true; unchanged stock/view definitions, owners and controlled-wrapper/RLS helper bodies/config/ACLs; unchanged RLS/policies, unrelated relation/column ACLs, role memberships, platform defaults and extensions; preserved service defaults; corrected targeted postgres defaults; all prior history rows identical; candidate version recorded exactly once with the exact archived source bytes. Production row hashes are not collected: the remediation performs DDL and the single migration-history INSERT, with no merchant-table DML.

These small confirmation queries are also metadata-only:

```sql
select r,
 has_function_privilege(r,'public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') as stock_execute
from (values ('anon'),('authenticated'),('service_role')) x(r);

select c.relname,c.relowner::regrole,c.reloptions,
 has_table_privilege('anon',c.oid,'SELECT') as anon_select,
 has_any_column_privilege('anon',c.oid,'SELECT') as anon_column_select,
 has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_select,
 has_any_column_privilege('authenticated',c.oid,'SELECT') as authenticated_column_select,
 has_table_privilege('service_role',c.oid,'SELECT') as service_select
from pg_class c where c.oid in ('public.stock_by_location_view'::regclass,'public.product_current_status_view'::regclass);

-- Must return no PUBLIC/client grants for the targeted postgres creator scopes.
select d.defaclnamespace::regnamespace,d.defaclobjtype,a.*
from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
where d.defaclrole='postgres'::regrole
 and ((d.defaclnamespace=0 and d.defaclobjtype='f')
   or (d.defaclnamespace='public'::regnamespace and d.defaclobjtype in ('f','r','S')))
 and (a.grantee=0 or a.grantee in ('anon'::regrole,'authenticated'::regrole));

-- Must return false: absence of a global row would fall back to built-in PUBLIC EXECUTE.
select exists(select 1 from aclexplode(coalesce(
 (select defaclacl from pg_default_acl where defaclrole='postgres'::regrole and defaclnamespace=0 and defaclobjtype='f'),
 acldefault('f','postgres'::regrole))) a where a.grantee=0 and a.privilege_type='EXECUTE') as global_public_execute;

select version,name,cardinality(statements) as source_elements,md5(statements::text) as archive_md5
from supabase_migrations.schema_migrations where version='20261124064921';
```

The complete snapshot is needed in addition to these small checks to prove service/wrapper/default preservation. Controlled stock wrapper execution is still service-only; owner execution inside SECURITY DEFINER wrappers is retained. No production mutation is part of postflight. If behavioral smoke is required, obtain separate scope/authorization for synthetic records on isolated staging or a disposable clone, then exercise real Auth/PostgREST and authorized server workflows plus denied/replay cases. A production stock-changing smoke requires its own explicit authorization and is outside this runbook/task.

## Abort, ambiguous outcomes and recovery

- Before COMMIT: any source/hash/identity/baseline/collision/timeout/SQL/postcondition/history failure triggers ROLLBACK. On a fresh read-only connection, repeat the exact metadata query: compare all ACLs, view options, defaults and history with the approved preflight; candidate version must be absent and prior rows identical. This proves no partial security DDL/history remains. The disposable forced failures establish this behavior locally. If live rollback verification is unavailable, label the outcome UNVERIFIED and escalate; do not infer success from an error alone.
- A lost COMMIT response produces `COMMIT_OUTCOME_UNVERIFIED`. PostgreSQL may have committed despite the client error. Stop, reconnect independently, inspect source history/hash and full metadata, and resolve the outcome before any further action. Never retry blindly.
- `COMMIT_CONFIRMED_POSTFLIGHT_OR_EVIDENCE_FAILED` means the commit was acknowledged but a later metadata/evidence step failed. The migration is already committed. Independently recapture metadata/history, preserve available logs, and repair evidence/verification; do not reapply. Output paths are reserved before connecting and existing evidence is not overwritten, but later filesystem/network failures can still occur.
- If a legitimate server caller fails after commit, stop the affected operation and escalate to its owner. Confirm service-role server credentials, exact wrapper/leaf signature and intended branch/business authorization; repair the authorized server path with a separately reviewed narrow change. Preserve direct anon/authenticated denials. Existing active app code does not call either legacy view or the leaf directly; an undiscovered external/retired consumer remains an operational compatibility risk.
- Restoring insecure direct stock EXECUTE or owner-rights client view access is not an acceptable routine feature rollback. No merchant rows are transformed by this correction. A security-preserving fix-forward is preferred. Any catalog rollback decision is a separate owner-authorized security decision; restoring PUBLIC defaults would reintroduce future exposure.
- Backup/PITR restoration belongs to the **named restore owner**, currently BLOCKED. It requires a separately authorized recovery incident, a verified recovery point, an approved loss window and follow-on security reapplication/verification. A full restore can rewind unrelated valid business transactions and must not be used as a casual grant rollback.

Record four separate milestones: **code reviewed**, **deployment authorized**, **migration committed**, **production independently verified**. This task establishes review artifacts and disposable proof only. Owner authorization remains NOT GRANTED; pilot and production activation remain NO-GO.
