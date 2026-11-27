# Authorized logistics report interpretation

The implementation adds seven report interpretations on top of the foundation's existing file intake: shipment history, freight, COD remittance, wallet transactions, weight discrepancy, billing invoice and credit note. CSV and XLSX use the existing positional parser. JSON uses lossless values with an explicit complete key list. Original files continue to enter through `ingestFile`; the pure interpreter has no database, credentials or network client.

**Native report format compatibility remains unverified.** Public help pages document report/download mechanisms and business concepts, not stable machine-readable header contracts. The synthetic fixtures use explicit aliases for those concepts and do not assert that a provider exports those exact column names. An authorized original report needs reviewed mappings to its actual headers. A file's presence, a user-selected provider label or possession of an AWB is not merchant authorization.

## Verified official mechanisms

Official pages checked 27 November 2026. These are **documented only** capabilities; no merchant report was retrieved.

| Provider/report | Official mechanism and concepts | Implementation and remaining limits |
|---|---|---|
| Shiprocket shipment history | The [All Orders report](https://support.shiprocket.in/support/solutions/articles/43000662761-how-to-download-my-orders-report-) supports download, optional date/courier/status filters and report delivery. | Explicit AWB/order/shipment/date/status/channel/carrier/SKU concepts can be mapped when present. Do not infer an unfiltered population or complete historical period. |
| Shiprocket COD and other scheduled reports | The [report scheduler](https://support.shiprocket.in/support/solutions/articles/152000000844-what-are-reports-and-how-do-i-schedule-a-report-) lists order, NDR, remittance, shipment summary and weight reports; selectable relative periods and past scheduled reports are described. | COD collection/remittance/batch/deduction/UTR semantics are represented only if explicitly present in the source. Scheduler availability does not verify populated financial fields or exact headers. The implementation does not schedule or send reports. |
| Shiprocket weight | The [Weight Discrepancy export](https://support.shiprocket.in/support/solutions/articles/43000664208-how-do-i-export-the-weight-discrepancy-report-) is downloadable. The [weight discrepancy detail](https://support.shiprocket.in/support/solutions/articles/43000607411-shiprocket-app-explain-weight-discrepancy-tab) distinguishes entered/charged weight and supporting evidence. | Declared/assessed/volumetric/charged measures, dimensions, charges, credits and dispute evidence/status are separately mapped when present. Units are mandatory; no dimensional divisor, chargeable weight or resolution is invented. |
| Shiprocket freight/wallet | [Passbook charge explanations](https://support.shiprocket.in/support/solutions/articles/43000614621-explaining-shiprocket-passbook-charges) distinguish freight, RTO, COD, excess weight, reversals and credits. | This verifies transaction meanings, not an exact downloadable wallet-history schema. An authorized supplied ledger may be interpreted, but native export compatibility and completeness stay unverified. A balance snapshot is insufficient. |
| Shiprocket invoices/notes | [Paid/unpaid freight invoices](https://support.shiprocket.in/support/solutions/articles/43000664193-please-explain-the-paid-and-unpaid-freight-invoices-) are available in Billing with invoice details. | Invoice value, paid/outstanding amount and dates can be explicitly mapped from an authorized supplied file. The checked help does not establish a native tabular invoice or separate credit-note export schema. Source credits do not prove a credit-note document exists. |
| Delhivery shipment reports | [Reports](https://help.delhivery.com/docs/reports) describes order/status/type reports and separate forward/reverse concepts. [All Shipment downloads](https://help.delhivery.com/docs/january) describes downloading filtered listings and separate multi-piece boxes/master AWB. | Authorized report rows provide the bounded AWB cohort for tracking enrichment. Filters, report periods, retention and omission gaps remain explicit. Multi-piece entries never collapse to an order ID. |
| Delhivery COD | [Remittance help](https://help.delhivery.com/home/docs/cod-remittance) describes remittance number, processed date, bank transaction reference, status, amount, AWB/COD detail and a downloadable receipt. | The interpreter preserves those source claims; exact receipt/tabular layout is unverified. Collected, awaiting remittance, batch net, deductions, UTR and independently confirmed bank receipt remain different facts. |
| Delhivery wallet/weight deductions | [Wallet ledger help](https://help.delhivery.com/home/docs/delhivery-miles-wallet) documents Excel downloads of deductions, refunds and recharges, and transaction/date/order/AWB-or-LRN/weight/zone/description/debit/credit concepts. It describes multiple weight-related deductions for one AWB. | Multiple transaction identities remain separate under one AWB. A recharge is funding; a wallet deduction is not automatically an additional freight expense. Weight-mismatch detail exists, but a separate complete measurement/dispute export schema is unverified. |
| Delhivery invoices and credit notes | [Invoice Management](https://help.delhivery.com/docs/invoices), updated 3 November 2026, describes original PDF, transaction CSV, postpaid paid/remaining values and note receipts with ID/date/signed amount. [B2B Invoice Management](https://help.delhivery.com/docs/invoices-1) describes LR-level CSV and role restrictions. | Original PDFs remain original documents through shared storage; no financial tables are invented from them. Account/service and AWB versus LR scope must be supplied. Invoice totals, transaction lines and wallet deductions are overlapping evidence rather than additive expenses. |

`providerReportEvidence(provider, kind)` exposes these distinctions in code as `documented_export_or_document`, `documented_dashboard_only` or `unverified_file_availability`. Every native column schema remains `unverified`, including reports whose download mechanism is documented.

## Interpretation contract

Server module: `lib/research/adapters/logistics-reports.ts`. Browser-safe metadata: `logistics-report-fields.ts`.

```ts
const interpretation = interpretLogisticsReport({
  provider: "delhivery", kind: "shipment_history",
  provenance: {
    tenantId, accountId, clientName, documentId, sha256, filename,
    period: { from: "2026-11-01", to: "2026-11-27" },
    timezone: "Asia/Kolkata", currency: "INR", generatedAt: null,
  },
  sheet, // existing shared Sheet, including headers, positional rows and warnings
  mapping: { awb: { header: actualAwbHeader, col: actualAwbColumn } },
});
```

The caller must obtain tenant/account/document ownership and consent from the shared research infrastructure. The parser validates supplied provenance and account/client fields when mapped; it cannot establish ownership or cryptographically verify who generated a report. A missing native account field is a limitation, not permission to infer the merchant from an AWB.

Each interpretation retains the supplied document hash/ID/name, source account, report period, currency, timezone and a nullable generation timestamp. Unknown generation time remains absent; upload time does not replace it. Weight and dimension mappings require explicit source units. Parsed original header positions and full original source rows remain available with row references; byte-identical original documents in shared storage are authoritative when the parser normalizes header text.

Mappings select an exact header and optionally its zero-based column. Duplicate labels require the column position. Missing, ambiguous, unsupported or multiply reclassified bindings are refused. Unmapped source columns and unsupported/unmapped semantic fields remain visible. No aliases, unit conversion, currency inference, status translation, thousands separators or date locale are guessed. ISO dates/offset timestamps and exact decimal monetary strings are supported; unfamiliar formats remain invalid with original cells preserved. Formulas and spreadsheet error cells never establish financial evidence.

Malformed/truncated shared parses, missing source headers, duplicate positions and inconsistent row widths are refused for interpretation. The original file remains a source artifact. JSON requires the full explicit key list and retains nested values as original JSON; nested fields cannot silently become scalar financial facts. No macros or formulas are executed.

Rows remain independent observations. Exact repeated rows carry `duplicateOf`; differing observations under one mapped native transaction/invoice/note identity carry `conflictingIdentityRows` and are unusable until review. Conflict reference lists are bounded to 100, with total/truncation metadata; the original rows remain complete. Multiple adjustments with different native transaction IDs remain independent even when the AWB matches. The interpreter creates no financial totals or authority decisions: callers must exclude duplicates/conflicts and review overlap across files, invoices, statements and wallet evidence before any future reconciliation. Native keys are account-scoped; no merge or posting occurs here.

`financialEvidence` states each amount's meaning: estimate, reported charge/adjustment, credit/refund, COD fact, wallet funding/movement or invoice/liability evidence. All carry `createsAccountingRecord: false`. A wallet recharge is never shipping expense; an invoice total is not added again to charge rows; a batch status or UTR is not bank verification. Report directions remain native claims, so RTO and post-delivery customer returns require explicit relationships and operational physical receipt/QC before inventory can become saleable.

Originals use shared `documentOnly` intake, so unclassified raw rows do not become ordinary datasets. `logisticsReportEvidenceRows` preserves original rows/values and financial evidence under the shared sensitive `billing` ancestor. Public numeric/date annotations are allowed only after checking both the original mapped header and raw cell for sensitivity, before normalization. `logisticsReportPreview` uses the same source-aware projection and shared masking. Shared permissions control original export, sensitive reads, retention and audits. Neither an unmasked original report nor a raw AWB cohort is returned through a summary/preview endpoint.

## Report-derived Delhivery history workflow

1. An authorized researcher supplies the original merchant report through shared file ingestion, retains its exact checksum and explicitly records merchant/account, report period, timezone/currency and generation time if present.
2. Reviewed exact column mappings interpret source rows. Wrong client/account fields, malformed values, conflicting native identities and non-numeric Delhivery AWBs are excluded from enrichment; absence remains a limitation.
3. The server re-reads the stored original and mappings and binds `ReportAuthorizationEvidence` to the actual tenant consent reference, stored document ownership/hash and merchant client/account. The pure helper compares this evidence but never issues authorization itself.
4. `deriveDelhiveryReportCohort` returns only the report's usable AWBs, original sheet/row references, optional unambiguous order/date/direction evidence and the full report denominator. Its schema has no customer address/contact fields; incorrect mappings can still put sensitive text into optional references within sealed worker credentials, so mappings require review. It makes no complete-history claim. Arbitrary user-supplied AWB lists are not a substitute.
5. `partitionDelhiveryReportCohort` creates disjoint bounded credential cohorts, each at most 50 AWBs and 4,096 serialized UTF-8 bytes. Each partition retains the full report provenance/denominator and its partition index/count/selected AWBs. A single AWB with excessive required provenance is refused rather than silently truncated.
6. The ordinary worker validates provider access/client identity and enriches the selected report partition through the conventional read-only tracking adapter. All report/track comparisons remain source-native evidence; no links, stock changes, financial postings or historical enumeration beyond these rows are adopted.

The result is **authorized report population plus tracking enrichment**, not independent merchant-account history enumeration. Reports filtered to delivered shipments omit failed/open shipments; forward-only reports omit reverse/RTO populations; missing master/child parcel rows remain gaps. Scheduled future reports do not by themselves reconstruct older records. MCP remains discovery-only under the separate provider documentation.

## Verification

```sh
node --import tsx scripts/research/logistics-report-tests.ts --output docs/integrations/research/shiprocket-delhivery/evidence/report-results.json
```

R01–R22 pass on synthetic files. Tests cover all seven report kinds for both providers, shared CSV/XLSX/lossless JSON, malformed reports, exact/duplicate headers, unmapped fields, formulas, source preservation/checksums, adjustments and conflicting identities, partial remittances and bank-reference masking, wallet funding versus charges, explicit units/period/timezone/currency, wrong merchant/client/document authorization, split parcels/reverse/RTO claims, report-derived AWB provenance and bounded disjoint partitions, and sensitive values mapped into numeric/date annotations. No live provider calls or operational writes occur. Native export compatibility remains unverified even when these tests pass.

Fixtures and mapping aliases are in `scripts/research/fixtures/logistics/reports/` and `scripts/research/logistics-report-fixtures.ts`. Parent E01–E15 experiments remain separate research analyses; these tests add executable file interpretation without representing synthetic aliases as verified provider formats.
