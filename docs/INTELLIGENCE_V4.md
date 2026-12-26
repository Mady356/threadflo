# Intelligence v4 — insights, a second safe action, documents and report findings

Branch `feature/intelligence-v4`, created from `main` (5fda938) on 12 October 2026 in an isolated worktree. The main checkout's uncommitted Bridge/vision work was not touched. No push, deployment, hosted migration, live-data write or paid provider call was made.

Ask and Reports remain the only primary views. Everything below extends the existing workspace (`intelligence_threads/runs/proposals/report_runs`), the shared report calculator, the existing permission model and the existing Production and document services.

## 1. Capability map before this work (audited against code and tests)

| Status | Capability |
| --- | --- |
| Implemented and verified (local DB + browser) | Private threads/search/pin/archive/delete; seven report families with frozen snapshots and source paging; purchase delivery-charge proposal with exact-payload transactional apply, sharing for approval and audit; unsold inventory (recorded-v2); record attachment; provider-unavailable handling |
| Implemented, not verified | Hosted RLS/PostgREST, signed document access, live model interpretation |
| Partially implemented | Follow-ups (scanned the last 4 runs, sent previous questions to the model); jobs “overdue” (counted drafts); customer grouping (raw customer UUIDs); month comparisons (equal-length window, e.g. Sep vs 2–31 Aug); category filter (exact text only; unsold used substring matching); uploads (stored, labelled “not analysed”, never readable in Ask) |
| Missing | Insights; report interpretation (reserved slot only); CSV export; slow movers; unsold ageing; any action other than purchase delivery; document questions; capability registry; run telemetry |
| Blocked by data | Supplier balances (no allocation ledger); profit/margin (no cost allocation or returns rules); supplier quality/return-rate rules (no validated denominators); forecasts; overdue customer balances where no due date is recorded |

Found along the way and fixed: two stale test fixtures (purchase lines must reference a real product since migration 040; an unscoped seed check), a stale browser assertion (history became a dialog in `ed2493a`), a sticky-composer overlap at full scroll, the Reports library’s last row hidden under the tab bar, picker clicks silently dropped while a search was in flight, and proposals hidden in chats with no messages.

## 2. What changed

**Architecture.** `lib/intelligence/capabilities.ts` is the registry: intent → capability, required domains, sources, prerequisites, result, evidence and effects, plus disabled capabilities with their blockers. The planner (`intelligencePlan`, schema `intelligence_query_v3`) still makes one strict-JSON call and can only pick a listed intent. It now receives the question and structured context only (attachment kind, active query definition) — no previous questions, record or document contents. Runs are bounded (`RUN_LIMITS`): one model call, at most 4 deterministic steps, 45 s, 20,000 source rows, 4,000-character questions, existing per-minute rate limit.

**Shared calculations.** `calculateReport` (no persistence) is used by Ask, Reports, insights and exports; `executeReport` persists the immutable snapshot. Results now record `rules` (`recorded-v2.1`), comparison label, filters, branch name and deterministic `findings`. Saved definitions keep the `recorded-v2` schema and stay byte-identical (thresholds exist only on the new family).

| Rule | Definition |
| --- | --- |
| Calendar comparison (v2.1 change) | “This month” compares with the same days of the previous month (clamped, leap years handled); “last month” with the previous calendar month. Rolling periods compare with the preceding equal window. A zero prior value yields no percentage and an explicit limitation. Earlier snapshots are unchanged. |
| Category wording | Exact match, or a unique singular/plural match that is disclosed (“Kurtas (matched from ‘kurta’)”). Ambiguous or unknown wording asks with structured choices; it never guesses. |
| Unsold ageing | Unchanged inclusion rule. Each row gets the earliest stock date (received date, else record creation) and is marked “in stock for the whole period” or “arrived during the period”. Split/moved rows can only understate age. |
| Slow movers (`slow-movers-v1`) | Same unit only: available ≥ 10 and recorded quantity sold ≤ 2 over 60 days, stock held throughout. Thresholds are report settings. Mixed or missing units are excluded with a warning. A review list, not a forecast. |
| Overdue jobs (`jobs-overdue-v1`) | Sent (active) job, recorded due date before today in the reporting timezone, and output still to come back. Drafts, missing dates and legacy jobs are never overdue. Karigar names and pending quantity per unit are shown. |
| Customer balances | Outstanding = total − returns − payments. Overdue only when the sale records a “balance due by” date that has passed. The connected Sales flow does not capture that date today, so balances are normally reported as outstanding. |

