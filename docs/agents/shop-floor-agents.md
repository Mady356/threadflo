# Shop-floor agents (build for review)

Status: **design, implementation and synthetic test evidence only.** These three capabilities were asked for by the owner on 24 Dec 2026 and are recorded under INT-AGT-008 as build-for-review. They are not part of the six approved agents and are not accepted scope. Nothing is scheduled, deployed, wired into a screen or switched on.

All three are pure TypeScript engines. Each reads one snapshot and returns a proposal. None of them writes a record, sends a message, posts an entry or calls the network, and every result carries `authorizedActions: []`.

Each one is complete on its own: it works from a list a shop already has (an approval register, a bill book and a cash count, a shelf list or a count sheet). Other Threadflo data can improve an answer but is never needed.

## Where it lives

| Part                             | Path                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| Approval and consignment tracker | `lib/intelligence/shop-floor/approval-tracker.ts`                                  |
| Day-close check                  | `lib/intelligence/shop-floor/day-close.ts`                                         |
| Stock-count planner              | `lib/intelligence/shop-floor/stock-count.ts`                                       |
| Shared helpers                   | `lib/intelligence/shop-floor/shared.ts`                                            |
| Fixtures (synthetic, fictional)  | `fixtures/agents/shop-floor/*.json`                                                |
| Tests                            | `scripts/shop-floor-*.test.ts`                                                     |
| npm scripts                      | `test:agents:approval-tracker`, `test:agents:day-close`, `test:agents:stock-count` |

Common rules:

- Money is integer paise. Dates are ISO strings. An instant is placed on the business calendar with `lib/threadflo/business-calendar.ts` (Asia/Kolkata unless the snapshot names a timezone).
- Unknown is never zero. A missing value, quantity, count or date makes the figure that depends on it `null`, with a caveat.
- Caveat codes used: `source_missing`, `source_conflict`, `source_stale`, `unverified`, `insufficient_history`, plus `outside_business_day`, `exceeds_budget` and `rotation_not_feasible`.
- Free text (notes, party names, shelf labels) is untrusted data. Notes are never read. Codes and ids are reduced to letters, digits and `-_./#` before they are echoed, so a "code" cannot carry a sentence. Display labels are echoed only with control characters removed and cut to 60 characters. Each capability has an injection test.
- Every line, follow-up, exception and plan entry has a `fingerprint` that stays the same for the same subject, and a `revision` that changes only when its figures change.

## 7. Approval and consignment tracker

`trackApprovals(snapshot)`.

### What it does

Shops send pieces out "on approval" to a customer for a few days, and on sale-or-return (consignment) to boutiques. From the outward entries and the inward entries it reports:

- what is out, with whom, for how many days, and its value;
- what is overdue, against the agreed return-by date or, when none was agreed, a default per kind;
- partial returns, and pieces neither returned nor billed;
- one follow-up entry per party, most overdue first, with a draft for staff;
- pieces out that a waiting order also wants, when waiting orders are supplied;
- per item, how many pieces are out. `outCountedAsSold` and `outCountedAsAvailable` are always `0`: a piece that is out is never sold and never available. `soldPieces` counts billed pieces only.

### Inputs

| Input                        | Fields                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `outward[]`                  | `id`, `itemCode`, optional `pieceCode`, `quantity`, `partyId`, optional `partyLabel`, `kind` (`approval` or `consignment`), `sentOn`, optional `returnBy`, optional `unitValuePaise` |
| `settlements[]`              | `id`, `kind` (`returned`, `sold`, `lost_damaged`), `quantity`, `on`, and either `outwardId` or `partyId` + `itemCode`                                                                |
| `waitingOrders[]` (optional) | `orderId`, `itemCode`, optional `pieceCode`, `quantity`, optional `neededBy`                                                                                                         |
| `policy.defaultReturnDays`   | `{ approval, consignment }` in days. Required; there is no built-in default.                                                                                                         |

