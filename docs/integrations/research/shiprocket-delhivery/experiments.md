# E01–E15 fixture experiments

All results below are **synthetic verified**. The invented records are input to executable assertions, not live merchant findings, provider response captures, or proof that financial APIs exist. None of these results establish a complete historical merchant population.

Run from the worktree:

```sh
node --import tsx scripts/research/logistics-experiments.ts --output docs/integrations/research/shiprocket-delhivery/experiment-results.json
```

The script makes no HTTP requests, opens no database and imports no operational service. It uses the existing research lossless hashing/change-path and sensitive masking functions. Provider contract and collection tests run separately. Amounts use decimal strings and exact `bigint` arithmetic in INR paise. There are no predictive models, recommendations, automatic identity links, stock changes or accounting postings.

## Experiment matrix

| Experiment | Executable observation | Synthetic result | What remains unavailable |
|---|---|---|---|
| E01 shipment/AWB/account identity | Compound merchant/provider/account/native-ID keys; same `s1` reused by two merchants; one unassigned AWB | 16 rows retain 16 distinct scoped identities; no cross-merchant key collision | Real account-identity coverage and direct-account ownership |
| E02 channel order linkage | Shop-scoped full Shopify GID, POS source, one channel order linked to two parcels | Large order ID string `9007199254740993123` survives; source order remains separate from parcel identity | Merchant-populated channel references, product/piece mapping |
| E03 aggregator/carrier overlap | Same carrier/AWB under Shiprocket and Delhivery; separate ambiguous three-row AWB reuse | One pair for review and one ambiguous group; zero adopted links. Delivered evidence returns a possible distinct-parcel range, never an additive customer-delivery count | Authorization to view aggregator shipments through a direct account; reviewed live identity links |
| E04 lifecycle | Six original observations in source order; chronological view uses stable source index | One duplicate scan, one correction and late-arriving earlier scan retained; zero invented intermediate scans | Scan retention, timestamp timezone and completeness |
| E05 multiple parcels | Two native shipments/parcel IDs under one source order | One delivered and one in transit; entire order is not marked fully delivered | Real split/parent-package semantics |
| E06 service/region performance | Stratify only one merchant's Shiprocket forward non-cancelled cohort | Sample sizes, open/RTO/lost cases and observed delivery durations reported by service/state | Representative cohorts, case-mix controls, censoring corrections and outcome reliability |
| E07 NDR | Three attributed reason claims and three reported attempts | One delivered outcome, one RTO and one open NDR; reason claims remain independently unverified | Customer conduct, complete reattempt history and fees |
| E08 RTO versus customer return | Explicit reverse direction and original-forward references, plus observed parent delivery | One RTO without observed successful delivery; one post-delivery return; neither creates saleable stock | Physical receipt, QC, custody and ownership verification |
| E09 reverse/replacement relationships | Native-source fixture references resolve by scoped identity | Three directed relationships, one replacement reference, no orphan fixture references | Provider-populated original/replacement links and exchanges |
| E10 freight | Separate explicitly scoped accounts, estimates, billed charges and underlying carrier evidence; taxes/fees/credits/disputes retained | Merchant A's Shiprocket account ₹441.80 and Delhivery direct account ₹100.00 billed evidence (described cohort sum ₹541.80); ₹80.00 estimate and ₹70.00 underlying-carrier evidence stay separate. `s1` billed forward freight ₹90.00 versus estimate ₹80.00. ₹7.00 unallocated. Gross disputed charge ₹25.00, versus E11's net unresolved ₹15.00. Exact repeat counted once; conflicting variant rejected; colliding foreign-merchant ID excluded | Actual billing/contractual rates, report completeness and accounting/tax classification |
| E11 weight disputes | Declared/assessed/volumetric/charged weight and document/adjustment references | ₹25.00 disputed adjustment, ₹10.00 credit, ₹15.00 unresolved remainder; second assessed-weight record remains missing | Real dimensional divisor/rounding, dispute evidence and confirmed refunds |
| E12 COD reconciliation | Collection → batch gross/deductions/net/status/UTR, with partial pending and unallocated balances | ₹1,500.00 reported collected; ₹1,000.00 processed gross, ₹20.00 deductions, ₹980.00 net; ₹500.00 awaiting processed remittance, including ₹300.00 scheduled and ₹200.00 unallocated. Verified bank receipt ₹0.00 | Independently matched bank receipts and real remittance datasets |
| E13 wallet | Opening balance plus recharge/deduction/refund/withdrawal equals each stated closing balance | ₹1,000.00 recharge − ₹90.00 deduction + ₹5.00 refund − ₹200.00 withdrawal = ₹715.00; zero additional expense from recharge or duplicate wallet charge | Complete opening balance/ledger, billing linkage and real balance reconciliation |
| E14 documents | Original binary checksum; corrupted UTF-8 round-trip rejected by digest; invoice total reconciled to scoped line evidence; coverage includes every scoped charge-document reference | One binary fixture; invoice ₹359.80 equals linked charges. Six referenced documents: four have metadata, one has original bytes, and two (`credit-note-02`, `direct-invoice-01`) have no document metadata. Absent/access-blocked remains missing | Real original freight invoices, COD statements, credit notes and POD retrieval authorization |
| E15 historical changes | Three observations, exact payload hashes and changed leaf paths; disappearance interpreted conservatively | Two distinct versions; changed `nativeStatus` and `freight`; missing row is not treated as deletion; PII masking retains state-only region | Complete historical enumeration, events between reads, archive windows, deletion guarantees |

