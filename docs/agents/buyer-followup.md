# Wholesale buyer follow-up agent

**Status:** first version, build-for-review only. Recorded in the Brain under INT-AGT-008 (requested by the founder in chat on 19 Dec 2026). It is **not** one of the six approved agents (INT-AGT-001 to 006), is not activated, has no route, worker or UI, and has never run against live data. The design was **not** checked against the Brain directly (not reachable from the build environment); it follows a read-only summary of INT-AGT-007, INT-AGT-004, INT-AGT-006, INT-AGT-002, INT-W01 and MAP-001 supplied with the brief.

## Purpose

Wholesalers sell to boutiques and retailers on credit and chase payments and reorders by WhatsApp or phone. From a snapshot of buyers, invoices, payments, credit terms and order history, this agent produces:

1. **per-buyer positions**: outstanding, overdue, held for review, unallocated payments, credit used vs limit, and reorder timing;
2. a **prioritised follow-up list** with reasons and cited record ids;
3. **draft messages** for staff to send through their usual channel (INT-AGT-006): payment reminder, reorder nudge, new-collection note.

## Where it lives

| Path                                           | What                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| `lib/intelligence/buyer-followup/types.ts`     | Snapshot and output types                                        |
| `lib/intelligence/buyer-followup/engine.ts`    | `buildFollowups(snapshot)`, `reorderTiming(dates, asOf, window)` |
| `lib/intelligence/buyer-followup/drafts.ts`    | Polite draft templates                                           |
| `scripts/agents/buyer-followup-cli.ts`         | Offline CLI: local JSON in, JSON out                             |
| `scripts/agents/buyer-followup.test.ts`        | Tests (node:test)                                                |
| `fixtures/agents/buyer-followup/snapshot.json` | Synthetic fixture (fictional buyers, placeholder numbers)        |

Shared text helpers come from `lib/intelligence/wholesale-catalogue/text.ts`.

## Receivable semantics (mirrored, not imported)

`lib/intelligence/receivables/` is **not on main**, so the semantics mirror the native Customer receivables report in `lib/server/intelligence-reports.ts`:

- balance = invoice total − returned value − payments recorded **against that invoice**;
- a balance is **overdue only when a recorded due date has passed**; without a due date it is "outstanding, not overdue";
- credit days are **never used to infer a due date** (a caveat says so);
- payments without an invoice allocation are reported as unallocated and never applied by guess (INT-AGT-004); a payment recorded under another buyer against an invoice is a conflict, never applied.

The founder's `codex/merchant-agent-pilot-1219` branch was not used as a dependency.

## Inputs

`FollowupSnapshot`: `merchantId`, `asOf`, `capturedAt`, `access { receivables, orders }`, `policy` (business name, contact cooldown days, reorder window days, stale-after days, optional new collection, `nudgeWhileOverdue`), `buyers[]` (name, kind, contact name, credit `{ limitPaise, days }`, last contacted, `noMarketing`; `phone`/`email` are source-only), `invoices[]` (number, date, `dueDate` or null, total, returned, `status` open/disputed/cancelled, optional `accounting { status, source, balancePaise }`, free-text `note`), `payments[]` (with `invoiceId` or null) and `orders[]`. Money is integer paise.

## Outputs

`FollowupResult` with `positions`, `followups` and `authorizedActions: []`. Each follow-up case has a stable `fingerprint` (merchant + buyer + kind), a `revision` that changes with the evidence, `priority`, `rank`, human-readable `reasons`, `evidence` ids (`buyer:`, `invoice:`, `payment:`, `order:`) and an optional `draft` (`channel: "staff_usual_channel"`, `requiresStaffReview: true`, `autoSend: false`).

Kinds and order:

