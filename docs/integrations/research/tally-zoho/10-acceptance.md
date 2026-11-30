# 10 Acceptance evidence

Run on 2026-11-27, macOS arm64, Node 22.22.0, PostgreSQL 17.11 (throwaway clusters). **All providers and data are synthetic.** Machine-readable results: [`evidence/acceptance.json`](evidence/acceptance.json) and [`evidence/experiments.json`](evidence/experiments.json).

## Commands and results

| Command | Result |
|---|---|
| `npm run test:research:tally-zoho` | **14/14 PASS** (repeated runs) |
| `npm run test:research` (foundation A01–A30, B01–B10) | **37/37 PASS** with the Tally/Zoho registrations and the A30 allowlist |
| `npm run test:bridge` | PASS: bridge TS suite, migrations, bootstrap, shop-import SQL and orchestration |
| `npm run test:zoho` | PASS |
| `npm run test:accounting` | PASS |
| `npm run test:final-redesign` | PASS (operational Production/Sales SQL regressions) |
| `npm run test:zoho:db` | PASS against the full migration chain in a throwaway loopback database (`scripts/intelligence-local-db.ts`) |
| `runAdapterContract` | Tally 17 checks; `zoho.books.in` 24 checks; all 8 Zoho data-centre adapters register (registration enforces declared versus implemented) |
| `npx tsc --noEmit -p tsconfig.json` | 0 errors |

**Not run locally:**

- `test:zoho:e2e` (Playwright against a credential-free server) and the `bridge-desktop` suites. **CI will not run them for this PR either**: the Zoho workflow triggers only on PRs into `main`, and this PR targets the foundation branch. They passed in CI on foundation PR #45. No operational Zoho or Bridge code changed here; they run when this work reaches `main`.
- Real providers: blocked by design.

## Required coverage

| Requirement | Test |
|---|---|
| Multiple accounts and business isolation | TZ03 (two companies of one business kept separate; other business refused and unreadable), TZ08 (one organization per connection) |
| Tally company/device scope mismatch | TZ03 (business, device and GUID fence before any read; device with another company open → `authorization_required`) |
| Async Bridge pending/resume, idempotent tasks | TZ04 |
| Accounting write tasks | TZ05 (7 write/injection attempts; rogue adapter; every plan that reached Bridge was an Export read) |
| Oversized, incomplete and malformed XML | TZ06 (window halving; malformed, LINEERROR and unsplittable oversize fail without advancing evidence; device offline retried) |
| Exact identifiers and decimals | TZ02 (typed scalars, "16160.00", "1500.00/pcs", GUIDs); Zoho ids kept as text (TZ10, TZ11) |
| Zoho wrong organization and data-centre isolation | TZ08 |
| Excessive or write-capable authorization | TZ08 (CREATE, DELETE, full access, multi-org refused; nothing stored) |
| Pagination, rate limits, retries, expired credentials | TZ09 |
| Historical and incremental changes | TZ07, TZ09 (range; incremental honestly refused), TZ10 (edits) |
| Partial versus detailed records | TZ10 |
| Original document checksums | TZ11 |
| Sensitive masking and exports | TZ12 |
| Experiments | TZ13 ([06](06-experiments.md)) |
| No operational changes | TZ14 (research DB only; pure Bridge modules; no posting path) |

## Explorer (database-backed, synthetic)

Produced with `npm run research:dev -- --setup-only`, then `node --import tsx scripts/research/tally-zoho-seed-dev.mts`, then `npm run research:dev` → http://localhost:3190/internal/research. Screenshots:

| Screenshot | Shows |
|---|---|
| [01](evidence/screenshots/01-tally-connection-capabilities.jpg) | Tally connection and dataset declarations |
| [02](evidence/screenshots/02-datasets-tally-zoho.jpg) | Tally and Zoho datasets side by side |
| [03](evidence/screenshots/03-tally-voucher-nested-allocations.jpg) | Native voucher with bill allocations and typed scalars |
| [04](evidence/screenshots/04-zoho-invoice-summary-then-detail.jpg) | Zoho invoice: summary version, then detail version |
| [05](evidence/screenshots/05-comparison-tally-references-vs-zoho.jpg) | Read-only comparison of Tally references with Zoho references. The two synthetic merchants differ, so there are no matches. |
| [06](evidence/screenshots/06-zoho-original-bill-attachment.jpg) | Original bill attachment stored with sha256 |