An inward entry with no `outwardId` is matched oldest-first to outward entries for the same party and item.

### Thresholds

`defaultReturnDays` comes from the snapshot. The fixture uses 3 days for approval and 30 for consignment. Those are this agent's choice for the fixture, not calibrated on real data.

### The draft

The draft is built from item or piece codes, quantities and dates only. It never contains the party's name or any note text. It carries `[Staff to confirm: name]`, `[Staff to confirm: pickup or drop arrangement]` and `[Staff to confirm: check the register and the pieces before sending]`. Staff check it and send it themselves. Nothing is sent by the agent, and no customer message is read (INT-RESEARCH-07, INT-AGT-006).

### What it abstains on

- More settled than sent on a line, or more settled than was sent to that party for that item: `source_conflict`. The line's `outstanding`, `returned`, `sold` and value are `null`, it is left out of every total, and the party gets no draft for it.
- An inward entry dated before the pieces went out: `source_conflict`, the line abstains.
- An inward entry that names a line but cannot be read: the line abstains (`source_missing`).
- Outward or inward entries with no id, a repeated id, no whole quantity, no readable date, or a date after the report date are left out with a caveat.
- An inward entry that matches no outward entry is not applied (`source_conflict`).
- No unit value: the pieces are counted, the value is `null`, and `piecesWithUnknownValue` says how many.

### Open questions for the owner

1. Is the default return period per kind right, and should it differ per party (a regular boutique against a walk-in customer)?
2. Should value be the selling price, or the cost? The engine takes whatever `unitValuePaise` it is given and does not compute margin.
3. On consignment, are sold pieces billed when the boutique reports them or when it pays? Today "sold" means "billed".
4. `partyLabel` is shown in the follow-up list (cut to 60 characters) so staff know who it is. Should even that be left out?
5. Threadflo's Sales custody and handover records could feed this. No adapter is written; the mapping needs deciding.

## 9. Day-close check

`checkDayClose(snapshot)`.

### What it does

For one business day it sets out:

- **Cash:** opening float + cash payments − cash refunds + cash paid in − cash paid out − cash banked = expected. Against counted cash, with the difference (counted − expected).
- **UPI and card:** recorded (payments − refunds in that mode) against the settled total from the bank or terminal.
- **Credit (udhaar):** the recorded total, so the day adds up.
- **Refunds and exchanges that changed cash.**
- **Discounts and price overrides above the limit**, grouped by staff member id.
- **Voided bills**, and any payment recorded against a voided bill.
- **Bills with no payment recorded**, and part-paid bills.

### Inputs

| Input                        | Fields                                                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `businessDate`               | The day being closed, `YYYY-MM-DD`.                                                                                                                                                                 |
| `bills[]`                    | `id`, optional `billNo`, `at`, optional `staffId`, `grossPaise`, `discountPaise`, `totalPaise`, `status` (`final` or `void`), optional `priceOverrides[]` (`itemCode`, `listPaise`, `chargedPaise`) |
| `payments[]`                 | `id`, optional `billId`, `mode` (`cash`, `upi`, `card`, `credit`), `amountPaise`, `at`                                                                                                              |
| `refunds[]`                  | `id`, optional `billId`, `kind` (`refund` or `exchange`), `mode`, `amountPaise`, `at`, optional `staffId`                                                                                           |
| `cashMovements[]` (optional) | `id`, `kind` (`paid_out`, `paid_in`, `bank_deposit`), `amountPaise`, `at`                                                                                                                           |
| `openingFloatPaise`          | `null` when not known.                                                                                                                                                                              |
| `countedCash`                | `totalPaise`, or `denominations[]` (`valuePaise`, `count`), or both.                                                                                                                                |
| `settlements` (optional)     | `upiPaise`, `cardPaise`.                                                                                                                                                                            |

A record belongs to the day when its `at`, placed on the business calendar, equals `businessDate`. Records of other days are left out and listed in `outsideDay`.

### Thresholds

