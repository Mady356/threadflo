# Intelligence redesign — 10 October 2026

## Scope and component/API map

This is an extension of the existing Intelligence workspace, not a second chat or accounting system. The supplied eight-screen showcase is the visual reference. No example business numbers or product photographs from that image are shipped as results.

| Surface | Implementation | Existing source of truth |
| --- | --- | --- |
| Ask, conversation, composer and proposal | `components/threadflo/intelligence/IntelligenceWorkspace.tsx` | `intelligence_threads`, `intelligence_runs`, existing purchase preview/command service |
| Mobile history / desktop sidebar | `HistoryDrawer.tsx` | Existing private thread list, search and management endpoints |
| Reports, saved definitions and follow-up | `Reports.tsx`, `ReportChart.tsx` | `intelligence_report_source`, versioned definitions, saved snapshots |
| Product cards | `ProductResults.tsx` | Report source rows plus authorised catalogue photo endpoint; icon when no photo is available |
| Record attachment and contextual entry | `AskThreadfloLink.tsx`, `lib/server/intelligence-records.ts` | Existing purchase, catalogue/passport, sale, production and private document services |
| HTTP boundary | `app/api/intelligence/workspace/route.ts` | Existing actor, business/branch scope, domain grants and no-store responses |

## Behaviour

- Compact Ask/Reports header, serif greeting, suggested questions and bottom composer. No nonfunctional microphone.
- Mobile focus-trapped history drawer; desktop nonmodal collapsible sidebar. Pinned/recent history, title/body search, rename, pin, archive and delete use existing persistent operations. Branch selection uses the authorised bootstrap provider and resets the workspace.
- Chats keep a stable URL and restore after reload. Reads are cancelled on unmount; history request generations reject stale search results.
- Existing proposal approval, evidence, expiry, exact calculated effects, deduplication, recovery and audit semantics are retained. Only the existing supported delivery correction can be applied; no generic model mutation tool was added.
- Sales cards show recorded gross invoice totals including tax, invoice count and average bill value. They are not cash, net returns or profit. Charts and tables use the same saved snapshot. Missing prior-period denominators do not become fabricated growth rates.
- Report library includes category filters, settings, save/update operations, underlying records and an inline follow-up entry which carries the exact snapshot into Ask. Rolling/fixed dates are retained.
- Purchase/product/sale/job pickers attach a stable authorised record ID. Purchase and production screens now expose contextual Ask links; Item Master's existing Ask link remains supported. There is one focused record at a time; selecting another replaces that focus. Prior answered record cards remain in chat history and are re-authorised when reopened.
- Product context returns reviewed passport facts, not model guesses. Sales/job context currently returns a verified record summary and exact link, not unrestricted conversational analysis. Unsupported investigation/causal questions are not presented as established explanations.
- Files reuse authenticated private document storage. Uploads are explicitly labelled **stored source, not analysed**. This change does not automatically OCR, accept an invoice, create a purchase, or run product vision. Existing source evidence on purchase records remains available.

## Unsold inventory contract

`recorded-v2` adds `unsold` and `last60` without reinterpreting historical snapshots. The provider planner schema accepts those bounded choices; the existing deterministic report service performs calculation.

Unsold means positive current available stock with zero recorded gross sales during the requested period. Reserved/condition-held stock is excluded; returned invoices still count as having sold. Both inventory and sales permission are required. Every included invoice needs product-linked lines whose amounts reconcile with its total. Missing/no sales coverage fails closed rather than claiming stock is unsold. This is a recorded-activity measure, not proof that offline sales were completely entered.

Quantities stay separate by unit. At most 1,000 candidate products are resolved, within the existing 20,000-source report guard. Product links and titles come from scoped records. No synthetic product imagery is substituted. This does not yet implement a combined high-stock/low-sales ranking.

## Security and storage