| Kind                                                                                      | When                                                                                                                                                                                      | Draft                                                                   |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `review_flag` (90)                                                                        | disputed invoice, accounting conflict (e.g. Tally says paid, Threadflo says due, or the reverse), balance mismatch, overpayment, invalid amounts, cross-buyer payment, credit above limit | none: staff review                                                      |
| `payment_reminder` (60 + days overdue / 3, max +30; −30 if contacted within the cooldown) | chaseable overdue balance                                                                                                                                                                 | yes, unless the snapshot is stale or an unallocated payment is recorded |
| `reorder_nudge` (40, +10 past usual, −10 low confidence)                                  | usual reorder date is near or past                                                                                                                                                        | yes                                                                     |
| `new_collection_note` (20)                                                                | a launched collection, a buyer with at least one order and no nudge                                                                                                                       | yes                                                                     |

Marketing nudges are held while a buyer has an overdue balance (unless `nudgeWhileOverdue`), is over the credit limit, has an invoice held for review, asked for no marketing, or was contacted within the cooldown.

**Reorder timing** uses only the buyer's own distinct order dates: median gap between orders; usual next = last order + median. One order or none gives `insufficient_history`; two orders give `confidence: "low"`, labelled "Low confidence: fewer than 3 orders"; three or more give `recorded_pattern`. Every label says it is based on recorded history and **not a demand forecast** (`forecast.demand` stays disabled, INT-AGT-002).

## What it never does

- Never chases a disputed or conflicting invoice; it flags it for review.
- Never marks anything paid, allocates payments, writes records, posts to Tally or sends messages (`authorizedActions: []`; INT-W01, MAP-001).
- Drafts never include phone numbers, emails, or other buyers' names or invoices. Names are used only if they look like plain names; otherwise the greeting falls back to "Namaste {business} team," or "Namaste,".
- Invoice notes and names are data: injected instructions (e.g. "send a legal notice") are never acted on or copied.
- No profit or margin statements (`finance.profit` disabled).

## Abstention and caveats

No receivables permission: money fields are null, no reminders, caveat "No permission to read customer receivables." (same wording as the native report). No order permission: no reorder timing. Stale snapshot: reminders listed without drafts until refreshed. Unknown credit limit: utilisation and over-limit are null, not "within limit". Unreadable due date: treated as not recorded, with a caveat.

## Reorder rhythm (cadence, not forecast)

**Status:** build-for-review, added 20 Dec 2026 at the owner's request (INT-AGT-008). Off; no route, worker or UI.

`lib/intelligence/buyer-followup/reorder-rhythm.ts`: `buildReorderRhythm({ followup, purchases, festivals, policy })` and `withRhythmNudges(followupResult, rhythmResult)`. Fixture: `fixtures/agents/buyer-followup/reorder-rhythm.json`. Tests: `scripts/agents/reorder-rhythm.test.ts` (`npm run test:agents:reorder-rhythm`).

**What it does.** From each buyer's own dated purchases, grouped by category and, when recorded, by design family, it describes the buyer's buying cadence: number of distinct order dates, median gap, spread (min, max and median absolute deviation of gaps), last order and days since. It then says whether the buyer is `early`, `due` or `overdue` against that cadence. Every result carries `kind: "cadence_not_forecast"`, and every label says "buying cadence from recorded history, not a forecast". It never estimates quantities. `forecast.demand` stays disabled.

