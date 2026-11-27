# Verification and review evidence

All provider and financial data in this package is synthetic. Tests run locally with Node 22.22.0 and disposable PostgreSQL 17. Foundation base: `d5d4462969862c7f8bd4ca2fed9d52edaf62201b`. Branch: `codex/research-shiprocket-delhivery`; stacked base: `codex/integration-research-foundation` while PR #45 remains open.

## Commands and outcomes

Run from the isolated worktree with existing repository dependencies installed and PostgreSQL 17 tools on PATH:

```sh
node --import tsx scripts/research/shiprocket-tests.ts
node --import tsx scripts/research/delhivery-tests.ts
node --import tsx scripts/research/logistics-experiments.ts --output docs/integrations/research/shiprocket-delhivery/experiment-results.json
node --import tsx scripts/research/logistics-integration.mts
npm run test:research
npx tsc --noEmit --pretty false
git diff --check
```

| Check | Outcome | Evidence |
|---|---|---|
| Shiprocket, including `runAdapterContract` | 14/14 PASS | [Provider results](evidence/provider-results.json) |
| Delhivery, including `runAdapterContract` | 13/13 PASS | [Provider results](evidence/provider-results.json) |
| E01–E15 analyses | 15/15 PASS | [Experiment report](experiment-results.json), [matrix](experiments.md) |
| Logistics end to end through shared services | L01–L13: 13/13 PASS | [Integration results](evidence/integration-results.json) |
| Required foundation regressions | 37/37 PASS | [Foundation results](evidence/foundation-results.json) |
| Full repository TypeScript check | PASS, no diagnostics | [Provider/results check record](evidence/provider-results.json) |
| Explorer desktop/mobile and interactions | PASS with existing operational-shell limitation below | [Browser results](evidence/browser-results.json) |

The acceptance suite starts its own throwaway cluster; it does not read a merchant database. The logistics harness deletes operational configuration from its environment and has no network fallback. It imports only research migrations. Provider collection requests reach two in-process transports on synthetic hosts, never the documented production hosts. Databases and the review server are removed/stopped after verification. The dependency directory is reused locally; no runtime dependency or independent persistence/authentication infrastructure was introduced.

## Acceptance coverage

| Required case | Executable coverage |
|---|---|
| Two merchants/account isolation | SR02, Delhivery account groups, L01/L04 and E01; repeated native ID/AWB stays tenant/account scoped |
| Endpoint/query allowlists, booking/cancellation/NDR/wallet actions | SR03 and Delhivery guard group; undeclared calls fail before transport |
| Expired token/renewal | SR04 transient token-only re-login; Delhivery rejected-token/manual replacement test; no invented refresh grant |
| Historical enumeration versus known-AWB cohort | Delhivery metadata/refusal groups, cohort-bound resume, E15; Shiprocket history declarations and SR11/SR12 limits |
| Pagination/rate limit/interruption | SR05/SR06/SR12, Delhivery cohort/rate groups, L07/L08 atomic checkpoint and lease recovery |
| Duplicate/out-of-order scans, corrections | SR07, Delhivery tracking group, E04, L06/L10 |
| Split parcels/reverse/RTO/replacement | SR08, Delhivery relationship group, E05/E08/E09 |
| Cross-provider same parcel and ambiguous overlap | L09 shared comparison produces one candidate pair; E03 retains ambiguous group and adopts no links |
| Fees, actual/estimated freight, partial COD, wallet versus expense | E10–E13; exact repeats deduplicated, conflicting charge observations rejected, cross-account ID collisions excluded |
| Missing documents and exact binary checksums | E14 inventories referenced missing documents; L11 shared upload/download round trip and cross-tenant refusal |
| Masked PII | SR10, Delhivery masking, E15, L05 and Explorer record screenshot |
| No operational effect | L13 no operational tables or live hosts; foundation A30; experiment report `operationalWrites: 0` |

The binary test artifacts contain deliberate invalid UTF-8 bytes to detect text corruption. They are minimal checksum fixtures, not provider-issued or visually usable freight invoices. They are stored as authorized synthetic uploads, never falsely marked as provider downloads. The provider adapters do not declare document retrieval.

Independent review reproduced and prompted fixes for mismatched Shiprocket detail/tracking identity, incorrect tracking completeness, changed Delhivery cohort recovery, ambiguous disputed amounts, unscoped financial references and repeated charge rows. The regression cases now pass. No source identity link or financial recognition decision is adopted.

## Explorer QA

The flow under test is `/internal/research` → development-only local login → synthetic connections/datasets → masked source record/version history → existing field profile → stored comparison/candidate filter → original documents → mobile connections.

Start the seeded server, then run browser checks in another terminal:

```sh
node --import tsx scripts/research/logistics-integration.mts --explorer
node scripts/research/logistics-browser.cjs
```

Browser plugin not available. The installed Playwright 1.63.0 uses installed Chrome; the bundled Playwright browser executable was absent. No browser package was downloaded. The QA browser blocks all non-loopback hosts. Viewports: 1600×1100 and 390×844, America/Los_Angeles. Page identity/title, meaningful content, no framework overlay, no page exceptions, no research API errors, and actual tab/record/profile/comparison/document interactions are verified.

The unchanged operational app shell requests `/api/workspace/bootstrap` and `/api/item-naming`; they return 503 because this research-only environment has no operational database. These console/network failures are retained in the browser report rather than hidden. They do not represent a provider or research request failure. The existing Explorer uses horizontally scrollable tables at mobile width; this work does not claim a redesigned mobile UI.

Logistics collect/health through ordinary Explorer buttons is not wired to a provider fixture transport by Agent 1's original dev transport. The runner injects the logistics transport and seeds real shared research tables; the browser reads those tables through the normal research API. No API response is mocked in the browser. Adding a shared transport registration seam remains an Agent 1 handoff, and no live connection is enabled.

![Synthetic provider connections](evidence/explorer-connections.png)
![Synthetic datasets](evidence/explorer-datasets.png)
![Masked source record and version history](evidence/explorer-record-masked.png)
![Full field profile](evidence/explorer-profile.png)
![Stored candidate comparison](evidence/explorer-comparison.png)
![Original synthetic document evidence](evidence/explorer-documents.png)
![Existing mobile Explorer](evidence/explorer-mobile.png)

## Remaining blockers

Live merchant consent and least-privilege research rights; implemented/reviewed worker-only credentials; verified account/client identity for empty or identity-poor responses; account-specific history/count/pagination evidence; complete financial/remittance datasets and original documents; supported isolated MCP tool contract if pursued; agreed fixture transport registration for ordinary Explorer actions. Neither provider has live-verified coverage. See [authorization/handoff](authorization-and-handoff.md).
