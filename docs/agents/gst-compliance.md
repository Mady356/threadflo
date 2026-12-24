# GST & compliance agent

Status: **build-for-review only (INT-AGT-008).** This agent is not one of the six approved agents (INT-AGT-001–006). The founder asked for a first version in chat on 19 Dec 2026. It is off. It has no route, worker or UI, and it has never run against merchant data. The design was **not checked against the owner's Threadflo Brain**, which this build could not open. The Brain rules applied here come from a summary the coordinator supplied on 19 Dec 2026: INT-AGT-007, INT-AGT-004, INT-W01 and MAP-001.

Not tax certification. The output is a draft for a chartered accountant or authorised Accounts reviewer.

## Purpose

For one tax period, the agent reads issued Sales invoices, credit notes and their saved reviewed tax snapshots. It then produces:

1. **GSTR-1-style sections, labelled `FOR ACCOUNTANT REVIEW - NOT FILED`** (`filed: false`):
   - B2B, grouped by recipient GSTIN.
   - B2CL, using the B2CL threshold given in config.
   - B2CS, grouped by supply type, place of supply and rate.
   - CDNR and CDNUR.
   - An HSN summary by HSN, rate, unit and B2B/B2C, net of credit notes.
   - A document summary covering series ranges, issued and cancelled counts, gaps and duplicates.

   Each row carries the invoice or credit-note IDs it came from. Amounts are integer paise.

2. **Checks**, each with record IDs as evidence:
   - Buyer GSTIN format, state and checksum. A buyer recorded as "Registered" with no GSTIN is also flagged.
   - Place of supply compared with the recorded delivery facts.
   - Whether intra-state or inter-state treatment and the tax components match the place of supply.
   - HSN length against the AATO rule.
   - The invoice rate against the reviewed profile revision that was effective on the tax date and recorded by the time of issue.
   - Whether the saved tax equals the taxable amount at the saved rate.
   - The inclusive-price ambiguity band.
   - Gaps and duplicates in a series.
   - Whether IRN or e-way bill evidence is needed and whether it was recorded.
   - Unsupported treatments: nil, exempt, zero-rated and reverse charge.
3. **Read-only Tally comparison.** It compares invoice and credit-note totals, and taxable value and tax by rate, against a Tally voucher export. It lists missing, extra, duplicate and mismatched vouchers, and warns when the export is stale. It **never proposes a balancing or correcting entry** (INT-AGT-004) and never writes to Tally (INT-W01).
4. **Status.** The result is `ready_for_accountant_review` or `blocked`. `reasons` counts the blocking finding codes.

Findings dedupe by a stable SHA-256 fingerprint of code, subject, evidence and message. The same input always gives the same `revision`. Changed evidence gives a new revision. `authorizedActions` is always `[]`.

## Where it lives and why

- Engine: `lib/intelligence/gst-compliance/` (`types.ts`, `gstin.ts`, `checks.ts`, `gstr1.ts`, `reconcile.ts`, `report.ts`).
- The agent sits beside the other intelligence agents, such as `product-stock` and `cash-reconciliation`. `lib/tax/` holds the reviewed calculation that checkout depends on, and this agent does not change it. It only imports from it.
- The tests, synthetic fixture builder and offline CLI are in `scripts/agents/`. The fixture is `fixtures/agents/gst-compliance/period-2026-11.json`.

## Rates and rules: sources reused, never remembered

The agent hard-codes no GST rate, threshold or HSN mapping. It takes everything from the sources below.

