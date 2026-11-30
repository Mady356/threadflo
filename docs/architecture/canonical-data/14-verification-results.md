# Verification results

Synthetic data only. No merchant books were read. No hosted migration was applied. The results do not claim Palitu or Palki accuracy.

## Executable contract

Command, from this branch:

```text
node --import tsx scripts/canonical/architecture-verification.ts
```

Result: 32 checks passed. Contract `1.1.0`, Connect envelope `1.2`. The in-memory quarantine and `planDeletion` report `persistence: prototype`. Durable deletion is `canon.commit_delivery` and `canon.privacy_tombstones` in the draft SQL, which is not installed.

| Check | Scenario it covers |
| --- | --- |
| Money rejects floats and keeps explicit zero distinct from missing | Minor units, missing versus zero |
| Zero providers still project native identity and refuse empty Shopify metrics | Business with no external provider |
| Shopify only uses available-to-sell and ignores accounting stock | Shopify only |
| Tally only cannot invent available stock from accounting stock | Tally only |
| Excel rows are dataset scoped | Unsupported ERP via a file. Two files can both use row id `1` |
| Palki serialized units | Permanent barcode, quantity 0 or 1, mode change blocked while stock exists |
| Palitu quantity stock | Legacy lot maps to quantity. Catalogue link creates zero units |
| Identity collisions | Two providers, two shops, two datasets, two parents, reconnection, duplicate SKU, missing id |
| Reused identifiers and account migration | Recycle requires an actor. A proposed alias does not merge. Two verified targets conflict |
| Partial shipments and multiple payments | Quantity 2 + 3 against 6 succeeds; 2 more fails. Money 70000 + 48000 against 118000 succeeds; 1 more fails; a duplicate key fails |
| Refunds and chargebacks | Failed capture ignored. Refund and chargeback each once. Net 103000. Duplicate id refused |
| Daily summary vouchers | Unlinked summary plus orders is `insufficient_evidence`. Linked summary counts the orders once. Amount-and-time `same_as` refused |
| Unlike inventory quantities | Physical 98 at T0 and 97 at T1 is `ordered`, current 97. Available 95 and accounting 100 stay other kinds |
| Authority | No policy is `unknown`. Disconnected Shopify is not replaced by a broader Tally policy. Display-only stays out of resolution. An approved fallback is a distinct status. Equal specificity is `ambiguous` |
| Historical authority and stale data | February and March select different policies. Stale data blocks the write. A missing authoritative value blocks the write |
| Ambiguous matches | Probabilistic cannot be verified. `same_as` is not transitive. One external id verified to two canonical ids is a conflict. Cross-tenant links are refused |
| Projection | Replay is freshness only. Older source time is `outOfOrder`. A tie has no current row. Absence is not deletion. Revoked consent does not write. Deletion names no operational table. A second normalizer version does not replace the first. Lost ack and queued revocation do not mutate operations |
| Golden commerce | The figures in [12-intelligence-contracts.md](12-intelligence-contracts.md) |
| Normalization | A Tally order kind, an assumed bank receipt, a booked delivery, an inventory snapshot without a kind, an ad row without attribution, and a missing payment amount are refused |
| Legacy stores and party keys | Seven mechanisms keep their classifications. Two tenants do not share a party key |
| Draft schema file | The corrected partial unique index is present. The audit’s connection-id unique key is absent |
| Account scope across datasets | The same Shopify gid seen through `orders` and `orders_export`, on two connection ids, is one identity material. Putting a dataset into an account-scoped key is refused |
| Fully qualified parent identity | A Tally id stored as `ledger:bill` is refused until `parentKey` and the child id arrive separately. Two ledgers with child `bill_9` stay apart |
| Missing scope and nullable uniqueness | `identityScope: null` is not account scope. A missing `objectType` is a gap. Two account-scoped keys with a null dataset are the same material. The draft unique index coalesces null dataset and parent keys |
| File revisions and identifier reuse | Two content hashes of spreadsheet row `1` in dataset `file:opening-stock` keep one identity and advance the current version. A different file dataset does not share that row |
| Conflicting observations | Same location, same instant, amounts 98 and 97 is a conflict with no current quantity. Store 10 and warehouse 12 at the same instant are two groups |
| Revocation, acknowledgement loss, out-of-order delivery | A revocation with no account id quarantines that provider. An older queued observation is then refused. The same observation id returns the same receipt and does not add a version. A new observation of the same version and hash is `freshness_only`. An earlier `sourceUpdatedAt` stays out of order even when the envelope says `outOfOrder: false` |
| Incomplete and synthetic envelopes | The published observation shape, with `objectType`, `payloadHash`, `sourceUpdatedAt` and `synthetic` removed, is refused. `synthetic: true` is not projected. An explicit null `sourceUpdatedAt` is not replaced with `observedAt`. `cancelled` and `deleted` stay distinct. A deletion that only carries connection, dataset and native id is refused |
| Consumer import boundary | No file under `lib/canonical` imports Supabase, the sales workspace, the inventory writers, or the server write path |
| One normalizer, many records | Order 1, order 2 and a Razorpay payment keep separate current pointers. A higher `versionNo` on an earlier source time does not win. The same source time on two record ids is ambiguous. A conflicting hash has no acknowledgement. A delivery replay for another business is `tenant_boundary` |
| Consent purge and tenant purge | Revocation blocks the old consent. A new consent can project. A privacy purge refuses the purged version id and still accepts a later version. A tenant purge blocks that business only. `operationalMutations` stays empty |
| Connect 1.2 trigger envelopes | Twelve envelopes from `research.evidence_outbox` at `647ff7a7`. Two Shopify orders stay apart. The synthetic ledger row is refused. The Tally id `ledger_1:bill_9` is refused. File revisions share one identity. Cancellation then deletion keeps both states. Reconnection after revocation projects. A consent purge does not clear the other provider. The other business’s tenant purge does not |