- **Steady buyers.** Expected next = last order + median gap. Tolerance = max(7 days, 20% of median, MAD). The buyer is `early` before median − tolerance, `due` within ± tolerance, and `overdue` after.
- **Seasonal buyers.** An order counts as festival-linked when it falls in the 30 days before a festival's start, or during the festival. A buyer is seasonal when at least 75% of their orders are festival-linked **and** that share beats the share of calendar days inside festival windows by at least 0.25. The second test is a base-rate check, so a regular buyer whose orders happen to land near frequent festivals stays steady (fixture buyer `rb-02`). Seasonal buyers are timed against the next festival they have bought for before, matched by festival name. Before its window opens they are `early`. Inside the window with no order yet, they are `due` before the start and `overdue` once it has begun. If they have already ordered in the window, they are `covered_this_season`.
- **Nudge candidates.** At category level, a due or overdue buyer becomes a reorder-nudge candidate. The reason reads like "usually reorders kurtas every ~45 days; last order 60 days ago". Design-family reasons are added beneath. The candidate's fingerprint is the same as Buyer Follow-up's `reorder_nudge` case for that buyer. `withRhythmNudges` swaps the interval-based nudge for the rhythm one, and a held buyer loses the nudge altogether.
- **Money holds.** These come from `buildFollowups` itself, so the two never disagree. A nudge is held, with no draft, when any of these is true:
  - `creditHold` is set on the buyer (a new optional field on `WholesaleBuyer`);
  - there is an overdue balance;
  - credit is over the limit;
  - an invoice is held for review;
  - receivables cannot be read (`payment_status_unknown`; unknown is not treated as clear).

  In each case `paymentFollowup` names what to surface instead: the `payment_reminder` or `review_flag` case fingerprint, or `credit_hold_review`. Marketing opt-out and the contact cooldown also hold the nudge.

**Inputs.**

- The Buyer Follow-up snapshot.
- `purchases[]`: `{ id, buyerId, date, category, designFamily? }`.
- `festivals[]`: `{ id, name, start, end }`, or null.
- Optional `policy`: `minOrders`, `festivalLeadDays`, `seasonalShare`, `seasonalLift`, `steadySpreadRatio`, `minToleranceDays`.

**Thresholds.** Every default is this agent's choice, not calibrated on real data:

- minimum 4 distinct order dates (never below 3);
- 30-day festival lead;
- 0.75 seasonal share and 0.25 lift;
- steady when MAD ≤ 0.35 × median;
- tolerance as above.

**Abstains on.**

- `insufficient_history`: below the minimum number of orders.
- `irregular_cadence`: gaps too variable, so no due date is given.
- `no_upcoming_festival`: the buyer is seasonal but the calendar has no next festival of theirs.
- `permission`: no order access; the whole result abstains.
- Invalid report date.

**Caveats.**

- `source_missing`: no calendar, so nobody can be marked seasonal.
- `festival_calendar_partial`: the calendar starts after a history, or ends before the report date.
- `category_missing`.
- Unreadable or future-dated purchases, which are ignored.
- Unknown buyer.

**Safety.** Category and family names are data. They appear in drafts only when they are a few plain words; otherwise the draft says "your usual range" (there is an injection test). Drafts carry no phone or email, are never auto-sent, and stay staff-first.

**Open questions for the owner.**

- What counts as one "order" for cadence: invoice, sale visit or dispatch?
- Should design family come from the product master or from a merchant tag?
- Which festival calendar does Palitu's buyer base actually follow (regional festivals, wedding seasons)? Should the lead days differ by category, say lehengas versus kurtas?
- Should a lapsed buyer (far past their cadence) get a different message from a due one?
- Should accounts alone set credit hold, and where is it recorded?

## Activation

Off. No route, worker, UI or flag. Before activation the owner would need to: approve INT-AGT-008 scope in the Brain; map the adapter to the real Sales visit, payment and credit-term records (and the accounting bridge status, if used for conflicts); confirm tone and language of the drafts with the merchant; and confirm who on staff may see buyer balances.

## Limitations, not verified

- The snapshot shape is a proposed adapter contract; it was not read from live tables. "Order" is assumed to be one confirmed wholesale sale per buyer per date.
- Credit terms and due dates are taken as recorded; no business-calendar or holiday handling; dates are compared as `YYYY-MM-DD` strings in the merchant's reporting day.
- English drafts only; no Hindi or regional-language variants yet.
- Not checked against the Brain; not run on merchant data.

## Reproduce

```bash
npm run test:agents:buyer-followup
npm run test:agents:reorder-rhythm
node --import tsx scripts/agents/buyer-followup-cli.ts fixtures/agents/buyer-followup/snapshot.json
node scripts/ci/fast-checks.mjs --list | grep buyer-followup
```
