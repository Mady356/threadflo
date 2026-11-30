# Meta Ads research — INT-RESEARCH-07

Reviewed **2026-11-27**. This delivery continues Agent 5's unfinished work on `codex/research-meta-ads`, pinned to foundation `d5d4462969862c7f8bd4ca2fed9d52edaf62201b`. All provider acceptance evidence is synthetic. **No live advertiser, advertising credential, campaign, audience, pixel event or private conversation was accessed.**

The adapter uses the shared research registry, engine, native records, observations, versions, document storage, profiling, comparisons and Explorer. There is no separate marketing database or dashboard. One connection represents one ad account within a declared owning business. Connect another account separately, even when the same token can access both.

The integrated candidate now supports ordinary Meta connection, collection, revision, document retrieval and recovery through the [unified development worker](../integration/development-environment.md). `npm run research:dev` is the supported environment; the old provider-local dev entry point redirects to it. The original provider-local evidence below is retained as historical scope, not the current integration acceptance.

## Read this report

- [Official sources, versions, permissions and review](01-sources-and-permissions.md)
- [Dataset dictionary and native hierarchy](02-datasets.md)
- [E01–E15 experiments and acceptance](03-experiments.md)
- [Reporting identity and revisions](04-reporting-identity.md)
- [Metrics, breakdowns and attribution](05-insights-and-attribution.md)
- [Product linkage, finance and documents](06-products-finance-and-documents.md)
- [Organic social discovery](07-organic-discovery.md)
- [Future onboarding and shared-contract issues](08-onboarding-and-contract-issues.md)
- [Proposed Brain update](09-proposed-brain-update.md)
- [Delivery and test evidence](10-delivery.md)

## Capability classification

`Synthetic verified` means exercised against generated fixtures and, where stated, the shared engine. It never establishes merchant coverage. `Documented only` means official provider documentation supports a route that this adapter does not implement. `Access blocked` means permissions, billing arrangements, app review or authorization must be resolved. `Unavailable` means excluded or unsupported in this implementation. `Live verified` is reserved for authorized real-account evidence; **there are no live-verified capabilities**.

| Requested coverage | Delivery | Classification and practical limit |
| --- | --- | --- |
| A. Business/account configuration | Owning business, account status/currency/time zone, promotable Page metadata, pixel configuration | Synthetic verified for implemented edges; portfolio enumeration, connected Instagram enumeration and catalog membership access blocked |
| B. Campaign hierarchy | Campaign → ad set → ad relationships, current budgets/bids/targeting/schedules/status; account activities | Synthetic verified; not a complete historical configuration snapshot |
| C. Creatives | Copy, CTA, destination, carousel and dynamic product-set references; image documents; video metadata | Synthetic verified; video bytes and actual delivered variant combinations unavailable |
| D. Performance | Account/campaign/ad-set/ad daily reports, actions, values, delivery, video and cost fields | Synthetic verified; fields depend on campaign setup and source availability |
| E. Audience | Aggregate age/gender, country/region, placement/device and hourly reports | Synthetic verified; suppressed/empty/estimated values remain uncertain |
| F. Product/commerce | Ad-side references and fixture candidate/ambiguity analysis | Synthetic verified; catalog items, retailer IDs/SKUs and membership exports access blocked |
| G. Attribution | Requested windows, returned setting, mixed action time, dates/currency/time zone and report definition | Synthetic verified preservation; provider totals are not verified Shopify sales |
| H. Revisions/history | Range reports and repeated native observation/version history | Synthetic verified; source retention and delayed reporting still constrain evidence |
| I. Finance | Daily spend, account financial metadata and synthetic billing overlap analysis | Synthetic verified; invoices/tax/credits/refunds/financial documents documented only or access blocked |
| J. Messaging ads | Aggregate messaging action types within Insights | Synthetic verified; conversations and recipients unavailable by design |
| Organic Facebook/Instagram | Official API discovery and incremental-value assessment | Documented only; no organic adapter or scraping |

## Evidence and execution

Provider tests and experiment artifacts live under [`scripts/research/meta-ads`](../../../../scripts/research/meta-ads). Run the provider suite and `npm run test:research` from the worktree. The delivery evidence records actual commands/results and Explorer screenshots; it is authoritative for the checks completed in this run. Documentation-only and blocked experiments are reported explicitly in the experiment matrix, rather than filled with simulated merchant findings.

To reproduce the synthetic Explorer, start `node --import tsx scripts/research/meta-ads/dev.mts`, then run `node scripts/research/meta-ads/browser.cjs` in a second terminal. The helper pre-seeds local development identity and provider accounts through the unchanged core with injected fixture transport. Browser verification covers dataset browsing, metric versions, masked targeting, profiles and document display; it does not verify login or route normal web connect/health through Meta's simulator dispatcher. That integration belongs to the shared foundation.

[Browser evidence](evidence/browser-results.json) records no page errors, research-API failures or external requests. Four unrelated operational-shell bootstrap/item-naming requests returned 503 without an operational database. Screenshots show [connections](evidence/explorer-connections.png), [datasets](evidence/explorer-datasets.png), [metric revision history](evidence/explorer-metric-revisions.png), [masked hierarchy](evidence/explorer-hierarchy-masked.png), [field profile](evidence/explorer-profile.png), [original document](evidence/explorer-documents.png) and [mobile layout](evidence/explorer-mobile.png).

[Brain Start Here](https://docs.google.com/document/d/1YJcXg9jdMko023ch7i19knzE3bJD23Fq41-rgWt_Q7c/edit), [Engineering](https://docs.google.com/document/d/1Ac4df_gKVuB_nLcQtbIlLv1iwHM8i5XcG5MEvbXoGRI/edit) and [Decisions](https://docs.google.com/document/d/1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo/edit) were accessible and reviewed by the coordinating agent, including INT-RESEARCH-01 through 07. PR #45's newer foundation `dd2622ab` has worker-only credential operations; this provider remains on the requested earlier base. A separate compatibility run passed 27/27 Meta checks on exact `dd2622ab` with unchanged provider source and [documented test-harness adaptations](evidence/foundation-compatibility.json). Agent 1 still owns combined-provider integration and normal fixture dispatch. This report does not claim that the earlier base contains the newer credential boundary.
