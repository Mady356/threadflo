# Intelligence v3 — implementation and continuation

## Layout update

Per the subsequent user request, Intelligence now shares the other tabs’ centred, 390px phone-width shell on every viewport. The initial desktop multi-column layout described below has been removed. History and purchase review use the same sheets on desktop and mobile. The regression test checks the 390px shell on a 1440px viewport and exercises history/review at 320px and 390px without changing business behavior.

## Delivered scope

`/intelligence` now uses `components/threadflo/intelligence/IntelligenceWorkspace.tsx` and its scoped stylesheet. The reference pack informed the warm neutral surfaces, three primary tabs, private conversation sidebar/drawer, linked-record chip, action cards, mobile review sheet and desktop review panel. Existing global navigation is preserved. The purchase document preview reuses `PurchaseInvoiceDocument` without edit/save callbacks and loads only when opened.

- **For you:** current scoped received-purchase total discrepancies, confirmed/unfulfilled sales with alteration arrangements, shared purchase approvals. No invented cash/profit metrics. This is explicitly a limited set of operational checks, not all production/stock attention.
- **Ask:** server-persisted private threads and runs; title search, pagination, pin, rename, archive/unarchive, delete and reopen. Model intent selection uses the existing Responses adapter. Manual delivery preparation works without an AI key and is explicitly labelled manual, not a simulated model answer.
- **Reports:** private saved definitions, dates, day/all grouping, list/chart, current confirmed-bill totals and links to actual records. Ask and Reports use the same server report calculator. Values mean recorded tax-inclusive bills, not collections/profit; returns are not netted.

## Setup / release

Apply `supabase/migrations/029_intelligence_workspace.sql` after the existing migrations through 028 in an approved staging environment. It is replay-safe on the tested schema and requires existing purchase lifecycle and sales workspace tables. It creates five RLS-protected tables; browser roles have no direct grants. API access is through the authenticated server, not public Supabase queries. Two narrowly scoped RPCs are service-role-only.

Existing `OPENAI_API_KEY` and configured `OPENAI_VISION_MODEL` / `OPENAI_OCR_MODEL` are reused. Optional limits: `INTELLIGENCE_TIMEOUT_MS` (default 30000, clamped 1000–40000), `INTELLIGENCE_OUTPUT_TOKENS` (800, clamped 200–2000), `INTELLIGENCE_RUNS_PER_MINUTE` (10, clamped 1–30). One model call per run; no model tool execution. Questions are limited to 4000 characters. Do not log question/document payloads as telemetry.

No live database migration, provider call, business mutation or production deployment was performed for this implementation. Staging authentication/RLS integration and a real-provider smoke test remain release gates. Local browser tests use explicit fictional API fixtures; they do not prove live Supabase integration.

## Action registry and approval boundary

`lib/intelligence/workspace.ts` defines the supported `purchase.delivery` capability. `lib/server/intelligence-workspace.ts` is the domain boundary. `/api/intelligence/workspace` exposes scoped reads, thread/report CRUD, message runs, preparation and explicit proposal commands. The legacy `/api/intelligence/ask` returns 410: it previously permitted business-scoped history and is not a fallback.

| Action | Scope | Approval | Business effects |
| --- | --- | --- | --- |
| Prepare delivery | Purchase access + authorised branch + received/unposted record | None | None |
| Apply own correction | Owner/admin/manager, current purchase/branch access | Secure review button | Freight and recalculated receipt/entry totals only |
| Request approval | Requester with purchase access | Owner/admin/manager reviews shared exact proposal | None until approved |
| Decline/discard | Approver/requester respectively | Explicit command | None |
| Post/pay/receive stock/message/other edits | Unavailable in Intelligence | Existing domain workflows only | None |

Preparation stores immutable before/after documents and totals, exact capability, actor, branch, rules version, expiry and stable operation ID. The model can select a supported intent and user-supplied amount; cannot approve or commit. Invoice text and previous questions are untrusted, not proof of consent. No source-page citation is invented: the UI directs the operator to the original invoice.