- Existing business, user and branch scoping retained; record attachment IDs are revalidated before answers and history reads.
- Files additionally require current user's ownership and current business membership.
- Purchase mutation authority remains server-side and tied to the exact approved revision/payload. The model cannot choose arbitrary SQL or operations.
- Existing JSON context columns store attachment identity; no schema migration is needed for these changes.
- No remote migration, deployment, production data mutation, paid provider configuration or vision-model change was performed.
- The bootstrap test seam is only entered with the explicit Intelligence fixture variable. It enforces the same non-production, loopback, allowlisted database and constant-time test-token checks as the Intelligence API; ordinary bootstrap does not load the fixture services.

## Verification

Passed locally: production build (repository-wide pre-existing warnings), TypeScript, zero-warning scoped ESLint, both existing unit suites, real-PostgreSQL connected and redesign suites, and the connected Chromium browser test at 360/390/1440px. Browser review uses the repository's existing Playwright setup. The final report layout gives the report its own scroll area so the composer does not cover its chart or records.

Local verification uses fictional records and real PostgreSQL, not mocked financial responses. The local planner is explicitly deterministic and labels its responses; this is not live-model accuracy validation. The deliberate attachment-error and dropped-response browser cases are fault injection, not simulated success.

```sh
node --import tsx scripts/intelligence-workspace-tests.ts
node --import tsx scripts/intelligence-tests.ts

# Requires the existing isolated fixture schema and connected-test seed.
THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://127.0.0.1:55440/threadflo_intelligence_redesign_test \
INTELLIGENCE_TEST_PROVIDER=deterministic \
node --import tsx scripts/intelligence-connected-tests.ts

THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://127.0.0.1:55440/threadflo_intelligence_redesign_test \
node --import tsx scripts/intelligence-redesign-tests.ts

# Point to a local dev:test server started with the same DB and test token.
THREADFLO_INTELLIGENCE_TEST_TOKEN=intelligence-local-test-only \
PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://localhost:3145 \
PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers \
npx playwright test e2e/intelligence-connected.spec.ts --project=chromium
```

The redesign test creates and removes only known fictional product/stock rows in the allowlisted database. It verifies successful unsold results, reconciliation failure, missing coverage, incompatible units, sold/reserved exclusions, exact sale identity and tenant isolation. Connected tests cover existing authority, stale previews, audit preservation, duplicated/lost approval responses, report aggregation and provider failure. Browser tests exercise 360px, 390px and 1440px layouts, persistent chat/attachment reload, actual local reports, settings, saving, proposal edit/apply/status recovery, attachment failure and desktop history.

Hosted private uploads/photos, live provider interpretation, physical iOS/Android keyboard behaviour and streaming interruption have not been validated in this isolated environment. The current response transport is non-streaming. These remain release checks, not passed tests. Product-card calculation is database-tested; authorised hosted photograph delivery requires a connected storage test.

## Visual fidelity ledger

| Reference landmark | Result / intentional difference |
| --- | --- |
| Ask header and greeting | Compact pill selector, menu/new-chat icons, centred serif greeting and actual business name |
| History | Mobile side sheet, search, grouped rows, current chat and branch footer; desktop keeps main content usable |
| Sales answer | Three metrics plus soft-blue time chart; actual gross-sales definition and counting details remain visible |
| Product cards | Stable IDs, authorised photo lookup, stock/unit and source links; missing photos use icons, not example sarees |
| Proposal | Bordered before/after card and approval actions; additional tax/rounding details retained for financial correctness |
| Attachments | Five genuine supported options in a bottom sheet; upload clearly says it is not automatic analysis |
| Report library | Compact heading/new-report button, category pills and bordered real saved/common report rows |
| Report detail | Metrics, chart/table, underlying records, settings and snapshot-aware follow-up composer |

Generated screenshots live outside the repository under `/private/tmp/intelligence-*.png`. They display fictional fixture values and must not be mistaken for live shop performance. The reference was compared with rendered screenshots; image-hosted product photos and physical-keyboard fidelity are explicitly unverified.
