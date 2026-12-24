# Owner-view capabilities: "Where is my money?" and the occasion list

Status: **build-for-review.** Recorded in the Brain under INT-AGT-008. These are not part of the six approved agents and are not accepted scope. This is engine code and synthetic test evidence only: nothing is scheduled, deployed, wired into Ask or HQ, or registered in `lib/intelligence/capabilities.ts`. Both are off by default because nothing calls them.

Both engines are pure, deterministic TypeScript. They read a snapshot the caller passes in and return a result. They never write, send, publish, read the clock or call the network, and every result carries `authorizedActions: []`.

Each is complete on its own. Neither reads a Threadflo table. A shop can get an answer from one list it already has (an export, a typed register, rows read off a photo by staff). Other Threadflo data could fill the same inputs later, and is never required.

## Where it lives

| Part                     | Path                                                                                          |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| Money position engine    | `lib/intelligence/owner-view/money-position.ts`                                               |
| Occasion list engine     | `lib/intelligence/owner-view/occasion-list.ts`                                                |
| Shared helpers           | `lib/intelligence/owner-view/shared.ts` (dates, paise, text cleaning, hashing)                |
| Tests                    | `scripts/owner-view/money-position.test.ts`, `scripts/owner-view/occasion-list.test.ts`       |
| Fixtures (all invented)  | `fixtures/agents/money-position/snapshot.json`, `fixtures/agents/occasion-list/snapshot.json` |
| npm scripts              | `test:agents:money-position`, `test:agents:occasion-list`                                     |
| Fast-check suite entries | `agents-money-position`, `agents-occasion-list` in `scripts/ci/fast-checks.mjs`               |

There is no parser in this build. The caller turns a file or photo into rows. Reading the file is a separate step with its own review.

## 1. "Where is my money?" (`moneyPosition`)

### What it does

It produces a **position statement**: where money is tied up or owed to the shop on one day, and what stands against it. It is not an earnings figure. `finance.profit` is disabled in the capability registry because cost allocation and returns treatment are not established, and `supplier.balances` is disabled because there is no supplier-payment allocation ledger. So this engine allocates no cost, derives no balance and subtracts nothing. It adds up amounts the caller recorded, bucket by bucket. The words profit, margin and net worth do not appear in any text or field name, and a test checks that.

### Inputs

`asOf` (statement date) and `scope` (an opaque shop or branch id; only its hash is kept) are required. Every bucket is optional. Each bucket is `{ asOf, source: { kind, label? }, rows }`, where `kind` is one of `file`, `photo`, `typed`, `export`, `threadflo`.

| Bucket (input field)                     | Side    | Row fields                                                                                                    | Amount                                      | Bands              |
| ---------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------ |
| `stock` → `stock_on_hand`                | held    | `id`, `quantity`, `unitCostPaise` (or null), `receivedOn`                                                     | quantity × recorded unit cost               | age since received |
| `withKarigars` → `with_karigars`         | held    | `id`, `karigarId`, `givenQuantity`, `returnedQuantity` (or null), `unitCostPaise`, `givenOn`                  | (given − came back) × recorded unit cost    | age since given    |
| `outOnApproval` → `out_on_approval`      | held    | `id`, `partyId`, `kind` (`approval` or `consignment`), `quantity`, `unitCostPaise`, `tagPricePaise`, `sentOn` | at recorded cost; tag price shown beside it | age since sent     |
| `receivables`                            | held    | `id`, `buyerId`, `amountPaise`, `invoicedOn`                                                                  | amount due                                  | age since invoice  |
| `codNotRemitted` → `cod_not_remitted`    | held    | `id`, `courierId`, `amountPaise` **or** `lowPaise` + `highPaise`, `deliveredOn`                               | amount, or a low–high range                 | age since delivery |
| `advancesPaid` → `advances_paid`         | held    | `id`, `partyId`, `partyKind` (`supplier` or `karigar`), `amountPaise`, `paidOn`                               | amount paid                                 | age since paid     |
| `payables`                               | against | `id`, `supplierId`, `amountPaise`, `dueOn`                                                                    | amount due                                  | overdue / due in   |
| `customerAdvances` → `customer_advances` | against | `id`, `customerId`, `amountPaise`, `receivedOn`                                                               | amount received                             | age since received |

