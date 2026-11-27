# INT-RESEARCH-06: logistics research completion

PR [#46](https://github.com/Mady356/threadflo/pull/46), branch `codex/research-shiprocket-delhivery`, now integrates reviewed foundation `dd2622ab10237f0591039d7d216effeafe3affe5`. The frozen adapter contract remains v1. Genuine provider request construction and parsing are separate from synthetic fixtures. **No live merchant evidence exists.** The shared authorization/egress gates remain closed.

## Implemented code and review map

- `lib/research/adapters/shiprocket.ts`: genuine `shiprocket` on `apiv2.shiprocket.in`, plus local `synthetic.shiprocket` on a `.test` host using the same parser.
- `lib/research/adapters/delhivery.ts`: genuine `delhivery` on `track.delhivery.com`, plus local `synthetic.delhivery`; only report-authorized AWB cohorts, never invented account-wide enumeration.
- `lib/research/adapters/logistics-reports.ts` and `logistics-report-fields.ts`: seven report interpretations, explicit mappings and source-preserving, masked derivatives. No independent storage or operational normalization.
- `lib/research/logistics-report-ingestion.ts`: authorized original intake, report interpretation and report-partition enrollment through shared file storage and the standard worker queue.
- `lib/research/shiprocket-enrollment.ts` and `scripts/research/shiprocket-enroll.mts`: transient worker login; passwords never enter stored operations or connection credentials.
- `scripts/research/logistics-dev.mts`: disposable database with separate web/collector processes; the **standard** `research-worker.mts` performs ordinary Explorer operations. Provider connections are not pre-seeded.

Details: [Shiprocket endpoints/auth/history](shiprocket-api.md), [Delhivery discovery/MCP/finance](delhivery-api.md), [report mechanisms and interpretation](reports.md), [E01–E15 matrix](experiments.md), [verification and screenshots](verification.md), [authorization/shared handoff](authorization-and-handoff.md), [proposed Brain update](brain-update.md).

## Shiprocket dataset matrix

All genuine API availability below is **documented only**; request/parser behavior is **synthetic verified**. No row is live verified. Each manifest descriptor states account identity, pagination, history, completeness, incremental/deletion semantics and consistency; sensitive paths are declared on the adapter.

| Dataset | Implemented read mechanism | Coverage and limits |
|---|---|---|
| Orders | `/v1/external/orders`, numeric pages | Native order/channel references and nested products/parcels. No universal shipment identity. Archived details may require original date. |
| Shipments | `/shipments`, `/shipments/{id}` | Native shipment/company/AWB, package fields and reported charges. Date range is AWB-assignment based, at most 30 days. |
| Tracking | Enumerate accessible shipments, then `/courier/track/shipment/{id}` | Native arrays, duplicate/out-of-order scans and missing tracking preserved. Exposed IDs/AWBs must match requested parcel. |
| Returns | `/orders/processing/return` | Return-order data and exposed forward links; documented page cap, no invented replacement links. |
| NDR | `/ndr/all` | Provider reasons/attempt evidence only; no NDR actions or independent customer-behavior claims. |
| Channels | `/channels` | Account-visible native channel configuration; multiple stores remain channel scoped. |
| Pickup locations | `/settings/company/pickup` | Authorized pickup/return location fields; page cap and user restrictions apply. |
| Wallet balance | `/account/details/wallet-balance` | Current balance only, never a transaction ledger. |
| Statement balance | `/account/details/statement` | Current balance singleton under October documentation correction; no legacy fake date/pagination support. |
| Weight discrepancies | `/billing/discrepancy` | Native applied/charged weight and applied/charged forward/RTO fields when exposed; default recent window and page cap. Dispute documents/outcomes not guaranteed. |

Unbounded genuine history reads report partial coverage rather than a complete merchant history. Explicit ranges are bounded source windows, not a global snapshot or guaranteed retention. Empty intermediate pages, inconsistent pagination, capped/truncated responses, unavailable endpoints and access denial are distinguished. Full-range comparisons use current version-pinned observations; a completed date window is not promoted to the foundation's last complete **full** scan.

Authentication: documented API-user login returns a bearer token and a company ID separate from API-user ID. The worker enrollment helper checks that identity, then queues token-only validation. No invented refresh grant. Revocation uses the documented auth logout response. Dedicated/restricted API users are preferred, but complete read-only privilege introspection is not established; an explicit approved broader-token exception reference is mandatory. Empty-account token enrollment remains blocked when the standard validation path cannot independently repeat company proof.

## Delhivery dataset and historical-discovery matrix

| Dataset/mechanism | Implementation | Verdict |
|---|---|---|
| Report-authorized AWB tracking | Supported B2C tracking path, batches at most 50, explicit account/client and token authorization references | Genuine parser implemented; synthetic verified. Returned Client is checked if exposed, never fabricated as a required field. |
| Shipment history from merchant reports | Existing original upload → reviewed column mapping → source-row AWBs → bounded partitions → standard worker enrichment | Practical implemented workflow. Original hash, period, account, timezone, currency, row references and coverage travel with each observation. |
| Conventional account-wide REST enumeration | No supported complete account/date enumeration verified in reviewed public B2C references | Unavailable in this adapter. Known AWBs and report rows are not proof of complete merchant history. |
| Official report/export or enterprise access | Public report/listing download mechanisms documented; enterprise account-specific rights and historical limits require samples | Documented only/access blocked. No private dashboard scraping or guessed endpoints. |
| Delhivery One MCP search | Official shipment/order search and scan-history operations discovered alongside operational exception updates | Discovery only. Tool schemas, identity, pagination, retention, financial scope and read isolation are not approved for execution. |

Historical discovery is therefore **report based and explicitly bounded**, not an API-wide historical importer. The supported workflow refuses arbitrary cohort JSON submitted through generic connect, wrong tenant originals and mismatched consent. Each partition reconnect and collection is serialized against queued/running imports; connection epochs fence old queued/interrupted runs. Multiple partitions do not silently become a single complete-history scan. Missing AWBs remain missing; source absence is never deletion.

## Financial API versus report coverage

| Required evidence | Shiprocket API | Delhivery conventional API | Implemented report path |
|---|---|---|---|
| Estimates / final forward, reverse, RTO freight / COD fees / surcharges / taxes | Preserve native shipment/discrepancy fields where exposed; these do not establish final complete billing | Tracking and rate quotes do not establish final billing | Explicit freight and invoice-transaction mappings; keep estimates, charge components, adjustments and documentary overlap distinct |
| Declared/assessed/charged/volumetric weight and dimensions | Discrepancy/parcel fields where exposed, missing measurements retained | No implemented complete weight-dispute read | Explicit units and measurements, additional charges, dispute/reference/resolution fields; missing evidence remains unavailable |
| COD order value / collection / outstanding / batch / deduction / payout date / UTR / failure | Order COD amount is not collection or settlement; complete batch API not established | Delivery/COD amount is not collection, remittance or bank receipt | COD remittance interpretation retains partial allocations/status/date/UTR/deductions as source claims |
| Wallet recharge / deduction / refund / credit / balance | Balance endpoints only | No implemented wallet-history REST interface | Wallet transaction interpretation; funding is not an incurred expense and charge references do not create extra expense |
| Original freight invoice / statement / credit note / POD | No isolated original-byte API route enabled | Document API catalogue exists, exact authorized route/host behavior not verified | Authorized originals use exact shared binary storage; CSV/XLSX/JSON can be interpreted explicitly. PDFs are retained, not parsed. |

[Report evidence metadata](reports.md) distinguishes documented downloads, dashboard-only concepts and unverified file availability **per provider and type**. No native export-column schema has been verified against an authorized original. All seven parsers therefore report `unverified_explicit_mapping`; realistic synthetic headers are not asserted as provider-native headers. Provider denied/unavailable evidence, unsupported formats/columns and absent generation timestamps remain explicit.

## Identity, custody and financial boundaries

Source identity remains `(tenant, provider, external account, dataset, native type, native id)`. Orders, shipments, AWBs, packages, channel orders, reverse shipments and replacements retain distinct references. A Shiprocket/Delhivery overlap is a review candidate, never an automatic link or extra customer delivery. A separate direct Delhivery account is not presumed to own aggregator-booked shipments.

The research retains source-reported charges without adopting an accounting expense. Estimates, original debit, weight adjustment, RTO/reverse freight, tax, refunds and credits are distinct evidence. Repeated scoped charge evidence counts once; conflicting versions require review. An aggregator bill and underlying carrier charge are not added as two merchant expenses. Delivery, cash collection, remittance and independently matched bank receipt remain different facts.

NDR reasons remain courier claims. RTO differs from a customer return after successful delivery. No courier return-delivered status creates physical receipt, QC, saleable inventory or an operational return. No sale, refund, payment, stock movement, prediction or recommendation is produced.

## Additional carriers and costs

The [official courier reference](https://apidocs.shiprocket.in/) and [partner descriptions](https://www.shiprocket.in/carrier-integrations/) document Blue Dart, DTDC, Xpressbees and other service variants. Preserve native carrier/service IDs with labels and account scope. Aggregator records may supply booking, channel reference, selected service, tracking and intermediary billing. A future direct adapter is justified only by authorized evidence of additional scans/reasons, POD, direct billing, weight proof, reverse-package relationships or missing history. No additional adapter is built and no carrier ranking is made.

No paid provider calls or new dependency was used. Merchant API/plan/export prices and contracted rates remain unverified. Local fixture timings are not provider performance/cost measurements. The branch is explicitly disabled in Vercel `git.deploymentEnabled`; no deployment, hosted migration or merge is part of this work.
