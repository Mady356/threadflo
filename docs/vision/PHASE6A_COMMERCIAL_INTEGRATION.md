# Phase 6A: motif identities to products and recorded commerce (read-only)

Base: `codex/vision-phase4-motif-identities` at `64fbc0be7f08351125c04e1e5f89410ce2ffda1c`. Migration `111` depends on unapplied 105–109. Phase 5 owns `110` (`codex/vision-phase5-evaluation-learning`), and nothing here reads it.

Two flags are needed, both off by default:
- `THREADFLO_MOTIF_COMMERCE`, which enables this phase;
- `THREADFLO_MOTIF_IDENTITIES`, because the identity catalogue this phase reads is behind it.

Nothing is applied to hosted Supabase.

## What is reused

| Need | Existing source |
|---|---|
| Product identity | `products` (`id`, `business_group_id`, `current_entity_id`). No second product master. There is no authoritative product-version table, so `product_version_id` is recorded as null. |
| Photograph → product | The Phase 1 capture session's `target_type = 'product'` and `target_id`. That target is already checked against `products.current_entity_id` when the photograph is captured (`captureTarget`). Draft targets never bind. |
| Region, crop and identity | Phase 2 observations, Phase 3B references, Phase 4 accepted associations, and `motif_identity_evidence_eligible` (which now also checks the source chain). |
| Recorded sales and stock | `intelligence_report_source` (migration 035), the same snapshot behind the existing sales, unsold and slow-mover reports. |
| Permissions | `captureScope(actor, entity, "product")` for photographs. `scope(actor, entity, "sales")` and `scope(actor, entity, "inventory")` from the Intelligence workspace for figures. |

## Binding and approval contract (migration 111)

The chain is: photograph → capture session → product target → saved region → reviewed reference → accepted association → confirmed canonical identity → product. Similarity never creates a link.

`vision_product_motif_decisions` is an append-only research and approval ledger. Each row records:
- the business, branch, product, `product_version_id` (null) and `attribute_type = 'motif_identity'`;
- the proposed value: the canonical identity, its name, and its revision;
- the cited evidence association and reference, with pins for the session, region, photograph version and hash, and capture target;
- the decision state (`proposed`, `approved`, `rejected`, `unknown`, `withdrawn`), reason, reviewer, role and approval authority;
- the earlier rows it supersedes, and an idempotency key;
- `operational_write`, which is constrained to `false`.

`decide_product_motif_link` refuses when:
- the crop's capture target is a different product, or a product outside the business group (`link_unbound`);
- the cited association is not current, not accepted, or not eligible evidence (`link_evidence`);
- the association belongs to another canonical identity (`link_identity`);
- the decision the reviewer saw is no longer current, or there was a lost race (`link_conflict`).

It locks in the same order as Phase 4 and revocation: evidence, then identities in UUID order, then the ledger.

| Decision | Roles |
|---|---|
| propose, reject, mark unknown | owner, admin, manager, purchase |
| approve, withdraw | owner, admin, manager |

A confirmed motif identity is analytical. A product link is a separate human decision. Neither writes product attributes, `attributesAccepted` or `motifIdentityAccepted`.

## When a link joins commercial records

A product row is `effective` only when all of these hold:
- the latest decision for the product is `approved`;
- the exact cited association is still current, accepted and eligible;
- the crop is still captured for that product;
- the association and the decision resolve to the same confirmed canonical identity.

Every other row is labelled, and none of them joins records:

| Status | Meaning |
|---|---|
| `proposed` | Awaiting approval. |
| `rejected`, `unknown`, `withdrawn` | The latest human decision says so. |
| `stale` | The evidence changed after the decision. Split, revocation, a new region revision, a replaced photograph or an unmerge all cause this. |
| `unconfirmed` | Photographed for the product, with no product-level decision yet. |

Crops that do not bind to any product are listed separately as unlinked.

Merge redirects carry links with the identity. A reversed merge returns them. Decisions made under several members of one merged identity are one question per product.

## Aggregation rules

These are also shown on the page:
- **Recorded sales:** issued invoices (`confirmed` or `returned`) dated in the period. Sales orders, drafts, cancelled bills and payments are excluded. An unpaid invoice is still a recorded sale.
- **Returns:** the line's recorded `returned` quantity. Net = sold − returned. Gross line value includes tax and is taken before returns. It is not cash or profit.
- **Imported or legacy invoices** without product lines are reported as missing coverage, never as zero sales.
- **Available stock:** this branch's `inventory_units` that are `in_stock`, with positive quantity and no reservation or condition hold. Units that are held are shown separately.
- **No double counting:** every invoice, line and stock unit is counted once by ID. Many crops, regions, identities or decisions on one product collapse into one product row. A product shared by two motifs appears under each motif with the same figures.
- **Moves:** a product moved to another branch is flagged, and only this branch's records are shown.
- **No causal claim:** a shared motif is association in records, not a cause of sales.

## Interface and API

- `GET /api/vision/motif-commerce?entity=&identity=&from=&to=` returns the identity, product rows, figures, access flags, rules and as-of time.
- `POST /api/vision/motif-commerce` records a product-level decision.
- The page is `/purchase/motif-commerce?entity=&identity=` and is not linked from Purchase. It shows:
  - the motif and its representative crop;
  - recorded activity for the chosen period, with missing coverage stated;
  - each product's status, decision provenance and actions, behind a confirmation step;
  - the counting rules.
- `?preview=1` renders a labelled synthetic view built with the real join and aggregation code. The screenshot is `docs/vision/phase6/preview-recorded-activity.jpg`.
- If a role cannot read sales or stock, that section says so and its figures are null, never zero.

## Tests

- `npm run test:vision-phase6`:
  - Unit tests: flag; one row per product; totals; duplicate inputs; hidden figures; stale cases; no writes or scores in the code path.
  - PGlite test with migrations 108, 109 and 111 and the unmodified `intelligence_report_source` from 035. It runs the milestone end to end: binding, approval and authority, wrong product, branch and business refusals, the commercial join, location and branch moves, two motifs on one product, merge and unmerge, split, revocation, rejected evidence, history immutability, grants, isolation, and an unchanged snapshot of every commercial table.
- The server permission wiring and the signed-in API were not run. Local test mode has no operational backend, and the API returns 503 there.

## Phase 5 dependencies

None. Phase 6A does not read migration 110 or any Phase 5 contract. Retrieval quality stays `NOT_EVALUATED`.

## Integration blockers

- Hosted migrations 105–111 must be applied in order. 110 belongs to Phase 5, and 111 references tables from 105–109.
- A signed-in browser and API pass needs a database with real sales, stock and permission grants.
- `intelligence_report_source` caps each period at 20,000 records and refuses larger ones. Phase 6 passes that refusal on and returns no partial total.
- There is no product-version table, so decisions are product-level only.
- The catalogue and links reads are not paged.

## Proposed Phase 6B: promotion to a product attribute

This would be a separate migration and flag, and it would require:
1. An approved, effective Phase 6A link.
2. A promotion request naming the target attribute and value, under the existing item-master authority (`item_master_edit`) and branch grants.
3. A second reviewer, other than the approver, accepting it.
4. A write to the existing product-knowledge or passport review path (`reviewSharedPassport`), never directly to `products`.

The promotion record would keep:
- the 6A decision ID and evidence pins;
- the prior attribute value;
- a reversal entry that restores the prior value.

Any later stale evidence would raise a review task, never an automatic rollback. Sales, stock and accounting would not be touched.
