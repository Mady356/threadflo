# Threadflo Bridge implementation status

Branch: `threadfo-bridge`. Local development only. No production deployment,
remote migration, live accounting voucher or physical print was authorised/run.

## Current versus required

| Workflow | Implemented locally | Still required for release |
| --- | --- | --- |
| Navigation | Home, Printers & Queue, ERP & Accounting; contextual settings | Final verification of all 14 wireframe states |
| Product labels | Existing identity payloads, versioned default layout, paper selection, durable queue | Full 42-label phone-to-mock-spool acceptance run; approved physical-printer verification |
| Print recovery | Durable pre-submission uncertainty marker; no automatic uncertain resubmission; explicit audited reprint | Windows spool verification and A4/A5 production-slip support |
| Tally setup | Explicit company choice, GUID discovery, saved connection scope per operation | Verified provider write permissions and historical reconciliation |
| Masters | Read-only complete snapshots; explicit canonical customer/supplier/product mapping; immutable approved decisions | Controlled creation through existing Masters where no canonical record exists |
| Baseline | Owner/admin approval of all current master identities/exclusions, immutable audit snapshot | Historical voucher/balance reconciliation; enabling automatic writes |
| Incoming receipts | Immutable GUID/version evidence; manually verified exact sale allocation through canonical Sales command | Automatic allocation/mode crosswalk, polling/checkpoints and reconnect catch-up |
| Outgoing vouchers | Existing connector XML/service and queue safety, explicit company required | Canonical sale outbox trigger, baseline gate, provider read-back reconciliation |
| Conflict handling | Changed applied receipt becomes a conflict, never overwrites posted money | Full comparison/resolution/amendment UI and acceptance tests |

**An approved identity baseline does not enable automatic two-way sync.** The
database explicitly prevents that claim at this implementation stage. This is
not the completed Bridge release.

## New routes

- `/erp/:id/identities`: saved source preview and review queue; no hardware wait.
- `GET/POST /api/bridge/erp/:id/identities`: read state, request read-only master
  collections, explicitly review a source record, approve the identity baseline.
- `GET /api/bridge/identities/search?kind=customer|supplier|product&q=...`:
  owner/admin-only, tenant-scoped canonical search (25 results).
- `/erp/:id/receipts`, `GET/POST /api/bridge/erp/:id/receipts`, and
  `POST /api/bridge/receipt-evidence/:id`: manually verified incoming receipts.

## Identity and source-of-truth rules

Migration `058_bridge_identity_baseline.sql` builds on `053_threadflo_bridge.sql`
and `057_bridge_receipt_review.sql`. Apply only to an authorised environment
after reviewing migrations; none have been applied remotely by this task.

`bridge_source_records` and `bridge_source_snapshots` contain source evidence,
not business masters. Source GUID + version + company/endpoint/device scope
identifies each immutable version. Reusing that identity with different content
is refused. The complete current snapshot is retained even for a zero-row
collection. Malformed XML, status pages, wrong object types, missing IDs and
duplicate identities cannot establish an empty baseline.

Review links to existing `products`, `customers`, or `external_parties` rows.
Business-group ownership is checked in the database. Supplier links only target
supplier/manufacturer parties. Similar names never auto-merge records. Excluded
records require a reason. An approved canonical mapping cannot be reassigned.
New source versions require another decision; prior decisions remain intact.

All three master snapshots and every current decision must exist before owner/
admin baseline approval. The baseline records actual source versions and
canonical IDs, including exclusions, plus actor/time and a transactional audit
event. It never replays opening balances, sales, receipts or stock movements.

The review page shows at most 100 records, pending first, so reviewed items make
room for the rest. Counts and approval checks include the entire snapshot.
Source tables/views and mutation RPCs are service-only; browser routes enforce
authenticated tenant scope and management permissions.

## Recovery and security limits

- ERP jobs freeze provider, mode, device, host, port, company and company GUID.
  Changed scope blocks dispatch and result application. Older jobs without a
  recorded scope fail closed; rebuild safe reads, reconcile uncertain writes.
- Company discovery does not choose the first open company automatically.
- Local helper rejects redirects and oversized/incomplete responses. Cloud XML
  handling is bounded to 2 MB; source parsing limits nesting to 64 and snapshots
  to 10,000 records. DTD/entity declarations are rejected.