Optional: `previous` (an earlier statement from this engine), `stockExcludesPiecesOutside`, `hindiHeadings`, `config`.

Money is integer paise. Quantities may be fractional (metres); the value is exact to a thousandth of a unit and rounded to the paisa.

### Output

- One entry per bucket, supplied or not: `status`, `amountPaise`, `rangePaise`, `atLeast`, `asOf`, `ageDays`, `stale`, `source`, `itemCount`, age or due `bands`, `groups` (approval vs consignment; supplier vs karigar), the `oldest` and `largest` items, the rows with no usable amount (`unknown`: count, quantity, ids), and its own caveats.
- `bucketsReported` and `bucketsMissing`.
- `combined`: two sub-totals, "held" and "against", **only** when the rules below allow it. Otherwise `status: "not_added"` with the reasons. The two sub-totals are never netted.
- `changes`, when a previous statement is passed.
- `text`: a short plain-text statement in English, with Hindi headings beside the English ones when `hindiHeadings` is true. The text holds amounts, dates, counts and the source kind. It holds no row id, party id or source label.
- `fingerprint` (hash of the scope, stable per shop) and `revision` (hash of the statement, changes when any figure does).

### Rules

- **Unknown is never zero.** A row with no recorded cost or amount is counted and its id listed. It is left out of the amount, the bands and the "largest" list, and the bucket is marked `atLeast: true` with `cost_unknown:<bucket>|<n>` or `amount_unknown:<bucket>|<n>`.
- **A bucket that was not supplied has no amount.** It carries `source_missing:<bucket>`. A supplied list with no rows is a reported zero.
- **Karigars.** If what came back is not recorded, what is still out is unknown, so the row is counted and not valued. If more came back than was given, the row is dropped and flagged. A row with nothing still out is skipped.
- **Approval and consignment.** The cost figure is the bucket amount. The tag-price figure is separate, labelled `tag_price`, says how many rows had a tag price, and never enters a sub-total.
- **COD.** A row can carry one amount or a low and a high. The bucket keeps the range and gives no single figure unless low equals high.
- **Freshness.** Each bucket carries its own date. A bucket older than `freshnessDays` against the statement date gets `source_stale:<bucket>`. One dated after the statement gets `source_conflict:<bucket>|as_of_after_statement`. One with no readable date gets `unverified:<bucket>|as_of`. Each is still shown with its own date, and any of them stops the sub-totals.
- **Double counting.** If two or more of stock, karigars and approval are supplied, the same piece may be in two lists. Unless the caller sets `stockExcludesPiecesOutside: true`, the result carries `overlap_unconfirmed:…` and nothing is added together.
- **Rows.** A duplicate id is counted once and flagged `source_conflict:<bucket>|duplicate_id`. An amount that is not a non-negative whole number of paise is treated as unknown and flagged. An unreadable date is treated as unknown and flagged. Nothing is repaired.
- **What changed.** A bucket supplied now and not before is `newly_supplied`, not a rise from zero. One supplied before and not now is `no_longer_supplied`, not a fall to zero. A range on either side is `not_comparable`. A previous statement from another scope, another version or a later date is ignored with `previous_ignored:<reason>`.
- **Untrusted text.** Ids and labels are stripped of control characters and cut short. Text shaped like an instruction adds `untrusted_instruction`, a source label shaped like one is dropped, and no text from a row reaches the plain-text statement. A test injects an instruction and checks the statement is byte-for-byte the same.

### Thresholds

All are this agent's choice, not calibrated on real data. All can be overridden in `config`.

| Setting            | Default     | Meaning                                            |
| ------------------ | ----------- | -------------------------------------------------- |
| `freshnessDays`    | 7           | Oldest a bucket may be and still enter a sub-total |
| `ageBandsDays`     | 30, 90, 180 | Age bands: 0–30, 31–90, 91–180, 181+               |
| `dueBandsDays`     | 7, 30       | Payables: overdue, due in 0–7, 8–30, 31+           |
| `topItems`         | 3           | Oldest and largest items shown per bucket          |
| `maxUnknownListed` | 25          | Ids of unvalued rows listed per bucket             |

