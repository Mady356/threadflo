# 13 Known limitations and unresolved decisions

## Context access

The Threadflo Brain Google Docs (00 Start Here, 06 Engineering, 08 Decisions & Lessons) and the INT-CORE-001/002, INT-RESEARCH-01–03 and BRG-001–007 entries were **not reachable from the implementing session**, because there was no Google Drive access. The repository's restatement of BRG-001–007 in `docs/sales-v2/source-authority.md` was used: identified-piece lineage, source-faithful imported history, and no replay of historical stock or cash. So were `docs/bridge/SHOP_IMPORT.md`, `docs/zoho-books-bridge.md` and this contract. No missing decision was invented. The Brain update proposal is in [14](14-acceptance.md#brain-update-int-research-03).

## Decisions taken here (implementation, not business)

| Decision | Reason | Deviation from the suggested structure |
|---|---|---|
| A separate PostgreSQL database with schema `research`, not tables in Supabase | isolation from operational data and RLS | Table names drop the `research_` prefix because the schema carries it |
| Observations in their own table | keeps versions immutable while still recording every scan sighting | added `record_observations` |
| Documents stored as `bytea` in the research database | private, tenant-scoped through the same RLS, no new storage service | no object storage; 25 MB upload cap |
| Comparisons computed in-process, bounded at 250k records per side | simple and exact at research scale | no SQL-side join engine yet |
| Profiles stored as JSON snapshots per run | history and schema diff without a wide table | `field_profiles.paths` jsonb rather than one row per path |
| One HTTP route dispatcher (`?op=`) | small surface; every op goes through the same actor-scoped service | — |
| `pg` moved from devDependencies to dependencies | the research API runs `pg` in the Next server at runtime | no new package added |
| One shell line in `components/threadflo/Shell.tsx` | lets `/internal/research` render like `/internal/ops` | only shared UI file touched |

## Limitations

- **Synthetic only.** No real provider, merchant or research environment was connected. Provider-specific behaviour (history limits, deletion visibility, rate limits, scope names) must be verified per adapter.
- **Profiles and comparisons** now read in one REPEATABLE READ snapshot. A *collection* still cannot be a provider snapshot.
- **Snapshot consistency.** No API provider gives snapshots here. Records changed during a scan show their newer state. Changes are flagged only when the same record is seen twice in one run.
- **Out-of-order detection** relies on `sourceUpdatedAt`. Without it, arrival order decides.
- **Absence** is shown as an observation, never as deletion. Real deletion evidence requires provider tombstones or a status field.
- **Search** scans `payload::text`. It is fine at the benchmarked sizes (≤ 25k per dataset), but needs an index decision for larger datasets.
- **Profiling and comparison** run in the web process. Measured peak RSS was ≤ 350 MB at 25k orders, with the simulator in the same heap. A dataset over 250k records is refused for comparison, and exact distinct switches to an estimate above 50k values per path.
- **Benchmark scale.** Measured up to 25k orders plus 25k vouchers (50k source records). The requested 50k-per-dataset run was blocked by free disk on the development machine (~0.9 GB free). The cause was environmental: PostgreSQL error 53100, "no space left". Throughput was flat from 10k to 25k (~8k records/s), but 50k+ is not measured.
- **Files.** No OCR or PDF extraction. XLSX: date number formats are not applied (serials kept, with a warning); shared formulas keep the cached value with the text "(shared formula)"; the ZIP64 and encrypted workbook features are refused. CSV is assumed UTF-8 and comma-separated; there is no dialect sniffing.
- **Masking** is pattern based. Novel personal fields need adapter `sensitivePaths`. Masking errs toward hiding.
- **Dev-only pieces:** the cookie identity and simulator fault endpoint. Both require `NODE_ENV≠production`, no Supabase and a loopback research database.
- **Credential key rotation** is implemented (`research:admin rekey`, [16](16-credential-operations-runbook.md)). Losing the worker's private key without a backup makes stored credentials unrecoverable by design.

## Resolved in the review revision (2026-11-27)

1. Sensitive exposure through comparison keys, discrepancy values, filters, content search, profiles and exports. Covered by B01.
2. GET on any path of an approved host: replaced by explicit endpoint rules (B02).
3. No connection-specific hosts: added `connectionHost` with provider-confirmed host binding (B03).
4. Binary documents were UTF-8 decoded by the production transport, which corrupted PDFs. Now byte-exact, with checksum verification (B04).
5. `discoverDatasets` was declared without a contract method: method added, and declared-versus-implemented is enforced at registration (B05, B06).
6. Contract fit for Tally asynchronous Bridge reads, Shopify GraphQL and Razorpay partner OAuth, demonstrated with synthetic transports (B06–B08).
7. Comparisons read across concurrent commits and showed current, not compared, versions. Now snapshot-isolated, with an optional reproducible basis and pinned version ids (B09).

## Security risks

1. **Web process with the worker role: closed in revision 3.** The web tier now holds only a public key and a login without worker privileges; all credentialed provider calls run in the worker ([15](15-credential-isolation.md), B10–B18). Remaining credential risks, including web-tier researcher impersonation, are listed in [15](15-credential-isolation.md#remaining-risks-not-closed-by-this-work).
2. **Providers without read-only credentials** (Razorpay keys, the ledger simulator) rely on the GET allowlist alone. A provider that mutates on GET would defeat it. Adapters must document any such endpoint, and none may be used.
3. **DNS pinning** covers the production transport. Fixtures bypass it by design, and simulators are disabled in production.
4. **Audit** shows researchers who view or search records, but not which fields they read.
5. **Founder access** still needs explicit grants. Who may issue grants (anyone with database owner access today) is an operational control outside the application.

## Unresolved business decisions (deliberately not made)

- **INT-CORE-003** remains unresolved.
- Canonical source of truth per entity; final entity-resolution and matching rules; opening-stock adoption; reconciliation policy.
- Whether research tenants link to operational businesses by id (`operational_business_id` is stored but unused).
- Retention defaults per merchant agreement (the mechanism exists; no default period is set).
- Who may hold the `sensitive` and `export` scopes in production, and the grant-approval workflow.
- Which research environment (host or provider) is authorized, and its backup policy.
