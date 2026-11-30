# Shiprocket mapping

Adapters `shiprocket` and `synthetic.shiprocket` 0.2.0, external API v1. Canonical provider `shiprocket`. Identity scope `account` (the company). Normalizer version `1.0.0`. Code: `lib/provider-normalizers/shiprocket.ts`.

**Currency.** Shiprocket sends no currency field. Its external API documents domestic INR amounts. Records are stamped `INR` with `attributes.currency_basis = provider_documented_inr_no_currency_field`, and every report that uses these amounts says so. Agent 2's contract says currency is never defaulted. This is listed as coordination item C3: if Agent 2 rules it out, Shiprocket money becomes `unknown` and the amounts stay as source text.

**Time.** Shiprocket timestamps are local strings without a zone (`"2026-11-06 14:00:00"`). They are kept as text (`delivered_at_local`, `scanned_at_local`). They are not converted to UTC, and `occurredAt` stays null.

## Datasets

| Object type | Output |
| --- | --- |
| `shipment` | `shipment`; plus `return_record` (`rto_observation`, parent = shipment) when the stage is RTO |
| `order` | `commerce_order` with `order_role: shipping_aggregator_order` |
| `return_order` | `return_record` (`customer_return`) |
| `tracking_observation` | n `tracking_event` (`tracking_scan`, parent = shipment) |
| `ndr` | `tracking_event` (`ndr`, stage `delivery_attempted`) |
| `channel`, `pickup_location`, `wallet_balance`, `statement_balance`, `weight_discrepancy` | Issue `no_canonical_kind:*` |

## Stages

`shipmentStage(status, { isRto, isReturn })`:

| Stage | Shiprocket words |
| --- | --- |
| `booked` | NEW, AWB ASSIGNED, PICKUP SCHEDULED, PICKUP GENERATED, READY TO SHIP, MANIFEST GENERATED |
| `dispatched` | PICKED UP, IN TRANSIT, SHIPPED, OUT FOR DELIVERY, REACHED AT DESTINATION HUB |
| `delivery_attempted` | UNDELIVERED, NDR, DELIVERY FAILED (and every NDR record) |
| `delivered` | DELIVERED |
| `rto` | Any RTO… status, or `is_rto: true` |
| `return` | RETURN…, or `is_return: true` |
| `cancelled` | CANCELED, CANCELLED, CANCELLATION REQUESTED |
| `unknown` | Anything else. It is never guessed |

`attributes.delivery_outcome` feeds Agent 2's `rtoRate`: `delivered`, `rto`, `in_transit` (any other known stage), `unknown`. The contract's guard `delivered = booked` cannot occur, because booking is its own stage.

## Field-level provenance (`shipment`)

| Canonical | Source |
| --- | --- |
| `identity.externalId` | `id` (the parcel, never the order) |
| `referencedKeys` | `shiprocket_order` = `order_id`, `awb` = `awb`, `forward_shipment` = `forward_shipment_id` (established); `channel_order` = `channel_order_id` (**not established**: the shop is not stated) |
| `money.freight` | `freight_charges` |
| `money.cod_charges`, `rto_charges` | Same names |
| `money.charges_tax` | `tax` |
| `money.cod_amount` | `cod_amount` for COD shipments. `not_applicable` when prepaid |
| `attributes.stage`, `delivery_outcome`, `shipment_status` | See above |
| `attributes.courier`, `courier_id`, `awb`, `payment_method` | Same names |
| `attributes.delivered_at_local`, `shipped_at_local` | `delivered_date`, `pickup_date` |
| `attributes.cod_remittance` | `not_reported_by_dataset` for COD. Shiprocket's shipment API carries no remittance |
| `attributes.items` | `products[]` → `{sku, quantity}` |

Customer name, email, phone, address, `qr_code`, `pod` and `channel_data` are not mapped. The regression test runs the existing PII-bearing Shiprocket fixture and checks that none of those values appears in the output.

## Unmapped and limitations

- COD remittance batches, UTRs, wallet ledger, freight invoices and credit notes: not in the API. These need separately authorized exports (Agent 1's file intake) and a `file` normalizer.
- Weight discrepancies: kept in the original. There is no kind for a charge dispute.
- Courier reasons (`activity`, `ndr_reason`) are stored as `*_claim`. They are the courier's statements, not facts.
- Tracking scans have no provider id. Their identity is `[date, status, sr-status, occurrence]` under the shipment, so a repeated scan stays two scans. No scan is inferred when it is missing.
- An RTO parcel back at origin is not saleable stock (`saleable: unknown`).
