# Canonical business data — executive summary

Contract version `1.1.0`. Connect envelope `1.2`. Branch `feature/canonical-data-authority`, based on architecture checkpoint `97dbef19b78060b70f8da083f1afc51437d716eb`. Nothing in this branch is merged, deployed, or applied to the application migration chain.

The Threadflo Brain document [00 Start Here](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit) returned HTTP 500 from this session. BRG-001–007 are taken from the repository restatement in `docs/sales-v2/source-authority.md`. No Brain document was edited. Agent 1 later published Connect contract 1.1 at `eb0663c3b177214468c52eafec6a961d48fbfb15` ([pull request 55](https://github.com/Mady356/threadflo/pull/55)). The joint reading is [17-connect-compatibility.md](17-connect-compatibility.md). Canonical identity was not loosened to fit the fields that envelope still omits.

## What this architecture is

Threadflo keeps three different kinds of information:

1. **Evidence.** Original provider records in Connect, already immutable in `research.source_records`, `record_versions` and `record_observations`.
2. **Interpretation.** Versioned normalized records, external identities, observed business entities, relationships and authority decisions. This layer can see a Shopify order, a Razorpay payment and a Tally voucher without deciding they are the same thing.
3. **Adoption.** A later, explicit, approved write into the operational ledgers Threadflo already has. Projection never performs that write.

A business with no external providers, a business with one provider, and a business whose providers disagree all use this model. Palki and Palitu are configurations of tracking mode and authority, not separate schemas.

## Corrections to the architecture audit

The audit in `docs/architecture/post-consolidation/04-canonical-data-and-source-authority.md` is the starting point. Four of its proposals are changed here:

| Audit proposal | Correction |
| --- | --- |
| `unique (business_id, provider, connection_id, object_type, external_id)` | The complete identity is business, provider, **provider account**, scope, dataset or parent, object type and external id. A connection id is a sighting. Reconnecting a Shopify store keeps the same identity. |
| One row shape for every legacy “identity” table | Of the seven stores, four can be read as identity sources. `erp_mappings` is configuration. `purchase_item_code_map` is a merchant code. `item_colour_code_aliases` is vocabulary. |
| A free `precedence` integer on authority | Specificity is structural. Equal specificity that names different authorities is **ambiguous** and selects nothing. A disconnected authority is not replaced by a less specific policy. |
| A table per observed noun | One `canon.observed_entities` table, keyed by an external identity, plus allocations and quantity kinds. Kind-specific tables can be views later. Operational `products`, `inventory_units`, `sales_visits` and party tables stay the native ledgers. |

## Smallest storage split

| Store | Database | Who writes |
| --- | --- | --- |
| Original records and documents | Connect, existing research schema | Agent 1 collector |
| `normalized_records` | Connect | Normalizer, pure function of one source version |
| `canon` identities, observations, links, policies, proposals, intelligence results | Operational database, new schema | Projection worker and explicit human decisions |
| Purchase, inventory, sales, production, Bridge | Existing `public` tables | Existing operational RPCs only |

`canon` stores tenant-scoped keys, money in integer minor units, quantity kind, and a reference to the Connect source version. It does not copy a customer profile or a provider payload.

## What was verified

Synthetic checks only. No merchant accuracy is claimed.

- `node --import tsx scripts/canonical/architecture-verification.ts` — 32 checks passed. One check consumes Connect 1.2 envelopes emitted by Agent 1’s database trigger at `647ff7a7`.
- Draft DDL in `lib/canonical/draft-schema/001_canon_draft.sql` loaded on a throwaway PostgreSQL 17.11 cluster. Duplicate current identities, amount-and-time match rules, SKU-as-identity rules, verified probabilistic links, and deletion plans that name `inventory_units` were all rejected. The cluster was destroyed. Hosted migrations were not touched.

## What can start, and what waits

Normalizers, fixture intelligence, and the product-contract consumers can build against `lib/canonical` now. Applying `canon` to a shared database, choosing a real business’s authority policies, creating operational stock from Shopify, and adopting historical Tally balances wait for the founder decisions in [15-founder-decisions.md](15-founder-decisions.md).