`intelligence_proposal_command` locks the thread, proposal and receipt. It rechecks current actor role and branch restrictions, proposal sharing, exact approved document/rules, expiration, current receipt snapshot and received stage. Only `h.freight` may differ. Receipt, purchase entry, approval result and audit are written in one transaction. Quantities, stock events, source invoice, payments and accounting posting are unchanged. Replaying the same operation returns the persisted result. Concurrent record changes mark the proposal stale; refresh creates a new proposal and requires new approval. A lost response prompts status retrieval, not another operation ID.

Deleting a chat locks it, cancels pending proposals, hides all history and preserves independent applied audit records. Archiving prevents further chat/preparation until reopened. Shared proposals never expose private chat messages. History, attachments to records, reports and audit recheck server-side domain/branch access. The client remounts the workspace on user/branch change to avoid rendering old content. Domain permission booleans are supported; an arbitrary per-column field-policy engine does not exist in the current app and is not fabricated.

To add an action: define its allowlisted fields, permission and lifecycle policy; reuse its authoritative calculator/validator; persist an immutable preview; implement a dedicated atomic compare-and-commit path with idempotency/audit; add stale/revocation/tamper/partial-result tests; only then expose an approval control. Never let a model call a generic unrestricted CRUD endpoint.

## Verification performed

- `node --import tsx scripts/intelligence-workspace-tests.ts`: real isolated Postgres (PGlite), migration replay, exact ₹850/₹32,586 fixture, zero-effect preview, clerk→owner routing, tampering, expiration, stale snapshots, revoked branch access, decline/discard, idempotency, stock/source preservation, audit survival, database grants, ₹21,000 report/zero/missing-data semantics.
- `node --import tsx scripts/purchase-invoice-lifecycle-tests.ts`: existing receive/post, stock-once, accounting-once, GST and duplicate-invoice regressions pass.
- `e2e/intelligence-workspace.spec.ts`: explicit mocked-API browser test for private conversation reopen/rename, untrusted text rendering, preview, stale recovery, lost commit-response status check, applied result and report links. 320/390/1440 widths, no horizontal document overflow and no page errors. Screenshots: `/private/tmp/intelligence-mobile-review.png`, `/private/tmp/intelligence-desktop-review.png` (local QA artifacts, not production evidence).
- Type check and targeted ESLint; production build. Build has existing repository lint and Supabase Edge Runtime warnings.

Visual comparison: retained the reference's blue-grey hierarchy, three tabs, private-history rail, right-side before/after review, unchanged-effects checklist and mobile sheet. The desktop global nav remains the existing app nav, intentionally not the reference's replacement navigation. Invoice preview uses a scrollable read-only document to keep financial columns readable on mobile.

## Genuine gaps / disabled capabilities

This is the first complete purchase-correction vertical slice, not completion of every capability in the broad v3 brief. Still needed: production/stock attention rules; generic record attachments and uploaded-document evidence/page extraction inside chats; collection-date/promise edits; master-data and stock adjustments; drafts/receive/post operation adapters; broader report dimensions and exports; user-facing usage telemetry; full live API isolation/concurrency integration tests; long-history and actual software-keyboard device testing.

No customer messaging provider is connected, so the collection-date-plus-message partial-result scenario is **not enabled or claimed tested**. Do not expose a send-message button until a provider, recipient consent, immutable message preview, per-step outcome persistence and targeted retry tests are in place. Current narrow capabilities are honest about these limits.

History searches titles, not message bodies. Reports cap at 2,000 bills and reject broader ranges instead of silently presenting truncated totals. Purchase selection rejects branches above 200 receipts until server-side search/pagination is added. For-you sales review is capped at the 200 latest confirmed/unfulfilled visits; it is labelled review, not a proven overdue claim. These scale limits need work before a larger-tenant rollout.