| Need                                                                                      | Source in this repo                                                                                                                                                                                                                                                                                | Statutory source as listed in `docs/REVIEWED_GST.md` (review date 7 Nov 2026)                                                                                                     |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item rate                                                                                 | Dated `item_tax_profiles` revisions in the snapshot (migration 087). It uses the latest revision effective on the tax date and recorded by the time of issue. A missing, unapproved or invalid revision (`classificationIssue`) is a finding, never a rate.                                        | Notification 09/2025–Central Tax (Rate), G.S.R. 641(E), and the consolidated text. Amendments: 18 Sep 2025 corrigendum G.S.R. 676(E), 19/2025, 01/2026 and 02/2026 G.S.R. 921(E). |
| Apparel per-piece bands, including 5% up to ₹2,500 taxable and 18% above from 22 Sep 2025 | `apparelRules` in `lib/tax/gst.ts`                                                                                                                                                                                                                                                                 | Same notifications, plus the CBIC garment FAQ, CGST Act §15 and CGST Rule 35                                                                                                      |
| Inclusive ambiguity band (₹2,625–₹2,950 at the current threshold)                         | Derived from `apparelRules` (threshold × (1 + low)) to threshold × (1 + high)                                                                                                                                                                                                                      | CBIC garment FAQ / Rule 35 row                                                                                                                                                    |
| Place of supply                                                                           | `saleSupplyState` in `lib/tax/sales.ts`, called directly. Mixed destinations, bill-to/ship-to and SEZ need review.                                                                                                                                                                                 | IGST Act §§7–10, Circular 209/3/2024                                                                                                                                              |
| HSN digits                                                                                | `REVIEWED_HSN_DIGITS` in `lib/intelligence/gst-compliance/reviewed-config.ts`: 4 digits up to ₹5 Cr preceding-year AATO, 6 above. Six digits when AATO is unknown, per the reviewed doc.                                                                                                           | CGST Rule 46, Notification 78/2020. Figures supplied by the owner on 19 Dec 2026.                                                                                                 |
| IRN applicability and 30-day window                                                       | `eInvoiceEligibility` in `lib/tax/compliance.ts`                                                                                                                                                                                                                                                   | Notification 10/2023, IRP 30-day advisory                                                                                                                                         |
| E-way bill                                                                                | `eWayEligibility` in `lib/tax/compliance.ts`                                                                                                                                                                                                                                                       | CBIC Rule 138 guidance                                                                                                                                                            |
| GSTIN format and state                                                                    | `gstinState` in `lib/tax/gst.ts`, plus the mod-36 check character added here                                                                                                                                                                                                                       | —                                                                                                                                                                                 |
| Paise rounding                                                                            | Half-up integer division, the same as `divide` in `lib/tax/gst.ts`                                                                                                                                                                                                                                 | —                                                                                                                                                                                 |
| B2CL threshold                                                                            | `REVIEWED_B2CL_THRESHOLD` in `reviewed-config.ts`: invoice value **above** ₹1,00,000, unregistered buyer, inter-state only, from 1 Aug 2024. Intra-state B2C of any value stays in B2CS. Invoices before 1 Aug 2024, or a snapshot with no threshold, are left unplaced and the report is blocked. | CGST Notification No. 12/2024-Central Tax (lowered from ₹2,50,000). Supplied by the owner on 19 Dec 2026; not yet in `docs/REVIEWED_GST.md`.                                      |

## Input: snapshot shape

`GstComplianceSnapshot` (`lib/intelligence/gst-compliance/types.ts`):

- `asOf`, and `period {from, to}` as ISO dates.
- `seller {gstin, registration}`. `registration` is `company_entities.gst_registration_review`, or `null` if it has not been reviewed.
- `config.b2clThreshold` and `config.hsnDigits`. Each is explicit, carries a source, and may be `null`.
- `profiles`: `item_tax_profiles` rows (`id`, `itemMasterId`, `effectiveFrom`, `createdAt`, `profile`).
- `invoices`: one entry per issued or cancelled Sales invoice. Each has:
  - The saved `taxSnapshot` (`gst-in-v1`).
  - Line quantity, unit and Item Master ID.
  - Supply facts and movement facts.
  - Recorded IRN and e-way evidence.
  - `buyerRegistration`.

  This list may include earlier-period invoices that credit notes refer to.

- `creditNotes`: return resolutions with their `tax_snapshot`, as captured by migration 087.
- `tally`: `null`, or a voucher export with `exportedAt` and per-rate taxable and tax amounts in paise.

The engine **never reads** free text: invoice and credit-note `note` fields and Tally narration. It treats that text as data, and a test enforces this.

## Blocking and abstention rules

- **Blocking:**
  - Any rate, profile, place-of-supply, GSTIN, HSN, series or IRN finding.
  - An unplaced B2C invoice.
  - Any Tally mismatch.
- **Unknown is never "not required."**
  - IRN with an unknown registration or turnover is `cannot_determine`, which blocks the report.
  - E-way with unrecorded movement is `cannot_determine`, which is a warning, because an e-way bill is a movement document and not a GSTR-1 figure.
  - An intra-state movement gets `review_state_rules`, which is a warning.
- **Warnings:**
  - E-way evidence missing.
  - HSN rule not configured. The reviewed six-digit minimum is then applied.
  - No Tally export, or a stale one.
  - A profile revision differs from the one the invoice cites.

## What it never does

