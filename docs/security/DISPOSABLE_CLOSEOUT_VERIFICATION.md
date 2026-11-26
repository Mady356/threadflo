# Disposable closeout verification — 24 November 2026 UTC

**Targeted stock-security verification: PASS. Broader original Sales catalogue regression: FAIL, independently reproduced without the security candidate.** No application/test assertions or candidate SQL were changed. This report preserves all attempted commands, including the initial catalogue invocation without its required loopback URL, the corrected disposable-fixture invocation and the no-security control. The baseline catalogue failure remains an open follow-up; it is not presented as a green test.

## Source and execution identity

Fresh local clones froze PR37 at `c8078ee0f60afc73ada66d843009653688c5ab99` (tree `596b89a1226b0c067e88db643c1ac5e7132a0034`) and PR38 at `f86ad2a6ffb747bc9dac945044dcb9111cbefc26` (tree `17c9e9796d4faf8b4b929d730195114881fcad27`). Both clones were clean before execution. PR37's main base is `8a84da0cf467e9940937805f78420a1aab0f3da0`. The closeout preserves the tested application and candidate SQL bytes, and adds separately typechecked/rehearsed operator tooling plus documentation; the root audit records the eventual publication head separately.

Executor: delegated closeout verification agent, independent of the original implementation. Native PostgreSQL is `17.11 (Homebrew)` on macOS arm64. The first ledger ran `2026-11-24T08:05:18Z`–`08:06:48Z`; the corrected operational run started `08:07:14Z` and no-security control `08:08:01Z`. [The command ledger](evidence/disposable-closeout/results.json) records exact arrays, source heads, timestamps, durations, exit codes and log SHA-256 values. [The verification runner](evidence/disposable-closeout/verification-runner.py) clears all inherited Supabase/database/test endpoint variables, sets the native PG17 PATH and starts each existing harness with unchanged assertions. The two small additional harness artifacts exist only to provide guarded disposable fixture URLs; they are not application code or deployable migrations.

All database writes ran in self-created `127.0.0.1` PostgreSQL clusters that were stopped and removed by the harnesses. No Docker, hosted connection, merchant row, hosted reset, restore, migration, stock call, grant or view change was used. Original workspace and shared Docker projects were untouched. Dependency installation was not changed.

## Fresh results

| Source | Exact command or harness child | Result | Evidence |
| --- | --- | --- | --- |
| PR37 | `npm run test:security:stock-db` | PASS, 4.638s | [Raw log](evidence/disposable-closeout/01-npm-run-test_security_stock-db.log), [result](evidence/disposable-closeout/native-stock-security-results.json) |
| PR37 | `npm run test:ops-security` | PASS | [Raw log](evidence/disposable-closeout/02-npm-run-test_ops-security.log) |
| PR37 | `npm run test:inventory` | PASS | [Raw log](evidence/disposable-closeout/03-npm-run-test_inventory.log) |
| PR37 | `npm run test:purchase-source` | PASS | [Raw log](evidence/disposable-closeout/04-npm-run-test_purchase-source.log) |
| PR37 | `npm run test:production:planning` | PASS | [Raw log](evidence/disposable-closeout/05-npm-run-test_production_planning.log) |
| PR37 | `npm run test:sales:legacy` | PASS | [Raw log](evidence/disposable-closeout/07-npm-run-test_sales_legacy.log) |
| PR37 | `npx tsc --noEmit` | PASS, 34.825s | [Raw log](evidence/disposable-closeout/08-npx-tsc---noEmit.log) |
| PR37 main104 + exact security SQL | `npm run test:production`, with explicit isolated URL | PASS | [Raw operational log](evidence/disposable-closeout/13-pr37-operational-harness.log), [child result](evidence/disposable-closeout/pr37-operational-child-results.json) |
| PR37 main104 + exact security SQL | `npm run test:sales:catalogue`, with explicit isolated URL | FAIL, original display-code assertion | [Same raw log](evidence/disposable-closeout/13-pr37-operational-harness.log) |
| PR37 main104, security SQL omitted | `npm run test:sales:catalogue`, same isolated fixture | FAIL, same original display-code assertion | [No-security control](evidence/disposable-closeout/14-pr37-no-security-control.log), [source/control result](evidence/disposable-closeout/pr37-no-security-control-results.json) |
| PR38 supplementary integration | `npm run test:integration:operational`; nested unchanged `npm run test:production` and corrected `npm run test:sales:connected` | PASS, both children PASS | [Raw log](evidence/disposable-closeout/09-npm-run-test_integration_operational.log), [children](evidence/disposable-closeout/operational-child-results.json) |
| PR38 supplementary integration | `npm run test:production:contracts` | PASS | [Raw log](evidence/disposable-closeout/10-npm-run-test_production_contracts.log) |
| PR38 supplementary integration | `npm run test:sales:v2` | PASS | [Raw log](evidence/disposable-closeout/11-npm-run-test_sales_v2.log) |
| PR38 supplementary reconciliation | `node --import tsx scripts/post-phase7-reconciliation.ts`, exact security SQL path supplied | PASS, 16.483s | [Raw log](evidence/disposable-closeout/12-node---import-tsx-scripts_post-phase7-reconciliation.ts.log), [plan](evidence/disposable-closeout/migration-reconciliation-plan.json), [connected Sales](evidence/disposable-closeout/migration-reconciliation-connected.log) |

