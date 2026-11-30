# Normalization architecture

## Reused, not rebuilt

| Need | Reused from | Owner |
| --- | --- | --- |
| Collection, pagination, read-only HTTP, account binding | `lib/research/adapters/{shopify,razorpay,shiprocket}.ts`, `createGuardedHttp` | Agent 1 |
| Envelope shape and validation, ack decision | `lib/research/delivery.ts` (`buildEvidenceEnvelope`, `validateEvidenceEnvelope`, `ackDecision`) | Agent 1 |
| Lossless JSON, payload hash, masking marker | `lib/research/json.ts`, `lib/research/sensitive.ts` (`isMaskedValue`) | Agent 1 |
| `NormalizedRecord`, validation | `lib/canonical/normalize.ts` | Agent 2 |
| Presence, money, quantity | `lib/canonical/presence.ts`, `money.ts` | Agent 2 |
| Identity keys | `lib/canonical/identity.ts` (`completeIdentityKey`, `identityKeyMaterial`, `duplicateSkuGroups`) | Agent 2 |
| Quantity kinds, Shopify quantity mapping, calculators | `lib/canonical/measures.ts` | Agent 2 |
| Links, allocations | `lib/canonical/links.ts` (`proposeLink`, `addAllocation`) | Agent 2 |
| Projection receipts, current selection, deletion plan | `lib/canonical/projection.ts` | Agent 2 |
| Connect consumer gaps and evidence grade | `lib/canonical/connect-delivery.ts` (`connectGaps`, `evidenceGrade`) | Agent 2 |
| Shiprocket regression fixture | `scripts/research/shiprocket-fixtures.ts` | Agent 1 |

No shared contract was redefined. Where the contract lacks something, the gap is listed in [10-remaining-work.md](10-remaining-work.md) and the code keeps the conservative reading.

## One normalizer, one source version

`Normalizer = { id, version, provider, objectTypes, normalize(source, normalizedAt) }`, in `lib/provider-normalizers/common.ts`.

- Input is one Connect source version: the `evidence_source` row plus its envelope (`SourceEvidence`).
- Output is `{ records: NormalizedRecord[], issues: NormalizationIssue[] }`.
- A normalizer reads only its own payload. It does not look up the shop's currency, another provider, or another record. That is why, for example, Shopify variant prices stay as source text (the product payload has no currency) and Shopify line amounts have `financialBasis: "unknown"` (the shop's `taxesIncluded` setting is a different record).
- Ids are `<provider>.<api>.<object>`, for example `shopify.admin-graphql.order`. Versions are semver. Changing an output changes the version.

### The emitter

`emitter(source, normalizer, normalizedAt)` builds each record, and so carries the provenance:

| Preserved | Where |
| --- | --- |
| Provider, stable account | `provider`, `providerAccountId`. Canonical provider family via `CANONICAL_PROVIDER` (C2) |
| Native record identity, dataset and parent scope | `identity` from `completeIdentityKey`; `datasetKey` on the record is the producing dataset |
| Source record version | `sourceVersionId` (Connect `versionId`), `sourceRecordVersion` |
| Observation | `collectedAt` (envelope `observedAt`). The observation id is the delivery's `observationId` |
| Normalizer version | `normalizerId`, `normalizerVersion` |
| Original evidence reference | `originalRef.sourceVersionId`. Unmapped fields stay reachable in Connect through it |
| Source created and updated times | `occurredAt` (business time when stated), `sourceUpdatedAt` (envelope, never copied from `observedAt`) |
| Currency, units | `currency`; quantities in `{ amount: bigint, scale, unit }` |
| Completeness | Envelope `completeness`, plus per-record flags (`lines_complete`, `levels_complete`, `variants_complete`) |
| Evidence classification | `evidenceQuality`, and `attributes.evidence_synthetic = "true"` for fixtures (C1) |
| Financial and inventory measurement basis | `financialBasis`; `quantityKind`; `attributes.measurement` |

Every record is passed through `validateNormalizedRecord`. A record that fails is not emitted. The failure becomes an issue.

### Presence

`field(parent, key)` returns the source state, and the emitter turns it into a `Presence`:

| Source | Presence |
| --- | --- |
| Key absent | `missing` |
| JSON null | `provider_null` |
| Connect mask (`‹masked …›`) | `withheld` |
| Present but not interpretable (bad decimal, scale exceeded, unknown currency) | `unknown`, plus an issue |
| Not meaningful for this record (COD amount on a prepaid shipment) | `not_applicable` |
| `0`, `"0.00"`, or an empty list Shopify returned | `value` zero |

Nothing converts a non-value to zero.

### Money and quantity

- Shopify decimal strings go through `parseDecimalToMinor`. `"1180.00"` becomes `118000n`. `"10.005"` at exponent 2 is rejected (`scale_exceeded`).
- Razorpay integers go through `parseIntegerMinor`, including `RawNumber` values beyond 2^53.
- Exponents come from a small ISO 4217 table. An unknown currency stays `unknown`. It is never defaulted.
- Shopify money uses `shopMoney` (the merchant's books). Presentment currency is left in the original.
- Quantities are integer units, scale 0, unit `unit`. Shopify does not say what a unit is.

### Issues and the review path

`NormalizationIssue = { sourceVersionId, objectType, nativeId, normalizerId, normalizerVersion, path, reason }`. Issues are stored in the destination with the delivery id, provider and account, and they are de-duplicated per source version, path, reason and normalizer version. Because the original stays in Connect, a fixed normalizer version can replay the same source version. Reasons in use:

`payload_not_object`, `payload_id_differs_from_native_id`, `identity_<reason>`, `contract_<reason>`, `currency_not_stated`, `currency_exponent_unknown:<ccy>`, `money_rejected:<reason>`, `quantity_not_integer`, `quantity_name_unmapped`, `levels_missing`, `money_bag_without_shop_money`, `mixed_currency`, `tracking_unavailable`, `scans_missing`, `no_canonical_kind:<object>`, `no_normalizer_for_object_type`, `source_version_conflict`.

## What normalization does not do

| Rule | How it holds |
| --- | --- |
| No merging of providers | Each normalizer sees one payload. Cross-provider ids become `referencedKeys` with `semanticsEstablished: false` |
| No authority decisions | No normalizer imports `authority.ts`. Reports name no authority policy |
| No operational stock | Inventory becomes `inventory_snapshot` with `attributes.measurement = provider_app_quantity_not_physical_count`. A test checks that the module never names `inventory_units`, `apply_stock_delta` or Supabase |
| No native sales | Shopify orders stay `commerce_order`. Shiprocket orders carry `order_role: shipping_aggregator_order` and are never summed as sales |
| No invented values | See the presence table |
| No unverified relationship treated as verified | Normalizers only state references. Links are made later ([06](06-reconciliation-scenarios.md)) |