- File a return.
- Call the GST portal, IRP, e-way bill system or a GSP.
- Generate an IRN or QR.
- Post, correct or balance anything in Tally.
- Write any merchant record, `item_tax_profiles`, Brain or HQ.
- Infer an HSN code or rate from a product name or a past purchase rate.
- Make any model call.

## Activation

Activation is off. No route, worker, flag or UI was added. Live use would need all of the following:

1. Owner approval to promote INT-AGT-008 for this agent, and Brain records updated under DEC-010 / UPD-01.
2. Accounts or a CA to confirm the B2CL threshold and HSN digit rule, with sources.
3. A reviewed read-only snapshot builder from `sales_visits`, `sales_return_resolutions`, `item_tax_profiles` and `company_entities`, scoped to one merchant.
4. A read-only Tally GST/voucher export through the existing Bridge.
5. A defined owner for any follow-up action.

## Limitations and what was not verified

- The engine covers only the B2B, B2CL, B2CS, CDNR, CDNUR, HSN and document sections. It does not cover nil/exempt (table 8), exports/SEZ, advances, amendments, or debit notes, which have no statutory issuance yet.
- Credit notes are assumed to sit in the same period list as their `date`. CDNR and CDNUR placement follows the original invoice's section. A B2CS credit note nets into the original invoice's place-of-supply and rate row.
- The HSN summary groups by the unit recorded on the line. It does not map units to official UQC codes.
- The B2CL comparison uses "invoice value (payable) exceeds threshold".
- When `consignmentPaise` is absent, the e-way consignment value defaults to the invoice amount. A caveat says so.
- The snapshot-builder shape is an assumption based on `lib/tax/gst.ts` `GstSnapshot`, migration 087 and `lib/bridge/sale-voucher.ts`. It was not checked against live rows.
- The output is not validated against the GSTN offline tool's JSON schema. The output shape is "close to" its sections only.
- The Threadflo Brain was not consulted.
- The fixture uses the reviewed config (B2CL ₹1,00,000; HSN 4 digits up to ₹5 Cr AATO, 6 above). Have the accountant confirm both before a filing relies on the agent.

## ITC matcher: GSTR-2B against the purchase register

Added 24 Dec 2026 at the owner's request, as build-for-review under INT-AGT-008. Off, with no route, worker or UI.

**What it does.** It compares two files a shop already has, and nothing else: the GSTR-2B for a month and the purchase register for the same month. It reports what matches. It gives **no view on whether a credit can be claimed in law**; that, including blocked credits, is for the accountant. The result is labelled `FOR ACCOUNTANT REVIEW - MATCHING ONLY, NOT A VIEW ON WHETHER CREDIT CAN BE CLAIMED`. It never sends a message, files anything or calls the GST portal. `authorizedActions` is always `[]`.

Code: `lib/intelligence/gst-compliance/itc-inputs.ts` (readers) and `itc-matcher.ts` (`matchItc`). Fixture: `fixtures/agents/gst-compliance/itc-2026-11/` (a synthetic portal-shaped JSON and a Tally-style CSV; every name and GSTIN is invented).

### Inputs

- **GSTR-2B**, either:
  - the portal's JSON, as text or parsed. Fields read: `data.gstin`, `data.rtnprd` (MMYYYY), and in `data.docdata` the `b2b[]` suppliers (`ctin`, `trdnm`, `supfildt`, `supprd`) with their `inv[]` (`inum`, `dt`, `rev`, `itcavl`, and `txval`/`igst`/`cgst`/`sgst`/`cess` on the invoice or summed from `items[]`), and the `cdnr[]` suppliers with their `nt[]` (`ntnum`, `typ`, `dt`, same amounts). A file without the `data` wrapper is accepted. Rupee amounts are converted to paise without float multiplication;
  - or a normalised shape: `{recipientGstin, period: "YYYY-MM", rows: [{supplierGstin, invoiceNumber, date, taxablePaise, igstPaise, cgstPaise, sgstPaise}]}`.
- **Purchase register**, either:
  - CSV text. Headers are matched after lower-casing and dropping punctuation, from the alias list `PURCHASE_CSV_COLUMNS` (for example `GSTIN/UIN`, `Supplier Invoice No.`, `Taxable Value`, `Integrated Tax`, `Central Tax`, `State Tax`, `Voucher Type`). Amounts are rupees. Dates are ISO, day-first `DD-MM-YYYY` or `DD/MM/YYYY`, or `3-Nov-26`;
  - or rows in paise (`taxablePaise` …), which is the shape a Threadflo purchases projection would use, or rows in rupees (`taxableValue`, `igst`, `cgst`, `sgst`).
