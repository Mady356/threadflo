# Sales follow-up reconciliation — 24 November 2026

This is a bounded reconciliation of PR35, PR36 and PR38 against the isolated
`codex/sales-v2-consolidated` checkout. It is not a merge of those branches,
production-security remediation, Vision acceptance, deployment, or hosted
migration approval. PR37 is deliberately excluded. GitHub metadata, immutable
commit/file contents and the current implementation were inspected before ports.

## Branch provenance at inspection

| Reference                                                        | Observed identity                                                                 |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [PR29](https://github.com/Mady356/threadflo/pull/29) remote head | `678ea0227d73fbc510e61c5465f2fb6d161c8c82`, `codex/sales-v2-consolidated`         |
| PR29 remote base                                                 | `fe7cf6d6dcd611307e7bc79a4dcfda2c7269bc7c`, `codex/production-consolidated-figma` |
| Isolated local HEAD                                              | `6680ad5f33fe7671dd740887f3ddbdff6af21fa4` plus uncommitted implementation        |
| Verified divergence                                              | Remote head is the merge base; remote/local unique commits `0 / 4`                |

The four local commits are `d92eb54`, `b5d8a27`, `0a7bd67`, and `6680ad5`.
No Git refs were moved by this reconciliation. Existing remote checks describe
the remote commit, not the much larger current uncommitted implementation.

## PR35 — relevant missing guards, adapted rather than copied blindly

[PR35](https://github.com/Mady356/threadflo/pull/35),
`claude/sales-v2-port-16-guarantees`, has one commit:
`5344381b8c976ce0765ae44dc52c4ae00e10fc2b`. Its base is PR29's observed remote
head above. The four changed files are the package hook, financial fixture,
`scripts/sales-v2-phase-a-parity-tests.ts`, and
`20261123220000_sales_v2_order_link_guards.sql`.

| Original change                                                                              | Current reconciliation                                                                                                                                                      |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fractional piece allocation refused at final SO invoice boundary                             | Genuinely missing final-boundary protection: ported into the new forward guard. Existing SO save/reservation rules were not replaced.                                       |
| Source match uses the Purchase line's quantity unit                                          | Genuinely missing trigger: compare real Purchase unit with the immutable requested unit using current spelling aliases only. No `kg`/`g`, `set`/`pcs`, or other conversion. |
| A retained checkout line cannot silently drop/change its saved SO linkage                    | Genuinely missing persisted-draft trigger: protect the same line ID's source order/line pair, reject orphan line IDs; explicit whole-line removal remains allowed.          |
| Unit helper defaults unknown/missing values to `pcs`                                         | **Not ported.** Current missing-unit fail-closed behavior and `quantityUnit`/`sales_v2_quantity_unit` aliases remain authoritative.                                         |
| Remaining demand, duplicate lot, revision, immutable-match and final-invoice race assertions | Adapted to current Sales V2 and strengthened with table snapshots, dropped-line/moved-order cases and native concurrency. Existing equivalent production code was retained. |

The Supabase CLI created the new forward file:

`supabase/migrations/20261124213808_sales_v2_order_link_guard_reconciliation.sql`

It adds three `SECURITY INVOKER` trigger functions with empty search paths and no
client execution grants. It does not modify an old migration, rewrite issued
documents, mutate historical stock, or add a public command endpoint. The
new test is `scripts/sales-v2-order-link-guard-tests.ts`; the shared financial
fixture now includes this forward guard, so existing domain cases exercise it
too rather than only the dedicated test installing it. The native run also executes a
real concurrent final-invoice race. Spelling tests include `pieces`, `metres`,
`meters`, `KGS`, `litres`, `LTR`, and `sets`; missing/null/blank units do not
become pieces.

## PR36 — preserve newer Sales behavior; exclude Vision work

[PR36](https://github.com/Mady356/threadflo/pull/36),
`codex/vision-phase7-real-garment-validation`, was inspected at head
`4367e0cff402768e4b8448490491e7b14fff107e`, base
`d7ab9fb8c49d8166300717f6a8438544bedad3ca` on
`integration/vision-p1-5-p1-6`. Its commits are:

- `b04b7d5fa0dbf766fa16b0c6084f90ff0dffec1b` — duplicate PR35 guarantees.
- `17372ef04a97c90643db94f624f9136066b80d7a` — mixed Sales stability/Vision Phase7 work.
- `5d9fd9e70e807a57885197d91e1c17d8491086bc` — evidence/security-blocker documentation.
- `4367e0cff402768e4b8448490491e7b14fff107e` — integration link/documentation.

| Inspected Sales delta                                                                           | Disposition                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exact ready barcode RPC/client lookup                                                           | Already represented by the newer scoped `sales_v2_order_pieces_page`, exact-barcode selection and snapshot-consistent paging, including 205-piece coverage. Do not restore the older inline UI or duplicate read API.                                                                                |
| Older ready/reservation predicate                                                               | Do not port verbatim: its whole-lot quantity predicate would reject the current supported partial-lot behavior. Current reservation/source-eligibility follow-ups are tested separately.                                                                                                             |
| `lib/threadflo/sales-units.ts` vocabulary                                                       | Do not port: it conflicts with current approved spelling aliases and missing-unit semantics.                                                                                                                                                                                                         |
| Additional order-link negative assertions                                                       | Relevant cases adapted into the PR35 guard test, without installing old tables/RPCs.                                                                                                                                                                                                                 |
| Explicit PostgreSQL scope denial handling                                                       | Relevant proven gap: SQLSTATE `42501` had been classified as uncertain `503`. At both actual `sales_visit_command` write boundaries, it now maps to generic `403` / `sales_scope_denied`. Internal SQL/table/scope details are not exposed. Unknown/transport error codes retain uncertain behavior. |
| Garment workers, real-garment evaluation, blind motif review, Vision UI/migrations and evidence | Unrelated to this Sales-only port; excluded.                                                                                                                                                                                                                                                         |

The native connected test separately proves the exact database
`42501` / `customer_scope_denied` exception and the safe service-level `403`,
with unchanged visits, money, stock and audit rows. This does not change client
recovery precedence: a later denial cannot erase an earlier ambiguous request.

## PR38 — connected membership fixture and Sales-only native infrastructure

[PR38](https://github.com/Mady356/threadflo/pull/38),
`codex/post-phase7-release-readiness`, was inspected at head
`f86ad2a6ffb747bc9dac945044dcb9111cbefc26`, based on PR36's head. Relevant
immutable origins are:

- `fc775370e4dd9b3c8cb5797f7a7237cb5d1a6305`: authoritative connected Sales
  fixture membership, scope-negative assertions and native connected runner.
- `f86ad2a6ffb747bc9dac945044dcb9111cbefc26`:
  `scripts/vision-real-schema-harness.ts`, generic disposable native SQL
  infrastructure inspected as source for the **Sales-scoped** adaptation.
- `58fe93be7ba4e051cc526cf937fd62fff4a06018`: authenticated Sales acceptance
  runner inspected for dependencies and remaining scope, not imported verbatim.

`scripts/sales-connected-tests.ts` now seeds `user_profiles` only after proving
that `auth.users` plus a legacy `users` owner row do not establish membership.
It refuses foreign actors/customers, explicit owner branch denials and
ungranted Sales branches atomically; provisioned owners and branch-granted
Sales staff are positively exercised. All pre-existing operational assertions
remain: counter sale, manual alterations without Production jobs, historical
linked Production, wholesale deposits/collections, exchanges, last-piece race,
partial handover, competing return, and source/read scope.

One existing fixture bug was corrected for canonical-schema execution: it no
longer reapplies old migrations056/068 midway through the test, replacing or
text-patching today's wrapped commands. It checks the actual product wholesale
column and still performs all real Bank-transfer/payment/handover assertions.
The intentional historical034 fixture path still restores the exact installed
modern command immediately afterward.

New runner files are:

- `scripts/sales-canonical-schema-fixture.ts`
- `scripts/sales-connected-native-tests.ts`

They start and stop only their own fresh `threadflo-sales-canonical-*`
PostgreSQL17 cluster on loopback. They install this checkout's current migration
chain, not follow-up Vision or PR37 security migrations. The platform scaffold
models Supabase roles, Auth/Storage metadata and a `real[]` stand-in for the
historical pgvector column. **This is SQL/service acceptance, not actual
GoTrue/JWT/PostgREST/Storage-service/vector/worker/hosted acceptance.**

PR38's full real-auth runner assumes a separate local Auth/PostgREST stack,
fixed ports and older Sales RPC/UI contracts. Its historical results cannot be
claimed for this checkout. A current real-auth adaptation remains separate
work. Vision worker diagnostics, blind-review hydration changes, performance
audits, production-security work and its branch-specific deployment setting
were not ported.

## Reproducible commands and observed evidence

Run the normal PGlite guard test with:

```sh
npm run test:sales:v2:order-link-guards
```

It is included in `test:sales:v2:extensions`, and therefore in the normal Sales
V2 domain chain. To execute the same guard assertions on native PostgreSQL,
first create a fresh empty `threadflo_production_fixture_*` database, then set
`THREADFLO_PRODUCTION_FIXTURE_DATABASE_URL` explicitly to that loopback database.
The fixture refuses existing populated databases.

For the full current canonical connected proof, put PostgreSQL17's tools on
`PATH` and run:

```sh
npm run test:sales:connected:native
```

No database URL or hosted credential is required by that runner. Optional
`THREADFLO_CONNECTED_EVIDENCE` writes its exact local run manifest.

| Current observation                                                            | Result / scope                                                                                                                                                                                       |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `current-followup-order-guards-pglite-4.log`                                   | PASS; strengthened order/source/unit/link/atomic/replay cases                                                                                                                                        |
| `current-followup-order-guards-native-1.log`                                   | PASS on fresh PostgreSQL17 fixture; real final-invoice race included                                                                                                                                 |
| `current-followup-connected-native-4.log` and `followup-connected-native.json` | PASS, PostgreSQL17.11, 150 current migration files; DDL compatibility plus the connected script's explicit SQL/service assertions, not acceptance of all newly added follow-up behavior or real Auth |
| `current-followup-guards-types-1.log`                                          | PASS at that snapshot; later whole-tree changes require final aggregate verification                                                                                                                 |
| `current-followup-guards-lint-2.log`                                           | Owned scripts/service-boundary lint result retained separately from global lint                                                                                                                      |

Later scoped verification: `current-followup-order-guards-default-fixture-1.log`
passed after central fixture integration; fulfilment and finance regression
logs `current-followup-guards-fulfilment-regression-1.log` and
`current-followup-guards-finance-regression-1.log` also passed with the new guard
installed. `current-followup-guards-types-2.log` and
`current-followup-guards-lint-3.log` passed at their named snapshots, not a final
frozen commit.

Logs/manifests are under `/private/tmp/threadflo-sales-v2-qa/` (logs in its
`logs/` child). Earlier failed attempts are retained: the initial service scope
classification failure, the legacy068 reapplication failure, and an over-strict
new item-master-column fixture precondition. No failed attempt is relabelled
PASS. The guard PGlite snapshot-setup failure is retained separately too.

These observations describe HEAD `6680ad5` plus the then-current uncommitted
working tree, not a newly tested commit or PR29's old remote head. Later
advance/source-lot follow-ups require the final aggregate test/build pass. No
hosted schema, merchant data, remote Git ref or deployment was changed by these
tests. Visual state parity is evaluated by the separate native-frame evidence,
not by these SQL/test results.