**Insights** (`lib/intelligence/insights.ts`, `lib/server/intelligence-insights.ts`). Four enabled rules reuse the report calculator: overdue jobs (one card per job), stock unsold for 60 days (whole-period stock only; newer stock mentioned separately), slow movers, customer balances. Supplier quality and return-rate rules are present but disabled with blockers. Stored in `intelligence_insights` with rule version, fingerprint, evidence (records, inputs, snapshot), coverage and lifecycle. Evaluation runs at most once per rule and branch per TTL (default 15 minutes, `INTELLIGENCE_INSIGHT_TTL_SECONDS`), with a short claim to avoid duplicate work and no model call. Resolved conditions retire; a returning condition is a new occurrence. A coverage failure is recorded and leaves the previous state alone. Dismiss and snooze are per user. An insight is shown only when the user is authorised for every domain it uses. The Ask landing shows two compact cards and “See all”; full cards in the conversation show how each was found.

**Second safe action: `production.due_date`** (`lib/server/intelligence-actions.ts`). Chosen because Production already has a revision-checked, idempotent `revise` command with its own job event. A proposal is limited as follows:

| Step | Boundary |
| --- | --- |
| Prepare | Attached sent job, current branch Production `revise` permission, a calendar date the user wrote explicitly (relative dates are refused), today or later, different from the current date. Writes only an immutable proposal with the job revision, operation ID and command hash. |
| Apply | Requester only, through the Apply control (confirm dialog). Rechecks hash, rules version, expiry, current Production permission and job revision/due date, then replays the exact command through `productionCommand` → `commit_production_workspace` (one transaction, one event, idempotent by operation ID). The outcome and audit are recorded once by `intelligence_record_outcome`. |
| Never changes | Stock, items sent or received, rate, payments, posting; no message is sent. |
| Recovery | A lost response is resolved by Check status, which looks for the committed Production event with the same operation ID. A new operation ID is never created. Stale, expired, tampered, discarded and permission-revoked cases are rejected. |

The purchase RPC now refuses non-purchase proposals. Production drafts from selected items (`production.draft`) are the next increment and are disabled with a blocker.

**Documents in Ask** (`lib/server/intelligence-documents.ts`). The same private `vision_documents` and `document_extractions` are used, and the uploader plus purchase access are required. States are shown separately: uploaded, queued, reading, extracted, needs review, failed. Uploading never reads or creates anything. “Read this document” queues the existing extraction pipeline when it is configured (disabled in the local fixture). Deterministic answers cover the delivery charge, the total, unreadable fields (nulls, low confidence, quality and review flags) and a side-by-side comparison with exactly one recorded purchase (document vs recorded; differences listed; nothing overwritten). Page numbers appear only where the pipeline recorded them. Document text never reaches the planner and cannot create proposals. Embedded-PDF-text reading is not implemented.

**Reports.** “What stands out” shows deterministic findings: change, largest contributor to the net change (“arithmetic contribution, not a cause”), groups that dropped to zero, concentration, average bill, ageing split, overdue/undated jobs and balance limitations. “How we counted” now lists branch, period, comparison, filters, timezone, rules and snapshot. **Export CSV** (`view=export`) streams the exact saved snapshot after re-authorising every domain. It includes all contributing rows, metadata, and formula-injection protection. Evidence paging stays independent of totals.

**Ask UX.** Structured follow-ups are stored as `context.activeQuery`/`pendingQuery`, covering requests like “only sarees”, “what about last month” and clarification choices that carry a structured `refine`. Ask can show the records behind a number and offer to save a report (the save itself is a separate user action). Unsupported requests name the disabled capability and its blocker. An attached record shown without AI interpretation is labelled as such. Reopened history re-authorises insights and documents and hides what is no longer allowed.

