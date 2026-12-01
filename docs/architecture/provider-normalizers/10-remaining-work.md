# Remaining provider work and coordination items

The persistent pipeline resolved the items that blocked a local fixture journey. The record of those decisions is [persistent intelligence](../persistent-intelligence-pipeline/00-summary.md). The canon draft is still not in the operational migration chain.

## Coordination, as implemented

| # | Decision |
| --- | --- |
| C1 | Synthetic evidence is `file_import` with `evidence_synthetic` and `evidence_origin`. It is not `source_native`. `provider_report` stays `file_import` with `evidence_grade`. Merchant mode refuses synthetic evidence. |
| C2 | `CANONICAL_PROVIDER` remains the only adapter-id mapping. |
| C3 | Shiprocket uses its documented INR constant because the API sends no currency. No other provider gets that default. Mixed report currencies stay null. |
| C4 | A deterministic-looking key whose semantics are not established is a probabilistic candidate. It is never a verified link. |
| C5 | Objects with no canonical kind stay `no_canonical_kind` issues. Originals stay in Connect. Adding kinds is not this assignment. |
| C6 | Customers stay unmapped. There is no party HMAC. |
| C7 | The worker applies Connect 1.2 `privacy_purge` to the named consent. `acceptConnectEvent` is unchanged. |
| C8 | `synthetic_isolated` now persists through `canon.persist_projection` on the local draft schema and labels coverage synthetic. The schema is not hosted. |
| C9 | `notes.shopify_order_id` and `channel_order_id` stay candidates until a person establishes which shop they mean. |
| C10 | The worker checks envelope scope against `evidence_source`. Shopify inventory parent scope is still built in the normalizer. |

## Persistent projection

Done locally. `PostgresConnectTransport` calls the three restricted Connect functions. `PostgresDestination` commits through `canon.persist_projection`. `scripts/provider-normalizers/persistent-acceptance.mts` runs that path. See [04-acceptance.md](../persistent-intelligence-pipeline/04-acceptance.md). Hosting the draft still needs Agent 2's schema approval and a founder decision. That approval is not implied by the local run.

## Subsequent providers

| Provider | Next normalizer | Notes and limitations already known |
| --- | --- | --- |
| Delhivery | `delhivery.v1.shipment`, `.tracking` → `shipment`, `tracking_event` | AWB is the identity; an order number is only a reference (canonical 02). Reuse `shipmentStage`. Known-AWB cohorts only; no full listing |
| Tally | `tally.xml.voucher` → `accounting_voucher` (signed amounts allowed), masters → `party`, stock items → `catalogue_variant`, closing stock → `inventory_snapshot` kind `accounting` | Blocked on C10 for child vouchers. Daily summaries need `summarizes` links before sales can be combined |
| Meta Ads | `meta.insights.daily` → `ad_daily` with `attributes.attribution` | Dataset-scoped identity (account, level, window, definition hash). Platform ROAS is an observed fact |
| Zoho Books | invoices and bills → `accounting_voucher` / `purchase_document` | Same signed-amount rules as Tally |
| CSV / Excel | `file.<report_type>` normalizers over attested report rows → provider `file`, `evidenceQuality: file_import` | Use these for Shiprocket COD remittance, freight invoices and bank statements, where APIs do not provide them. Needs separate authorization per file type |

Where a provider cannot supply a dataset, the report states it in `missing`. Bank receipt, COD remittance and actual freight invoices are the current examples.
