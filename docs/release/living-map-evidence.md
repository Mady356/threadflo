# Living Map evidence review

The [Purchase audit](living-map-purchase-audit.md) updates 11 briefs and takes precedence for those entries. The remaining entries were reviewed 12 December 2026 against [PR #116 at 77e51c3](https://github.com/Mady356/threadflo/tree/77e51c3f26542bba969f604bb4eb616f11fb15a2). The review covers all 68 entries in the founder’s map, including the three roots, five modules and their journeys, agents and technologies. It covers the named goals in this map. It does not certify every screen, production deployment or current merchant balance.

## What the numbers mean

Each [review note](../../lib/living-map/journey-evidence.ts) pairs an observation with a source and a remaining question. Compare it with the goal and next check in the [journey registry](../../lib/living-map/journeys.ts). These are human review suggestions based on existing reports. The Purchase follow-up includes isolated tests. The other entries use existing reports.

| Review result | Entries | Reason |
| --- | ---: | --- |
| No suggestion | 9 | Evidence is indirect, incomplete, conflicting or covers only part of a group. |
| Suggested 2/5 | 25 | A limited example works. A substantial part of the goal still needs evidence. |
| Suggested 3/5 | 34 | A core journey works under the documented conditions. |

None of these suggestions publishes a rating. A missing score stays unassessed. A founder-approved score comes from the registered goal and its approved revision. It stays in force until a replacement is approved. Parent and child goals are reviewed independently. For example, choosing eligible pieces can work while the date of the complete purchase return remains unresolved.

The nine entries without suggestions are Records, Employees, Bridge, Agents, Storefront & Conversion, Technologies, Vision models, Visual matching and Garment attributes. For a new assessment, verify the exact goal, repeat the linked check on the intended build, record the conditions and result, and submit that evidence for founder review. Recheck affected entries when a goal, workflow or release changes.

## Evidence boundaries

| Surface | What the linked records establish | What still needs proof |
| --- | --- | --- |
| Threadflo, Purchase, Production and Sales | [PR #106 at dab365e](https://github.com/Mady356/threadflo/pull/106) reports a synthetic staging run. Staff received three pieces, sent and received one through job work, sold one and took it back. The ledger, units and Sales picker agreed on three available pieces. | Recheck the target build with merchant data and review accounting delivery separately. |
| Individual journeys and More | [Local journey checks](https://github.com/Mady356/threadflo/blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/docs/implementation/2026-11-27-v3/parity/verification.md) and [interrupted work](https://github.com/Mady356/threadflo/blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/docs/release/interruption-safety.md) document specific examples. | Recheck later receipts by colourway and early-morning returns in a connected session on #124. [PR #114](https://github.com/Mady356/threadflo/blob/88f6d200663423ef30e042cc20a93e85b324ec61/docs/release/staging-reconcile/README.md#L55) reports separate fixes. This review does not assume they landed in #116. |
| Bridge | The [staging check](https://github.com/Mady356/threadflo/pull/106) reached settings with zero devices paired and reconciled export events to original documents. | Pair a desktop, print a physical label and confirm one posting in a test accounting company after a retry. |
| Agents and WhatsApp | [The staging stack](https://github.com/Mady356/threadflo/blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/docs/release/founder-staging/README.md#L18) identifies five agent branches. Their linked reports cover local or simulated examples. [WhatsApp](https://github.com/Mady356/threadflo/blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/docs/communications/README.md#L16) carries messages such as a worker’s readiness update. | Check each role on its intended inputs. A readiness message cannot establish stock receipt. [Storefront V2](https://github.com/Mady356/threadflo/pull/108) is a separate draft with one of 24 independent tasks passing. |
| Invoice capture and barcode scanning | [Invoice recovery](https://github.com/Mady356/threadflo/blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/docs/release/ai-pilot-acceptance/invoice.md#L13) used synthetic documents. [Scanner checks](https://github.com/Mady356/threadflo/blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/docs/release/approved-barcode-scanner/operational-integration.md#L25) covered browser behaviour. | Measure field accuracy on supplier photos. Scan printed labels with a physical phone. |
| Vision models | [PR #115](https://github.com/Mady356/threadflo/pull/115) reports an independent cap study. On 13 held-out photos, 147 of 266 attribute suggestions agreed with AI reviewers. | Collect human labels and test same-design pairs separately. The [matching examples](https://github.com/Mady356/threadflo/blob/77e51c3f26542bba969f604bb4eb616f11fb15a2/docs/vision/JEV_DESIGN_MATCH_EXPERIMENT.md#L49) are scripted. |
