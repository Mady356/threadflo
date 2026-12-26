# India GST / IRN / E-way bill: phase 1 engineering boundary

Status: REVIEW IMPLEMENTATION; NOT TAX CERTIFICATION OR APPROVED FOR LIVE POSTING.
Date: 2026-11-16.

## Two separate engines

1. The GST calculation module takes an explicitly reviewed HSN/SAC, rate, effective date, verified apparel classification and after-discount per-piece taxable sale value. Missing tax is NOT a zero-rated supply. The new computation apportions bill discounts to individual lines, taxes each line at its own rate, and treats separately classified charges independently. It is a NEW OPT-IN foundation, not a silent change to saved Sales/Tally snapshots.
2. Government document eligibility gives Required / Not required / Needs review decisions. It does NOT generate an IRN, signed QR, delivery challan, e-way bill or contact a government portal.

## Official reference materials (verify latest version before release)

- CBIC Rules 46 and 55 tax invoice/challan: https://cbic-gst.gov.in/gst-invoice-rules.html
- E-way Rule 138: https://docs.ewaybillgst.gov.in/Documents/EWBRules.pdf
- GST Council notification 10/2023, turnover exceeding ₹5 crore from August 2023. https://gstcouncil.gov.in/node/4365
- GSTN 30-day reporting for businesses ₹10 crore+ from Apr 2025: https://einvoice6.gst.gov.in/content/revised-time-limit-for-e-invoice-reporting-for-businesses-with-aato-of-%E2%82%B910-crores-above/
- GST Council 56th meeting (apparel threshold reforms): https://www.gstcouncil.gov.in/sites/default/files/2025-09/press_release_press_information_bureau_0.pdf
- IGST Act Section 10 place of supply: https://cbic-gst.gov.in/hindi/IGST-bill-e.html

The 5%/18% ₹2,500 bracket in the reviewed model applies ONLY to positively classified qualifying Chapter 61/62 apparel on/after 22 Sep 2025. Never infer it for fabric, sarees, unstitched goods, Chapter 63 or services. (26 December 2026: Chapters 63 and 64 have entries of their own with the same bracket and follow the per-piece rule when that code is confirmed; see docs/REVIEWED_GST.md. It is still never inferred.) Confirm actual notified schedule with a CA. Historical invoices need their own effective-dated rate, not today's rate. Evaluate place of supply using the IGST Act, not merely buyer/ship-to state.

## Integrated implementation

- Pure reviewed tax profile validator, mixed-rate/charge/discount calculator, and conservative IRN/e-way bill/challan eligibility engine.
- New Sales confirm-time safeguard: missing configured tax rate is an actionable error instead of implicit 0%.
- Catalogue taxReviewRequired flag; legacy numeric preview remains for old cart components but cannot itself authorize an invoice.
- Checkout uses the effective-dated approved Item Master profiles and server tax snapshots described in docs/REVIEWED_GST.md. Historical purchase and sale rates stay supporting evidence. The earlier staging flag THREADFLO_STRICT_GST_VALIDATION is superseded by this mandatory profile review.
- Isolated deterministic tests and PR CI job.

## Merchant rollout requirements

1. Authoritative tax master: reviewed effective-dated HSN/SAC, UQC, tax category, valid rate, value-dependent apparel policy, exemption basis, review actor/source and seller GST configuration. Historic purchase tax is evidence only, NOT master truth.
2. Server-verified sealed tax snapshot: validate every item and charge against that master at issue-time; calculate price bracket after applicable discounts and only then commit financial amounts. Never trust client-supplied verified booleans.
3. Complete GST invoice document: seller legal name/address/GSTIN, compliant numbering, recipient GSTIN/address where required, place of supply, delivery address, all HSN/UQC and component-wise tax amounts, signature and IRP-signed QR when applicable. Check Rule 46 and Rule 49 depending on document type.
4. Government registration: choose ONE submission owner (supported Tally integration OR authorized IRP/GSP); store official acknowledgements/IRN/signed QR/EWB number/expiry/transport Part A-B and uncertain-write readback. A PDF or manual EWB number is NOT portal success. Never post twice.
5. Merchant setup: seller PAN-level historical AATO, GSTINs, exempt/SEZ/composition/export flags, state exemptions, job-work movement context, goods value, transporter and underlying invoice/challan. At/below ₹50k intrastate movement stays review-required until state rules checked.
6. Regression acceptance on staged fictional shops: mixed-rate calculations and rounding, inventory locks/godowns, job-work custody, returns/credit notes, Tally tax ledgers, duplicate/failure recovery, IRN/EWB rules and GST return reports.

The standalone module tests cover pure calculations and document decisions. Checkout uses lib/tax/gst.ts and lib/server/sales-tax.ts, with connected confirmation and immutable-snapshot tests. The standalone calculator is retained for isolated eligibility evaluation.

## Tests

node --import tsx scripts/gst-compliance-tests.ts
node --import tsx scripts/voucher-calculation-tests.ts
npx tsc --noEmit

## Owner/tax-adviser decisions

- Who approves legal tax profiles and effective dates?
- Which precise classifications apply to sewn garments, sarees, fabrics, accessories, alterations, job-work and separate charges?
- Which legal entity/GSTIN and turnover history governs a sale?
- Does Tally or an authorized government API integration own IRN/EWB?
- What readback is required before an uncertain portal operation can retry?