- Optional: `purchasesPeriod` ("YYYY-MM"), `recipientGstin`, and `config`.

No other Threadflo data is needed or read.

### Matching

1. Supplier GSTIN + normalised document number: upper case, separators removed, leading zeros removed from each run of digits.
2. The same with the financial-year part removed (`26-27`, `2026-27`, `2026/2027`, `FY26-27`, `FY2627`). This is used only when the year in the number is the document date's own April–March year, exactly one document remains on each side, and both dates fall in the same financial year. Such pairs are marked `document_number_without_financial_year`.
3. Supplier GSTIN + document total + date window gives **candidates only**. A candidate is listed on both unmatched documents for a person to check and is never counted as matched. A second candidate kind, `same_number_other_gstin`, points at a likely mistyped GSTIN.

### Output

- `matched`, and `mismatches` (taxable value, IGST, CGST, SGST or cess differing by more than the tolerance, per field).
- `inBooksNotIn2b`, each with `itcAtRiskPaise` (the tax on that bill). The supplier may not have filed, or may have filed against another GSTIN or in a later period.
- `in2bNotInBooks`: a purchase not yet entered, or someone else's invoice.
- `duplicates`: the same GSTIN and normalised number more than once on either side. A duplicate group is reported and never matched.
- `invalidGstins`, from the existing `gstinIssue` check (format, state, checksum).
- `unmatchable` (a purchase row with no supplier GSTIN or no number) and `unreadableRows`.
- `followUps`: one entry per supplier, ranked by ITC at risk, with a staff-facing draft message. The draft has `[Staff to confirm: …]` slots, uses the GSTIN rather than the supplier's name, and is never sent. A supplier whose GSTIN in the books is invalid gets a note to fix it first, and no draft.
- Every case has a stable `fingerprint`; the result has a `revision`.

### Thresholds

All three are this agent's choice, not calibrated on real data. Override them through `config`.

| Setting                         | Default | Meaning                                               |
| ------------------------------- | ------- | ----------------------------------------------------- |
| `amountTolerancePaise`          | 100     | A difference above ₹1 on any one field is a mismatch. |
| `candidateAmountTolerancePaise` | 100     | Candidate totals must be within ₹1.                   |
| `candidateDateWindowDays`       | 7       | Candidate dates must be within 7 days.                |

### Abstains on

- `file_unreadable`: either file is not the expected shape, is empty, or lacks the needed columns.
- `period_mismatch`: the GSTR-2B month differs from the purchase register's month.
- `period_unclear`: the GSTR-2B states no period, or the register's period was not given and its rows span more than one month.
- `gstin_missing`: the GSTR-2B does not say whose statement it is and none was given, or that GSTIN is invalid.
- `source_conflict`: the GSTIN given differs from the one in the GSTR-2B.

Row level: an unreadable amount or date leaves that row out (`rows_unreadable`); it is never read as zero. A blank tax column counts as 0 only when at least one of IGST, CGST or SGST is present on the row.

### Caveats it raises