The first `npm run test:sales:catalogue` attempt was invoked without a loopback database variable and exited before fixture writes with `Explicit isolated Sales database required`. [Its complete failed log](evidence/disposable-closeout/06-npm-run-test_sales_catalogue.log) is retained, and ledger record 6 remains FAIL. The subsequent harness supplies the required URL and reaches the independent existing assertion described below. There are no unexplained command failures in this record; there is an unresolved baseline catalogue failure.

## Security assertions and preservation

The exact SQL SHA-256 is `aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930`. The runner and native harness source SHA-256 values, package hashes and Git tree identities are recorded in the ledger. The target stock body MD5 remains `c7fa1b6127200d495808b6e7fb565331`.

The native test first demonstrates the exposure using only synthetic businesses/stock: anonymous and foreign authenticated stock mutation succeeds, and the two owner-mode stock views expose foreign/denied-branch stock. Its proof transaction rolls back and all rows match their prior hashes. After the exact candidate:

- Anonymous and authenticated direct stock calls fail with SQLSTATE `42501` for own, denied-branch and foreign-business targets; direct stock-view SELECT fails. Every rejected operation preserves complete hashes across all public tables.
- Service stock, actual Purchase/Production/Sales SQL, authorized server branch access and service view reads succeed. Existing table RLS and membership helper access remain intact; denied/foreign branch server calls remain rejected.
- All 232 public table row snapshots, 78 public policies, 236 function bodies/modes/configurations and unrelated relation/sequence ACLs remain unchanged across security DDL. The broader reconciliation additionally compares the Storage policy.
- Invalid stock and partially valid multi-line commands roll back documents, quantity, audit and idempotency rows. Production exact replay creates no duplicate rows; changed-payload replay is refused with the committed row snapshot unchanged.
- Future postgres-created tables, views, sequences and functions deny clients, and service defaults remain available. Reapplying the candidate preserves rows.
- Three deliberately removed guards are detected: restored stock EXECUTE, restored view SELECT, and removed invoker protection under accidental SELECT. The deliberate local mutations roll back.

These are native PostgreSQL role/SQL tests. Auth, Storage and JWT helper schemas are stand-ins; pgvector is a `real[]` domain for an unrelated legacy column. This fresh run does not establish real hosted Auth/Storage, exact hosted role inheritance or complete platform equivalence. `supabase_admin` creator defaults remain unchanged for separate platform-owner review. The independent SQL/runbook audit supplies additional inherited-role/column-ACL/transaction-abort evidence. The native result's isolated-PostgREST BLOCKED field is specific to this security harness; prior local real-Auth Sales/Vision PASS remains separately documented PR38 evidence, not a fresh hosted staging PASS.

## Catalogue failure diagnosis and release limit

The properly configured original test at `scripts/sales-catalogue-tests.ts:114` expects `line.code === "CAT-CH-01"`. Actual output is the fixture product SKU `Blue Chanderi Saree-<generated UUID prefix>`. The unchanged `lib/server/sales-catalogue.ts:194` passes `business_product_code`, master item code, `internal_code`, then `sku` before barcode fields to `businessDisplayCode`. The fixture supplies both a SKU and the barcode; the display-code expectation disagrees with that existing precedence.

A second fresh main104 database omits the security candidate and reproduces the same assertion. Both the test and catalogue implementation have an empty diff from main base `8a84da0cf467e9940937805f78420a1aab0f3da0`. This establishes that the candidate did not introduce this failure. No display-code behavior or assertion was changed under the security closeout. The broader regression status remains FAIL until a separately reviewed product/test decision resolves it; original later catalogue assertions do not run. This failure does not negate the targeted SQL security PASS, and neither status authorizes deployment.

## Reconciliation review and evidence integrity

The fresh reconstruction completes with zero unmodeled captured application-catalogue differences and 11 named platform/vector exceptions. Security → unversioned 017/020 draft → 38 feature steps preserve seven synthetic witness tables, deny client stock/view access, retain service access, leave zero RLS-less public tables and preserve both Sales wrapper links. Its connected Sales suite PASS is supplementary PR38 evidence. No deployable gap migration was created. [The staging preparation plan](STAGING_PREPARATION_PLAN.md) keeps data-dependent review, actual platform restore, packaging and hosted authentication acceptance blocked.

[The artifact manifest](evidence/disposable-closeout/artifact-sha256.json) hashes every retained local runner, log and result (excluding the manifest itself). Raw logs are preserved without whitespace cleanup. The original PR37/PR38 evidence remains unchanged because the new runs wrote into fresh clones and copied their new outputs into this separate closeout directory.
