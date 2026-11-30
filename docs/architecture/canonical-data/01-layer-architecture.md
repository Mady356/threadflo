# Layer architecture

Contract `1.0.0`. Evidence, interpretation and adoption are different layers. An external observation does not become a Threadflo operational record.

## Boundaries

| Layer | Holds | Does not hold |
| --- | --- | --- |
| 1. Original records | Provider bytes and the collector’s statement of what was returned | Business meaning |
| 2. Normalized records | One source record restated in a versioned contract, with the provider’s own meaning intact | A merge across providers |
| 3. External identities | The scoped address of an external object, and sightings of it | SKUs, ledger configuration, colour vocabulary |
| 4. Observed entities | A stable business object known from evidence, not adopted | A row in `sales_visits` or `inventory_units` |
| 5. Relationships | A claimed link, its rule, its evidence and its status | Silent identity between a payment and an order |
| 6. Authority | Which source may support a particular decision, and when | A provider-wide trusted flag |
| 7. Operational adoption | An approved write into an existing ledger | Automatic import |
| 8. Intelligence | A labelled result with coverage and missing inputs | A write to stock or money |
| 9. Proposed actions | A recommendation waiting for a person | An executed provider write |

## Layer 1 — original records

| | |
| --- | --- |
| Purpose | Keep the provider’s record, including fields no normalizer understands yet. |
| Ownership | Agent 1. This contract only consumes it. |
| Storage | `research.source_records`, `research.record_versions`, `research.record_observations`, `research.documents` (research migrations `001`, `006`). |
| Contract | `SourceRecordInput` in `lib/research/contract.ts`. Identity scope is the dataset descriptor’s `account`, `dataset` or `parent`. |
| Tenant | `research.tenants`. `source_records` cascades from tenant, connection and dataset. |
| Writers | The collection engine inside a run. Adapters do not write storage. |
| Mutability | Versions and observations are append-only. `006` installs `research.guard_immutable` on observations. |
| Versioning | `record_versions.version_no` plus `payload_hash`. A repeated observation of the same bytes adds an observation row, not a new payload. |
| Provenance | `record_observations.provenance`, `api_version`, `source_version`, `source_created_at`, `source_updated_at`, run id. |
| Lifecycle | `source_state` is `present`, `deleted` or `cancelled`. Adapters already say absence is not deletion (Tally, Razorpay, Delhivery). |
| Deletion | A tenant deletion or consent revocation is Agent 1’s job on this store. Canon records only the downstream effect. |
| Dependencies | `research.connections`, `research.datasets`, sealed credentials. |

Unmapped fields stay reachable through `source_version_id`. Normalization must not be the only copy.

## Layer 2 — normalized records

| | |
| --- | --- |
| Purpose | State one provider object in a stable contract without changing what the provider meant. |
| Ownership | This workstream owns the contract. A later normalizer agent owns each function. |
| Storage | Connect, beside the source version. Draft shape: a `normalized_records` table in the Connect database. It is not created by this branch. |
| Contract | `NormalizedRecord` in `lib/canonical/normalize.ts`. Version `1.0.0`. |
| Tenant | The Connect tenant, which is one Threadflo business for merchant deployments. |
| Writers | A normalizer worker. It is a pure function of `(source_version, normalizer_id, normalizer_version)`. |
| Mutability | A receipt is immutable. A new payload hash or normalizer version is a new receipt. |
| Versioning | Unique on `(business, source_version_id, normalizer_id, normalizer_version, payload_hash)`. |
| Provenance | `originalRef.sourceVersionId` must equal `sourceVersionId`. Times are stored separately: `occurredAt`, `sourceUpdatedAt`, `collectedAt`, `normalizedAt`. |
| Lifecycle | Rebuild by replaying source versions. An upgrade does not delete the previous normalizer version. |
| Deletion | A normalized row for a deleted source version has `source_state = deleted`. It is not removed to hide the deletion. |
| Dependencies | Layer 1 only. |

A Shopify order, a Tally voucher and a Razorpay payment are different `kind` values. They meet in layer 5, if at all.