- `fast-xml-parser` 5.11.2 was added because the old regular-expression reader
  could mistake malformed responses for empty catalogues. Its structural parser
  is used for master collections, with numeric coercion disabled to preserve
  source IDs. See the [upstream documentation](https://github.com/NaturalIntelligence/fast-xml-parser).
- Print spool acknowledgement means submitted to the OS, not physically printed.
  A persisted uncertain submission is not automatically resent after restart.
- Stable Tally REMOTEID alone is not a universal exactly-once guarantee. Lost
  write responses still require external-record reconciliation before resend.

## Verification commands

```sh
npm run test:bridge
npx tsc --noEmit --pretty false
/Users/maadhavangupta/.cargo/bin/cargo test --manifest-path bridge-agent/src-tauri/Cargo.toml --locked
```

The database tests require the existing isolated fictional localhost fixture
with the canonical Sales schema and migrations 053/057. They reject non-local
URLs and other database names; all test records roll back. The identity test
also applies migration 058 inside its rolled-back transaction.

```sh
BRIDGE_RECEIPT_TEST_DATABASE_URL=postgresql://maadhavangupta@127.0.0.1:55440/threadflo_bridge_20261011 node scripts/bridge-identity-db-tests.mjs
BRIDGE_RECEIPT_TEST_DATABASE_URL=postgresql://maadhavangupta@127.0.0.1:55440/threadflo_bridge_20261011 node scripts/bridge-receipt-db-tests.mjs
PORT=3146 npm run dev:test
BRIDGE_ROUTING_LOCAL_TEST=1 PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3146 PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers npx playwright test e2e/bridge-routing.spec.ts --project=chromium
```

Observed results on 2026-10-11:

- 32/32 service tests and existing Bridge migration suite passed.
- Local PostgreSQL identity tests passed: complete snapshot requirement,
  unresolved approval blocking, replay, immutable mappings, wrong tenant/actor,
  company change, no extra masters/sales/stock, restricted table/RPC privileges.
- Earlier canonical receipt fixture: ₹10,000 sale + one ₹4,000 payment leaves
  ₹6,000; replay adds no payment; edited receipt conflicts, no new stock/sale.
- 16 native Rust tests passed in the previous implementation pass.
- Typecheck and targeted ESLint passed. The database-disabled production build
  passed, including type validation and generation of 232 static pages, with
  existing hook/image warnings and a Supabase Edge-runtime warning. No claim of
  a warning-free whole-repository lint pass.
- Desktop/mobile routing and disabled-approval tests: 2/2 passed on rerun.
  First desktop run timed out at login's five-second assertion during cold
  development compilation; do not treat this as a production latency result.
- Local UI at 1440×1000 and 390×1000: no page errors or horizontal overflow.
  Empty/unverified state tested; a populated review has SQL/service coverage,
  but not yet full browser-to-real-provider acceptance coverage.

## Measured performance and visual scope

Eight development-mode clicks from ERP detail to identity preview:
2698, 347, 847, 863, 353, 852, 862, 851 ms. Median (middle-pair average):
851 ms; nearest-rank p95: 2698 ms. Compilation/build and other local processes
were active. No comparable pre-change baseline exists, and these measurements
do not meet or establish the production warm-navigation target. The new loading
boundary provides feedback; it is not claimed as a measured latency improvement.

Compared with the supplied preview wireframe: three-item navigation, serif
heading/copy hierarchy, muted-blue read-only callout, restrained table layout,
and mobile containment were checked. Differences are deliberate where live
data/implemented capability differs from the fictional prototype: no invented
842-item counts, no historical-voucher count, no automatic-sync success badge,
no unsafe one-click import. The full 14-state fidelity review is still pending.

Dependency audit reported 18 existing project advisories, including critical
Next.js issues. The added XML parser had no reported advisory in that audit.
Do not release without separately reviewing/upgrading affected dependencies;
no unrelated `npm audit fix` or major upgrade was performed.

## Next implementation gate

Finish canonical sale outbox + provider read-back, approved bill/payment-mode
crosswalks, automatic receipt discovery and durable reconciliation checkpoints.
Only then enable a supported-operation policy after historical reconciliation.
Demonstrate the complete two-way ₹10,000/₹4,000 fixture across replay and restart.
Follow with conflicts/amendments, A4/A5 slips, complete visual
and performance checks, and separately approved live hardware/provider tests.
