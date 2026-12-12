# Interruption run a07527e4

## Hand count

| Step | Cap stock change |
| --- | ---: |
| Purchase INT-DBL-df7e23 | +4 |
| Purchase INT-PRE-17dd6d (pre-commit drop, retried) | +3 |
| Purchase INT-LOST-ff6d44 (reply lost, found automatically) | +3 |
| Purchase INT-RELOAD-b3b464 | +2 |
| Purchase INT-TABS-2b0ad9 | +5 |
| Stock purchase for Sales and Production | +15 |
| Sale TF/2627/0000001 | -1 |
| Sale TF/2627/0000002 | -1 |
| Sale TF/2627/0000003 | -1 |
| Sale TF/2627/0000004 | -1 |
| Sale TF/2627/0000005 | -1 |
| Sale of one cap raced in two sales (one confirmed) | -1 |
| Sale TF/2627/0000007 then returned to stock | 0 |
| Job JI/F80C77F288C441B6 issued and received back | 0 |
| Job JI/6547EF983F4148DC issued and received back | 0 |
| Job JI/A84D8D380C2E4C66 issued and received back | 0 |
| Job JI/9BA013098B274F89 issued and received back | 0 |
| Job JI/6EF47E81096C46EB issued and received back | 0 |
| Job JI/37EB47F4FD594DDE issued and received back (scan case) | 0 |
| Job JI/E8157797BD0B47ED issued for the job-slip scan; not received, so 1 cap stays with the karigar | -1 |
| **In stock** | **25** |

32 bought − 6 sold − 1 with the karigar = 25. Fresh-session Sales catalogue: 25. Database by status: {"in_production":1,"in_stock":25,"sold":6}. Cash received: ₹2700. Completed jobs: 6. Result: pass.

## Interrupted submissions

| Action | Failure point | What staff saw | Before retry | After retry | Can staff tell what to do? | Result |
| --- | --- | --- | --- | --- | --- | --- |
| Purchase receipt | Connection dropped before the server received Confirm purchase | “Not recorded.” “Nothing from this attempt was saved and your draft is kept.” | Nothing posted: no purchase, stock, movement or payment (1 request, dropped before the server); draft reopens after refresh | 1 purchase, 3 pieces in stock | Yes: told it was not recorded and to confirm again | pass |
| Purchase receipt | Server committed; reply lost | “Purchase recorded” “Already recorded before the connection dropped.” “Nothing was added twice.” | 1 purchase, 3 pieces already in stock | No retry needed: the app read the saved purchase and opened it; still 1 purchase | Yes: no retry asked for | pass |
| Sale | Connection dropped before the server received Finalize invoice | “Check invoice status” “Do not issue a second invoice.”; after reopening: “A previous operation needs reconciliation.” “Check its result before retrying.” “Check saved result” “Retry same operation”; after [Check saved result]: “Retry uses the same operation ID.” “Check saved result” “Retry same operation”; staff press [Retry same operation] | Draft still active, cap in stock, no invoice, receipt or movement | 1 invoice TF/2627/0000002, ₹450 cash once, cap left stock | Yes: the status check says no completed operation and that retry reuses the same operation | pass |
| Sale | Server committed; reply lost | “Check invoice status” “Do not issue a second invoice.” | Invoice TF/2627/0000003 issued, ₹450 recorded, cap out of stock | Check invoice status shows the same invoice; nothing added | Yes: told to check status first and not issue a second invoice | pass |
| Production receive | Server committed; reply lost | “Local preview JI/6547EF983F4148DC Synthetic Cap Embroiderer ··· Receipt recorded.” | 1 receipt recorded, cap back in stock | No retry needed: the app checked the operation ID by itself. Still 1 receipt | Yes | pass |
| Production receive | Connection dropped before the server saved | “Not saved.” “Nothing from this attempt was recorded.” “Retry identical request to send the same entry again.” “Retry identical request” | 0 receipts, cap still at the karigar | After [Retry identical request]: 1 receipt, same operation ID | Yes | pass |
| Production receive | Page refreshed while saving | “Local preview JI/9BA013098B274F89 Synthetic Cap Embroiderer ··· Original operation confirmed saved.” | 1 receipt recorded | No retry needed: checked on reopen. Still 1 receipt | Yes | pass |

## All cases

| Case | Result | Seconds |
| --- | --- | ---: |
| purchase: double tap Confirm purchase | pass | 3.073 |
| purchase: connection drops before the server commits, then retry | pass | 5.102 |
| purchase: response lost after commit, then retry | pass | 3.254 |
| purchase: refresh after submit, then reopen and confirm again | pass | 3.575 |
| purchase: same draft posted from two tabs at once | pass | 3.077 |
| sale: double tap Finalize invoice | pass | 3.545 |
| sale: connection drops before the server commits, then retry | pass | 11.229 |
| sale: response lost after commit, then check status | pass | 2.848 |
| sale: refresh after submit | pass | 4.737 |
| sale: same sale finalized from two tabs at once | pass | 18.635 |
| sale: one piece sold in two different sales at once | pass | 3.746 |
| sales list: a returned invoice says so | pass | 3.578 |
| production: double tap Record receipt | pass | 3.608 |
| production: response lost after commit | pass | 3.625 |
| production: connection drops before the server saves | pass | 4.902 |
| production: refresh after submit | pass | 6.363 |
| production: second employee records a job already received on another screen | pass | 3.962 |
| production scan: camera blocked, label of a piece back from the karigar opens that exact piece | pass | 4.359 |
| production scan: no camera API, typed job slip opens that job | pass | 4.788 |
| diagnostics: every posting attempt is traceable by operation ID | pass | 4.782 |
| fresh session: stock, payments and jobs match the hand count | pass | 1.292 |
