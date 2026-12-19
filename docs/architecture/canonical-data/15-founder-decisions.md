# Founder decisions

The audit’s register is `docs/architecture/post-consolidation/13-founder-decision-register.md`. This list is the subset this contract depends on, plus the decisions the audit left open and the corrections this branch made. “Can start” means work that does not apply schema, adopt stock, or contact a merchant.

The live Brain was not readable in this session (HTTP 500 on 00 Start Here). These recommendations use the repository restatement of BRG-001–007 and the code at `97dbef19`. They are not a new reading of the Brain.

| ID | Decision | Recommendation | If you disagree | Can start now? |
| --- | --- | --- | --- | --- |
| D-01 | Where integration data lives | Keep originals in a separate Connect database. Put `canon` in the operational database | A different split changes the recovery contract in [09](09-projection-lifecycle.md) | Design yes. Deploy no |
| D-03 | First pilot | Read-only intelligence. No adoption | Adoption needs D-05 and D-06 first | Yes, on fixtures |
| D-05 | Authority model | The resolver in [07](07-authority-policy.md): unknown by default, no precedence integer, ambiguous policies select nothing | A precedence integer would reintroduce arbitrary picks | Read-only yes. Enforcement in SQL waits |
| D-06 | Opening balances | Keep the deferred branch unmerged. Use the staged process in [11](11-historical-adoption.md) | Merging it now writes stock without the authority gate | No |
| D-07 | Shopify products | Link-only. `linkCatalogueEntry` creates no stock | Auto-create needs an adoption proposal per business | Yes, as a contract |
| D-08 | Consent and cross-tenant use | No cross-merchant pooling, no training, party keys are tenant-scoped. Retention period is still yours to set | A pooled model needs a separate privacy review | Contract yes. Collecting real data no |
| D-11 | COGS source | Margin stays `partial` or `insufficient_evidence` until a source is named | Naming Shopify `unitCost` or Tally cost is a business fact, not an architecture default | Other metrics yes |
| D-14 | Variants | First-class variant contract, nullable on existing units | Sibling products cannot carry a Shopify variant cleanly | Design yes. Migration no |
| D-20 | How RPCs change | Snapshot the effective body, then replace it whole | String-patching `transition_purchase_invoice` is how caps would be serialized by accident | Snapshot work yes |
| CD-1 | Identity key | Adopt the scoped key in [03](03-external-identity.md). Do not add `connection_id` to uniqueness | The audit key duplicates a shop on reconnect and collides parent-scoped ids | Yes. The draft is not installed |
| CD-2 | Which of the seven stores are identities | Only `legacy_links`, `accounting_entity_links` (remote side), `bridge_source_records`, `bridge_shop_links`. Leave mappings, item codes and colour aliases where they are | Folding `erp_mappings` into identities would turn a ledger choice into a fake entity | Yes |
| CD-3 | Observed storage | One `canon.observed_entities` table. Operational ledgers stay where they are | A table per noun is optional later, not required for correctness | Design yes. DDL no |
| CD-4 | Native businesses | Provider `threadflo`, account = business id, no fake connection | A synthetic provider connection would make native merchants look external | Yes |
| CD-5 | Quantity kinds | Physical, recorded, accounting, available-to-sell and the other kinds stay different measurements. Shopify `on_hand` is `recorded` | Collapsing them would report a conflict that is not one | Yes |
| CD-6 | `same_as` | Direct only. Not transitive | Transitive merge would equate a Shopify product with a Tally item because both were linked to one design | Yes |

Contract `1.1.0` and Connect envelope `1.2` do not approve any of the following.

## Approval this architecture still needs from you

- Install `canon` on a shared or hosted database.
- Set authority policies for a named business.
- Enroll a business in historical adoption, or approve an opening balance.
- Create Threadflo products or stock from an external catalogue.
- Choose the COGS source for a margin that is allowed to look complete.
- Set the retention period beyond the audit’s proposal.
- Any cross-merchant aggregate or model training.

## Already safe to hand to the next agent

- Normalizers that emit `NormalizedRecord` and pass `validateNormalizedRecord`.
- Fixture reports that call the metric functions and keep their labels.
- Product and vision agents that treat tracking mode, attribute schemas and protocols as data, and that leave serialized units alone.
- A projection worker that implements `applyObservation` and refuses revoked consent.

None of those require a hosted migration.
