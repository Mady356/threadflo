# External identity

Contract `1.0.0`. Implementation: `lib/canonical/identity.ts`. Draft uniqueness: `external_identities_current_key` in `lib/canonical/draft-schema/001_canon_draft.sql`.

## Why the audit constraint is not enough

The audit proposed:

```text
unique (business_id, provider, connection_id, object_type, external_id)
```

That key fails in both directions the business needs:

- Disconnecting and reconnecting the same Shopify store can change `connection_id`. The key would create a second product, order and customer.
- A child id that is unique only under a parent, or a row id unique only inside one dataset, collides with the same string under a different parent or dataset. `scope` was a column and not part of the key.
- SKU is not a provider identity. Putting it in this key, or merging on it, collapses distinct variants.

`research.connections` is today unique on `(tenant_id, provider, external_account_id)`, so one live row exists per account. `bridge_shop_links` is already keyed by company GUID, dataset and source id, not by connection id (`075_bridge_shop_import.sql`). The identity model follows the company, not the credential row, so a later Agent 1 change that mints a new connection id does not duplicate canonical objects.

## Complete key

```text
extid:v1
businessId
provider
providerAccountId
scope                  account | dataset | parent
datasetKey             required only for dataset scope, otherwise null
objectType
parentKey              required only for parent scope, otherwise null
externalId
```

`identityKeyMaterial` JSON-encodes that tuple, so component boundaries cannot collide. The connection id is returned beside the key and stored on `canon.identity_sightings`.

Rules enforced by `completeIdentityKey`:

| Input | Result |
| --- | --- |
| Null or blank external id | `missing_identifier`. No row |
| Account scope with a parent or dataset | Rejected |
| Dataset scope without a dataset key | Rejected |
| Parent scope without a parent key | Rejected |
| Blank or padded components | Rejected. Values are not trimmed into a match |
| Case difference | A different id. Provider ids are not case-folded |

## Collision matrix

Verified by `identity collisions fail closed` in the architecture script, and by PostgreSQL rejecting a second `current` row on `external_identities_current_key`.

| Situation | Result |
| --- | --- |
| Two providers, same id text | Different keys (`provider`) |
| Two Shopify shops, same GID | Different keys (`providerAccountId`) |
| Two datasets, same dataset-scoped id | Different keys (`datasetKey`) |
| Two parents, same child id | Different keys (`parentKey`) |
| Same account, new connection id | Same key. Second call returns the existing identity and records the new sighting |
| Same SKU on two variants | Not an identity. `duplicateSkuGroups` lists both subjects and selects neither |
| Missing id | No identity |
| Superseded key seen again | `reappearance_requires_review` until an actor recycles it or confirms it is the same entity |
| Proposed account migration | Ignored. The old account id remains |
| One verified migration alias | The key uses the destination account |
| Two verified migration targets | `account_migration_conflict`. No merge |
| Provider recycles an id | New generation and new identity id only with an actor decision. The old row stays `superseded` |

A repeated observation of a live key is the same identity. Disagreement between two current payloads is a projection conflict, not a second identity. See [09-projection-lifecycle.md](09-projection-lifecycle.md).

## Account, connection, dataset, parent

| Concept | What it identifies |
| --- | --- |
| Provider account | The Shopify shop, Razorpay merchant, Tally company GUID, Meta ad account, or file-import batch. Stable across credential replacement |
| Connection | A credential binding and its permissions. Agent 1 owns it. Canon stores it only on a sighting |
| Dataset | A declared collection. Part of the key only when the descriptor says scope `dataset` (Meta insights, spreadsheet files, activities) |
| Parent | The owning record when the descriptor says scope `parent` (Tally bills under a ledger, Tally batches under an item, Razorpay QR payments) |
| Nested object | A child whose id is unique under the parent. The normalizer splits a prequalified adapter id into `parentKey` and `externalId`. If it cannot, the record stays unprojected |
| Merchant SKU, barcode, supplier item code | `merchant_identifiers`. Duplicate values are allowed. There is no unique index on the value |

Two different Shopify stores may both use numeric id `1001` inside GIDs that differ, and they may also repeat a SKU. Both facts are kept. Neither fact merges a product.

## Aliases, reuse and manual correction

`canon.external_identity_aliases` records a superseded external id that should still find the identity: rename, recycle, manual correction, or a verified account migration. Lookup by an alias finds the identity. The current key is the only key with `status = current`.

Corrections append a decision `{ actorId, at, reason }`. They do not delete the superseded row.

## The seven existing mechanisms

The audit listed seven tables as one fragmented identity system. They participate as follows. No writer is moved and no row is copied by this contract. `LEGACY_IDENTITY_MECHANISMS` in `lib/canonical/legacy.ts` is the machine-readable list.

| Store | Migration | Participation |
| --- | --- | --- |
| `legacy_links` | `004` | Read-only identity view, method `imported_legacy`. The link stays until a reviewed backfill |
| `accounting_entity_links` | `008` | The remote id is a candidate identity. The table remains the accounting push map, unique on the local entity |
| `erp_mappings` | `053` | Configuration: which remote ledger or location a local key uses. Not an entity identity |
| `bridge_source_records` | `058` | The existing review workflow (`pending`, `linked`, `excluded`). `connection_scope` already carries the company. Keep it |
| `bridge_shop_links` | `075` | Identity view keyed by company GUID, dataset and source id |
| `purchase_item_code_map` | `037` | Merchant code, unique per supplier item code and per business code. Not a provider identity |
| `item_colour_code_aliases` | `063` | Vocabulary for an existing product |

A compatibility view may later project the four identity stores into the shape of `external_identities` with `link_basis = imported_legacy` and status `needs_scope` where the account or parent cannot be proven. That view is not a migration. Destructive backfill waits for a founder-approved job that can show every legacy key’s scope.
