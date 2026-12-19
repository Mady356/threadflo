# Interruption run ffda1eef

## Hand count

| Step | Cap stock change |
| --- | ---: |
| Purchase INT-DBL-2b9a50 | +4 |
| Purchase INT-PRE-811200 (pre-commit drop, retried) | +3 |
| Purchase INT-LOST-f157be (reply lost, found automatically) | +3 |
| Purchase INT-RELOAD-d892b7 | +2 |
| Purchase INT-TABS-c6fd88 | +5 |
| Stock purchase for Sales and Production | +15 |
| Sale TF/2627/0000031 | -1 |
| Sale TF/2627/0000032 | -1 |
| Sale TF/2627/0000033 | -1 |
| Sale TF/2627/0000034 | -1 |
| Sale TF/2627/0000035 | -1 |
| Sale of one cap raced in two sales (one confirmed) | -1 |
| Sale TF/2627/0000037 then returned to stock | 0 |
| Job JI/057D76FA27CB4E7A issued and received back | 0 |
| Job JI/2C8B54E0A7874E31 issued and received back | 0 |
| Job JI/DD34761E620140EE issued and received back | 0 |
| Job JI/76DCC93AF8604615 issued and received back | 0 |
| Job JI/8027E84AD5EA4F1B issued and received back | 0 |
| Purchase 3 for simultaneous two-screen receipts | +3 |
| Job JI/0AE60DC08B354365 issued and received back | 0 |
| Job JI/54419320E9CA488A issued and received back | 0 |
| Job JI/E1A5004D6D6F4BB9 issued and received back | 0 |
| Job JI/6CD20497AC6A43CC issued and received back (scan case) | 0 |
| Job JI/CC1903AA7E7E4FB3 issued for the job-slip scan; not received, so 1 cap stays with the karigar | -1 |
| **In stock** | **28** |

35 bought − 6 sold − 1 with the karigar = 28. Fresh-session Sales catalogue: 28. Database by status: {"in_production":1,"in_stock":28,"sold":6}. Cash received: ₹2700. Completed jobs: 9. Result: pass.

## Interrupted submissions

| Action | Failure point | What staff saw | Before retry | After retry | Can staff tell what to do? | Result |
| --- | --- | --- | --- | --- | --- | --- |
| Purchase receipt | Connection dropped before the server received Confirm purchase | “Not recorded.” “Nothing from this attempt was saved and your draft is kept.” | Nothing posted: no purchase, stock, movement or payment (1 request, dropped before the server); draft reopens after refresh | 1 purchase, 3 pieces in stock | Yes: told it was not recorded and to confirm again | pass |
| Purchase receipt | Server committed; reply lost | “Purchase recorded” “Already recorded before the connection dropped.” “Nothing was added twice.” | 1 purchase, 3 pieces already in stock | No retry needed: the app read the saved purchase and opened it; still 1 purchase | Yes: no retry asked for | pass |
| Sale | Connection dropped before the server received Finalize invoice | “Check invoice status” “Do not issue a second invoice.”; after reopening: “A previous operation needs reconciliation.” “Check its result before retrying.” “Check saved result” “Retry same operation”; after [Check saved result]: “Retry uses the same operation ID.” “Check saved result” “Retry same operation”; staff press [Retry same operation] | Draft still active, cap in stock, no invoice, receipt or movement | 1 invoice TF/2627/0000032, ₹450 cash once, cap left stock | Yes: the status check says no completed operation and that retry reuses the same operation | pass |
| Sale | Server committed; reply lost | “Check invoice status” “Do not issue a second invoice.” | Invoice TF/2627/0000033 issued, ₹450 recorded, cap out of stock | Check invoice status shows the same invoice; nothing added | Yes: told to check status first and not issue a second invoice | pass |
| Production receive | Server committed; reply lost | “Local preview JI/2C8B54E0A7874E31 Synthetic Cap Embroiderer ··· Receipt recorded.” | 1 receipt recorded, cap back in stock | No retry needed: the app checked the operation ID by itself. Still 1 receipt | Yes | pass |
| Production receive | Connection dropped before the server saved | “Not saved.” “Nothing from this attempt was recorded.” “Retry identical request to send the same entry again.” “Retry identical request” | 0 receipts, cap still at the karigar | After [Retry identical request]: 1 receipt, same operation ID | Yes | pass |
| Production receive | Page refreshed while saving | “Local preview JI/76DCC93AF8604615 Synthetic Cap Embroiderer ··· Original operation confirmed saved.” | 1 receipt recorded | No retry needed: checked on reopen. Still 1 receipt | Yes | pass |

## All cases

| Case | Result | Seconds |
| --- | --- | ---: |
| purchase: double tap Confirm purchase | pass | 3.133 |
| purchase: connection drops before the server commits, then retry | pass | 5.464 |
| purchase: response lost after commit, then retry | pass | 3.524 |
| purchase: refresh after submit, then reopen and confirm again | pass | 4.168 |
| purchase: same draft posted from two tabs at once | pass | 3.549 |
| sale: double tap Finalize invoice | pass | 3.89 |
| sale: connection drops before the server commits, then retry | pass | 11.489 |
| sale: response lost after commit, then check status | pass | 3.47 |
| sale: refresh after submit | pass | 5.178 |
| sale: same sale finalized from two tabs at once | pass | 19.313 |
| sale: one piece sold in two different sales at once | pass | 4.714 |
| sales list: a returned invoice says so | pass | 4.484 |
| production: double tap Record receipt | pass | 3.72 |
| production: response lost after commit | pass | 3.735 |
| production: connection drops before the server saves | pass | 5.332 |
| production: refresh after submit | pass | 6.455 |
| production: second employee records a job already received on another screen | pass | 4.101 |
| production: same job received from two screens at the same moment | pass | 13.805 |
| production scan: camera blocked, label of a piece back from the karigar opens that exact piece | pass | 5.591 |
| production scan: no camera API, typed job slip opens that job | pass | 5.077 |
| reliability: two purchase receipts for the same cap posted at the same moment | pass | 0.178 |
| reliability: the same purchase sent twice (duplicate submission) is recorded once | pass | 0.353 |
| reliability: two employees sell the last piece at the same moment | pass | 1.676 |
| reliability: a stale draft reopened after its piece was sold elsewhere | pass | 6.308 |
| reliability: failed or invalid payment records nothing | pass | 0.943 |
| reliability: price changed by the owner while a sale was open | pass | 0.714 |
| reliability: partial return of a two-piece sale, one piece damaged | pass | 0.855 |
| reliability: issuing the same piece to two karigar jobs at once | pass | 0.104,0.105 |
| reliability: sign-in expired just before Finalize invoice | pass | 5.122 |
| reliability: browser closed while Finalize invoice was in flight | pass | 11.259 |
| reliability: CAP-02 stock, cash and accounting reconcile | pass | 0.674 |
| diagnostics: every posting attempt is traceable by operation ID | pass | 4.868 |
| fresh session: stock, payments and jobs match the hand count | pass | 1.349 |
