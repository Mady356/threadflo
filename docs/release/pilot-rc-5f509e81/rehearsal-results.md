# Operational release rehearsal

Migration checkpoint `e41697576f9389f84474e1ffe9041ccdd795444f` on `codex/threadflo-pilot-rc`. The production comparator is `12b1b97dd1343a275cb4ce44cc80c397bffe25cc`. All mutations below were confined to disposable synthetic databases. Hosted catalog inspection was read-only. The [manifest](pending-migrations.json) pins the applied bytes.

## Tally migration crash

On the original image `public.ecr.aws/supabase/postgres:17.6.1.095`, the original runner used the ordinary `postgres` login with `CREATEROLE` and without superuser. It sent each migration as one SQL query in the outer transaction. The first file ran, and `20261127200000` closed the connection. The postmaster recorded signal 11 and automatic recovery. The previously recorded 17.12 attribution was a version identification error. The same original batch succeeded in the comparison container with image `17.12.0.002`.

Tracing statements moved the failure to the first conditional block. Its failing command, also reproduced alone in a transaction with a scratch role and without any queue tables or functions, is:

```sql
grant bridge_research_owner to current_user with inherit true, set true;
```

The equivalent command with the explicit role identifier succeeded. The same `CURRENT_USER` command also succeeded when the Supautils session hook was removed for a disposable control login. The failure is in the original Supabase image's handling of the role pseudo-identifier. No queue dependency, function replacement, or superuser grant was required to reproduce or correct it. The corrected file constructs both grant and revoke with `format(... %I ...)`, keeps the ordinary role and existing Supautils configuration, and removes the temporary role membership before commit. [Supabase Postgres issue 2348](https://github.com/supabase/postgres/issues/2348)

Sanitized excerpt from the original-image reproduction and statement isolation, December 2, 2026 UTC:

```text
10:57:40.750  server process (PID 469) was terminated by signal 11: Segmentation fault
10:57:55.009  database system was not properly shut down; automatic recovery in progress
10:58:59.919  statement: grant repair_only_grant to current_user with inherit true, set true;
10:58:59.921  server process (PID 750) was terminated by signal 11: Segmentation fault
10:59:00.756  database system was not properly shut down; automatic recovery in progress
```

The Tally version and its private schema/roles were absent on the reachable production and integration-test projects. The dedicated inactive staging ledger could not be read and requires a preflight on reactivation. Historical `017_accounting_outbox.sql` and the other 190 predecessor files retain their original bytes. The Tally repair sits in its original dependency order. Installed environments should reconcile the actual schema and history before any repair or replay.

## Database acceptance

| Check | Result |
| --- | --- |
| Original-image fresh install | Passed all 208 operational files under the ordinary non-superuser `postgres` role using the repo's disposable Auth/Storage SQL contracts and real packaged pgvector. The separate integrated application stack used actual GoTrue, PostgREST and private object Storage. |
| Original-image upgrade | Passed all 17 files together from a restored synthetic 104-row ledger. The exact-drift rerun included the old hosting-only provider and job-state CHECK definitions and the missing open-job index. The resulting ledger had 121 rows. Original-column digests for all 306 original public tables were identical, including stock, barcodes, invoices, financial amounts and relationships. |
| Interrupted migration | Injected a transaction error after file eight, after Tally installation had run. The transaction rolled back across DDL, the new roles, data changes and the migration ledger. All 306 original table witnesses and the original 104 ledger rows matched. A clean retry applied all 17. |
| Accounting drift | Read-only hosted checks observed 11 financial rows, zero queued events and zero configured accounting connections. The upgrade preserved a seeded existing job ID, its `requires_review` status, and a separate historical ₹725 ledger row without enqueuing it. Two subsequent inserts for the same source resulted in one new `awaiting_connection` event with the originating transaction ID and amount. New tables have RLS and explicit service-only access. |
| Auth and routine contract | Effective item design, supplier registration and return-page RPC signatures, return types, function hashes and executable roles checked on both installs. Existing operational roles stayed fenced. The migrator retained neither SET ROLE nor inherited queue ownership. The runtime role can execute only queue and the cleanup role only prune. Public API roles lack schema usage. |
| Restore | Two synthetic restores recovered the 104-row ledger, prior Auth witness, original Sales Order, ₹500 invoice, ₹100 receipt, inventory quantity and expected barcode. The first also verified the ₹375 worker payable and blocked client stock mutation. The repeat exact-drift archive restored in about 1.6 seconds on local hardware. One unused GraphQL placeholder ACL was excluded from the baseline restore procedure. This establishes local DB restore mechanics. Production Storage objects require their own protected export and restore test. |
| Build | The production-mode build passed compilation, type checking and lint with existing framework and lint warnings. Standalone TypeScript and lint also exited successfully. Lint reported 181 warnings and zero errors. No application source edits were required for the Purchase browser retry. |

### Hosted catalog parity

The comparison covered public relations, columns, routines, views, constraints, indexes, triggers, direct role grants, effective routine execution ACLs, RLS policies and Storage. After matching the synthetic predecessor to the exact hosted accounting shape, the public table, view, constraint and relation grant comparisons matched. Eleven policy fingerprints differed in how PostgreSQL displayed the same `auth.uid()` call. Their commands, roles, permissiveness and predicates matched. Storage bucket configuration matched. Seven lifecycle triggers and 50 grant differences affected Supabase-managed Storage metadata. The other differences were the platform `rls_auto_enable()` function and the `intelligence_training_examples` default and index. Those are outside this operational change. [Catalog diff with fingerprints](catalog-audit.json)

### Effective operational routines