**Telemetry.** `intelligence_runs.metrics` records provider (`model`/`fixture`/`structured-choice`), intent, capability, planner and DB timings, steps, record counts, token usage and error class. It never stores question or answer text. Proposal outcomes and the audit trail record approvals and duplicate prevention. Aggregate example:

```sql
select metrics->>'intent' intent, count(*), percentile_cont(.5) within group (order by (metrics->>'totalMs')::int) p50_ms,
 count(*) filter (where status='failed') failures, sum((metrics->'usage'->>'input')::int) input_tokens
from intelligence_runs where created_at > now() - interval '7 days' group by 1;
```

## 3. Capability matrix after this work

| Capability | Implemented | Verified locally | Release gate / blocker |
| --- | --- | --- | --- |
| Sales summaries, comparisons, category/type/product/customer grouping | Yes | DB + browser | Hosted RLS |
| Purchases / supplier recorded value | Yes | DB | Supplier quality metrics blocked |
| Stock, unsold with ageing, slow movers | Yes | DB + browser | — |
| Open/overdue jobs by karigar | Yes | DB + browser | — |
| Customer outstanding / overdue | Yes | DB | Sales flow does not capture a due date |
| Supplier balances, profit, forecasts | No | — | Data/rules missing (stated in answers) |
| Insights (4 rules), dismiss/snooze, retire, coverage | Yes | DB + browser | Hosted scheduling not needed (TTL on read) |
| Report findings, provenance, CSV export | Yes | DB + browser | — |
| Purchase delivery correction | Existing | DB + browser | — |
| Production due-date change | Yes | DB + browser incl. lost response | Hosted Production RPC |
| Production draft from selected items | No (disabled) | — | Next increment |
| Document questions and comparison | Yes | DB + browser (stored extractions) | Hosted storage, live extraction |
| Live model interpretation | Schema v3 | Fixture eval only | Paid smoke test needs approval |

## 4. Migration and configuration

- `supabase/migrations/060_intelligence_insights_actions.sql` (additive, replay-safe; applied twice locally and as part of the full chain on an empty database). It generalises proposals and audit to `production.due_date`, adds `intelligence_record_outcome`, recreates `intelligence_proposal_command` with a capability guard, adds the three insight tables (RLS on, service role only) and `intelligence_runs.metrics`. Apply it after 035 and 059.
- Optional: `INTELLIGENCE_INSIGHT_TTL_SECONDS` (default 900, clamped 60–86400). The existing `OPENAI_*` and `INTELLIGENCE_*` settings are unchanged.
- **Ask switch (added 25 December 2026): `INTELLIGENCE_ASK_ENABLED`.** Server-only, **off by default**. Only the exact value `1` turns Ask on; blank, missing or anything else is off. Before this switch, live Ask was held back only by leaving `OPENAI_API_KEY` empty, and production needs that key for bill reading.
  - **Off:** `/api/intelligence/workspace` refuses every chat action (`create`, `message`, `attach`, `analyse-document`, `prepare`, `prepare-due-date`, `proposal`, `refresh`, `rename`, `pin`, `archive`, `delete`) with 403 and "Ask is not switched on for this shop yet.", before any model call and before anything is saved. `send()` has the same lock a second time. On screen, the question box is replaced by that one line, and "Ask Threadflo" / "Ask about this report" buttons are not shown.
  - **Still on while off:** Reports (`report`, `save-report`, `update-report`, `delete-report`, `rename-report`), the checks from recorded data (`insight-state`, `insight-engagement`) and every read.
  - **On:** exactly the behaviour described in the rest of this document.
  - The browser never reads the variable. It is told by `/api/workspace/bootstrap` as `flags.ask`. Code: `lib/intelligence/ask-switch.ts`. Tests: `scripts/intelligence-ask-switch.test.ts`, `scripts/intelligence-ask-switch-route.test.ts` (fast checks suite `intelligence-ask-switch`).
  - The local fixture server (`scripts/dev-intelligence-test.mjs`) and the database suites that ask questions set it to `1` themselves. A hand-started server for `e2e/intelligence-connected.spec.ts` or `scripts/ai-pilot-acceptance/intelligence.ts` needs `INTELLIGENCE_ASK_ENABLED=1` too.
  - To turn Ask on for the live app: set `INTELLIGENCE_ASK_ENABLED=1` in the server environment and redeploy. To turn it off: remove it and redeploy. It is one switch for the whole deployment, not per shop.