## Layer 3 — external identities

| | |
| --- | --- |
| Purpose | Give every external object one current address that survives credential replacement. |
| Ownership | This workstream. |
| Storage | `canon.external_identities`, `canon.identity_sightings`, `canon.external_identity_aliases`, `canon.provider_accounts`. |
| Contract | `completeIdentityKey` in `lib/canonical/identity.ts`. |
| Tenant | `business_id` on every row. Composite foreign keys include `business_id`. |
| Writers | The projection worker. Humans supersede or recycle through a recorded decision. |
| Mutability | One `current` row per complete key. Older generations are `superseded`. Sightings append. |
| Versioning | `generation` starts at 1. Recycle opens a new generation only with an actor. |
| Provenance | Each sighting stores `connection_id` (nullable) and `source_version_id`. |
| Lifecycle | Reappearance of a superseded key without a decision is `reappearance_requires_review`. |
| Deletion | Identities are superseded or tombstoned. They are not hard-deleted as a way to forget a conflict. |
| Dependencies | Layer 1 account identity (`external_account_id`). Not the connection primary key. |

## Layer 4 — observed entities

| | |
| --- | --- |
| Purpose | A business object Threadflo knows about and has not adopted. |
| Ownership | This workstream. |
| Storage | `canon.observed_entities`. Kind-specific projections can be views. |
| Contract | `kind` plus the normalized record it currently points at. Inventory rows also require `quantity_kind`. |
| Tenant | `business_id`. |
| Writers | Projection worker. |
| Mutability | The current pointer and freshness move. Source versions remain in Connect. |
| Versioning | `normalizer_id`, `normalizer_version`, `source_version_id`. |
| Provenance | The identity and the source version. Field-level provenance stays on the normalized record. |
| Lifecycle | Created when a normalized record has a complete identity. Missing identifiers stay unprojected. |
| Deletion | Tombstone in `canon`. `operational_mutations` must stay empty. |
| Dependencies | Layers 2 and 3. |

`sales_visits` is the native sales ledger. A Shopify order does not insert a visit. `inventory_units` is physical or legacy-lot custody. Accounting stock does not insert a unit.

## Layer 5 — relationships

| | |
| --- | --- |
| Purpose | Record that two objects are related, or that someone claims they are the same object. |
| Ownership | This workstream. |
| Storage | `canon.entity_links`, `canon.link_allocations`, `canon.match_rules`. |
| Contract | `proposeLink` and `addAllocation` in `lib/canonical/links.ts`. |
| Tenant | Both endpoints must carry the link’s `business_id`. |
| Writers | Rule runner for deterministic candidates. Humans for verification of anything probabilistic. |
| Mutability | Status moves forward to `rejected`, `conflicting` or `superseded`. Evidence rows stay. |
| Versioning | `rule_id` and `rule_version` are copied onto the link. A new rule version re-evaluates candidates and does not rewrite a verified link. |
| Provenance | `evidence_ref`, method, confidence, actor, `decided_at`. |
| Lifecycle | `unmatched` is the absence of an active link, not a row. |
| Deletion | Supersede. Do not delete a link to change a reconciliation. |
| Dependencies | Layer 4. Allocations also depend on a verified link. |

## Layer 6 — authority

| | |
| --- | --- |
| Purpose | Decide which source is allowed to support a particular kind of decision. |
| Ownership | This workstream owns the mechanism. The merchant owns each policy. |
| Storage | `canon.authority_policies`. |
| Contract | `resolveAuthority` in `lib/canonical/authority.ts`. Default result is `unknown`. |
| Tenant | `business_id`. |
| Writers | An owner or admin approval. A sync worker does not insert a policy. |
| Mutability | Policies are effective-dated and revocable. They are not updated in place to hide history. |
| Versioning | `effective_from`, exclusive `effective_to`, `revoked_at`. |
| Provenance | `approved_by`, `approved_at`. |
| Lifecycle | A disconnected target stays disconnected unless an `approved_fallback` policy matches. |
| Deletion | Revoke. Historical metrics keep the policy that was in force. |
| Dependencies | Provider-account status from Connect. Not a capability grant. |