| RPC | Hosted predecessor | Rehearsed behavior |
| --- | --- | --- |
| `item_design_directory(uuid,uuid,text,text,integer)` | Absent | JSONB design and item lookup with paging. Definition MD5 `afc153226b392e5b4164a1db8e0031f8`. Matching flows use branch-scoped items. |
| `purchase_create_supplier(uuid,uuid,uuid,uuid,text,text,text,text,boolean)` | Only the eight-argument signature existed | Both overloads present. Nine-argument fingerprint `9d37dfb922b99326964ea09d13df4801`. Genuine authenticated registration exercised the new unregistered-supplier path and exact replay. |
| `purchase_return_piece_page(uuid,uuid,uuid,uuid,text,integer)` | Absent | JSONB piece-page fingerprint `a94571ede4aef2cf32e559a88a9c5a5b`. Exact selection, barcode search, saved state and stale-selection rejection exercised. |

All three effective RPCs are callable by `service_role` and denied to authenticated clients. The server checks the signed-in actor's role and scope before invoking them. Previous static comparison preserved all 155 referenced existing routine names and dropped no existing public signature.

## Application workflows

| Workflow | Result |
| --- | --- |
| Standard sign-in, Masters and rollback smoke | Both the candidate and the live-build checkout signed in via real GoTrue, with owner and branch-limited staff. Eleven More screens loaded per build. Owner screens showed no retry and neither user saw the foreign business fixtures. The owner opened Purchase, Sales, Production, Items and Bridge status on both builds. The previous production revision passed these checks again after the full upgrade. This smoke does not establish old-build compatibility after every possible new write. |
| Purchase and Masters writes | Authenticated registration of an unregistered supplier and exact replay passed. The saved-receipt test passed multiple selected-piece states, barcode search, draft recovery, atomic stale-selection rejection and exact replay. It posted a ₹1,575 credit against the intended pieces, preserved the original invoice, and left the other 27 pieces in stock. Purchase, supplier, physical return, design identity and financial concurrency suites passed. The fresh production-mode run passed 25 authenticated states, including navigation, genuine real-auth draft identities, article and color allocations, receipt, the original ₹6,300 invoice, generated label handling and confirmed 12- and 30-piece receipts. The database contained the expected number of distinct nonempty barcodes for each receipt. Ten separate manual states covered digital file attachment, persistence across reload, supplier create and select, and contextual item matching. |
| Invoice capture and private Storage | The signed-in candidate reserved an invoice, uploaded the synthetic original using a signed Storage token, verified stored SHA-256, and rejected another business's access to it. Invoice retry/checkpoint, duplicate suppression, retained originals and ingestion SQL guards also passed. The camera used Chrome’s synthetic camera device with invoice frames. The separate native-text PDF passed as digital text. Both exercised original Storage, the real invoice worker and lease, durable `needs_review` after one attempt, and review after reload. The model response was supplied by a local fixture with outbound provider calls blocked. Job completion created zero stock before user confirmation. |
| Sales | Connected Sales passed authorization, deposits, later balance collection, stock contention, exchanges, refunds and replay tests. Sales catalogue and accounting-calendar tests passed, including timezone/date stability, collections and immutable corrected receipts. |
| Production | Production workspace and worker-directory DB suites passed. The advance test confirmed a ₹500 allocation and ₹700 due from the worker account RPC. Two concurrent or cold browser runs exceeded the original five-second balance-render assertion. A warmed isolated run with a 25-second assertion window passed all five authenticated worker states, rendered ₹700 then ₹0, paid ₹700 once after a lost response, reopened the original receipt, excluded ₹900 of unapproved work and made zero stock movements. Measure the standard timing again in protected hosted staging. |
| Bridge | Selected-label reprint passed concurrent replay, claimed-subset, stale/foreign rejection, immutable originals, one audit event and zero stock movement. Zoho device authorization, mock read-only pagination and confirmation passed. The Tally transport passed all 21 runtime assertions using the fresh PostgreSQL 17.6 schema installed by the ordinary role, including retry and lease recovery, tenant and device fences, exact replay, cleanup and no changes to operational rows. Tested device and cleanup logins were disposable fixtures. |
| Wider regression runner | Thirteen of fourteen bundled suites passed. The unrelated existing `test:intelligence:v4:db` suite stopped at `scripts/intelligence-v4-tests.ts:225` reading an undefined report definition. The accepted synthetic Intelligence Explorer and canonical pipeline were outside this operational investigation. |

## Pilot capabilities

The absent capability profile preserves Palki behavior under its existing role and entity controls. The capability contract tests passed, including the fail-closed read for a malformed profile. A read-only production check found no business group named Palitu and no research or canonical schema. The future per-business module profile has no production setting and its UI filtering has not been activated. Palitu access and any module policy for that enrollment remain part of separate pilot acceptance.

## Purchase timeout investigation

The earlier timeout occurred while the preview showed Recording. The dev trace showed draft, catalog and lifecycle prerequisites ranging from about 20.8 to 21.7 seconds during route preparation. The share-post handler then completed in about 3 seconds, close to the original 30-second browser deadline. The later `identity` run produced a loopback TCP reset, with no correlated stack trace or database failure retained for that event. The same assertions passed against a production build with the original wait window. The fresh manual, camera, PDF and return cases used the completed 121-row schema. Keep the production-mode serial run for this acceptance path.

## Staging

The [authenticated local preview](http://127.0.0.1:3218/login) uses the corrected synthetic schema with real Auth, PostgREST and private Storage. A hosted operational URL remains blocked by the inactive dedicated Supabase project and the free-project limit. The integration-test project already holds shared fixtures and is unsuitable for isolated operational staging without separately authorized ownership and migration reconciliation. [Staging decision and cutover checklist](release-plan.md)