## Throwaway Postgres

PostgreSQL 17. A temporary cluster loaded `lib/canonical/draft-schema/001_canon_draft.sql`. Duplicate current identities, weak rules, SKU-as-identity, verified probabilistic links, and a deletion that named `inventory_units` were already rejected on the earlier load. This load also rejected a second active allocation that took the source from 60 to 110 against a cap of 100 (`allocation_exceeds_source`). `canon_report_reader` cannot select `transport_inbox`. `canon_projection` can execute `commit_delivery`. The cluster was then removed. No service-role grant remains.

## Scenarios from the assignment

| Scenario | Where it failed safe |
| --- | --- |
| Business with zero providers | Native key has a null connection. Shopify days-of-cover is `insufficient_evidence` |
| Shopify only | Days of cover uses available 95. Accounting stock is not read |
| Tally only | Closing stock is `accounting`. Missing available stock does not become zero |
| Excel import | Dataset keys `file_sha_a` and `file_sha_b` do not share row `1` |
| Palki serialized inventory | Quantity 2 throws. Transition with on-hand 4 is refused. A zero-on-hand transition invents no pieces |
| Palitu quantity inventory | `legacy_lot` → `quantity`. Link creates no units |
| Multiple Shopify stores | `shop_a` and `shop_b` produce different identity ids |
| Provider reconnection | `conn_old` and `conn_new` return one identity id |
| Reused external identifiers | Superseded key without a decision is `reappearance_requires_review` |
| Parent-scoped collisions | Ledger 1 and ledger 2, child `1`, different materials |
| Duplicate SKUs | `CAP-1` and `cap-1` list both variants. Verified `same_as` is refused |
| Partial shipments | Allocation past 6 is `allocation_exceeds_source` |
| Multiple payments | Allocation past 118000 is refused |
| Refunds and chargebacks | Net 103000, not a double subtraction |
| Daily summary accounting | 236000 counted once, and only after the coverage list names both orders |
| Conflicting inventory | A later effective time replaces an earlier physical count. The same instant with two amounts has no winner. A different location is a different group |
| Missing authoritative source | `missing_authoritative_data`, write blocked |
| Disconnected authoritative source | `disconnected`. The less specific Tally policy is not selected |
| Stale data | `stale`, write blocked |
| Overlapping policies | `ambiguous`, write blocked |
| Historical authority changes | The policy in force at the instant is the one selected |
| Ambiguous matching | Stays a candidate, or is refused if verification was requested |
| Incorrect financial allocations | Exceeding and duplicate allocations are refused |
| Out-of-order updates | Current stays on the later source time |
| Projection replay | Second delivery is `freshness_only` |
| Tenant isolation | A link across two business ids is `tenant_boundary` |
| Consent revocation | `consent_blocked`. Queued revocation is `quarantine` |
| Data deletion | `operationalMutations` is empty, and Postgres rejects a plan that names `inventory_units` |

## Limits

The TypeScript registry is in-memory. It does not prove locking under two workers. The receipt key and the partial unique index are what a later SQL function has to keep. Authority health is an input; this test does not call Shopify or Tally. Party keys use a fixture tenant key, not Connect’s sealer.
