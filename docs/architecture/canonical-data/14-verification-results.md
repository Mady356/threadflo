# Verification results

Synthetic data only. No merchant books were read. No hosted migration was applied. The results do not claim Palitu or Palki accuracy.

## Executable contract

Command, from this branch:

```text
node --import tsx scripts/canonical/architecture-verification.ts
```

Result: 21 checks passed.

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
| Unlike inventory quantities | Physical 98 and 97 conflict. Available 95 and accounting 100 are other kinds and have no winner to pick |
| Authority | No policy is `unknown`. Disconnected Shopify is not replaced by a broader Tally policy. Display-only stays out of resolution. An approved fallback is a distinct status. Equal specificity is `ambiguous` |
| Historical authority and stale data | February and March select different policies. Stale data blocks the write. A missing authoritative value blocks the write |
| Ambiguous matches | Probabilistic cannot be verified. `same_as` is not transitive. One external id verified to two canonical ids is a conflict. Cross-tenant links are refused |
| Projection | Replay is freshness only. Older source time is `outOfOrder`. A tie has no current row. Absence is not deletion. Revoked consent does not write. Deletion names no operational table. A second normalizer version does not replace the first. Lost ack and queued revocation do not mutate operations |
| Golden commerce | The figures in [12-intelligence-contracts.md](12-intelligence-contracts.md) |
| Normalization | A Tally order kind, an assumed bank receipt, a booked delivery, an inventory snapshot without a kind, an ad row without attribution, and a missing payment amount are refused |
| Legacy stores and party keys | Seven mechanisms keep their classifications. Two tenants do not share a party key |
| Draft schema file | The corrected partial unique index is present. The audit’s connection-id unique key is absent |

## Throwaway Postgres

PostgreSQL 17.11 (Homebrew). A temporary cluster loaded `lib/canonical/draft-schema/001_canon_draft.sql`. The checks in [13-schema-and-migration-rfc.md](13-schema-and-migration-rfc.md) rejected duplicate current identities, weak rules, SKU-as-identity, verified probabilistic links, and a deletion that named `inventory_units`. The cluster was then removed.

The sum cap on allocations was verified in the TypeScript contract, not by a database trigger. The draft says that cap has to be enforced again inside any future adoption transaction.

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
| Conflicting inventory | One conflict group: physical. The other kinds stay separate |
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
