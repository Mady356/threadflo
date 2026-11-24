# Production stock security remediation audit

> Latest milestone: [P0 security closeout and owner review packet](P0_SECURITY_CLOSEOUT.md). It supersedes the earlier readiness snapshot below with fresh PostgreSQL tests, production catalog evidence, complete CI/storage findings, an independently reviewed executable operator proposal, and explicit owner blockers. The candidate SQL bytes/hash remain unchanged. Production exposure remains OPEN; execution is not authorized.

Status: **CONDITIONAL — security correction implemented and independently rerun on disposable PostgreSQL 17; hosted production remains exposed until separately authorized remediation and verification.**

The independent security-only review is [draft PR #37](https://github.com/Mady356/threadflo/pull/37), based on main `8a84da0cf467e9940937805f78420a1aab0f3da0`. The tested implementation commit is `569883cca0e95ecb4033f13441628478376b6e5e`; later commits document its evidence without changing the SQL. Its new migration is `20261124064921_production_stock_security_remediation.sql` (SHA-256 `aea64986ddb6181af06ba4510aa78cab917a43f11fe256c8e5c6e83d7af48930`). It does not depend on PR #36, the 142-migration feature chain, its blanket client-role baseline, or a migration-history repair. No hosted database grant, object, row, migration or feature flag was changed; no manual application deployment/promotion was initiated. Automatic Vercel visibility is qualified below. No privileged stock function was invoked against a hosted environment and no merchant rows were retrieved for this audit.

## Confirmed target and exposures

Read-only catalog evidence was collected on 2026-11-24 UTC (2026-11-23 Pacific) for production project `hedaspnaeqwekzdeuukd`, PostgreSQL 17.6, database `postgres`, query executor/session user `postgres`. The parent release audit retains the complete catalog/history. The committed [catalog subset and full definer inventory](evidence/production-stock-catalog.json) contains object definitions, hashes, roles, memberships, defaults, and relevant policies; it contains no credentials or merchant rows. Its full-catalog SHA-256 identifies the source snapshot.

| Finding | Catalog evidence | Disposable behavioral proof | Classification |
|---|---|---|---|
| Stock function | `apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)` is postgres-owned `SECURITY DEFINER`, search path `public`, effective EXECUTE for anon and authenticated, body MD5 `c7fa1b6127200d495808b6e7fb565331`; body has no caller/tenant authorization | Both anonymous and business-A authenticated roles successfully debited business-B synthetic aggregate stock; each proof was rolled back and every public table hash rechecked | Confirmed P0 untrusted privileged mutation boundary |
| `stock_by_location_view` | postgres owner, no invoker option, direct anon/authenticated SELECT | Anonymous SELECT returned foreign-business and explicitly denied-branch synthetic stock | Confirmed unauthorized read exposure |
| `product_current_status_view` | Same owner-rights and client SELECT posture | Anonymous SELECT returned foreign-business and explicitly denied-branch synthetic products | Confirmed unauthorized read exposure |
| Future-object defaults | 24 catalog default-ACL entries, including broad postgres and supabase_admin public-schema grants to client roles | Hosted-style creator defaults recreate executable functions and readable objects unless corrected | Confirmed recurrence risk; creator-specific correction below |

The stock function's serialized physical-piece checks do not establish caller authorization. The reproduced exploit used ordinary aggregate fabric inventory and the exact captured function body, rather than rewriting the function to manufacture a vulnerability. Production was not probed for exploitability or compromise; this establishes a vulnerable authorization boundary, not evidence that a real attacker used it.

The full audit examined 103 SECURITY DEFINER functions and found seven with effective anon or authenticated EXECUTE. Only the stock function was identified as an exposed ordinary privileged mutator. The remaining six are `rls_auto_enable()` (an event-trigger function, not an ordinary callable RPC), `bridge_is_member(uuid)`, `vision_business_id()`, `current_auth_business_ids()`, `current_business_group_ids()`, and `user_can_access_business_group(uuid)` (auth.uid-bound membership/RLS helpers). Their access is retained. The seven operational stock wrapper names (`commit_purchase_inward`, `commit_sale`, `commit_job_issue`, `commit_job_receive`, `commit_godown_transfer`, `commit_purchase_return`, `commit_sales_return`) already explicitly revoke PUBLIC/anon/authenticated execution and permit service execution. The blanket claim that those wrappers are client-executable would be incorrect.

PUBLIC and inherited privileges matter: revoking only PUBLIC does not remove the explicit anon/authenticated grants created by hosted defaults. Catalog role membership shows neither client role has superuser/BYPASSRLS; service_role has BYPASSRLS. The authenticator's membership used for role switching is not a reason to grant stock execution to client roles.

Staging was inactive: read-only inspection returned `INVALID_ARGUMENT`. Its security state is **BLOCKED**, not proven safe by an empty advisor list.

The [final metadata-only recheck](evidence/production-final-readonly-security.json), after reconfirming the exact production identity, at `2026-11-24T07:48:59.312275Z` still shows S1/S2 client privileges, no invoker view options and no recorded remediation version. Production remains unremediated. No function invocation or merchant-row query was performed.

## Consumers and minimal correction

Source inspection covered main and PR #36 head `4367e0cff402768e4b8448490491e7b14fff107e`. No active `app/` or `lib/` TypeScript caller directly invokes the leaf stock function or selects either view. `services/inventoryService.ts` retains legacy browser readers for the views, but those reader functions have no callers; the existing full application audit describes the legacy backend as unused. If an external or retired client still depends on those reads, it will receive a permission error after this fix; restoring anonymous/authenticated access is not the remedy.

Active operations authorize the actor and business/branch scope on the server and use the admin client or existing controlled SECURITY DEFINER wrappers. Relevant source boundaries are `lib/server/operational/mutations.ts`, `lib/server/production-workspace.ts` (`productionAccess`), and `lib/server/sales-workspace.ts`. The existing leaf stock owner privilege remains usable inside controlled wrappers. Service-role credentials remain server-only. No app screen or inventory business logic is changed by this PR.

The SQL diff is limited to:

1. Revoke EXECUTE on the exact stock signature from PUBLIC, anon, authenticated; explicitly retain service_role EXECUTE.
2. Set `security_invoker=true` on the exact two views. Revoke their client table-level and independent column SELECT grants; retain service_role SELECT.
3. Change **future postgres-created objects**: remove global PUBLIC function EXECUTE, remove public-schema client function grants, and remove public-schema client table/view and sequence defaults. Existing unrelated object grants are untouched. Existing service defaults are retained.
4. Assert the final effective client/service permissions, fail the transaction if inherited access remains, and notify PostgREST to reload schema.

The global function-default change is necessary because PostgreSQL's built-in PUBLIC EXECUTE default cannot be subtracted by a schema-local revoke. It affects future postgres-created functions in every schema; any intended client-callable function must receive an explicit reviewed grant. The table/view/sequence default changes are restricted to `public`. This is prospective grant hygiene, not an indiscriminate revocation from existing functions/tables.

`supabase_admin` also owns broad defaults, but the observed migration role `postgres` is not its member and cannot alter that role's defaults. This migration deliberately does not grant new role memberships, take ownership of platform objects, or fail awaiting that privilege. Platform-owner review of supabase_admin creation defaults remains required. The fix blocks recurrence through the observed application migration creator; it does not claim all platform creators are remediated.

The preflight requires PostgreSQL >=15 and the exact three target objects. Production is PostgreSQL17.6 and all three were observed. Migration version 20261124064921 was generated with installed Supabase CLI 2.81.2 (`migration new`) after inspecting CLI help, and checked against 155 all-remote migration filenames (latest 20261124033122) and 16 target history versions (latest 20261119065544); no collision was found. Historical migrations remain unchanged. The small target history is not evidence that every other local migration is missing. Full release reconciliation belongs to the separate integration audit.

## Disposable verification

The self-contained [test](../../scripts/production-stock-security-tests.ts) and [harness](../../scripts/security-pg17-harness.ts) accept no external database URL. They create and destroy a loopback-only PostgreSQL17 cluster, load numbered main migrations001–104, overlay the exact target stock body and two view definitions, reproduce observed ACLs, and create synthetic businesses/branches. The harness models necessary Supabase roles/Auth helpers/Storage schema and uses a `real[]` pgvector stand-in only for an unrelated embedding column. It does not claim a full production restore or hosted Auth/PostgREST/Storage acceptance. Local bootstrap postgres is superuser; target postgres is non-superuser with BYPASSRLS, which gives equivalent owner-rights RLS bypass for these proofs but is not full platform-role equivalence.

The root independently reran the native suite at security implementation commit `569883cca0e95ecb4033f13441628478376b6e5e`, based on `8a84da0`; evidence is [machine-readable results](evidence/native-stock-security-results.json) and [native log](evidence/native-stock-security.log). No test output is represented as production evidence.

| Command / check | Result | Evidence / limit |
|---|---|---|
| `PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH npm run test:security:stock-db` | PASS, independently rerun after final assertions | PostgreSQL17.11 Homebrew; 104 main migrations; exact captured body. Final run log linked above |
| Before-fix anonymous and authenticated cross-business debit | PASS as a vulnerability reproduction | Successful synthetic mutation, then rollback and complete row hashes unchanged |
| Before-fix both owner-rights views | PASS as exposure reproduction | Foreign-business and explicitly denied-branch fixture rows visible |
| After-fix stock and both view refusal | PASS | SQLSTATE42501 for anon/authenticated; stock attempts cover own, denied and foreign branches; complete row hashes unchanged |
| Authorized service and controlled wrapper compatibility | PASS | Direct service stock adjustment, actual `commit_purchase_inward`, `commit_job_issue`, `commit_sale`, and `commit_production_workspace` SQL succeed |
| Idempotency and invalid-command atomicity | PASS | Exact Production replay returns same result without writes; changed operation hash refused; insufficient-stock and partial multi-line Sales errors plus cross-business Purchase error leave all public rows unchanged |
| Actual server authorization | PASS | Existing `productionAccess` permits assigned branch; refuses explicit denied branch, other business branch, and foreign owner targeting businessA |
| Preservation across remediation DDL | PASS | SHA-256 plus row count for all232 public tables; all78 policies and table RLS flags unchanged; all236 function bodies/security modes/search paths/volatility unchanged; unrelated relation ACLs unchanged |
| Future postgres-created function/table/view/sequence grants | PASS | Client privileges absent; service function/table privileges retained; migration replay preserves rows |
| Guard-removal mutation tests | PASS | Restoring anon stock EXECUTE makes refusal test fail; restoring authenticated view SELECT makes refusal test fail; removing invoker with accidental SELECT reveals foreign tenant and makes isolation assertion fail. Each deliberate mutation is rolled back |
| `npx tsc --noEmit` | PASS | Security candidate source typechecks; this is separate from security behavior proof |
| `npm run test:ops-security` | PASS | Operational role, orphan/scope, idempotency-key binding and onboarding checks |
| `npm run test:production` | BLOCKED at prerequisite | Runner refuses startup with `Explicit isolated loopback database required`; no URL supplied in this worktree. Native test above separately exercises real Production SQL; it does not relabel the full suite PASS |
| Isolated real-JWT/PostgREST requests, authenticated stock screens | PASS locally; hosted staging still BLOCKED | The [separate release audit](https://github.com/Mady356/threadflo/blob/codex/post-phase7-release-readiness/docs/integration/POST_PHASE7_RELEASE_READINESS.md) applies this exact candidate after main104 in a task-owned real local Supabase stack. Actual Auth/JWT/PostgREST stock/view refusal and complete signed-in Sales barcode/reserve/invoice/recovery flow pass. This does not claim hosted deployment or production verification |
| Hosted remediation and post-deployment verification | NOT RUN | Requires separate exact owner authorization |

The native preservation counts are for the reconstructed main schema, not claims about production table counts. The observed production catalog has78 public policies plus1 Storage policy; the native public-policy count matches. Other target schema drift is a separate release gate. This patch does not weaken any target policy or replace its function bodies. The separate migration reconstruction audit must establish target compatibility before any feature rollout.

## Target deployment plan — stopped before execution

Only the exact security migration is proposed. Do not run a directory-wide `db push`, apply the 142-chain, repair history, invoke stock-changing RPCs, or expose this audit's test fixtures to production.

Before requesting exact deployment authorization:

- Confirm owner-approved project identity and executor, PostgreSQL version, exact signature/body hash, view definitions/owners/options, effective grants including column ACLs, PUBLIC/inherited grants, creator defaults, and current migration history using metadata-only queries. Abort for unexpected drift; do not silently adapt SQL against a different target.
- Confirm a usable provider backup/PITR restore point and recovery owner. Preserve timestamped schema/object/default-ACL snapshots and migration history; do not export merchant rows for this review. Record the production body hash and both view options/grants for comparison.
- Re-run the disposable security test and the target-shaped reconstruction test. Review the global future-function-default change and any tools creating functions as postgres. Obtain platform-owner follow-up for supabase_admin defaults.
- Obtain explicit authorization naming project `hedaspnaeqwekzdeuukd`, migration version and reviewed content hash, executor/deployment tool, transaction procedure, backup and rollback plan, maintenance window, and verification operator. This document is not that authorization.

After authorization, apply only the reviewed SQL atomically through the approved migration mechanism and record this version without backfilling unrelated history. The SQL already contains `BEGIN/COMMIT`; use a procedure compatible with those boundaries. Preflight/postcondition failures abort its changes. Do not wrap a schema rollout around the security patch.

Metadata-only pre/post checks can include:

```sql
select current_database(), current_user, session_user, current_setting('server_version');
select oid::regprocedure, proowner::regrole, prosecdef, proconfig, md5(prosrc), proacl
from pg_proc
where oid='public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)'::regprocedure;
select role_name,
 has_function_privilege(role_name,'public.apply_stock_delta(uuid,uuid,uuid,numeric,text[],text,uuid,text,text,numeric)','EXECUTE') as stock_execute
from (values ('anon'),('authenticated'),('service_role')) roles(role_name);
select c.oid::regclass, c.relowner::regrole, c.reloptions, c.relacl,
 has_table_privilege('anon',c.oid,'SELECT') as anon_select,
 has_any_column_privilege('anon',c.oid,'SELECT') as anon_column_select,
 has_table_privilege('authenticated',c.oid,'SELECT') as authenticated_select,
 has_any_column_privilege('authenticated',c.oid,'SELECT') as authenticated_column_select,
 has_table_privilege('service_role',c.oid,'SELECT') as service_select
from pg_class c
where c.oid in ('public.stock_by_location_view'::regclass,'public.product_current_status_view'::regclass);
select defaclrole::regrole, defaclnamespace::regnamespace, defaclobjtype, defaclacl
from pg_default_acl order by defaclrole,defaclnamespace,defaclobjtype;
```

Expected after: client stock EXECUTE false, service true; both view invoker options true; both client table and column SELECT false, service true; exact stock body MD5 unchanged. Compare all unrelated function/policy fingerprints and record migration history, rather than relying only on a green advisor. Re-run advisors and authorized synthetic Auth/PostgREST/browser acceptance in a separate isolated environment. Observe legitimate operations through normal authorized server flows; do not run a production stock mutation merely as a security probe.

## Recovery and remaining gates

If an operational regression appears, stop affected operations and keep direct client stock/view access denied. The migration has no row transformation to reverse. Reconcile service-role access or an overlooked authorized server consumer with a narrowly reviewed follow-up; do not restore anonymous/authenticated stock execution or owner-rights view SELECT as an automatic rollback. Before commit, a failure rolls back the complete transaction. After commit, restoring prior view/default options is a separate owner-authorized security decision using the recorded snapshot, with direct client denials retained. Provider restore/PITR is reserved for an actual recovery incident and requires its own owner procedure; it is not a casual grant rollback and could affect unrelated business transactions.

Outstanding: hosted application/verification; staging inspection; platform-owner supabase_admin default review; target data/backfill compatibility and approved migration packaging; garment semantic contract/runtime, hardware and quiet intended-host verification. The separate release audit resolves the connected Sales fixture failure and completes local real Auth/PostgREST/Storage/browser acceptance, while retaining all hosted/research gates. This PR establishes a narrowly scoped correction ready for review. It does not establish pilot or production readiness and does not change `NOT_EVALUATED — insufficient independently reviewed real-garment evidence`.

## Review-branch deployment exclusion

`vercel.json` also excludes only `codex/production-stock-security-remediation` from automatic Git deployments, preserving region `sin1` and all other branches' behavior. This delivery safeguard does not change the SQL or activate the correction. It follows [Vercel's documented branch exclusion](https://vercel.com/docs/project-configuration/git-configuration#git.deploymentenabled); local JSON/exact-branch/region checks pass.

The existing hook was not inspected before the initial required PR publication. GitHub reports a successful Vercel check for earlier documentation head `f14aadf5262cddb455cd4666ff45f1b5061ee963`; [deployment details](https://vercel.com/satvaseekr/satvaseekr-os/FF57PCGPp6YRYocvkxHcYQYBHazD) could not be verified because the connected team API returned403. No manual deployment or promotion was run; this audit cannot claim no automatic deployment occurred. Owner inspection with team access remains required. No hosted database object or row was modified.