### What it abstains on

- Any earnings, margin or net figure. It will not subtract "against" from "held": the buckets are on different bases (cost, amounts due, cash held by others).
- Valuing a piece with no recorded cost, by average, by tag price or by any other guess.
- A single COD figure when only a range is known.
- Any sub-total when a bucket is stale, undated, post-dated or may overlap another.
- Whether a receivable will be collected, whether a supplier balance is right, and what a piece would sell for.

### Open questions for the owner

1. Is "recorded cost" the purchase rate only, or the rate plus karigar charges already added to the piece? The engine takes whatever `unitCostPaise` the caller gives and cannot tell.
2. Should the two sub-totals ever be shown as one line? Today they are never netted.
3. Is 7 days the right freshness window? A shop that counts stock monthly will never get sub-totals at 7.
4. Should the default assume the stock list already leaves out pieces with karigars and on approval? Today the caller must say so.
5. Receivables are aged from the invoice date. Should they be aged from a due date where credit terms are recorded?
6. The Hindi headings were written for this build and have not been reviewed by a Hindi-speaking merchant.
7. Material given to a karigar by weight or length and returned as pieces cannot be netted as "given − came back" in one unit. Such rows need the caller to state what is still out.

## 2. Occasion list (`occasionList`)

### What it does

It makes a **call list for staff**, with the reason for each customer. It is staff-first: nothing is sent, and no message to a customer is drafted (`messagesDrafted: 0`). It reads no private messages. It makes no forecast: `forecast.demand` is disabled, and the lapsed-regular check is a cadence taken from the customer's own past purchase dates, labelled as such in every result.

Three sections, each working from its own input:

1. **Recorded event coming up** (needs `events` only). A customer whose recorded event date, such as a wedding date taken on a custom order, falls within the next `eventLeadDays`.
2. **Bought for this occasion before, not yet this season** (needs `sales` and `calendar`). A customer who bought in an earlier year's window for an occasion, or on a sale tagged with it, and has no sale recorded since this season opened.
3. **Lapsed regular** (needs `sales` only). A customer with enough purchase days whose silence is longer than their own usual gap allows.

### Inputs

| Input       | Shape                                                                          | Notes                                                                                                |
| ----------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `asOf`      | `YYYY-MM-DD`                                                                   | The day the list is for                                                                              |
| `scope`     | string                                                                         | Opaque shop or branch id; only its hash is kept                                                      |
| `sales`     | `{ asOf, rows: [{ customerId, date, category?, occasionTag?, valuePaise? }] }` | A sales export. `asOf` is the day the export is complete to                                          |
| `calendar`  | `{ occasions: [{ id, aliases?, windows: [{ start, end }] }] }`                 | One window per year or season, supplied by the caller. The engine holds no festival dates of its own |
| `events`    | `{ rows: [{ customerId, eventDate, kind? }] }`                                 | `kind` is kept only as `wedding`, `engagement` or `other`                                            |
| `customers` | `[{ customerId, consentToContact?, doNotContact?, name?, phone? }]`            | Flags, and optional name and phone to pass through                                                   |

### Output

- `callList`: customers with explicit consent, in order, capped at `dailyCap`.
- `later`: consented customers over today's cap, in order.
- `askConsentFirst`: customers with no consent flag on record. Staff ask before any occasion call. They are never in `callList`.
- `suppressed`: counts only, for do-not-contact and for refused consent. These customers appear in no list and not in the text.
- Each entry: `customerId`, `rank`, `reasons` (one entry per customer, every reason attached), a `fingerprint` and a `revision`, and `contact` only if the caller supplied a name or phone.
- `sections`: per-section status (`listed`, `nothing_found`, `abstained`) and counts, including each occasion's season dates.
- `text`: a plain-text list with customer ids only.

Order: nearest recorded event first, then the occasion whose season closes soonest (more past seasons first), then the longest silence. Ties break on the customer id.

### Rules