All from `policy`; none is built in except the list of notes and coins.

| Setting                 | Fixture value   | Note                                                                  |
| ----------------------- | --------------- | --------------------------------------------------------------------- |
| `discountLimitBps`      | 1500 (15%)      | This agent's choice for the fixture, not calibrated on real data.     |
| `priceOverrideLimitBps` | 2000 (20%)      | Same.                                                                 |
| `cashTolerancePaise`    | 1000 (Rs 10)    | Same. A difference within it is shown as `within_tolerance`.          |
| `denominationsPaise`    | Re 1 to Rs 2000 | Default list in `DEFAULT_DENOMINATIONS_PAISE`; a shop can replace it. |

UPI and card are compared exactly, with no tolerance. When they differ, the result adds an `unverified` caveat: banks and terminals can settle on the next working day and may deduct charges.

### Wording

The result is a list of what the records show. It gives no cause and describes no person. Lists by staff member are in id order, not ranked by amount. A bill with no staff id is grouped under `not-recorded`. A test checks that the output contains none of a list of accusing or judging words (for example "theft", "fraud", "suspicious", "blame", "careless", "shortage").

### What it abstains on

- Counted cash not supplied, or not whole paise: `source_missing`. The difference is `null`. It is never taken as zero. (A counted total of `0` that staff entered is a real figure.)
- A counted total and a note-by-note count that disagree, or a note or coin value that is not in the list: `source_conflict`; the counted side is not used.
- No opening float: expected cash is `null`.
- Any payment or refund in a mode with no whole amount: that mode's total is `null`. Other modes are not affected.
- A payment or refund with no recognised mode, no id, a repeated id or no readable date: every mode total abstains, because it could belong to any of them.
- No settlement total: the UPI or card comparison abstains.
- A bill with no whole list price, discount or total is not checked, with a caveat. More paid than the bill total is `source_conflict`.
- A payment that names no bill is counted in its mode total, listed in `unlinkedPaymentIds`, and makes "no payment recorded" statements say that such a payment may belong to the bill.

### Open questions for the owner

1. What are the real limits for discount and price override, and are they per staff role?
2. Should card settlement be compared net of the terminal's charges? The engine has no charge rate and does not guess one.
3. Does a payment against a voided bill stay in the till total (as now), or should it be shown apart?
4. Advance payments and payments against earlier bills are counted in the mode totals and flagged as naming a bill that is not among the day's bills. Is that the right treatment?
5. Staff see only ids here. Who may see this list: the owner only?
6. Threadflo's Sales, payments and refunds records could feed this. No adapter is written.

## 10. Stock-count planner

Two functions, each usable alone.

### 10a. `planStockCount(snapshot)`: what to count today

Capacity is `piecesPerHour × minutesAvailable ÷ 60` pieces. Groups (bins, shelves or item groups) are ordered in three tiers:

- **Tier 0:** negative or conflicting stock. The books are known to be wrong there.
- **Tier 1:** needed now to keep the rotation. A group with no count on record is due today. Otherwise it is due `horizonDays` after its last count. Walking groups in due-date order, when the pieces due by a date are more than the budget can cover in the days after today, those groups are needed now. Within the tier, the earliest due date comes first.
- **Tier 2:** by score.

The score is a weighted average of four parts, each from 0 to 1, using only the parts that are known:

| Part       | Meaning                                                     | Default weight |
| ---------- | ----------------------------------------------------------- | -------------- |
| `value`    | the group's stock value ÷ the largest group value           | 0.35           |
| `age`      | days since the last count ÷ horizon, at most 1              | 0.25           |
| `movement` | pieces moved since the last count ÷ the largest such figure | 0.20           |
| `variance` | variance at the last count ÷ pieces counted then, at most 1 | 0.20           |

The weights are this agent's choice, not calibrated on real data, and can be replaced in `policy.weights`.

