# Razorpay mapping

Adapter `razorpay.research` 0.2.0, REST v1. Canonical provider `razorpay`. Identity scope `account`. Normalizer version `1.0.0`. Code: `lib/provider-normalizers/razorpay.ts`. All amounts are integer minor units. The adapter refuses anything else.

## Datasets

| Object type | Output | Identity |
| --- | --- | --- |
| `payment` | `payment` | `id` |
| `qr_payment` | `payment` | Connect native id `[qr_id, payment_id]` |
| `refund` | `refund` | `id` |
| `settlement` | `settlement` | `id` |
| `settlement_entry` | `settlement_allocation` | `[settlement_id, type, entity_id, currency]` |
| `order`, `dispute`, `payment_link`, `qr`, `invoice`, `subscription` | Issue `no_canonical_kind:*` | — |

## Field-level provenance

### `payment`

| Canonical | Source | Notes |
| --- | --- | --- |
| `occurredAt` | `created_at` (epoch seconds) | |
| `currency` | `currency` | |
| `financialBasis` | — | `unknown`. Whether tax is inside a capture belongs to the order |
| `money.amount` | `amount` | gross |
| `money.amount_refunded` | `amount_refunded` | |
| `money.fee` | `fee` | Includes GST on the fee |
| `money.fee_tax` | `tax` | The GST part of `fee` |
| `attributes.payment_status` | `status` | As sent |
| `attributes.capture_stage` | `status`, `captured` | `failed`, `captured` (status captured or refunded, or `captured: true`), `authorized`, `created`, `unknown` |
| `attributes.method`, `refund_status`, `error_code`, `error_reason` | Same names | |
| `referencedKeys` | `razorpay_order` = `order_id`, `razorpay_invoice` = `invoice_id` (established); `shopify_order` = `notes.shopify_order_id` (**not established**) | |

What each stage is:

| Stage | Meaning in reports |
| --- | --- |
| `authorized` | Not cash. Listed under unmatched payments with its stage |
| `captured` | Cash at the gateway. Allocatable to an order only through a verified link |
| `failed` | Never counted. `fee` and `tax` are usually `provider_null` |
| refund | A separate `refund` record. Never a negative payment |
| Gateway settlement | A `settlement`. Not a bank deposit |
| Verified bank receipt | Not available from any collected dataset. Always `insufficient_evidence` |

### `refund`

`money.amount` = `amount`. `referencedKeys.razorpay_payment` = `payment_id` (established: the same merchant account). `attributes.refund_status` = `status`. `attributes.refund_source` = `payment_gateway`.

### `settlement`

| Canonical | Source |
| --- | --- |
| `money.amount` | `amount` (net) |
| `money.fees`, `money.fee_tax` | `fees`, `tax` |
| `attributes.settlement_status` | `status` |
| `attributes.bank_reference_reported` | `true` / `false` from whether `utr` is present, or `withheld` when it is masked. The UTR itself is not copied |
| `attributes.bank_receipt_verified` | Always `not_verified` |

### `settlement_allocation`

`money.amount`, `credit`, `debit`, `fee`, `fee_tax` from the same names (`tax` → `fee_tax`). `attributes.entry_type` (`payment`, `refund`, `adjustment`, …), `entity_id`, `settled`, `on_hold`, `settled_at`, `credit_type`. `referencedKeys`: `razorpay_settlement`, `razorpay_payment`, `razorpay_refund`, `razorpay_dispute`, `razorpay_order`, all established within the account.

## Unmapped fields and limitations

- The adapter already drops customer, card, bank, VPA and every note except a well-formed `shopify_order_id`.
- `settlement_utr`, `order_receipt`, `receipt` are sensitive and are not copied.
- Razorpay orders (`attempts`, `amount_due`): no canonical kind for a payment intent. Attempts are visible as separate `payment` records on the same `razorpay_order` reference.
- Disputes and chargebacks: no kind. `netCaptured` accepts chargebacks, but there is no normalized source for them yet.
- Collection windows are 31 days and settlement reconciliation is per UTC day. Coverage must state the window.
- Created-date windows are not change capture, so `sourceUpdatedAt` is null. Current state is `collection_order_only` for Razorpay subjects, and the report coverage says so (`collectionOrderOnly`).
