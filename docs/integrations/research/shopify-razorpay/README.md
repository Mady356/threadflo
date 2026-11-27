# Shopify and Razorpay commerce research

INT-RESEARCH-05, Option B. Foundation base `d5d4462969862c7f8bd4ca2fed9d52edaf62201b`. The foundation PR advanced separately with credential-isolation changes. The fixture results here are for the requested pinned base. Official documentation reviewed on 27 November 2026. The [dataset and endpoint matrices](coverage.md) identify exact selections, permissions and omissions. The [experiments](experiments.md) record measured fixture results and the evidence required to repeat them on a merchant account. See [authorization and live research gates](authorization.md) and the [reference dictionary](references.md).

| Evidence status | Meaning in this phase |
| --- | --- |
| Synthetic verified | Exercised through the fixture transport and shared local persistence. |
| Documented only | Provider documentation describes the surface. Merchant access, shape or behavior still needs verification. |
| Unavailable | This contract or adapter has no approved read path for the evidence. Use the listed fallback where supported. |
| Access blocked | Actual merchant observations require a separately approved research phase and provider authorization. |
| Live verified | No observations in this phase. |

Both adapters are synthetic and register only with `RESEARCH_SIMULATORS=1` outside production. Their OAuth credentials, consent and identity are fixtures. The allowed hosts end in `.test`. All credential and provider traffic stayed in the in-process fixtures. Writes were limited to disposable local research databases. The research branch disables its automatic Vercel deployment with the branch-specific `git.deploymentEnabled` rule.

## Reproduce acceptance

Node 22 and PostgreSQL 17 are required. The first two suites use disposable local clusters.

```bash
node --import tsx scripts/research/commerce-tests.ts
npm run test:research
./node_modules/.bin/tsc --noEmit --incremental false
```

- Shopify passed 23 contract checks and Razorpay passed 17. Both providers finished local worker imports for every declared dataset. The provider suite verifies forbidden hosts, endpoints and GraphQL body shapes, wrong merchants, revoked credentials, write grants, cursor progression and repeats, root partial data, offset and date boundaries, rate limits and checkpoint resume, amount precision, sensitive masking, and original byte and checksum handling.
- `npm run test:research` passed 37/37 foundation checks, including operational-write isolation. Its regenerated shared evidence is outside this adapter change.
- Analysis uses the stored source records and previously persisted versions. Fixture-only assertions cover all E01–E15. No API entitlements or authentic provider data were tested.

## Inspect the local Research Explorer

```bash
npm run research:dev -- --setup-only
node --import tsx scripts/research/commerce-tests.ts --seed-local
npm run research:dev
```

In the default setup, open `http://localhost:3190/internal/research`, sign in with a local test identity and select Synthetic Merchant One. Under Connections, look for the two synthetic providers. Under Datasets, open Shopify Orders to inspect its two source versions and masked customer reference, and open Razorpay Settlement reconciliation to inspect the batch membership records. Documents shows the stored fixture fee invoice and its checksum.

Browser acceptance at 1540 × 1000 used Playwright Chromium because the Browser plugin was unavailable. Both active accounts, order versions and masking, Razorpay reconciliation and the original PDF metadata rendered. The research API requests succeeded. The outer app shell logged 503 responses from workspace bootstrap and item naming with the operational backend disabled.

The seeder uses the same OAuth connection service, endpoint guard, collection engine and database as the Explorer. The Explorer reads those persisted results. The foundation's browser-facing simulator dispatcher and worker launcher know its original fixtures only, so this provider's authorization, collection and document fetch are exercised by the seeder with injected fixture transport. Interactive provider collection from the Explorer requires a coordinated transport registration change.

## Proposed Brain update for INT-RESEARCH-05

> Option B fixture checkpoint. Shopify Admin GraphQL 2026-10 and Razorpay partner OAuth research adapters use the shared Research Explorer data store. Synthetic evidence covers catalogue, inventory, commerce lifecycle, select order journey, payment attempts, refunds, settlement reconciliation and selected payment channels. All 15 experiments have fixture results and actual merchant status BLOCKED. The checkout and marketing samples are observation-level evidence. Cross-provider references remain candidates, inventory and physical receipt remain separate from financial activity, and the synthetic settlement reconciles from both gross components and net ledger movements. Worker-only credential isolation, provider app and partner approvals, approved research environment, merchant consent and dataset-specific access checks remain required before live verification. Preserve INT-CORE-003 as open. No storefront tracking, source-of-truth decisions, automated ingestion or business mutations were added.
