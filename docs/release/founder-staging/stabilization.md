# Release stabilization

Feature freeze starts at reviewed application commit `e68b59dba12b1909ad6d7be420644fc501b8f72b`. PR #107, Storefront V1, is queued for a separate review after this release.

## Divergent sources

| Source | SHA | Classification | Evidence and scope |
| --- | --- | --- | --- |
| feature/smart-capture-v1-guided | `777c1654fab2` | Unresolved | Later capture and private storage workflows exist. Exact behavior of the closed pre-integration camera prototype still needs a physical-device comparison. |
| codex/complete-sales-phase-a | `b00abafeb7e5` | Superseded | Sales V2 provides the current commands. Its migration-chain test explicitly rejects the obsolete Sales A migration. |
| chore/actions-storage-guard-20261119 | `f7bafd2f2815` | Functionally incorporated | zoho-books.yml uploads diagnostics only on an opted-in workflow_dispatch. |
| test/brg007-source-faithful-history-20261119 | `19bb28fd9048` | Unresolved | Native Tally history with and without orders still requires separate provider replay. Core manual operation is independently tested. |
| codex/vision-phase5-evaluation-learning | `ced894bf87bf` | Functionally incorporated | Head patch matches 4eba82ad by stable patch ID. |
| codex/vision-phase5b-verified-evaluation | `ce8e02c23525` | Functionally incorporated | Head patch matches 99e9de56 by stable patch ID. |
| claude/sales-v2-port-16-guarantees | `5344381b8c97` | Functionally incorporated | Head patch matches b04b7d5f by stable patch ID. |
| codex/ignore-generated-dc-support-lint-20261124 | `bd9511878184` | Intentionally excluded | Old lint exemption removes coverage of a generated bundle. Candidate lint passes without this exemption. |
| codex/research-shiprocket-delhivery | `c6feff51d24f` | Functionally incorporated | Unified source ledger records patch-equivalent logistics fixtures in #50. |
| codex/research-tally-zoho | `2914050f6e2d` | Functionally incorporated | Unified source ledger records reconciled adapters and retained regional callback and selector fixtures. |
| codex/research-shopify-razorpay | `61c9a49a4630` | Functionally incorporated | Unified source ledger records both commerce patches in #50. |
| codex/research-meta-ads | `781262ab94bb` | Functionally incorporated | Unified source ledger records the adapter, redaction and semantic-ID integration in #50. |
| claude/research-provider-test-env | `ce7db1e4c776` | Intentionally excluded in part | Draft infrastructure is present. The six account-specific trial and live-operation paths remain with their original approval scope. |
| codex/continuous-technical-health | `40756015ddc9` | Functionally incorporated for the operational fixes | Accounting claim fencing migration, claim database suite and independent Bridge queue delivery test are present. |
| codex/shared-infrastructure-control-room | `642e050a5433` | Unresolved | Operational recovery checks are present. Complete parity of historical Control Room evidence and operator workflows is unproven. |
| codex/source-faithful-migration | `23c520893f4c` | Intentionally excluded | Historical migration rewrites require a separate forward-compatible provider replay. |
| codex/vision-phase1-foundation-20261119 | `3c108b35ee3b` | Superseded for founder testing | Current guided capture and supervised cap review replace the alternate standalone foundation contract. |
| recovery/unified-v3-wip-20261129 | `e3223bed3b12` | Intentionally excluded | Recovery snapshot contains unresolved merge markers. Preserve as evidence. |

## Verified infrastructure

The signed-in dashboard identifies the project as threadflo-merchant-staging in Threadflo Pilot Staging. The SQL Editor returned 213 distinct release-baseline versions by comparison with commit 568c5b5c. The sorted version digest was 93067ce8a1d414c11c3fcb5462b9d2d3. One expected fixture business, one account, one inventory unit and zero stored objects were observed. The project overview displayed “No backups”. Ten forward migrations separate this baseline from the 223-migration disposable rehearsal.

The merchant hostname points to Vercel deployment dpl_9raBr3n67HRyQrGq6KbXU2AXtMyr in project prj_7yQntF4t7HHzHEwDO8Mr4CcJj4z7. The deployment API returned no Git source or SHA. Record a recovery point and confirm exclusive hostname access before cutover.

## Founder acceptance on the verified release

Follow the [phone installation instructions](README.md#phone-installation) after hosted acceptance. Use only a synthetic staging account provisioned through a private credential handoff.

1. Minutes 0–3. Authenticate at the permanent staging URL, verify the Staging label and release ID, install and launch from the home screen.
2. Minutes 3–6. Open the synthetic cap catalogue, check two colourway prices and stock counts, and save an unfinished Purchase.
3. Minutes 6–10. Scan or enter a physical piece barcode, save an unfinished Sale, reconnect after going offline, and confirm both drafts survive.
4. Minutes 10–13. Complete a selected-piece sale and return. Compare the physical stock count, receipt, and refund or store credit with the expected synthetic amounts.
5. Minutes 13–15. Accept a verified update from an idle screen, reopen both drafts, then sign out and confirm a second tab loses access.
