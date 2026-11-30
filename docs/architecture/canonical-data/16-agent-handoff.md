# Agent handoff

Contract `1.1.0` at `lib/canonical`. Connect envelope `1.2`. Registry: [registry.json](registry.json). Ownership: [ownership-map.json](ownership-map.json). Draft DDL, not installed: `lib/canonical/draft-schema/001_canon_draft.sql`. Downstream use: [18-downstream-contracts.md](18-downstream-contracts.md).

Agent 1’s published checkpoint is pull request 55, commit `eb0663c3b177214468c52eafec6a961d48fbfb15`. Shared provider endpoint contracts were not redefined. The destination meanings in [09-projection-lifecycle.md](09-projection-lifecycle.md) stay. The exact envelope changes still required from Agent 1 are in [17-connect-compatibility.md](17-connect-compatibility.md).

## Who owns what

| Agent | Owns | Starts from |
| --- | --- | --- |
| Agent 1, Connect | Manifests, credentials, connections, collection, original evidence, consent, transport | Connect contract 1.1, plus the envelope additions in [17-connect-compatibility.md](17-connect-compatibility.md). Do not project into `sales_visits` or `inventory_units` |
| This contract | Normalization semantics, identity, observed entities, links, authority, destination idempotency, intelligence meaning, product and inventory contracts | `lib/canonical` |
| Normalizer agent | One pure function per `(provider, kind)`, golden vectors, `normalizerVersion` | `NormalizedRecord` and `validateNormalizedRecord`. First kinds: `shopify` order and inventory snapshot, `razorpay` payment, refund and settlement, `shiprocket` shipment, `delhivery` tracking, `meta` ad daily, `tally` voucher, `file` row |
| Product and inventory agent | `product_variants`, `tracking_mode`, receipt-path change, after a body snapshot | [05-product-inventory-contract.md](05-product-inventory-contract.md). Do not infer batch from a legacy lot. Do not serialize a quantity receipt |
| Vision agent | Protocol ids as data, image coverage, similarity only after evaluation | Attribute schema id on the product contract. No training. No new component check |
| Intelligence agent | Report kinds in the existing intelligence module, using these calculators | [12-intelligence-contracts.md](12-intelligence-contracts.md). Do not present a partial margin as complete |
| Merchant-facing design | Review queue for `candidate` and `conflicting` links. Authority display with provenance | Do not design a provider-wide “source of truth” switch. Bridge review screens stay the accounting review UI |
| Adoption agent | Rebase of `e3223bed` onto snapshotted V3 bodies, behind authority and enrollment | [11-historical-adoption.md](11-historical-adoption.md). Not before founder approval |

## Interfaces that are frozen enough to build against

| Interface | Module |
| --- | --- |
| Presence, money, quantity | `presence.ts`, `money.ts` |
| Complete identity key and registry rules | `identity.ts` |
| Authority resolution | `authority.ts` |
| Links, allocations, non-transitive `same_as` | `links.ts` |
| Quantity kinds and tracking transitions | `measures.ts` |
| Projection receipts, per-identity current state, deletion plan | `projection.ts` |
| Party key | `privacy.ts` |
| Legacy store classification | `legacy.ts` |
| Normalized record validation | `normalize.ts` |
| Connect 1.2 consumer | `connect-delivery.ts` |

A breaking change increments `CANONICAL_CONTRACT_VERSION` in `lib/canonical/registry.ts` and `docs/architecture/canonical-data/registry.json` together. The verification script checks that those versions match.

## Do not

- Rebuild collection, credentials, or scheduling.
- Merge this branch to `main`, or merge `codex/source-faithful-migration`.
- Apply the draft SQL to the application migration chain or a hosted project.
- Read real merchant data.
- Enable a provider write.
- Adopt stock or opening balances.
- Insert external orders into `sales_visits` or external quantities into `inventory_units`.
- Add a Palitu-only table, a precedence column, or a unique constraint that includes `connection_id`.
- Verify a probabilistic link in code that bypasses `proposeLink`.
- Train a vision model.
- Edit another agent’s worktree.

## Suggested first implementations, in order

1. Normalizers for Shopify orders and Razorpay payments, with fixtures, writing nothing outside Connect.
2. A projection function that upserts `canon` only after the founder installs it. Until then it can run against the in-memory rules.
3. The four read-only reports: order-to-cash, settlement discrepancy, RTO, SKU health. Margin waits on a COGS decision.
4. The effective-body snapshot of `transition_purchase_invoice`, `apply_stock_delta`, `retail_stock_rows` and `party_account_read`, with no behaviour change.

## Verification to keep

```text
node --import tsx scripts/canonical/architecture-verification.ts
```

32 checks. Synthetic, plus Connect 1.2 envelopes captured from a throwaway database. Re-run them when a normalizer or a projection worker claims to implement this contract.