## 5. Tests run (12 October 2026, isolated loopback PostgreSQL 17 on port 55441, fictional data)

The empty database was bootstrapped with `scripts/intelligence-local-db.ts`: the full 001–060 chain, local auth/storage scaffolding and a local `real[]` stand-in for pgvector so that 016-dependent migrations install.

| Command | Result |
| --- | --- |
| `node --import tsx scripts/intelligence-v4-unit-tests.ts` | 8 groups pass |
| `node --import tsx scripts/intelligence-eval.ts` | Fixture planner 34/34. This is not model accuracy |
| `… scripts/intelligence-v4-tests.ts` (DB) | 22 checks pass |
| `… scripts/intelligence-connected-tests.ts` (existing) | Pass, after the two fixture fixes |
| `… scripts/intelligence-redesign-tests.ts`, `intelligence-workspace-tests.ts`, `intelligence-tests.ts` | Pass |
| `INTELLIGENCE_E2E_ALL=1 npx playwright test -c playwright.intelligence.config.ts --workers=1` | 2/2 pass (existing connected flow + v4) at 360/390/1440 |
| `npx tsc --noEmit` | Pass |
| Scoped `eslint --max-warnings=0` on all changed Intelligence files | Pass |
| `NEXT_DIST_DIR=.next-intelligence-build npm run build` | Pass (pre-existing warnings elsewhere) |

The DB tests cover: returns/cancellations, zero denominators, February/leap-year/timezone boundaries, newly received and reserved stock, mixed units, missing due dates, incomplete coverage, Ask/Reports/export agreement, tenant and branch isolation, revoked access (including reopened history), private dismissals, tampering, concurrent approval, stale/expired/lost-response/duplicate handling, audit after chat deletion, malicious document text, failed extraction, inaccessible uploads, provider outage without fabricated answers, and telemetry that holds no text.

Environment for the DB and browser runs:

```sh
export THREADFLO_INTELLIGENCE_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55441/threadflo_intelligence_20261001
export THREADFLO_PRODUCTION_TEST_DATABASE_URL=$THREADFLO_INTELLIGENCE_TEST_DATABASE_URL
export INTELLIGENCE_TEST_PROVIDER=deterministic INTELLIGENCE_RUNS_PER_MINUTE=30 INTELLIGENCE_ASK_ENABLED=1
node --import tsx scripts/intelligence-connected-tests.ts   # base fixture (re-applies 035)
psql "$THREADFLO_INTELLIGENCE_TEST_DATABASE_URL" -f supabase/migrations/060_intelligence_insights_actions.sql
npm run test:intelligence:v4:db
npm run test:intelligence:v4:e2e     # starts scripts/dev-intelligence-test.mjs on :3146
```

Screenshots from the run are in `/private/tmp/intelligence-v4-*.png` (fictional data).

## 6. Remaining release checks (not done; need explicit approval of target and operation)

1. Apply 060 to an approved non-production project after checking its migration history; verify RLS/grants and the two RPCs through PostgREST.
2. Hosted run of the due-date action against the real Production RPC, including permission revocation and a lost response.
3. Hosted private storage: upload, signed original access and a real extraction through the existing pipeline (paid provider), followed by document questions.
4. Paid provider smoke test of planner schema v3 using `INTELLIGENCE_EVAL_LIVE=1 node --import tsx scripts/intelligence-eval.ts`; report it separately from fixture results.
5. Physical iOS/Android keyboard and safe-area behaviour; CSV opening in Excel/Sheets on a real device.

## 7. Highest-value next increment

`production.draft`: prepare a Production job draft from selected unsold or slow-moving items and a chosen karigar. The domain `save` command already exists. What's missing is a proposal card with stock-row selection and a karigar picker. Pair it with capturing a “balance due by” date in the connected Sales flow, which would make overdue customer balances real instead of “outstanding”.
