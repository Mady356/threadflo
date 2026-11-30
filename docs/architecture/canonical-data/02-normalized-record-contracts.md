# Normalized record contracts

Contract `1.0.0`, type `NormalizedRecord` in `lib/canonical/normalize.ts`. A normalizer restates one source version. It does not merge providers and it does not write an operational ledger.

## Envelope

Every normalized record carries:

| Field | Meaning |
| --- | --- |
| `contractVersion` | `1.0.0` |
| `kind` | One of the kinds below |
| `businessId`, `provider`, `providerAccountId` | Tenant and account. Not connection id |
| `datasetKey`, `objectType` | The dataset that produced the record |
| `identity` | A complete identity key, or null when the identifier is missing. Null is allowed only for a party record that will be matched later; other kinds fail validation |
| `referencedKeys` | Other identifiers mentioned by the record. Each says whether its scope is established. A reference is not the record’s identity |
| `occurredAt` | When the business event happened, if the provider says so |
| `sourceUpdatedAt` | When the provider says the record changed |
| `collectedAt` | When Connect observed it |
| `normalizedAt` | When this normalizer ran |
| `sourceVersionId` | Connect `record_versions.id` |
| `sourceRecordVersion` | Provider version token, when one exists |
| `normalizerId`, `normalizerVersion` | The function that produced the row |
| `currency`, `timezone` | Null when the source did not say |
| `financialBasis` | `tax_inclusive`, `tax_exclusive`, `unknown`, or `not_applicable` |
| `completeness` | The research contract’s `partial`, `summary`, `detail`, `document` |
| `evidenceQuality` | `source_native`, `file_import`, `manual_entry`, `threadflo_operational` |
| `originalRef` | Always the same `sourceVersionId`. This is how unmapped fields remain reachable |
| `money`, `quantity`, `attributes` | Maps of `Presence` values |
| `quantityKind` | Required for `inventory_snapshot` |

`occurredAt`, `sourceUpdatedAt` and `collectedAt` are not interchangeable. Current-state selection uses `sourceUpdatedAt` when it exists, and it labels `collection_order_only` when it does not. See [09-projection-lifecycle.md](09-projection-lifecycle.md).

## Presence

`lib/canonical/presence.ts` distinguishes:

| State | Meaning |
| --- | --- |
| `value` | The provider gave a value. Explicit zero is a value |
| `provider_null` | The provider sent JSON null |
| `missing` | The field was not in the payload |
| `unknown` | The field was present and could not be interpreted |
| `withheld` | Removed because it is sensitive or outside consent |
| `not_applicable` | The field does not apply to this kind |

`requireValue` throws on every state except `value`. No calculator in `lib/canonical/measures.ts` replaces a non-value with zero.

## Money and quantity

Money is `{ minor: bigint, currency, exponent, basis }`. `parseDecimalToMinor` accepts a decimal string and rejects exponent notation and extra fractional digits. `parseIntegerMinor` accepts an integer string only. Razorpay amounts stay in the integer minor units the adapter already demands. Basis is `gross`, `net`, `fee`, `tax` or `unknown`. Adding two amounts requires the same currency, exponent and basis.

Quantity is `{ amount: bigint, scale, unit }`. Pieces use scale 0. A scale-3 metre quantity stores thousandths of a metre. Floating point is rejected.

Negative money is rejected except on `accounting_voucher`, where Tally’s signed amounts are a provider fact. A refund is a `refund` record, not a negative payment. `validateNormalizedRecord` rejects `negative_means_refund`.

## Kinds

Each kind preserves the provider’s meaning.

| Kind | What it is | What it is not |
| --- | --- | --- |
| `commerce_order` | A commerce order and its commercial totals | A Tally voucher, a payment, or a `sales_visit`. A Tally payload with this kind fails validation |
| `commerce_line` | One line: variant reference, SKU as a merchant code, quantity, unit price | A stock movement |
| `catalogue_product` | An external product or design | A Threadflo `products` row |
| `catalogue_variant` | An external variant, including Shopify `ProductVariant` / `InventoryItem` | Operational stock |
| `inventory_snapshot` | One named quantity at a location and time | A physical count, unless `quantityKind` is `physical` |
| `payment` | A capture attempt | An order, a settlement, or a bank receipt |
| `refund` | Money returned | A negative payment |
| `settlement` | A gateway settlement batch | A verified bank receipt. `bank_receipt_verified = assumed` fails validation |
| `settlement_allocation` | One settlement line: payment, fee, tax or adjustment | Proof the payment belongs to an order |
| `shipment` | A booking or parcel | Physical delivery. `delivered = booked` fails validation |
| `tracking_event` | One scan or checkpoint | The shipment itself |
| `return_record` | A customer return, RTO or exchange, named in attributes | An operational `sales_return` |
| `accounting_voucher` | A Tally or Zoho voucher, including a daily summary | A commerce order |
| `expense` | A classified cost | A payment gateway fee, unless the source really is an expense voucher |
| `ad_daily` | Spend and reported outcomes for one day and one ad object | An independently verified sale. `attributes.attribution` is required and may be `unknown` |
| `party` | A customer or supplier as a source described them | A copied profile. Contact values are withheld or reduced to a party key before they reach `canon` |
| `purchase_document` | A supplier bill or purchase order from a source | A posted Threadflo purchase |

## External keys and references

The record’s own identity uses the dataset descriptor:

- Shopify orders: scope `account`, field `id`, opaque GID (`lib/research/adapters/shopify.ts`).
- Tally masters: scope `account`, GUID. Tally bills and batches: scope `parent`, external id qualified by the parent GUID (`lib/research/adapters/tally.ts`).
- Razorpay payments: scope `account`, id. Settlement reconciliation rows: composite of settlement, type, entity and currency. QR payments: parent QR id plus payment id (`lib/research/adapters/razorpay.ts`).
- Meta insights: scope `dataset`, composite of account, level, window and definition hash (`lib/research/adapters/meta-ads.ts`).
- Delhivery: AWB scoped to the authorized account. An order number is a reference, not the shipment identity.

Referenced keys, such as a Razorpay note containing a Shopify GID or a Shiprocket channel order id, are stored on `referencedKeys` with `semanticsEstablished: false` until a rule version has proven that scope. They are match inputs, not identities.

## Currency, units, time, completeness

- Currency is an ISO code when the source sent one. It is null when the source did not. It is never defaulted to INR.
- Timezone is the source’s stated zone, or null. Instants used by projection and authority are UTC `Z` strings. `resolveAuthority` and `applyObservation` reject anything else.
- Financial basis stays `unknown` until the normalizer can show whether tax is inside the total. Tax-exclusive revenue is then `insufficient_evidence`, not a guess.
- Completeness is copied from the source record. A `summary` list page is not upgraded to `detail` by filling gaps with zeros.
- Evidence quality `file_import` marks spreadsheets and unsupported ERPs. Those records use the same envelope, with provider `file`.

## Idempotency

Re-running a normalizer on an unchanged source version and the same normalizer version returns the same payload hash and does not create a second business event. The projection receipt key is `(businessId, sourceVersionId, normalizerId, normalizerVersion, payloadHash)`. A hash change for an existing source version id is `source_version_conflict` and does not move current state.
