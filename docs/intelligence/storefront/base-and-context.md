# Reviewed integration base and context

Reviewed 11 December 2026. Branch `codex/storefront-conversion-agent-v1` starts at **`aee4c1d7fd702cd8a0c91f7dc2ec3ac422363939`**, current head of [PR #92](https://github.com/Mady356/threadflo/pull/92), `codex/cash-reconciliation-agent-v2`. The draft PR targets that branch. The original working checkout and unrelated development branches were left unchanged.

## Actual ancestry and overlap

| Reviewed work | Verified relationship and implementation choice |
| --- | --- |
| PR #79 | Shared merchant-agent foundation; ancestor of #92 |
| PR #80 and #82 | Separate scoped engineering/founder workstreams; not selected as storefront runtime bases |
| PR #81, #83, #84 | Advertising phase heads `2c7543c3`, `093aa1e1`, `36521b2f`; separate descendants after #79, not ancestors of #92 |
| PR #85, #87, #89 | Product & Stock heads `c9a9b774`, `8151be36`, `625e7d1f`; ancestors of #92 |
| PR #90 and #91 | Order Operations `e18fe213`, Cash `ec774e75`; ancestors of #92 |
| PR #92 | Reviewed shared agent stack, exact current remote head `aee4c1d7` |
| PR #98 | `74d2a67c`; independent one-commit descendant of #92, Cash export/sample work |
| PR #101 | `d1bb5d68`; independent one-commit descendant of #92, evaluation conventions; separate expected truth/oracle and deliberate failures reused as an approach |
| PR #102 | `b3564364`; two commits atop independent merchant head `568c5b5c`; exact-colourway stock/price interface is documented/tested, not merged |
| PR #104 | `b8ead362`; two commits atop the same separate merchant line; visual verification/Passport compatibility is documented, not treated as a measurement source |

The agent and merchant lines share `62148913`, with 24 agent commits versus 36 merchant commits after that point. Choosing #102/#104 as the base would combine unrelated work. All requested PRs were open drafts when inspected; no newer overlapping Storefront/Conversion implementation was found. The final remote recheck also inspected #103 (Sales search), #105 (merchant staging PWA) and #106 (founder/merchant protected staging); these remain independent merchant/staging work, not a new agent base.

## Brain decisions reviewed

The required native Brain documents were accessible: [00 Start Here](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit), [01 Company & Customers](https://docs.google.com/document/d/1haMIX_qSIpdEFEHh1UAf74v2AMiCxfpBtQIdXCUZMCg/edit), [06 Engineering](https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit), [07 Research & Integrated Pilot](https://docs.google.com/document/d/1dm-RtG1fbWCkZ7dQJPoo7nLAmVvIU5QlOaoNTSGAFwA/edit) and [08 Decisions & Lessons](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit). AGENTS.md, INT-AGT-005, INT-AGT-007 and the shared Intelligence contracts were reviewed. No Brain document was edited.

Applied constraints: domain-owned reads/proposals/apply/verify boundaries; scoped source identity, recorded/retrieval times, freshness and missingness; actor permissions, current revisions, stable request identities, receipts and durable history; evidence distinct from interpretations; pretrained model interchangeability with deterministic facts/calculations; no cross-merchant training; working previews and restoration; and evaluation capable of rejecting the agent's own proposal. The present user brief authorizes local implementation but does not authorize live publication, new tracking, purchases or deployment.

## Reused foundations and explicit gaps

- Intelligence's existing actor, branch/domain permission checks, local PostgreSQL boundary, registries, layout/navigation and audit table.
- `readProductEvidence`/Passport and `readStockAvailability`/Product & Stock exact-scope readers. The native profile's `organisation_id` is the authenticated business ID; product business-group membership is enforced separately by Passport authorization.
- Existing reviewed Passport fields do not contain a reliable cap head-circumference contract. Typed merchant-confirmed exact-variant records are added at this evidence boundary rather than inferring measurements from photos, visual size labels or adjustable closures.
- Real product/collection/theme mappings, a live-model evaluation, external browser authorization, Shopify publication/restore receipts, and consented outcome instrumentation remain future work. No scope is silently expanded to obtain them.
