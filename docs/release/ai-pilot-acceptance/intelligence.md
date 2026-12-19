# Intelligence question and answer verification

Sixteen checks passed through the real `/api/intelligence/workspace` route on a fictional PostgreSQL business, with the isolated deterministic planner interpreting questions. The separate 34/34 planner test verifies intent and structured parameters only. Actual HTTP answers, sources and report results are preserved in the [question ledger](intelligence-http.json). No live model was called.

| Question or route | Expected from the fixture | Observed |
|---|---|---|
| Sales by day, 2–8 October | 4,000 + 700 + 3,000 = INR 7,700 across both date boundaries | 7,700 from INV-311, INV-315 and INV-312. The returned bill retained its issued gross value. The metric states that returns are not deducted. |
| Contributing bills | Three source records with the same amounts and transaction links | All three available from the saved snapshot. Category breakdown had four source allocations across those three bills. |
| Sales by category | Lehengas 7,000, Suit 300, Suits 400 | All three groups matched. |
| Sales by product through Reports | Line 108 at 7,000, Line 109 at 300, Line 110 at 400 | All three groups matched. |
| Branch scope | Zero records in the authorized second branch and refusal for a foreign branch | Zero with zero sources. Foreign branch returned 403. |
| Purchase register | INR 2,400 from received PE/V4/1 | One matching contributing purchase. |
| Stock | In-stock figures of 36 pcs and 15 metres; reserved four pcs separate; no mixed-unit total | Quantities and custody matched. A request for “available stock” returned the **on-hand** report with its custody breakdown, not a single available-to-sell number. |
| Customer balance and payment effect | 2,000 less 500 paid plus open 10,000 = 11,500. Only 1,500 is overdue. | 11,500 outstanding, 1,500 overdue. The missing due date was disclosed. |
| Supplier balances | No supported payable total | No amount or sources and explicit limitation. |
| Production | One overdue active job with six pcs pending | JI/V4-401, six pcs pending. |
| Invoice document | Extracted INR 450 freight from page 2, pending review | Amount, page, retained extraction and protected source link were present. This is stored extraction metadata from a fixture. |
| Unsupported questions | Profit, forecast, generic stock change and sending messages abstain | All four said they were unavailable and offered no proposal or report. |

Existing connected and v4 database suites independently exercised 412-invoice aggregation, 128-invoice breakdowns, cancellation, incomplete data, paginated contributing records, stable exports, ungrounded answers, permission revocation and tenant isolation. They verified a prepared change has no effect until approved through the existing control, repeated approval applies once, and an unsupported or unauthorized request has no stock or financial effect. Provider absence left structured reports available and attached-record summaries explicitly identified without a model interpretation. [V4 suite](intelligence-v4.log) · [Connected suite](intelligence-connected.log)

## Coverage limits

- Existing sales reports use recorded invoice totals including discounts, with returned invoices kept at the issued gross value. A separate return ledger, discount-only measure, net sales or cash collections total was not evaluated as a supported report. A payment reduces a supported customer receivable. That result is not a receipts statement.
- The fixture planner cannot establish actual live prompt interpretation. No approval to extend unsupported supplier balances, profit, margin, forecasts or generic writes is implied. Receipt and report assertions also do not establish authorization through hosted JWT and Supabase RLS.
- The local Chromium V4 journey passed at 360, 390 and 1,440 px. It exercised Ask answers, follow-ups, category clarification, attached invoice comparison, source evidence, CSV export and explicit due-date approval with a simulated dropped response. [Focused browser run](browser-intelligence.log)
- The broad legacy suite exposed Purchase/Masters fixture/selector mismatches and an Explore test expecting a primary Intelligence tab although the baseline places Intelligence under More. Those assertions do not establish browser readiness. The core HTTP ledger, with the exact same business fixtures, establishes the numerical results listed above.

## Reproduce the source-backed ledger

Use a new loopback database named `threadflo_intelligence_20261001`, initialized using `scripts/production-canonical-schema-fixture.ts` in a disposable fixture before renaming it to the guarded database name. Run the existing connected and v4 database suites, then `scripts/intelligence-v4-browser-seed.ts` against that database. Start a loopback-only development app with the fixture adapters and deterministic planner, all provider keys empty, and call the ledger runner.

```sh
node --import tsx scripts/ai-pilot-acceptance/intelligence.ts http://127.0.0.1:31389
```

The runner requires the same locally generated `THREADFLO_INTELLIGENCE_TEST_TOKEN` as the development server. Use that value only for this fixture.
