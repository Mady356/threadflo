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

## Reproduce

```
npm run test:agents:gst-compliance
node --import tsx scripts/agents/gst-compliance-report.ts fixtures/agents/gst-compliance/period-2026-11.json
node --import tsx scripts/agents/gst-compliance-fixture.ts --write   # regenerate fixture from lib/tax
```
