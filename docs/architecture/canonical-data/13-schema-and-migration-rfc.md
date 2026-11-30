# Schema and migration RFC

Status: draft, reviewed by a throwaway PostgreSQL 17.11 load. Not part of `supabase/migrations`. Not applied to a hosted project. Founder approval is required before any of it becomes an operational migration.

File: `lib/canonical/draft-schema/001_canon_draft.sql`.

Behavioural specification, which the DDL does not replace: `lib/canonical`.

## Objects

| Object | Role |
| --- | --- |
| `canon.provider_accounts` | Unique `(business_id, provider, external_account_id)` |
| `canon.external_identities` | Scoped identity. `unique (business_id, id)` for tenant-bound foreign keys |
| `external_identities_current_key` | One current row per complete key. Null dataset and parent are coalesced, so Postgres cannot treat two nulls as distinct |
| `external_identities_generation_key` | History rows of the same key differ by generation |
| `canon.identity_sightings` | Connection id and source version. Unique per identity and source version |
| `canon.external_identity_aliases` | Superseded addresses |
| `canon.merchant_identifiers` | SKU, barcode, purchase item code, colour code. No unique constraint on the value |
| `canon.observed_entities` | One table for unadopted kinds. Inventory kind requires `quantity_kind`. An amount requires a currency |
| `canon.match_rules` | Rejects an amount-and-time-only rule and a semantics-established SKU rule |
| `canon.entity_links` | Tenant-bound to both observed entities. Verified probabilistic links are rejected. Human verification requires an actor |
| `canon.link_allocations` | Positive amounts. One active allocation key. The sum cap is application code |
| `canon.authority_policies` | No precedence column. Provider targets must name an account. `effective_to` must be after `effective_from` |
| `canon.adoption_proposals` | Approval requires an actor |
| `canon.projection_receipts` | Idempotency key |
| `canon.deletion_requests` | `operational_mutations` must equal `'{}'` |
| `canon.intelligence_results` | Labelled, versioned, currency required when an amount is stored |

RLS is enabled. `anon` and `authenticated` have no grants. `service_role` does. Every function that later writes `canon` still takes a business id and checks both sides of every link.

## Transaction boundaries

| Transaction | Contains | Does not contain |
| --- | --- | --- |
| Collect | Connect source version and observation | Canon |
| Normalize | One normalized receipt in Connect | Canon, operational tables |
| Project | Identity, sighting, observed entity, receipt | `inventory_units`, `sales_visits`, payments |
| Review | Link status, actor, time | A change to the source payload |
| Adopt | One approved operational RPC, then the proposal marked applied | A second stock ledger |

The project transaction is tenant-scoped. A retry uses the receipt. A failure before the receipt commits is safe to retry. A success whose acknowledgement is lost is safe to retry.

## Ordering, when a founder approves installation

1. Do not edit historical migration files.
2. Snapshot the effective bodies of the functions in the impact map before any of them is replaced. The audit’s F-017 and D-20 already require this. This RFC does not snapshot them.
3. Add a new operational migration, timestamped after the current V3 chain, that creates schema `canon` as in the draft.
4. Do not string-patch those functions to call `canon`.
5. Backfill is not part of installation. Legacy identity stores stay in place. A later job may insert `imported_legacy` links after it can prove scope.
6. The deferred source-faithful files, if rebased, come after `canon` and after the snapshot. They do not enroll a business.

Normalized records are installed in the Connect database, not in this operational migration. Their uniqueness is the receipt key in [09-projection-lifecycle.md](09-projection-lifecycle.md).

## Legacy compatibility

`readStockIdentity` stays valid. `legacy_serial` maps to tracking mode `serialized`. `legacy_lot` and `variant_quantity` map to `quantity`. Batch is not inferred. Existing Bridge review tables keep their writers. `erp_mappings`, `purchase_item_code_map` and `item_colour_code_aliases` are not copied into `external_identities`.

## Impact map

These existing functions are the ones a later inventory or adoption agent would have to replace with a full body, after reading the installed definition. This RFC does not modify them.

| Function | Why it is in the map | Change this RFC makes |
| --- | --- | --- |
| `transition_purchase_invoice` | Serialization is inferred from document version and piece unit (`076`) | None. The contract says the later change is `tracking_mode` |
| `apply_stock_delta` | Quantity movement path for legacy lots (`015`) | None. Quantity mode generalizes this path |
| Sales V2 lot reservation and `sales_visit_command` chain | Quantity reservations and exact-piece checks | None. Exact-piece checks stay on serialized units |
| `retail_stock_rows` | Redefined by V3 and by the deferred branch | None. Snapshot before either future edit |
| `party_account_read` | Same conflict | None |
| `bridge_historical_verified` and the opening writers on `e3223bed` | Write stock and money | Not merged |
| `readStockIdentity` | Already distinguishes serial, lot and variant quantity | Compatible. No edit |

## Performance

The current-identity index is the hot lookup. Sightings are unique per source version so projection retries do not grow without a new version. Intelligence should read observed columns (kind, quantity kind, amount, times) and follow `source_version_id` only when it needs a field that was not projected. Payloads stay in Connect.

## What the throwaway database showed

PostgreSQL 17.11 loaded the draft after roles `anon`, `authenticated` and `service_role` were created so the revoke statements had something to revoke. Then:

| Statement | Result |
| --- | --- |
| Second `current` identity with the same complete key | `external_identities_current_key` |
| Match rule on `amount_minor` and `occurred_at` | `match_rules_keys_check1` |
| Match rule that marks `sku` semantics established | `match_rules_check` |
| Verified probabilistic link | `entity_links_check` |
| Deletion plan containing `inventory_units` | `deletion_requests_operational_mutations_check` |

The cluster was deleted. This is a schema experiment, not a hosted migration and not evidence about a merchant.