`sections_not_read` (amendments `b2ba`/`cdnra`, ISD and import sections are not read), `notes_not_valued`, `reverse_charge_rows`, `portal_flag_itc_not_available` (the portal's own `itcavl` flag, counted and passed to the accountant without comment), `dates_outside_period`, and a standing `unverified` caveat.

### Limitations and open questions

- The portal JSON reader was written from the published GSTR-2B layout as recalled, and tested only on a synthetic file. **It has not been run on a real portal download.** Field names should be checked against one real file before any use.
- One month at a time. A bill missing this month may appear in a later GSTR-2B; the agent does not look across periods. Quarterly (QRMP) statements are not handled separately.
- Credit and debit notes are matched by number and absolute size. They are not added to or taken off the at-risk figure, because the two sides can sign and name them differently (a purchase return is often a "Debit Note" voucher in the books and a credit note in the GSTR-2B).
- Removing separators can make two different numbers equal for one supplier (`A-1-1` and `A-11`). The value check would normally show this as a mismatch.
- CSV dates with slashes are read day-first.
- Open: which export the pilot merchant's accountant actually uses (Tally column names vary by report), whether ₹1 is the tolerance they want, and whether amendments (`b2ba`) should be read.

## Compliance calendar

Added 24 Dec 2026 at the owner's request, as build-for-review under INT-AGT-008. Off, with no route, worker or UI.

**What it does.** From a reviewed table of due-date rules and the seller's registration kind and filing frequency, it lists the due dates that fall in a window, the days left, and what has passed. It also warns about e-way bills that have expired or are about to. It files nothing, sends no reminder and calls no portal. `authorizedActions` is always `[]`.

Code: `lib/intelligence/gst-compliance/compliance-calendar.ts` (`prepareComplianceCalendar`). Fixture: `fixtures/agents/gst-compliance/compliance-calendar-synthetic.json`.

### Where the dates come from

Only from the rule table. Each rule has an `id`, `obligation`, `registrationKinds`, `filingFrequencies`, `periodKind` (`month`, `quarter` or `financial_year`, April–March), `due.monthsAfterPeriodEnd`, `due.dayOfMonth`, optional `states` and `effectiveFrom`/`effectiveTo`, and a required `source` and `reviewedOn`.

**The reviewed table, `REVIEWED_DUE_DATE_RULES` in `reviewed-config.ts`, is empty.** No due date has been supplied and reviewed. Until one is, the calendar abstains with `rules_not_reviewed`. This is the same handling the B2CL threshold had before the owner supplied it. The fixture's rules are invented placeholders, named `synthetic-…` with the source `SYNTHETIC FIXTURE - not a real due date`; they are not GST due dates and must not be copied into the reviewed table.

### Inputs

- `asOf` and `window {from, to}` as ISO dates.
- `seller {registrationKind, filingFrequency, state?}`.
- `rules` (defaults to the reviewed table).
- Optional `filings [{ruleId, taxPeriod, filedOn}]`: what the shop has recorded as filed.
- Optional `ewayBills [{id, number?, validUntil, status?}]`. `validUntil` is the end date shown on the e-way bill. The agent never works validity out from distance or vehicle rules.

It needs no other Threadflo data.

### Output

- `dueDates`: rule, obligation, tax period, due date, `daysLeft`, the rule's `source` and `reviewedOn`, and a status: `upcoming`, `due_today`, `filed`, `overdue`, or `due_date_passed_filing_not_known`.
- "Overdue" is used only when a `filings` list was given and has no entry for that rule and period. With no list, a passed date is `due_date_passed_filing_not_known`.
- `eway.warnings`: `expired`, `expires_today`, `expiring_soon` or `validity_not_given`. Cancelled and delivered records are counted and skipped. These warnings are produced even when the due dates abstain, because they do not depend on the rule table.

### Thresholds

Both are this agent's choice, not calibrated on real data.

| Setting              | Default | Meaning                                                                           |
| -------------------- | ------- | --------------------------------------------------------------------------------- |
| `ruleStaleAfterDays` | 180     | A rule reviewed longer ago is flagged `source_stale`; its dates are still listed. |
| `ewayWarnDays`       | 1       | An e-way bill ending tomorrow is `expiring_soon`.                                 |

### Abstains on

- `rules_not_reviewed`: the table is empty, or no rule has both a source and a review date.
- `source_missing`: the registration kind or filing frequency is not given.
- `no_rule_for_seller`: no reviewed rule covers that kind and frequency.
- `input_invalid`: `asOf` or the window is not a usable ISO date, or the window is longer than five years.

A single rule is left out, with a caveat, when it has no source, a review date in the future (`rule_unreviewed`), a malformed field (`rule_invalid`), or a state limit when the seller's state is unknown (`seller_state_missing`). If a rule names a day the due month does not have, that date is left out and not moved.

### Limitations and open questions

- Extensions, holiday shifts and later notifications are not known to the agent. A standing caveat says so.
- E-way validity is compared by date only. The time of day and any extension are not tracked.
- A rule shape of "day N of the Mth month after the period" may not fit every obligation.
- Open: the owner or accountant needs to supply the actual due-date rules with sources; who records filings; and whether e-way records should come from the existing staff-recorded e-way reference on a Sales invoice, which today holds a number and generation date but no validity end date.

## Reproduce

```
npm run test:agents:gst-compliance
node --import tsx scripts/agents/gst-compliance-report.ts fixtures/agents/gst-compliance/period-2026-11.json
node --import tsx scripts/agents/gst-compliance-fixture.ts --write   # regenerate fixture from lib/tax

npm run test:agents:gst-itc-matcher
node --import tsx scripts/agents/gst-itc-matcher-report.ts fixtures/agents/gst-compliance/itc-2026-11/gstr2b.json fixtures/agents/gst-compliance/itc-2026-11/purchase-register.csv

npm run test:agents:gst-compliance-calendar
node --import tsx scripts/agents/gst-compliance-calendar-report.ts fixtures/agents/gst-compliance/compliance-calendar-synthetic.json
```