See [machine-readable results](experiment-results.json) for actual computed evidence and per-experiment limitations. A passing synthetic assertion validates the demonstrated analysis on invented inputs; it does not convert any capability to **live verified**.

## Fixture dictionary and provenance

Source: `scripts/research/fixtures/logistics/index.ts`.

| Fixture | Identity and units | Meaning and limitations |
|---|---|---|
| `shipments` | `(tenant, provider, account, id)`; AWB retains carrier; `parcelId` independent from `orderId` | Forward, RTO, customer return and replacement preserve separate identities. Source product ID/SKU/quantity, decimal declared value/kg/cm, service and state are fictional. Customer addresses and contact data are omitted. |
| `events` | Source observation identity plus shipment reference; exact native code, event/retrieval timestamps | Duplicate scans and corrections survive. `category` is an analysis label in an invented export, not a canonical provider status map. No status is projected into operational stock. |
| `ndrs` | Fictional NDR ID and shipment reference | Reason/attempt outcomes are provider claims. No customer-behaviour verification. |
| `charges` | Fictional charge ID, account and optional scoped shipment; INR decimal string | `stage` distinguishes `estimate`, `billed`, `underlying_carrier_evidence`; `overlapsCharge` identifies supporting overlap. A pending disputed fee is still source-reported billing evidence. Missing shipment links remain account-level. |
| `weightDisputes` | Fictional dispute ID and shipment reference; kg/cm, explicit divisor when known | Missing dimensions/weight/document are null; a credit and remaining contested amount are distinct. |
| `codCollections` | Fictional collection ID under explicit tenant/provider/account scope plus shipment reference; INR | Source-reported order value/collection do not imply bank receipt. |
| `remittances` | Fictional tenant/provider/account-scoped batch ID; allocation references inherit that same account, gross/deductions/net INR | A processed batch/UTR is not verified bank credit. Pending allocations and unallocated collections remain separate. |
| `wallet` | Fictional explicitly scoped merchant A/Shiprocket account row sequence; signed INR amount and stated closing balance | Recharges, shipment deductions, refunds and withdrawals have distinct meanings. Charge references are resolved only inside that account to prevent duplicate expense counting. |
| `documents` | Fictional tenant/provider/account-scoped document ID, typed availability and optional checksum | Metadata alone is not an original document. Missing/access-blocked remains explicit, including charge references without a document row. Original bytes are a deliberately minimal binary test artifact, not a usable invoice. |
| `revisions` | Same scoped shipment across separate retrieval times | Repeated identical observation, changed observation, no guarantee of intervening history. |

`makeExplorerLogisticsRecords(tenant?)` returns JSON-upload-ready envelopes tagged `synthetic_file_export` and `synthetic_verified`, preserving these fixture datasets in the shared file ingestion path. Supply `"merchant-a"` when seeding merchant A's Explorer: the filter retains only matching explicit `payload.tenant` or `payload.shipment.tenant` scope. Wallet and document fixtures explicitly belong to merchant A's invented Shiprocket account export. Each envelope declares its source tenant and scope provenance; unknown/conflicting scope is excluded, and records are never relabelled for the destination. Omitting the filter returns both merchants for isolated analysis only. E01 verifies A/B separation and an empty result for an unknown merchant. The envelopes do not masquerade as Shiprocket/Delhivery API responses. `originalDocumentBytes` and `originalDocumentChecksum` are exported for exact-byte shared storage/download tests. File upload source identity remains the foundation's file position; compound business references remain evidence inside payloads.

Financial helpers require an explicit tenant/provider/account scope. Joins on a charge, collection, batch or document ID resolve only inside that scope. `financialRowsForScope` retains one exact repeated observation per scoped ID and rejects conflicting observations for review; no financial version is silently selected as authoritative. E10 supplies colliding charge IDs from two merchants and exact/conflicting duplicates; E12 supplies colliding collection/batch IDs from another merchant. Per-account totals stay separate. The ₹541.80 synthetic merchant A cohort sum describes two fixture account totals and is not an accounting posting or authority decision.

## Analysis limits and future merchant authorization

The data contains two merchants and reused native identifiers to exercise isolation. Comparisons group AWBs only within one merchant and carrier; no automatic link is adopted even for a unique pair. Forward-parcel performance uses one booking source so direct carrier duplicates do not inflate the cohort. Reverse logistics and replacements are excluded from that forward cohort.

E06 is descriptive only. Small convenience samples, different carriers/services/regions/payment methods/weights, open-case censoring and uncertain source completeness prohibit courier recommendations. The report retains denominators rather than silently excluding unsuccessful/open cases.

Actual merchant evidence requires separate consent, validated account scope, supported read access, necessary regional/financial/document authorization, a known complete observation period, and the foundation security/retention boundaries. Reports should retain **documented only**, **unavailable** or **access blocked** classifications wherever an authorized source cannot be collected. Do not replace a missing API with scraping, infer customer conduct from NDR, mark return goods saleable, count delivery as COD bank receipt, infer fees from wallet recharges, or fabricate historical imports from known AWBs.
