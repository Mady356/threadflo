# 06 — Product-image ingestion contract

Module: `lib/vision/category/product-images.ts`. Schema: `threadflo.product-image.v1`.

**This module never fetches.** Retrieval is Agent 1's Connect `fetchDocument`, which returns a `DocumentResult` (`filename`, `mediaType`, exact `bytes`, optional provider `checksum`) after Connect's consent, egress allowlist and retention checks. Product and variant association is Agent 5's external identity. Vision admits what arrives and records what it can verify.

## Input

| Field | From |
|---|---|
| `businessId`, `connectionId`, `provider` | Connect |
| `productExternalId`, `variantExternalId`, `mediaExternalId` | Agent 5 identity keys, unchanged |
| `sourceHost` | Connect egress record. Host only; signed query strings are never stored or hashed |
| `position`, `retrievedAt` | Connect |
| `consent` | Connect consent record: `consentId`, `purposes`, `revokedAt`, `retentionDays`, `modelTraining: false`, `crossTenant: false` |
| `DocumentResult` | Connect |

## Admission rules (all tested)

| Rule | Refusal |
|---|---|
| Purpose `catalogue_image_intelligence` granted | `consent_purpose_missing` |
| Consent not revoked | `consent_revoked` |
| No training, no cross-tenant use | `consent_scope` |
| Retention set | `retention_required` |
| Host on the caller's allowlist (exact match) | `host_not_allowlisted` |
| JPEG, PNG or WebP | `media_type` |
| 1 byte to `MAX_FILE_BYTES` (10 MB) | `size` |
| Provider checksum verified when present | `checksum_mismatch` |
| Decodes, and the decoded format equals the declared type | `undecodable`, `content_type_mismatch` |

## Output: `ProductImageRecord`

- `sha256`, `byteLength`, `mediaType`, `width`, `height`, `originalPreserved: true` — the original bytes are stored once by the caller in the evidence store keyed by `sha256`.
- `associations[]` — every provider/product/variant/media occurrence of these bytes.
- `consentIds[]`, `retainUntil` — the latest retention among associations.
- `quality` — `usable`, `issues` (`blur`, `low_resolution`), `blurVariance`.
- `view` — `{ id: null, protocolId: null, verified: false }` at admission.

**Duplicate detection.** Exact: same `sha256` within the same business merges associations and does not store bytes again. The index is keyed by `(businessId, sha256)`; another tenant's identical photograph is never revealed or linked. Near-duplicate: DINOv2 similarity in 07, never automatic.

**Views.** `assignView` accepts only views in the protocol. A classifier may set an unverified view; a person verifies; a classifier cannot overwrite a verified view.

**Coverage.** `coverageReport(protocol, productExternalId, images, metadata)` returns images, usable images, unclassified images, views present, missing required and optional views, per-attribute standing, and `suggestedViews` (which missing view would turn the most attributes from insufficient to supported). This is the report Palitu would see before being asked for any new photograph.

## Shopify specifics for Agent 1 and Agent 5

- Today's Shopify adapter keeps `media … image { url }` only. A `fetchDocument` for `MediaImage` is needed, with `cdn.shopify.com` added to the Connect endpoint allowlist as a document rule.
- Shopify image URLs carry version query strings. Hash the bytes, not the URL.
- Incremental updates: a changed `MediaImage` id or bytes produces a new record or association; vision jobs run only for new `sha256` values.
- Alt text is marked sensitive in the Shopify manifest and is not used here.

## Not done

No merchant account was accessed, no protected photograph downloaded, no live provider contacted. Tests generate their own PNG bytes.
