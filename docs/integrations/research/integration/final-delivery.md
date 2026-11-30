# Research integration delivery — local fixture acceptance

**All seven provider families work through the ordinary `/internal/research` workflow. Live verification is zero.** The candidate retains the original synthetic storefront/ledger and integrates Tally, eight fixed Zoho regions, Shopify, Razorpay, Shiprocket, Delhivery and Meta Ads. Provider owners retain their adapters, fixtures and limitations. Merchant-facing Purchase, Production, Sales, More and Bridge screens were not redesigned.

| Review artifact | Reference |
|---|---|
| Foundation PR | [#45](https://github.com/Mady356/threadflo/pull/45), `codex/integration-research-foundation` |
| Independently reviewed starting foundation | `dd2622ab10237f0591039d7d216effeafe3affe5` |
| Published shared foundation | `c6ab72017ca026a5cd9974ddf405e6d41a1d96d3`; final verification is recorded in [PR #45 checks](https://github.com/Mady356/threadflo/pull/45/checks) |
| Prior foundation CI checkpoint | `73868b79`; [hosted research CI — 14/14 PASS](https://github.com/Mady356/threadflo/actions/runs/46072975257), before the final same-page consistency regression |
| Integration candidate | `codex/research-integrated-candidate`; the published head and CI runs are recorded in the integration PR and final handoff |
| Source review snapshot | [SHA-256 manifest](evidence/source-snapshot.json): explicitly a pre-commit working-tree snapshot, not a tested commit claim |
| Compatibility and ownership | [All seven providers](compatibility-and-ownership.md) |
| Contract and migration notes | [Shared changes](shared-contract-changes.md), dedicated research migrations 005 and 006; 004 was reserved and required no schema change |
| Supported local environment | [Development instructions](development-environment.md) |
| Proposed native Brain update | [Proposal only](proposed-brain-update.md); native Brain not edited |
| Candidate remote CI | See the integration PR checks for the published head. This local evidence bundle makes no candidate remote CI claim. |

## Measured acceptance

The original full local pipeline passed **23/24 suite categories**; its Explorer category failed before the final UI/helper fixes. The [original results](evidence/pipeline-before-final-ui/results.json) and individual logs are retained unchanged. A subsequent focused Explorer run passed, and later credential-isolation and provider receipt reruns passed. The [aggregate](evidence/acceptance-aggregate.json) therefore has passing local evidence for **24/24 categories across successive runs**, not one all-green invocation or a remote CI run. The manifest does not imply every group ran against identical source bytes.

| Check | Local evidence |
|---|---|
| Foundation and credential adversarial acceptance | [45/45 PASS](evidence/focused/credential-isolation-regional-secrets.log), including later regional client-secret isolation |
| Tally/Zoho and reviewed receipt/callback checks | [15/15 PASS](evidence/focused/provider-receipts.log); all eight regional adapters execute contracts |
| Meta | [27/27 PASS and 15 synthetic experiments](evidence/pipeline-before-final-ui/meta-ads.log) |
| Commerce and logistics contracts/integration, reports, races and experiments | PASS; individual logs in [the original pipeline evidence](evidence/pipeline-before-final-ui/results.json) |
| Connector/fixture registration, collection hardening, OAuth security, immutable observation provenance | PASS; the same pipeline retains each separate outcome |
| TypeScript, whole-repository lint and operational accounting/Zoho/Bridge/integration regressions | PASS in the recorded full pipeline; lint retains existing unrelated warnings |
| Actual separate-worker Explorer | [PASS, seven providers](evidence/explorer-final/results.json), [compact provider proof](evidence/explorer-summary.json) |
| Cross-provider research | [10/10 measured comparisons](cross-provider-synthetic-results.md), [exact record/version/run pins](evidence/explorer-final/cross-provider-results.json) |

The fresh Explorer store contained researchers, authorized synthetic tenants and grants, with **no pre-seeded provider connections or source records**. Installed Chrome/Playwright drove ordinary login, authorized account connection, worker validation, capabilities, collection controls, native records and full profiles. The browser observed queued → running → completed for every family. Each unchanged import created zero content versions; source edits created versions; each checkpoint interruption resumed without duplicate versions; disconnect refused further collection. Zoho organization choice came from the worker's authenticated account list.

| Provider | Representative initial records | Changed evidence | Checkpoint recovery | Disconnect stops collection |
|---|---:|---|---|---|
| Tally | 7 stock items | 1 new version | PASS | PASS |
| Zoho Books India | 5 items | 1 new version | PASS | PASS |
| Shopify | 5 orders | 1 new version | PASS | PASS |
| Razorpay | 11 payments | 1 new version | PASS | PASS |
| Shiprocket | 6 shipments | 1 new version | PASS | PASS |
| Delhivery | 3 report-authorized AWBs | 1 new version | PASS | PASS |
| Meta Ads | 4 campaigns, plus range Insights | 36 revised Insights versions | PASS | PASS |

The worker retrieved an original Zoho bill attachment and an approved-host Meta creative image. Original report upload/download preserved identical bytes. Cross-provider evidence retained split shipments, duplicate payment-order hints, same-amount standalone payments with missing order references, duplicate/missing SKUs and conflicting Shopify paid versus logistics COD claims. Zoho list-summary items omit article custom fields: that remains missing evidence, not a fabricated relationship. No records were merged or adopted into operational stock, finance, opening inventory or source authority.

The final browser run had **zero page errors and zero external browser requests**, at 1600×1100 and 390×844. Existing operational bootstrap/item-naming requests returned expected 503s because this isolated environment had no operational database. These are retained in the browser report and were not hidden by mocked research APIs.

## Remaining approval and security gates

- **Identity and evidence origin:** the web login can set the actor context and impersonate existing granted researchers after compromise. It cannot widen grants or decrypt credentials, but can read/queue within impersonated grants. Grant-scoped SQL INSERT privileges inherited from the foundation/upload workflow can also fabricate new provider evidence/checkpoints; immutable held rows are not independent source-origin attestation. Established identity-provider assertions must be verified independently for both database authorization and collector delegation, and provider evidence creation must be separated from authorized uploads. No unsafe web-held signing authority was invented.
- **Originals:** the supported download API requires read + export, without an additional sensitive scope. Direct app-role SQL can read raw native payloads and originals under read RLS, bypassing application-only masking/export/audit checks after a web compromise. Masked reports do not sanitize originals. Database-level sensitive/original policy needs explicit review before broad access.
- **Rotation and worker custody:** cross-worker/cross-tenant provider grant rotation, secret custody, dedicated worker isolation and restricted egress need review. One locked fixture worker is not proof of safe concurrent live rotation. Provider revocation failure, abandoned OAuth grants and discarded refresh results can leave remote grants alive and require provider-specific/manual cleanup.
- **Proxy logs:** development logging now suppresses research callback request URLs. Response headers and code-free redirects do not establish hosted proxy/ingress redaction; that infrastructure prerequisite remains unverified.
- **Provider sandbox access:** Tally's production Bridge channel/operational service requires separate review; Zoho requires research OAuth registration and regional READ entitlements; Shopify requires app/protected-data/history approval; Razorpay requires partner Payments enablement; Shiprocket/Delhivery require authoritative account and native report/history proof; Meta requires advertiser/business/account entitlements and reporting/original-media verification. Native schemas and fixture results do not establish merchant compatibility. See [provider blockers](compatibility-and-ownership.md), [OAuth security](../22-oauth-security-hardening.md) and [live checklist](../17-live-research-checklist.md).

No production deployment, hosted migration, real merchant credential/connection, direct main push or final candidate merge was performed by this integration. The live-access gate remains closed; branch preview deployment holds remain in place. Final candidate merge still needs explicit independent review approval.

| Requested verdict | YES/NO | Scope |
|---|---|---|
| Foundation ready | **YES** | Local fixture foundation; unresolved live gates remain explicit |
| Integrated fixture environment ready | **YES** | Supported local application + separate worker |
| All six submitted provider families integrated | **YES** | Tally, Zoho, Shopify, Razorpay, Shiprocket, Delhivery |
| Meta Ads integrated | **YES** | Reviewed adapter, simulator, contracts and ordinary Explorer evidence |
| Ready for independent provider sandbox verification | **NO** | Required registrations, entitlements, approvals and production local channel are outstanding |
| Ready for authorized live merchant research | **NO** | Environment/security approval, merchant consent and provider-specific verification remain outstanding |

## Screenshot evidence

These images show a native desktop record with observation provenance, a measured cross-provider comparison, retrieved originals and the mobile disconnected account view. The complete seven-provider state assertions are in JSON; the filename of an earlier enrollment screenshot is not treated as proof that seven connection rows were visible.

![Meta native record and provenance](evidence/screenshots/meta-native-record.png)
![Cross-provider shipment comparison](evidence/screenshots/cross-provider-comparison.png)
![Provider originals retained](evidence/screenshots/original-documents.png)
![Mobile disconnected account view](evidence/screenshots/mobile-disconnected-accounts.png)
