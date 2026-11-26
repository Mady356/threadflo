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
| `needs_review` | More than one current decision for this canonical identity and product, with different states. This usually happens when two identities that each had a decision are merged. The newest decision is not chosen by timestamp. |

Crops that do not bind to any product are listed separately as unlinked.

Merge redirects carry links with the identity. A reversed merge returns them. Decisions made under several members of one merged identity are one question per product.

### Resolving `needs_review` (6A.1)

Current decisions that agree, for example two approvals, are not a conflict. Disagreeing ones stay in the ledger unchanged and contribute nothing to the figures. To resolve them, record a new decision through the same `decide_product_motif_link` ledger:
- it needs owner, admin or manager (`link_denied` otherwise, even for states purchase staff may normally record);
- it needs a reason (`rationale_required`);
- it passes the newest current decision as `expectedDecisionId`, so a reviewer acting on an older view is refused (`link_conflict`);
- the new row supersedes every disagreeing decision and lists them in `previous_ids`. The originals keep their state, reviewer and reason.

The page lists each disagreeing decision with its motif, role, date and reason, and offers "Resolve" actions only once a reason is entered.

## Aggregation rules

These are also shown on the page:
- **Recorded sales:** issued invoices (`confirmed` or `returned`) dated in the period. Sales orders, drafts, cancelled bills and payments are excluded. An unpaid invoice is still a recorded sale.
- **Sales coverage (6A.1):** an invoice is attributed to products only when it passes the same reconciliation the existing category and unsold reports use (`lib/server/intelligence-reports.ts`). Each failing invoice is counted once, under the first reason that applies:
  - `legacyWithoutVisit`: imported or legacy, with no sales visit;
  - `noProductLines`: has a visit but no lines;
  - `lineWithoutProduct`: a line names no product;
  - `linesDoNotReconcile`: line totals do not add up to the invoice total, to the paisa.

  Lines on a failing invoice never count, even when they name a linked product. Coverage is `complete`, `incomplete` or `not_permitted`. When it is `incomplete`, sales figures come from reconciled invoices only and the page labels them "at least". Unattributed activity is never shown as zero sales.
- **Units (6A.1):** quantities are kept per recorded unit: sale lines use `sales_visit_lines.snapshot.unit` and stock uses `inventory_units.metadata.unit`. Units are compared as recorded (trimmed), so `pcs` and `pieces` stay separate rather than being guessed equal. Quantities in different units are never added together, and there is no single cross-unit quantity field. Quantities are rounded to 3 decimals.
- **Missing units (6A.1 final):** a sale line or stock unit with no recorded unit never enters a quantity row, because two such records may be physically incompatible (pieces and metres, for example). Each one is listed individually in `unitNotRecorded.records`, with its source (`sale_line` or `stock_unit`), record ID, product, and either its invoice ID and number or its location and held flag. Only the counts (`saleLines`, `stockUnits`) are aggregated. No quantity total exists for these records, and unknown-unit sales are never compared with unknown-unit stock. The page labels each quantity "unit unknown". Invoice counts, money and reconciliation still include these lines.
- **Money:** gross line value is added across products and units because it is money. It assumes the business records all line totals in one currency (INR), as the existing reports already do. It includes tax, is taken before returns, and is not cash or profit.
- **Returns:** the line's recorded `returned` quantity, per unit. Net = sold − returned.
- **Available stock:** this branch's `inventory_units` that are `in_stock`, with positive quantity and no reservation or condition hold. Held units are shown separately, per unit.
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
- `?preview=1` renders a labelled synthetic view built with the real join and aggregation code. Screenshots: `docs/vision/phase6/preview-recorded-activity.jpg` and, for 6A.1, `docs/vision/phase6/preview-units-and-coverage.jpg`.
- If a role cannot read sales or stock, that section says so and its figures are null, never zero.

## Tests

- `npm run test:vision-phase6` (6A.1 adds unit checks for coverage reasons, mixed and missing units, and merged-decision conflicts, plus database section 7 for merge conflict and resolution):
  - Unit tests: flag; one row per product; totals; duplicate inputs; hidden figures; stale cases; no writes or scores in the code path.
  - PGlite test with migrations 108, 109 and 111 and the unmodified `intelligence_report_source` from 035. It runs the milestone end to end: binding, approval and authority, wrong product, branch and business refusals, the commercial join, location and branch moves, two motifs on one product, merge and unmerge, split, revocation, rejected evidence, history immutability, grants, isolation, and an unchanged snapshot of every commercial table.
- The server permission wiring and the signed-in API were not run. Local test mode has no operational backend, and the API returns 503 there.

## Phase 5 dependencies

None. Phase 6A does not read migration 110 or any Phase 5 contract. Retrieval quality stays `NOT_EVALUATED`.

## Integration blockers

- Hosted migrations 105–111 must be applied in order. 111 was edited in 6A.1 (conflict resolution rule); it has never been applied anywhere hosted.
- Real sales and inventory permissions (`scope(actor, entity, "sales" | "inventory")`) have not been exercised with real grants or a signed-in user.
- Branches whose sale lines do not record `snapshot.unit` will show quantities under "Unit not recorded". Whether units are recorded consistently is unverified against real data.
- Branches with many imported or unreconciled invoices will show sales only as lower bounds until those invoices have reconcilable lines. 110 belongs to Phase 5, and 111 references tables from 105–109.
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
