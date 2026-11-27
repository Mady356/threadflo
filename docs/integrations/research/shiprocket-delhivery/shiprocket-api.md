# Shiprocket: implemented fixture surface and official-reference findings

Research date: 27 November 2026. **No live merchant evidence.** Implementation is `synthetic_verified`; production API capability is `documented_only` unless the table says otherwise. The adapter intentionally declares `shiprocket.synthetic.test`, accepts only fixture tokens, and cannot target the production host. `apiv2.shiprocket.in` below is documentation, not an enabled connection.

## Source verification and uncertainty

Primary references inspected through current web search indexing:

- [Canonical Shiprocket API reference](https://apidocs.shiprocket.in/?version=latest).
- [Official API v1 developer portal](https://apidocs-test.shiprocket.in/api/v1/).
- [Official October 2026 documentation release](https://apidocs-test.shiprocket.in/releases/2026-10/).
- [Authentication guide](https://apidocs-test.shiprocket.in/guides/authentication/).
- [NDR guide](https://apidocs-test.shiprocket.in/guides/ndr-workflow/).
- [Official scheduled reports support page](https://support.shiprocket.in/support/solutions/articles/152000000844).

The new portal uses the provider's `apidocs-test.shiprocket.in` hostname. The release describes documentation corrections rather than a new production API version. Direct page-open requests to parts of that portal returned tool fetch errors (498); the dated, indexed official text remained readable. This is **documented-only evidence**, not a successful schema/permission/retention test. Where indexed October text corrects old parameter descriptions, this adapter chooses the narrower behavior and records the discrepancy for future authorized validation. Do not treat a third-party SDK or an endpoint name as proof of response coverage.

## Authentication and identity

The documented login is `POST /v1/external/auth/login` using an API user's email and password; subsequent requests use the returned bearer token. Public documentation describes roughly ten-day validity and re-login after expiry, without a refresh-token grant. The fixture helper performs that transient exchange, returns only `access_token` and the separately expected `company_id`, and never stores email/password. The helper's synthetic login input must match the fixture pattern. The manifest marks login solely as `purpose: auth`; there are no other POST rules.

Use a dedicated API user with the narrowest account-supported access. API-user restrictions can limit visible pickup locations and operations. No OAuth scopes or independently introspectable read-only token scope are claimed. A token may possess write privileges; the endpoint boundary therefore remains necessary.

The login `id` identifies an API user and must **not** silently become merchant company identity. This adapter verifies expected `company_id` using an authenticated shipment detail. It refuses a company mismatch and an account with no shipment from which to establish that evidence. This is a deliberate limitation requiring a separate supported identity method before any future empty-account connection. Connection identity and returned `company_id` are checked where exposed. The contract's tenant/provider/account/dataset scope retains separation even where two accounts reuse order IDs.

## Exact implemented read matrix

Every path below is relative to `/v1/external`. Unknown paths, extra query keys, production-host requests and GET bodies are rejected by the shared guard. Allowed keys are deliberately a subset of all documented filters.

| Dataset / detail | Read path | Allowed query keys | Scope and completeness |
|---|---|---|---|
| Orders | `GET /orders` | `page`, `per_page`, `from`, `to`, `updated_from`, `updated_to` | Native order ID; nested products and parcels are preserved; summary |
| Specific order | `GET /orders/show/{id}` | `date` | Numeric native order ID; detail. Generic `fetchRecord` cannot currently supply archive date |
| Shipments | `GET /shipments` | `page`, `per_page`, `from`, `to` | Native shipment ID; each parcel is distinct from its order; summary |
| Specific shipment | `GET /shipments/{id}` | None | Numeric shipment ID; detail, including company identity when present |
| Tracking | `GET /courier/track/shipment/{id}` | None | One original response per enumerated shipment ID; partial lifecycle evidence |
| Returns | `GET /orders/processing/return` | `page`, `per_page`, `from`, `to` | Native return order ID; source forward-link fields kept when present |
| NDR | `GET /ndr/all` | `page`, `per_page`, `from`, `to` | Native NDR ID; courier reasons retained as claims |
| Channels | `GET /channels` | None | Native channel ID; configuration collection, no fake pagination |
| Pickup / linked return locations | `GET /settings/company/pickup` | `page`, `per_page` | Native pickup ID; paged response uses `data.shipping_address` |
| Wallet balance | `GET /account/details/wallet-balance` | None | Current authorized balance; no transaction history |
| Statement balance | `GET /account/details/statement` | None | Conservative singleton balance; **not** a passbook importer |
| Weight discrepancies | `GET /billing/discrepancy` | `page`, `per_page`, `from`, `to` | Native AWB-record ID; preserve applied/charged weights and forward/RTO amounts |

No booking, cancellation, pickup request, NDR action, recharge, rate purchase, invoice generation, label generation, manifest generation, order export job or channel mutation is declared. Even POSTs labelled “print” or “export” remain excluded pending a verified pure-read contract. The provider's public API may support a function without it being safe or enabled in this phase.

## History, pagination and status semantics

- Pagination uses numeric positions and provider totals. Returned next URLs are never followed; the adapter constructs the next declared request. Inconsistent metadata or overlarge pages fail. Interrupted collection can retry the same page using shared checkpoints.
- October documentation describes a 100-page ceiling for returns, pickup locations and discrepancies. Reaching it with more data produces `truncated: true` and `hasMore: true`, allowing the foundation to mark the run partial. No full-history assertion is made.
- Shipment date filtering applies to AWB assignment, requires both dates, and supports at most a 30-day interval. Orders have different date semantics. The implementation requires explicit paired date bounds for range reads.
- Specific order retrieval for records older than one year may require the original order date. A full list does not establish indefinite archive coverage. The shared `fetchRecord(dataset,id)` shape has no date parameter, so the implementation does not pretend it can recover every archived record.
- Weight discrepancy listing defaults to a recent window in the new documentation. Use explicit authorized ranges where available. Missing old rows are not proof that no discrepancy existed.
- No complete incremental feed or deletion feed is claimed. Repeated reads use shared immutable versions; source disappearance never deletes operational stock or accounting records.
- Native status domains differ: order status codes and shipment status codes must not be interchanged. Examples in the public shipment table include 7 delivered, 8 cancelled, 9 RTO initiated, 10 RTO delivered, 12 lost, 17 out for delivery, 18 in transit, 21 undelivered, 22 delayed, 25 damaged and 42 picked up. Keep the accompanying native string/code rather than synthesizing events.
- Tracking arrays retain provider order, duplicate scans, corrections and original timestamps. Native locale/IST date strings are not silently interpreted as UTC. Missing tracking (`track_status: 0`) remains a missing-data observation, not a delivery or cancellation event.

## Financial and original-document gaps

The new statement documentation explicitly describes a singleton balance response and removes legacy paging/date inputs. Accordingly this adapter exposes no recharge, deduction, refund or COD ledger from that endpoint. The discrepancy endpoint documents applied/charged forward and RTO amounts, but that does not independently establish a final freight invoice, dispute outcome, collected COD amount, remittance batch or bank receipt.

Wallet transaction history, COD remittance batches/UTR, freight invoices, credit notes and full dispute evidence are **unavailable through this implemented API surface**. The official scheduled-report workflow provides a merchant-controlled export avenue for order, NDR, remittance, shipment summary and weight discrepancy reports. Authorized exports can enter the existing shared file pipeline, with source labels, date ranges, missing rows and document provenance recorded. No dashboard scraping or report scheduling is performed here.

Original freight invoices and POD downloads are **access_blocked** in this phase: there are no authorized files and no verified fixed read-only binary route. Document URLs found in a response are evidence only; the adapter does not fetch arbitrary signed URLs or widen hosts. The existing foundation handles exact authorized original bytes and checksums when the merchant later supplies them. A generated customer sales invoice is not a courier freight invoice.

Contract price cards, account-specific COD settings, credit terms, historical fees and API plan costs remain `access_blocked` without authorized merchant evidence. Public rate estimates and shipment charge fields are not substituted for final billed expenses. Additional courier names visible in the fixtures are discovery examples only, not direct-account coverage.

## Fixture-specific fields and tests

The synthetic samples deliberately include a split order, RTO, post-delivery return, replacement, NDR claims, a weight adjustment and absent tracking. Fields such as fixture `forward_shipment_id`, `replacement_for_shipment_id` and `dispute_status` are **invented test relationships**, not promises that Shiprocket will populate the same keys for a merchant. Native source IDs remain intact. No source record produces a sale, payment, refund, stock movement or saleable return.

`node --import tsx scripts/research/shiprocket-tests.ts` passes SR01–SR14, including `runAdapterContract`, account mismatch/empty-account refusal, malicious endpoints and queries, expiry plus explicit reauthorization, lossless IDs/amounts, pagination, rate limit retry, duplicate/out-of-order scans, parcel/return distinctions, balance semantics, masking, truncation, exact detail ID checks and tracking shipment/AWB mismatch refusal. Targeted TypeScript compilation also passes. Root integration tests exercise the same adapter with the shared PostgreSQL collector/Explorer; refer to the final test evidence for their results.