The plan then fills the budget in rank order. Each group not chosen says why: `later`, `does_not_fit_today`, `counted_recently`, `exceeds_budget` (larger than a whole day's budget: split it or plan a longer session) or `cannot_size`. A group counted fewer than `minDaysBetweenCounts` days ago (default: a quarter of the horizon, at least 1; this agent's choice) is not proposed again unless it is in tier 0.

`rotation` says how many days counting everything once would take at this budget, and whether that is within the horizon. It is arithmetic on the budget, not a forecast. A test runs the planner for 45 days in a row and checks that no group goes longer than the horizon without a count when the budget allows it.

**Inputs:** `groups[]` with `id`, optional `label`, `kind`, `bookPieces`, optional `estimatedPieces`, `valuePaise`, `lastCountedOn`, `movedSinceLastCount`, optional `lastVariancePieces` and `lastCountedPieces`, optional `negativeStock` and `conflictingStock`. `policy`: `piecesPerHour`, `minutesAvailable`, `horizonDays`, optional `minDaysBetweenCounts` and `weights`.

**Abstains on:** a group with no known size (or a negative book figure and no estimate) is `cannot_size` and is not planned. Unknown value, movement or past variance is left out of the score with `insufficient_history`; it is not scored as zero. If any group has no size or is larger than a day's budget, `rotation.withinHorizon` is `null`.

### 10b. `explainStockCount(snapshot)`: what could account for a variance

For each count line, variance = counted − book. It lists pending movements for the item, dated on or before the count, that point the same way:

| Movement                     | Shelf against books |
| ---------------------------- | ------------------- |
| `unposted_return`            | more                |
| `open_transfer_in`           | more                |
| `pending_production_receipt` | more                |
| `out_on_approval`            | fewer               |
| `open_transfer_out`          | fewer               |
| `unposted_sale`              | fewer               |

Pieces out on approval can be given by hand or taken from the approval tracker's result (`approvals`). If the books already took those pieces out of stock, they do not account for the variance. The engine cannot know that, so the status says "could be accounted for", never "is".

Statuses: `no_variance`, `could_be_accounted_for`, `partly_accounted_for`, `nothing_found`, `abstained`. When a set of movements adds up exactly to the variance, `exactMatchIds` names it.

**Proposed adjustment.** Only for the pieces no movement could account for. It always carries `status: "for_review"` and `posted: false`. When the listed movements cover the whole variance, no adjustment is proposed: posting them and adjusting as well would count them twice. `totals.postedAdjustments` is always `0`. The engine never posts an adjustment.

**Threshold:** `policy.recountAtPieces`. A variance of that many pieces or more gets "recount first". The fixture uses 5; this agent's choice, not calibrated on real data.

**Abstains on:** unknown counted or book quantity (never taken as zero), no item, no readable count date, or the same item counted twice in the same place (`source_conflict`; the counts are not combined). If the approval register does not reconcile for the item, the line says pieces out on approval may be missing (`source_conflict`). If the register is from before the count date the line is marked `source_stale`; if it is from after, its pieces are not offered.

### Open questions for the owner

1. What are realistic pieces per hour for sarees, lehengas and small items? One rate for everything is too simple.
2. What should the horizon be, and should high-value bins have a shorter one?
3. Do the books take pieces out of stock when they go on approval? That decides whether `out_on_approval` can ever explain a variance in your shop.
4. Value at risk uses the value given per group. Selling price or cost?
5. Who reviews a proposed adjustment, and where would an approved one be posted? Nothing here posts.
6. Threadflo's inventory units, transfers, production receipts and returns could feed `groups` and `pendingMovements`. No adapter is written.

## Limits of this build

- No adapters from Threadflo tables, no screens, no routes, no scheduled runs.
- No real data was used. All fixtures are invented (`biz-synthetic-shop`, `CUST-A`, `BTQ-C`, `ST-01`).
- The design was not checked against the Brain beyond the limits given in the build brief.
- Nothing here forecasts demand or computes profit or margin.
