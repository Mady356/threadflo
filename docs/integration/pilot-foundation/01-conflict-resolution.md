# Conflict resolution

Pairwise merge-tree of the four feature tips conflicted in one place: `package.json` between product generalization and category-independent vision. Both sides inserted scripts. The resolution kept every script:

- `test:product-ops`
- `test:vision:category`
- `test:vision:category:sql`
- `test:provider-normalizers` (added by the provider merge, which was otherwise clean)
- the existing Connect scripts `test:research:connect`, `test:research:connect-enforcement`, `test:ocr:auth`, and `research:route-inventory`

No other textual conflict occurred. Semantic edits after the merges:

| Change | Why |
| --- | --- |
| `tsconfig.json` `target` raised from `es2017` to `es2020` | Canonical money and quantity code uses BigInt literals. Connect had already removed them from `lib/research/files/ingest.ts`. The Next/SWC emit is separate from this `noEmit` target. `lib` was already `esnext`. |
| Vision `DocumentResult` is imported from `lib/research/contract.ts` and re-exported | The local restatement duplicated the Connect 1.2 document shape. |
| Vision protocol tests import `lib/products/attribute-schemas.ts` | #57 carried a snapshot only while it was independent of #58. Both are on this branch. |
| Synthetic Connect envelopes in `lib/provider-normalizers/fixtures/connect-sim.ts` set `evidenceOrigin` and `purpose` | `EvidenceEnvelope` on the latest Connect line requires both. Observations use `synthetic_adapter` and `operational records`. Control events use null. |
| `lib/provider-normalizers/projection-worker.ts` calls `applyObservation` with `identityMaterial`, provider account, `recordId`, and `versionNo`, and reads `currentBySubject` | Contract 1.1.0 replaced `currentByNormalizer`. Subject keys are `projectionSubjectKey`. |
| `scripts/canonical/architecture-verification.ts` types two allocation arrays as `Allocation[]` | Implicit `any[]` under strict TypeScript. No contract change. |
| Research upgrade check expects schema `20` | `migrate()` applies `018`–`020`. The old assertion still expected schema `17`. |
| `PUBLIC_ROUTE_EXCEPTION` is a module-local const in three route files | Next.js rejects it as a route export. `scripts/route-auth-inventory.mts` still reads the assignment from source. |
| Stock-conflict acceptance title now says the report withholds a sellable quantity and the same record is ordered by lineage version | The assertion already required `ambiguousCurrent` empty, `selection === "lineage_version"`, both quantities in the stock conflict, and `availableToSell === null`. |

Historical research evidence under `docs/integrations/research/` was restored after the CI run rewrote it. Those files stay the historical reports. This directory is the new evidence.