- **Do-not-contact wins** over everything, including a consent flag. Any value other than `false` or absent counts as do-not-contact.
- **Consent must be the boolean `true`.** `false` is a refusal and suppresses the customer. Anything else, including the string `"yes"`, is treated as no flag and adds `unverified:consent_flag_not_boolean`. If two rows for one customer disagree, a refusal or a block on either stands, and `source_conflict:customers|flags_disagree` is added.
- **"Not bought yet" needs current sales.** If the sales export is older than `salesFreshnessDays`, has no readable date or is post-dated, the occasion and cadence sections abstain (`source_stale:sales`, `unverified:sales|as_of`, `source_conflict:sales|as_of_after_list_date`). The event section does not use sales and still runs.
- **A season** opens `seasonLeadDays` before the window's start and closes at its end. An occasion with no window around the list date is `not_in_season`.
- **Past purchase.** A sale counts when its date is inside an earlier season of the same occasion (`purchase_in_window`), or when its occasion tag equals the occasion id or an alias (`occasion_tag`). The basis is stated. A purchase inside a window is a fact about the date, not a claim about why the customer bought.
- **Cadence.** Needs at least `minPurchaseDays` separate purchase days. The usual gap is the median gap (the lower middle value when there are two). A customer is listed when the days since the last purchase exceed both their own longest past gap and `lapsePercent` of their usual gap. Past `maxLapseDays` they are counted (`longLapsed`), not listed. Customers below the sample gate are counted under `insufficient_history`.
- **Names and phones.** Passed through to `contact` on the entry only when the caller supplies them. They are never in `text`, a fingerprint or a revision (a test checks the revision is identical with and without them). `withoutContacts(list)` returns a copy with them removed, for anything stored or logged.
- **Untrusted text.** Categories and tags are stripped and cut short. A tag is matched only by exact normalised equality to an occasion id or alias, so a tag with extra words matches nothing. Instruction-shaped text adds `untrusted_instruction` and is never echoed. A customer id that looks like a phone number adds `identifier_looks_like_phone`.

### Thresholds

All are this agent's choice, not calibrated on real data. All can be overridden in `config`.

| Setting              | Default | Meaning                                                              |
| -------------------- | ------- | -------------------------------------------------------------------- |
| `dailyCap`           | 15      | Most customers in `callList`                                         |
| `seasonLeadDays`     | 30      | Days before a window's start that its season opens                   |
| `eventLeadDays`      | 45      | How far ahead a recorded event date is listed                        |
| `salesFreshnessDays` | 3       | Oldest a sales export may be for "not bought yet"                    |
| `minPastSeasons`     | 1       | Earlier seasons needed to be listed for an occasion                  |
| `minPurchaseDays`    | 4       | Purchase days needed before a cadence is stated (floor of 3)         |
| `lapsePercent`       | 150     | Silence, as a percent of the usual gap, before a regular is "lapsed" |
| `maxLapseDays`       | 540     | Beyond this, counted and not listed                                  |

### What it abstains on

- Sending anything, and writing any message to a customer.
- Who will buy, when, or how much. A cadence is a description of the past.
- The whole list when no section has a usable input (`cannot_list`).
- "Not bought yet" when the sales export is not current.
- A cadence for a customer with too few purchase days.
- Festival dates. The calendar is an input.

### Open questions for the owner

1. What counts as consent to be called about an occasion, and where is it recorded? Today the engine needs an explicit `true` per customer.
2. Should a customer with a recorded wedding date be listed even without consent on file, since they gave the date for their own order? Today they go to "ask consent first".
3. Is 15 calls a day right for a shop floor, and should the cap be per staff member?
4. A tagged sale outside every listed window counts as one past season per calendar year. A tagged sale in a window and another tagged sale outside it in the same year would count as two. Is that acceptable, or should tags be tied to a year's window?
5. Should a customer who already bought this season still be listed for an upcoming recorded event (for fittings or delivery)? Today they are.
6. The engine cannot tell a walk-in "customer id" shared by many people from a real one. Shared ids would look like very regular buyers. The caller should leave them out.
7. Refused and do-not-contact customers are reported as counts only. Should a manager be able to see which ids were held back?

## Running the tests

```
npm run -s test:agents:money-position
npm run -s test:agents:occasion-list
```

Each test file starts with the stand-alone path: one bucket alone, an events list alone, a sales export alone.
