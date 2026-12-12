# Interruption run 13c00f6a

## Hand count

| Step | Cap stock change |
| --- | ---: |
| Purchase INT-DBL-3a52fe | +4 |
| Purchase INT-PRE-0902e3 (pre-commit drop, retried) | +3 |
| Purchase INT-LOST-b1779f (reply lost, found automatically) | +3 |
| Purchase INT-RELOAD-6f9f5c | +2 |
| Purchase INT-TABS-69a461 | +5 |
| Stock purchase for Sales and Production | +15 |
| Sale TF/2627/0000001 | -1 |
| Sale TF/2627/0000002 | -1 |
| Sale TF/2627/0000003 | -1 |
| Sale TF/2627/0000004 | -1 |
| Sale TF/2627/0000005 | -1 |
| Sale of one cap raced in two sales (one confirmed) | -1 |
| Sale TF/2627/0000007 then returned to stock | 0 |
| Job JI/E1115383E0974CC5 issued and received back | 0 |
| Job JI/575D30A992FC41CF issued and received back | 0 |
| Job JI/396D65F6D4004933 issued and received back | 0 |
| Job JI/E2C1A2EF31AA4FB5 issued and received back | 0 |
| Job JI/33848485136C45D6 issued and received back | 0 |
| Job JI/6C2C19DBD91E4211 issued and received back (scan case) | 0 |
| Job JI/3BC215338F0C453D issued for the job-slip scan; not received, so 1 cap stays with the karigar | -1 |
| **In stock** | **25** |

32 bought − 6 sold − 1 with the karigar = 25. Fresh-session Sales catalogue: 25. Database by status: {"in_production":1,"in_stock":25,"sold":6}. Cash received: ₹2700. Completed jobs: 6. Result: pass.

## Interrupted submissions

| Action | Failure point | What staff saw | Before retry | After retry | Can staff tell what to do? | Result |
| --- | --- | --- | --- | --- | --- | --- |
| Purchase receipt | Connection dropped before the server received Confirm purchase | “Not recorded.” “Nothing from this attempt was saved and your draft is kept.” | Nothing posted: no purchase, stock, movement or payment (1 request, dropped before the server); draft reopens after refresh | 1 purchase, 3 pieces in stock | Yes: told it was not recorded and to confirm again | pass |
| Purchase receipt | Server committed; reply lost | “Purchase recorded” “Already recorded before the connection dropped.” “Nothing was added twice.” | 1 purchase, 3 pieces already in stock | No retry needed: the app read the saved purchase and opened it; still 1 purchase | Yes: no retry asked for | pass |
| Sale | Connection dropped before the server received Finalize invoice | “Check invoice status” “Do not issue a second invoice.”; after reopening: “A previous operation needs reconciliation.” “Check its result before retrying.” “Check saved result” “Retry same operation”; after [Check saved result]: “Retry uses the same operation ID.” “Check saved result” “Retry same operation”; staff press [Retry same operation] | Draft still active, cap in stock, no invoice, receipt or movement | 1 invoice TF/2627/0000002, ₹450 cash once, cap left stock | Yes: the status check says no completed operation and that retry reuses the same operation | pass |
| Sale | Server committed; reply lost | “Check invoice status” “Do not issue a second invoice.” | Invoice TF/2627/0000003 issued, ₹450 recorded, cap out of stock | Check invoice status shows the same invoice; nothing added | Yes: told to check status first and not issue a second invoice | pass |
| Production receive | Server committed; reply lost | “Local preview JI/575D30A992FC41CF Synthetic Cap Embroiderer ··· Receipt recorded.” | 1 receipt recorded, cap back in stock | No retry needed: the app checked the operation ID by itself. Still 1 receipt | Yes | pass |
| Production receive | Connection dropped before the server saved | “Not saved.” “Nothing from this attempt was recorded.” “Retry identical request to send the same entry again.” “Retry identical request” | 0 receipts, cap still at the karigar | After [Retry identical request]: 1 receipt, same operation ID | Yes | pass |
| Production receive | Page refreshed while saving | “Local preview JI/E2C1A2EF31AA4FB5 Synthetic Cap Embroiderer ··· Original operation confirmed saved.” | 1 receipt recorded | No retry needed: checked on reopen. Still 1 receipt | Yes | pass |

## All cases

| Case | Result | Seconds |
| --- | --- | ---: |
| purchase: double tap Confirm purchase | pass | 3.2 |
| purchase: connection drops before the server commits, then retry | pass | 5.313 |
| purchase: response lost after commit, then retry | pass | 3.461 |
| purchase: refresh after submit, then reopen and confirm again | pass | 4.234 |
| purchase: same draft posted from two tabs at once | pass | 3.557 |
| sale: double tap Finalize invoice | pass | 3.815 |
| sale: connection drops before the server commits, then retry | pass | 12.212 |
| sale: response lost after commit, then check status | pass | 3.138 |
| sale: refresh after submit | pass | 5.422 |
| sale: same sale finalized from two tabs at once | pass | 19.434 |
| sale: one piece sold in two different sales at once | pass | 4.599 |
| sales list: a returned invoice says so | pass | 4.462 |
| production: double tap Record receipt | pass | 3.791 |
| production: response lost after commit | pass | 3.764 |
| production: connection drops before the server saves | pass | 5.363 |
| production: refresh after submit | pass | 6.576 |
| production: second employee records a job already received on another screen | pass | 4.476 |
| production scan: camera blocked, label of a piece back from the karigar opens that exact piece | pass | 4.793 |
| production scan: no camera API, typed job slip opens that job | pass | 5.169 |
| diagnostics: every posting attempt is traceable by operation ID | pass | 4.871 |
| fresh session: stock, payments and jobs match the hand count | pass | 1.434 |
