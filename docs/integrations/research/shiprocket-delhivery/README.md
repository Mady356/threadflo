# INT-RESEARCH-06: Shiprocket and Delhivery

Fixture-only implementation based on foundation `d5d4462969862c7f8bd4ca2fed9d52edaf62201b`, contract v1. No merchant connection, operational record, hosted migration, purchase or deployment is authorized or performed by this work.

## Review map

- [Shiprocket API and dataset dictionary](shiprocket-api.md)
- [Delhivery API, historical limits and MCP discovery](delhivery-api.md)
- [E01–E15 executable evidence](experiments.md)
- [Merchant authorization and shared-contract handoff](authorization-and-handoff.md)
- [Verification and Explorer evidence](verification.md)
- [Proposed Brain update](brain-update.md)

The adapters are registered with the existing synthetic-provider gate. They intentionally allow only `shiprocket.synthetic.test` and `delhivery.synthetic.test`; documented production hosts are reference constants, never reachable through these manifests. Transport injection supplies synthetic responses. Ordinary Explorer provider actions have no logistics transport in the foundation: use the logistics review runner for collection, then inspect the collected data in the unchanged Explorer. This is an explicit integration limitation, not evidence of a live connector.

`synthetic: true` describes implementation validation. Official API availability is **documented only**, even when its response shape passes fixture tests. No capability is **live verified**. A missing API in the reviewed public documentation is **unavailable in this implementation**, not a claim that the provider has no private or contracted API. Merchant-only schemas, permissions, history and pricing remain **access blocked** pending consent. The five evidence classifications are synthetic verified, documented only, unavailable, access blocked and live verified.

## Coverage matrix

| Required domain | Shiprocket | Delhivery | Evidence / remaining limit |
|---|---|---|---|
| A Account/configuration | Shipment company scope, channel and pickup-location reads; wallet snapshot | Known-AWB Client scope when exposed | Synthetic verified; API-only token privilege introspection and full contracted configuration access blocked |
| B Shipment identity | Orders, shipments, carrier AWB and company; separate parcels | AWB plus Client and reference number | Synthetic verified; order IDs never universal parcel IDs |
| C Products/packages | Native product/SKU, quantity, value, dimensions/weight fields retained when returned | Tracking response package fields retained when returned | Synthetic verified; field population and units need merchant evidence |
| D Tracking history | Shipment discovery plus tracking reads | Explicit known-AWB cohort tracking | Synthetic verified; arrays preserve duplicates/order/native timestamps; no unobserved scan reconstruction |
| E NDR/RTO | Read NDR and native shipment/tracking states | Native tracking claims; no NDR action | Synthetic verified; courier claims remain claims, not customer facts |
| F Returns/replacements | Return list and explicit source links | Known reverse AWBs only | Synthetic verified; no inferred physical receipt, QC, replacement or saleability |
| G Actual costs | Shipment fields and weight discrepancies where exposed | No implemented billing API | Synthetic export analyses; quote, billed component, tax, credit and overlap evidence remain separate |
| H Weight disputes | Discrepancy read; native assessed/charged fields | Export fallback investigation | Synthetic verified for declared API shape and export analysis; merchant dispute documents access blocked |
| I COD | COD order amount does not establish collection, remittance or bank receipt | Tracking delivery does not establish COD settlement | Synthetic export reconciliation; complete remittance/UTR API unavailable in adapters |
| J Wallet/billing | Balance and statement snapshot; no invented ledger pagination | No implemented wallet REST read | Synthetic export reconciliation; recharge never automatically expensed |
| K Original documents | No documented, isolated original freight-document retrieval enabled | No isolated POD/invoice endpoint enabled | Exact synthetic binary upload/download verified through shared document store; provider originals access blocked |

See the provider documents for endpoint-specific sources, scopes, pagination, history, deletion, consistency, sensitive paths and response dictionaries. See the experiment document for numerical outcomes; these are intentionally synthetic and cannot support merchant performance or courier recommendations.

## Relationships and duplicate evidence

Source identity is `(tenant, provider, external account, dataset, native object type, native id)`. Shipment IDs, order IDs, channel order IDs, AWBs, package IDs and client IDs remain different references. A shared AWB is a comparison candidate only after account/carrier/custody scope is checked. A direct Delhivery merchant account is not presumed to own a Shiprocket-booked AWB. An aggregator's delivery observation and a carrier's observation may describe one parcel without being the same source record.

Charge overlap requires explicit billing relationship evidence. A carrier observation may substantiate an aggregator's billed freight; it is not automatically a second merchant expense. Estimates, original debit, additional weight adjustment, RTO/reverse freight, taxes, refunds and credit notes retain their own amount, currency, basis and source reference. Ambiguous candidate matches remain unresolved. No automatic merge, stock adoption, financial posting or predictive model exists.

Timestamps are source event time, source update time and retrieval time, each with its native timezone/precision. A scan array is observed evidence, not necessarily a complete event log. Reverse pickup after successful delivery differs from failed-delivery RTO. Courier return-delivered status does not establish Threadflo physical receipt or QC.

## Further carrier discovery

The [official Shiprocket courier list](https://apidocs.shiprocket.in/) names Blue Dart, DTDC, Xpressbees and others with separate service IDs (for example surface versus reverse). Preserve both provider-native ID and label; names alone cannot identify a stable service. The [carrier integrations page](https://www.shiprocket.in/carrier-integrations/) also describes partner tracking and service differences. These are documented only; the fixture carrier labels are not a measurement of present account availability.

Aggregator evidence can supply booking, channel reference, selected service and its own billing. A future direct adapter would add value only if authorized samples demonstrate richer scan reasons/times, POD, package relationships, direct-account costs, weight evidence or missing history. Account entitlements, overlap rates and field completeness have not been measured. No additional courier adapter is built, and no carrier ranking is produced.

## Cost and history

No paid provider calls or new runtime dependencies were used. API charges, plan entitlements, retained history and export fees are not verified for any merchant. Shipping rate quotes are neither API subscription costs nor actual billed freight. Delhivery's documented conventional tracking limits are recorded in its provider document; no unlimited throughput or history is claimed. Fixture timings measure local software only. Repeated snapshots detect observed changes; absent records are never deletion proof.

Reviewed Brain context: Start Here, Engineering, Decisions, INT-RESEARCH-01–06, and the source-faithful handover/physical-stock boundaries. The accepted INT-RESEARCH-06 boundary explicitly preserves physical receipt/QC authority, separate delivery/collection/remittance/bank facts and ambiguous overlaps. INT-CORE-003 remains open.
