# 09 Limitations, costs, open questions and shared-contract coordination

## Shared files touched (need foundation-owner approval)

| File | Change | Why |
|---|---|---|
| `lib/research/adapters/index.ts` | `registerAdapter(tallyResearch)`, `zohoResearchAdapters.forEach(registerAdapter)` | Registry, as the handoff guide prescribes |
| `scripts/research/research-tests.mts` (A30) | Allowlist `hosts/tally-bridge-client.ts` and `simulators/tally.ts` → `@/lib/bridge/erp/{tally-shop,connector}`, `@/lib/bridge/types` | The host client deliberately reuses the pure Bridge Export builder and parser instead of duplicating them. TZ14 proves those modules have no store, database or network imports. |
| `package.json` | `test:research:tally-zoho` script | — |

No contract, migration, engine, guard, profiling, comparison, auth, credential or Explorer file was modified. No operational Bridge file was modified.

## Shared-contract issues for the foundation owner

1. **Account selection after OAuth.** A Zoho grant can cover several organizations, and the contract has no step to choose one, so multi-organization grants are refused. Proposal: an optional `selectAccount` step, or an `accountId` input on `beginOAuth`.
2. **Enumerated connection hosts.** `connectionHost` supports only `{label}.domain` patterns. Zoho needs one of a fixed set of data-centre hosts per connection. It is solved here with one adapter per data centre, at the cost of eight provider ids. Proposal: `connectionHost.oneOf`.
3. **OAuth callback parameters.** Zoho can return `accounts-server` and `location` on the callback, but `exchangeCode` receives only `code`. Data-centre-specific adapters avoid the need.
4. **"Source changed" page signal.** Tally fingerprint changes are reported as `hasMore` (unexpected termination). A dedicated `PageResult.sourceChanged` issue code would be clearer.
5. **Guard rule ordering.** The first rule matching a path wins, so two rules for one path with different query sets are ambiguous. Zoho's PDF form was merged into the detail rule. Proposal: match the rule whose query set fits, or reject duplicate paths at registration.
6. **Rate-limit wait cap.** The engine waits `max(retryAfterMs, backoff)` without an upper bound. Zoho's daily-limit hint is capped at 60 s inside the adapter. Proposal: cap in the engine, and park the run (like `pending`) when a provider says to wait hours.
7. **Over-masking of native ids.** The card-number value pattern in `sensitive.ts` masks 16-digit Zoho ids (`invoice_id`, `item_id`, `tax_id`) in payload views, as seen in the Explorer screenshot. It fails safe but hides research identifiers. Proposal: Luhn check, and exempt paths ending in `_id`.
8. **Tally source timestamps.** No native modified time is fetched, so Tally versions have no `sourceUpdatedAt` and out-of-order detection falls back to arrival order. This is acceptable for full scans.

## Limitations

- Fixture-only. Every Zoho statement marked UC must be confirmed on an authorized test organization.
- Tally needs the company open on a connected device. Reads are slow (one Bridge job per window or parent) and queue behind operational jobs.
- No incremental reads for either provider. Repeated full scans plus versioning detect change, at a cost of API calls and time.
- Deletions are invisible on both providers.
- Tally report exports, Zoho reports and Zoho Inventory are not built.
- Tally UDFs and custom fields appear only if returned by `*` FETCH (UC). Barcode, size/colour variants and images are generally unavailable in Tally.

## Costs

- No paid services and no new dependencies.
- Zoho API calls count toward the merchant's daily plan limit. A full scan of 20 datasets at 200 per page uses about `ceil(records/200)` calls per dataset, plus one call per detail record when detail is collected (the dominant cost).
- Tally reads consume Bridge device time; they are free of provider charges.

## Open questions (business or provider, not decided here)

- May research reads use a merchant's daily Zoho quota, and how much?
- Should a Zoho Inventory adapter be approved (see [08](08-zoho-inventory-discovery.md))?
- Should Tally report exports be investigated, which would need verified report IDs?
- INT-CORE-003 and every source-of-truth and matching decision remain open by design.
