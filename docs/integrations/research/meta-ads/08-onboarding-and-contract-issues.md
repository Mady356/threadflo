# Future merchant onboarding and shared-contract issues

## Gate before any real connection

This checklist is future work, not an instruction to connect an advertiser during this fixture phase.

1. Keep written business-owner authorization, research tenant and consent reference; separate merchant, advertiser, agency and billing identities.
2. Integrate the newer reviewed foundation worker-only credential design and verify its security gates in the combined candidate. The Meta provider suite passed 27/27 against exact `dd2622ab` in a separate worktree with documented harness adaptations ([evidence](evidence/foundation-compatibility.json)); this branch remains pinned to `d5d44629`. That test does not place the newer design in this branch or authorize live access.
3. Provision a separately authorized research database and least-privilege researcher grants through `research:admin`. Verify web hosts cannot decrypt credentials and lifecycle operations use the worker boundary.
4. Review the Meta app's actual approved permissions, business verification, access level/tier, policies, deletion process and data handling obligations. Use `ads_read`, an account task limited to viewing performance where supported, and no write-capable additions.
5. Select each owning business/ad account explicitly. Record currency and reporting time zone. Recheck token access, owning-business match, account identity/status, account revocation/expiry and cross-account isolation. A token seeing several accounts does not consent all of them.
6. Review endpoint/field compatibility with v27.0 and current out-of-cycle changes on the authorized account. Verify Page/pixel metadata access; mark unavailable edges rather than raising scopes silently.
7. Agree on dates, attribution interpretation and comparisons before importing. Record Ads Manager settings and measurement configuration without creating pixels or submitting events. Determine whether selected breakdowns require account enablement; this adapter does not enable them.
8. Start with small bounded synchronous reports. Compare a known period to an owner-exported report with the same account, dates, time zone, currency and action/window semantics. Preserve discrepancies and absent values.
9. Review signed image hosts/paths and original-byte handling. Do not broaden CDN rules to a wildcard. Keep video bytes unavailable unless separately designed and authorized.
10. Obtain separately consented Shopify/accounting/payment/logistics evidence for candidate comparisons. Preserve ambiguity, refunds/taxes/fees and possible duplicate spend/bill evidence. No automatic record merges, expense postings or revenue-attribution assertions.
11. Test disconnect fencing and local credential deletion; provider revocation/refresh are not implemented by this adapter. Confirm reauthorization is explicit and token errors stop collection.

## Issues requiring Agent 1 / foundation review

| Issue | Current behavior | Narrow future proposal |
| --- | --- | --- |
| Newer foundation compatibility | 27/27 Meta checks pass on exact `dd2622ab` with its worker-backed test harness; provider source unchanged | Agent 1 still owns combined-provider integration and standard worker fixture dispatch; do not change shared contracts independently |
| Asynchronous Insights submission | POST not declared, large sync reports fail/split | Review exact report-generation action/body schema and reuse pending/resume semantics with account/job binding |
| OAuth account selection | Manual token + business/account inputs; no OAuth method claimed | Implement Meta's OAuth/account-listing methods against the reviewed shared selector, with per-account consent; the shared selector does not implement Meta authorization for this adapter |
| Token introspection/lifecycle | Permissions endpoint and authorization errors exercised; no app-secret debugger/refresh/revoke route | Review worker-only trusted expiry/app binding and safe lifecycle operations before live onboarding |
| CDN document diversity | One exact host and path shape; arbitrary asset hosts rejected | Shared reviewed document policy for verified signed URLs, redirects, byte caps and secret-free transport |
| Catalog/billing authority | Broader permissions refused | Separate least-privilege evidence route or owner exports; never add ads_management for convenience |
| Source availability semantics | Missing fields/cells and mixed effective attribution retained as uncertain | No core rewrite required; preserve annotations through existing profiling/comparison and review how they are displayed |
| Unchanged observation provenance | Shared base records the observation timestamp but may retain only the first provider provenance for an identical payload version | Review observation-level provenance retention with Agent 1; never manufacture source revisions by changing `sourceVersion` on every fetch |
| Default report-day selection | Insights full-mode selects completed dates in the validated account time zone (explicit UTC fallback); activities use UTC date policy | Before scheduling, decide processing-lag buffer and source-local activity cutoff through shared collection policy |

No shared authentication, storage, collection, profile, compare or Explorer component is changed by this provider. Registry import/registration is the permitted shared touch point. Proposals above are not approvals and do not authorize a POST exception or live access.
