# Completion verification

All data and provider responses used here are synthetic. The genuine adapters are exercised through injected in-process transports; the real HTTPS gate stays closed. Foundation: `dd2622ab10237f0591039d7d216effeafe3affe5`; adapter contract v1. Runtime: Node 22.22.0, disposable local PostgreSQL 17, separate `research_web` / `research_collector` logins.

## Commands and evidence

```sh
node --import tsx scripts/research/shiprocket-tests.ts
node --import tsx scripts/research/delhivery-tests.ts
node --import tsx scripts/research/logistics-report-tests.ts
node --import tsx scripts/research/logistics-fixture-fault-tests.ts
node --import tsx scripts/research/logistics-cohort-race-tests.mts
node --import tsx scripts/research/logistics-integration.mts
node --import tsx scripts/research/logistics-experiments.ts --output docs/integrations/research/shiprocket-delhivery/experiment-results.json
npm run test:research
npx tsc --noEmit --pretty false
npm run lint
git diff --check
```

| Check | Recorded outcome | Evidence |
|---|---|---|
| Shiprocket provider/contract suite | 21 groups PASS | [provider results](evidence/provider-results.json) |
| Delhivery provider/contract suite | 17 groups PASS | [provider results](evidence/provider-results.json) |
| Report interpretation | 22/22 PASS | [report results](evidence/report-results.json) |
| Cohort concurrency | 9/9 PASS, separate DB roles | [cohort results](evidence/cohort-results.json) |
| Shared logistics integration | 19/19 PASS | [integration results](evidence/integration-results.json) |
| Persistent edited fixture fault | 4/4 PASS | [fault results](evidence/fixture-fault-results.json) |
| E01–E15 | 15/15 PASS | [matrix](experiments.md), [computed results](experiment-results.json) |
| Shared security/regressions | 45/45 PASS | [foundation results](evidence/foundation-results.json) |
| TypeScript | Full repository check PASS, zero diagnostics | [provider results](evidence/provider-results.json) |
| Lint | Exit 0, zero errors; 163 warnings in existing unrelated files | [provider results](evidence/provider-results.json) |
| Ordinary Explorer workflows | PASS, standard worker, no provider connections pre-seeded | [browser report](evidence/browser-results.json) |

The provider suites run `runAdapterContract` for both genuine and separate synthetic variants. Tests use genuine documented request shapes without egress. Test harnesses set `RESEARCH_FIXTURE_TESTING=1` and use `lib/research/testing` to queue worker operations; the standard web and worker processes never use that harness override.

## Integration and security coverage

- Two merchants/accounts, reused native IDs/AWBs and RLS isolation, native large numbers/decimal precision, wrong token/company/client, missing identity, explicit broader-token exception and empty-account refusal.
- Real-host request construction in genuine adapters; synthetic variants separate; exact endpoint/query/method guards; ordinary fixture-mode genuine connect refused 403; real HTTPS egress stays refused.
- Ten Shiprocket datasets with bounded range reads, native pagination/caps/gaps and unavailable/denied behavior; no complete historical claim from unbounded reads. Delhivery tracks only report-authorized rows and preserves provenance.
- Original source reports are stored with exact bytes/checksum in shared intake. Explicit CSV/XLSX/JSON mappings preserve headers, positions, periods, units, timezone, generation timestamp or explicit absence. Native export-schema compatibility remains unverified.
- Financial report interpretations cover freight/estimates/adjustments, partial COD/UTR/status/deductions, wallet funding versus charge evidence, weights/disputes, invoices/liabilities and credit notes. They create no accounting records.
- Default presentation hides arbitrary original text, unknown Receiver columns and bank references after derivative storage. Sensitive numeric/date source headers cannot be laundered into public freight, quantity or date annotations. Originals remain available only through authorized export; sensitive unmask is audited.
- Generic Delhivery connect refuses caller-supplied report JSON. Supported report enrollment checks consent, tenant/original hash and actual mapped source rows before preparing a one-use server marker.
- Account transaction locks plus existing operation params/credential epochs serialize replacements against pending/queued/running collections. Nine race groups cover concurrent first enrollment, concurrent enqueue/replacement, worker-side recheck, stale snapshots, pending retry and stale zero-page execution.
- Transient worker login checks worker role/manage/live gate before HTTP. The pending sealed operation is opened inside the test and contains token/company/exception-reference only; a submitted password is rejected before any queue insert. No password is persisted even transiently in an operation envelope.
- Duplicate/out-of-order scans, RTO versus customer returns, split parcels, reverse/replacement evidence, overlap candidates, partial remittances, wallet funding, repeated charge deduplication, missing documents, observed changes and exact binary original round-trip remain covered. No source link, stock movement or financial posting is adopted.