## Layer 7 — operational adoption

| | |
| --- | --- |
| Purpose | Apply an approved interpretation to an existing operational ledger. |
| Ownership | A later adoption agent, after founder approval. The deferred branch is not merged here. |
| Storage | Existing operational tables, plus `canon.adoption_proposals`. |
| Contract | Proposal status `proposed → approved → applied`. `approved` requires `approved_by`. |
| Tenant | Business and, for the deferred Tally path, native company. |
| Writers | One explicit RPC, behind `bridge_migration_enabled` where that gate already exists, and behind `resolveAuthority` for the operation. |
| Mutability | The operational write is the existing ledger’s own rules. The proposal row records the authority resolution used. |
| Versioning | The proposal stores the source versions and policy ids it relied on. |
| Provenance | Approval actor and time. |
| Lifecycle | Default is off. Read-only pilots never enter this layer. |
| Deletion | An adoption is corrected by a forward entry, which is what `bridge_record_historical_correction` already aims at. |
| Dependencies | Layers 4–6, and a founder decision per business. |

## Layer 8 — intelligence

| | |
| --- | --- |
| Purpose | Answer a commercial question with a label, a coverage statement and the inputs it did not have. |
| Ownership | This workstream owns the metric contracts. A later intelligence agent owns the UI. |
| Storage | `canon.intelligence_results` when a result is saved. Calculators in `lib/canonical/measures.ts` are pure. |
| Contract | Labels `observed_fact`, `derived_metric`, `estimate`, `recommendation`. Status `evidence_supported`, `discrepancy_found`, `insufficient_evidence`, `partial`. |
| Tenant | One business. No cross-merchant pool. |
| Writers | The report runner. It does not write stock, sales or accounting. |
| Mutability | A saved result is immutable. A refresh inserts a new row. |
| Versioning | `metric_id` and `metric_version`. |
| Provenance | Evidence refs, policy ids, assumptions, missing inputs, currency, refresh time. |
| Lifecycle | A missing required input returns `insufficient_evidence`. It does not return zero. |
| Deletion | Results that cite deleted evidence are tombstoned with the evidence. |
| Dependencies | Layers 2–6. Operational reports in `lib/intelligence/reports.ts` continue to read operational tables for native businesses. |

## Layer 9 — proposed actions

| | |
| --- | --- |
| Purpose | A suggested operational or provider action that a person can approve. |
| Ownership | The intelligence or reconciliation producer. Execution belongs to the existing operational command or a future write connector. |
| Storage | Reuse the shape of `canon.adoption_proposals` with `operation` naming the action. Do not add a second queue until a concrete action needs different fields. |
| Contract | A proposal cites its intelligence result or link id. Status stays `proposed` until a person approves it. |
| Tenant | `business_id`. |
| Writers | Producers insert `proposed`. Owners approve. |
| Mutability | Approval is a new status, not an edit of the evidence. |
| Versioning | The cited metric version and link rule version. |
| Provenance | Actor and time on approval. |
| Lifecycle | Rejection keeps the row. |
| Deletion | Follows the evidence it cites. |
| Dependencies | Layers 5, 6 and 8. |

## How a Shopify order moves

1. Connect stores the GraphQL payload as a source version.
2. `shopify.order` normalizer version `1` writes a `commerce_order` normalized record. Unmapped fields remain on the source version.
3. The identity key uses the shop’s `external_account_id`, scope `account`, object type `order`, and the GID. The connection id is only a sighting.
4. An observed entity of kind `commerce_order` points at that identity. `sales_visits` is unchanged.
5. A payment link is `pays_for` at status `candidate` or `verified`. It is not `same_as`.
6. With no authority policy, financial adoption is `unknown` and blocked.
7. Order-to-cash intelligence reads the observed records and reports coverage.
8. A person may later approve an adoption proposal. That step is not built here.
