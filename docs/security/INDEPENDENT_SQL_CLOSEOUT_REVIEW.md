# Independent closeout review of the standalone stock security correction

**SQL review PASS. Source-hash verification PASS. Production exposure OPEN. Production execution remains BLOCKED and NOT AUTHORIZED.**

This review was performed by a separate automated reviewer from the migration's implementation author, followed by a fresh root-agent protocol rerun. It is an independent code/protocol review, not human owner approval or production verification. The reviewed PR37 remote head was `c8078ee0f60afc73ada66d843009653688c5ab99`, based on main `8a84da0cf467e9940937805f78420a1aab0f3da0`. The 59-line candidate was not modified in this milestone.

Exact source: `20261124064921_production_stock_security_remediation.sql`, SHA-256 **`aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930`**. The operator verifies the actual bytes before preparing any transaction; the source file and its archived history text remain unchanged.

## Review findings

| Requirement | Review result and practical implication |
|---|---|
| Exact target and version | PostgreSQL>=15 and exact10-argument stock signature plus both named views are required. The pinned production baseline is PG17.6 and postgres-owned objects. The runbook additionally pins object definition/body hashes, project host/identity, exact metadata and migration absence. Unexpected drift stops the operator. |
| PUBLIC/anon/authenticated stock EXECUTE | All three explicit grants are revoked on the exact overload. This closes the observed explicit hosted-default grants as well as PUBLIC access. No stock body, owner, SECURITY DEFINER mode or search path changes. |
| Effective inheritance | `has_function_privilege` checks anon/authenticated after the revocations, including inherited/PUBLIC rights. A remaining grant through another role aborts the transaction. The new disposable rehearsal intentionally grants through an inherited role and proves that abort and exact catalog rollback. The migration does not alter role membership to conceal such drift. |
| Authorized stock callers | Service EXECUTE is explicitly granted and asserted. Controlled wrappers continue to execute the unchanged owner-rights stock body. Existing wrapper bodies/configuration/owners/ACLs and RLS helper grants remain unchanged; complete function metadata is compared in the operator's precommit postflight. Existing server actor/business/branch authorization is still required. |
| Both views | `security_invoker=true` is set, retaining definition/owner. Existing RLS/underlying-table permissions then govern reads if a future authorized caller receives SELECT. Direct client reads are also denied. Invoker mode is defense in depth alongside grant removal. [PostgreSQL view security](https://www.postgresql.org/docs/17/sql-createview.html). |
| Table and independent column SELECT | The migration revokes table-level ALL from PUBLIC/anon/authenticated, then enumerates every current nondropped column and separately revokes SELECT on that exact list. Table revocation alone would leave independent column grants. The positive rehearsal creates independent client column grants before application; all are removed. An inherited column-only grant causes the effective `has_any_column_privilege` assertion to abort and roll back. [PostgreSQL REVOKE](https://www.postgresql.org/docs/17/sql-revoke.html). |
| Preserved service view access | Service SELECT is explicitly granted, with both views' effective service SELECT checked by the operator before commit. Existing underlying service privileges and service defaults are preserved. The candidate's unconditional GRANT/ALTER fail transactionally if they cannot be performed. |
| Existing application data/RLS | The candidate contains no merchant-table DML, function redefinition, policy alteration or RLS toggle. The original security suite and fresh closeout rerun compare every reconstructed public-table row hash and exercise valid/rejected operational commands. The operator independently compares all function bodies/modes/configuration, policies, unrelated relation/column ACLs and RLS metadata. |
| Future postgres public objects | Global PUBLIC function EXECUTE is removed; schema-local public function client grants and public table/sequence client defaults are removed. Existing unrelated ACLs and service defaults are retained. Scope and deployment implications are reviewed below. |
| Atomicity | Candidate assertions run before its commit. For production, the reviewed execution envelope removes only the pinned outer boundary lines after verifying the source hash, and executes the unchanged body, one exact-source history INSERT and broader metadata postconditions inside one transaction. No history repair is used. Forced postcondition/precommit/history failures roll everything back in disposable PG17. |
| PostgREST | Transactional NOTIFY is retained. It does not run an application operation or establish HTTP acceptance. Real authenticated acceptance belongs to separately authorized isolated staging/clone testing. |

No defect requiring a candidate SQL change was found under the fresh captured target assumptions. Its built-in preflight is deliberately narrower than the complete production deployment preflight; it is not a substitute for the runbook's project/hash/role/history/default review.

## Global future-function default: impact and limits

PostgreSQL per-schema defaults are additive to global defaults. A public-schema-only REVOKE cannot subtract the built-in global PUBLIC EXECUTE default. Therefore the global postgres function default revocation is necessary for the intended public application scope. It affects **new postgres-created functions in every schema**, not just public. Existing functions retain their current ACLs; CREATE OR REPLACE retains existing privileges rather than recreating a new default ACL. Existing legitimate client-callable membership/RLS helpers are not revoked. [PostgreSQL default privileges](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html).

This change creates a deliberate review obligation for future migrations and deployment tooling:

- Every newly created intended client-callable function needs an explicit reviewed EXECUTE grant to its actual caller roles, together with its authorization/RLS contract. Tools must not assume PUBLIC's built-in grant supplies an API. A failing direct call after creation should prompt review of the intended API boundary, not global default restoration.
- Newly created public service APIs retain the observed postgres service_role defaults. Several early future Vision migrations (`108`, `110`, `112`) rely on that retained default instead of a file-local service GRANT; later replacements retain ACLs, and later guard blocks provide explicit service grants. Preserving service defaults is operationally required. The tool compares all existing service default grants before/after.
- Later Purchase/Production/Sales APIs include explicit or catalog-driven service grants, and trigger helpers do not require direct client invocation. A static inventory at PR38 head `f86ad2a6ffb747bc9dac945044dcb9111cbefc26` found35 future migration files with154 CREATE/OR REPLACE declarations. This counts declarations, not unique APIs. The [inventory](evidence/security-closeout-default-impact.json) retains each source hash and literal/dynamic-grant hints; regex matching is not treated as a complete SQL parser or a proof of effective privileges.
- The fresh PR38 candidate-first reconciliation loads the full future chain in the reconstructed target and passes connected Sales acceptance, supporting compatibility with the preserved service defaults. Its schema/platform stand-ins and synthetic witnesses do not prove real-data backfills or platform extension upgrades. See [fresh reconciliation evidence](evidence/disposable-closeout/migration-reconciliation.json) and [disposable ledger](evidence/disposable-closeout/results.json).
- Future extension/schema tooling running as postgres may create functions that previously relied on PUBLIC EXECUTE. Review creator identity, extension upgrade/installation ACL expectations and callers before deployment. Existing extension functions/owners/grants are unchanged by this candidate. No hosted extension operation was run.

The captured defaults include **postgres-owned explicit storage-schema function grants** to anon/authenticated; schema-local grants remain additive even after global PUBLIC revocation. They are deliberately untouched, as are all **supabase_admin** defaults. The new disposable cross-schema test demonstrates both effects: a new postgres function in an otherwise unconfigured schema is not client-executable, while a new storage function with the modeled explicit storage grants remains client-executable. Thus this correction does **not** claim every schema/creator is closed to clients.

The observed postgres migration role is not a member of supabase_admin. Platform-owned roles/defaults require a separate platform-owner decision. This candidate neither grants membership, assumes platform authority, takes ownership nor silently attempts to alter supabase_admin defaults. Any future role/membership/default change needs the same effective-access review.

The repository workflows reviewed build/test/package applications and do not apply hosted migrations or run a hosted rollout. The standalone tool is proposed precisely to avoid assuming transaction/history behavior of an unrelated deployment process. Exact Vercel branch exclusions and CI storage gates are documented by the root closeout audit; nothing here approves an application deployment.

## Fresh transaction and history rehearsal

Command:

```sh
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/security-closeout-operator-tests.ts
```

The [test source](../../scripts/security-closeout-operator-tests.ts) accepts no external database URL. It creates its own loopback-only PG17.11 cluster, loads main001–104 with the existing platform stand-ins, overlays the exact captured stock/view definitions and observed client exposure, and creates an actual-shape six-column migration-history table. Each scenario uses a fresh database cloned from that local template. No hosted connection, merchant row, Docker stack or shared service is used.

The latest [results](evidence/security-closeout-operator-results.json) and [root rerun](evidence/security-closeout-root-verification.json) record ten PASS groups:

1. Source byte SHA and exact two-boundary extraction, execution-body SHA `7f8f3b3688af4c7459ff4423bb885c7d46b255a4b820c53f5d75159c732c6ac9`.
2. Single commit of security DDL plus one exact-source history row, with policies/wrappers/default service grants and synthetic rows preserved.
3. Existing-version/replay refusal with no additional catalog/history changes.
4. Global PUBLIC removal across schemas, retained service defaults and preserved explicit storage grants.
5. Deliberate precommit failure after DDL/history/postflight, proving complete exact catalog and history rollback.
6. Candidate assertion failure for inherited stock EXECUTE, proving no partial DDL/history.
7. Candidate assertion failure for inherited column-only view SELECT, proving no partial DDL/history.
8. History INSERT failure after security DDL, proving neither security changes nor history can commit alone.
9. Approved-baseline drift refusal before security DDL.
10. Missing owner/backup/operator/tool fields, wrong project, stale baseline, expired window and NOT_GRANTED authorization all fail closed with synthetic manifests.

Initial local test setup assumed a `product_id` column in the views; the actual stock view uses a different name. The test now discovers the real first column from pg_attribute, and the failed setup log is retained as [first attempt](evidence/security-closeout-operator-first-attempt.log). The root's first TypeScript check found two source-narrowing errors in the new tooling; those were corrected without changing security assertions and the failed root ledger/logs remain alongside the final passing rerun. Neither failure occurred against hosted infrastructure or showed a migration failure.

The source's complete file is archived as one history statements element, while only its outer transaction lines are adapted by the reviewed operator. The owner must approve this exact representation/tool hash. psql `--single-transaction` around the unmodified file is not proposed because embedded transaction control breaks that wrapper's guarantee. [PostgreSQL psql transaction option](https://www.postgresql.org/docs/17/app-psql.html).

The final operator source SHA-256 is `546e9632252b2d7bb58772fde6461cc6b8265e74cb0cda24b210cfacb1f56119`; metadata-query SHA-256 is `c8b81a73ae6ffeb4497a2a1906452493251ac2c259e7480a9c8412d283c7876c`. Logs/results retain command, local PostgreSQL version, source/body/tool/query hashes and explicit hosted-write/read boundaries. The native harness uses a local postgres superuser and minimal Auth/Storage/pgvector stand-ins, unlike production's managed role/platform; all production target permissions must still pass real preflight.

## Production evidence and unresolved owner gates

The root reviewer reconfirmed project identity/status before the fresh metadata query. The [operator baseline](evidence/production-closeout-operator-baseline.json) still shows the original exposure, unchanged exact stock/view hashes and absent candidate migration. No privileged stock function or merchant table was queried, and no hosted privilege/default/history/object was changed. Local PASS is not a production closure claim.

The [operator runbook](PRODUCTION_SECURITY_OPERATOR_RUNBOOK.md) gives the exact proposed tool, hash-verifying extraction, one-transaction history procedure, timeout policy, identity/baseline checks, approval template, metadata postflight and ambiguous-COMMIT recovery. Its backup/operator/window/tool fields intentionally remain BLOCKED, and the production execution command was not run. It explicitly forbids restoring insecure client grants as routine rollback and identifies the need for a separately named restore owner.

Staging remains inactive/BLOCKED; representative restore, real authenticated hosted acceptance, historical-gap data/operational review and unique missing-only packaging remain separate gates. Garment-primary semantics remain BLOCKED, actual camera NOT RUN, quiet intended-host performance BLOCKED and real-saree evaluation NOT RUN. Research remains **NOT_EVALUATED — insufficient independently reviewed real-garment evidence**. This security review does not resolve or suppress those failures.