Independent reviews reproduced identity, cohort replacement and privacy bugs; corrections have focused tests rather than relying only on a green smoke run. Shared changes and their rationale were sent to Agent 1 on PR #45. Contract/registry APIs and legacy adapters remain compatible; the B18 index check allows only exact documented provider registration additions.

## Persistent source correction fixture

The standard worker's logistics fixture reads `RESEARCH_DEV_FAULTS_FILE` on every request. With `{"logistics":{"edited":true}}`, the first Shiprocket shipment's `freight_charges` changes from `80.00` to `85.00`, including that parcel nested in its original order. Delhivery AWB `1234567890123` changes `ExpectedDeliveryDate` from `2026-11-22` to `2026-11-23` (account B gains the previously absent date). Other source fields, IDs, scan arrays, account/report provenance and Shopify `channel_order_id` `gid://shopify/Order/7001` remain unchanged. Shiprocket tracking has no new freight field and remains unchanged.

The persisted flag produces stable content across repeat requests and fixture recreation; clearing it restores original content without mutating base fixtures. Only boolean `true` enables it. `logistics.rateLimit` retains precedence; clearing that fault while keeping `edited` preserves the edited observation. LF01–LF04 verify these paths through guarded synthetic adapters. L19 verifies the shared worker creates one actual immutable version per provider on the correction and zero on unchanged repeat imports. This addition does not claim a new browser run; Agent 1's integrated candidate owns the unified fixture/browser verification.

## Ordinary Explorer QA

Start the disposable environment, then run browser checks in another terminal:

```sh
node --import tsx scripts/research/logistics-dev.mts
node scripts/research/logistics-browser.cjs
```

The standard `research-worker.mts` is a separate process holding only collector credentials/private keys. The web process has only the web DB login/public key. No provider connection or dataset is pre-seeded.

Flow: local login → genuine connect refused by closed live gate → synthetic token connect → collect all ten Shiprocket datasets → Documents original upload and explicit mapping → report-based Delhivery connection → tracking collection → 429 interruption → Clear faults → Resume → masked native record/version history → full profile → comparison candidate filter → COD report upload/interpretation → mobile inspection.

Browser plugin unavailable; installed Playwright 1.63.0 used installed Chrome. No dependency/browser download. Viewports 1600×1100 and 390×844, America/Los_Angeles. The browser blocks non-loopback network requests. Identity/title/content, no framework overlay or page exceptions, actual state changes and ten screenshots are recorded. The only research API failure is the deliberately tested genuine-provider gate 403.

Known environment limits: existing operational app-shell bootstrap/item-naming requests return 503 because no operational database is configured. A first cold development login wait timed out while compilation/hydration initialized; a fresh browser after compilation completed the entire flow. No mock research API or auth bypass was introduced to make it pass. Existing narrow-screen tables retain horizontal scrolling.

![Ordinary synthetic token connection and collections](evidence/explorer-connections.png)
![Stored report and worker-backed shipment enrollment](evidence/explorer-report-shipment.png)
![Interrupted tracking collection recovered through Resume](evidence/explorer-recovery.png)
![Collected datasets](evidence/explorer-datasets.png)
![Masked native record and history](evidence/explorer-record-masked.png)
![Field profile](evidence/explorer-profile.png)
![Cross-provider comparison candidate](evidence/explorer-comparison.png)
![COD remittance report interpretation](evidence/explorer-report-cod.png)
![Original and derived report documents](evidence/explorer-documents.png)
![Existing mobile Explorer](evidence/explorer-mobile.png)

No live account, paid call, hosted migration, deployment or PR merge was performed. The disposable web/worker/database were stopped after inspection. Remaining live gates and the web-process impersonation/report-attestation threat model are explicit in [the onboarding/handoff document](authorization-and-handoff.md).
