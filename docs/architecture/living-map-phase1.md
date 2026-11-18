# Living Map and Control Room, phase 1: backend foundation

Branch `feature/living-map-phase1`, cut from `main` at `435ead7`. Not merged and not deployed. Migration `087` has been applied only to the throwaway PGlite database in `scripts/living-map-db-tests.ts`.

This phase adds no screen, no agent, no model call and no scheduler. It makes the existing system describable, so that it can be measured and the measurements can be traced back to the architecture.

## 1. Shape

```text
lib/living-map/graph.ts        typed, version-controlled registry (nodes, edges, evidence, telemetry bindings)
        │  node ids are referenced by
        ▼
existing records ───────────── ops_events · intelligence_insights · intelligence_proposals · intelligence_audit
        │                       production_job_events · document_extractions · visual_human_corrections
        ▼
lib/living-map/metrics.ts      pure metric definitions and calculators (explicit denominators and states)
lib/living-map/measurement.ts  contract v1: stages, decisions, evidence levels, assessments
lib/living-map/sources.ts      bounded service-role reads, called only behind the operator check
        │
        ▼
/api/internal/living-map/*     operator-only JSON (404 for everyone else)
living_map_outcome_assessments the one new table: immutable, evidence-graded assessments
```

Business tables stay the source of truth. Everything under `lib/living-map` is derived, and nothing in it writes a business table.

## 2. Reused, not duplicated

| Need | Reused |
| --- | --- |
| Event sink, idempotency, sanitising, retention | `ops_events` with `recordOpsEvent`, the metadata allowlist, the `(business_id, idempotency_key)` unique index and `ops_prune_telemetry` (90 days) |
| Best-effort write after the response | `runDiagnostic` / `after()` in `lib/observability/hooks.ts` |
| Generated insights, versions, occurrences | `intelligence_insights` (`rule_version`, `occurrence`, `status`, `first_detected_at`) |
| Accepted versus executed | `intelligence_proposals.status` and `intelligence_audit` (one row per executed operation id) |
| Domain confirmation for due-date changes | `production_job_events.id = operation_id` |
| Model and version quality | `document_extractions` (`model`, `prompt_version`, `status`), `visual_human_corrections`, `model_improvement_experiments` |
| Incidents | `ops_issue_signals` fingerprints and `support_issues` counts |
| Operator authorization | `requireOperatorUser` / `THREADFLO_OPERATOR_USER_IDS` |
| Tenant authorization for ingestion | `intelligenceActor`, `allowedEntities` and the insight rule domain checks in the existing workspace route |
| Agent boundaries | `lib/observability/agents.ts` v1, extended with one read action |

There is no graph database, no second event table, no copy of transactions, movements, model results or audit rows.

## 3. Product graph

`GRAPH_VERSION = 1`. Node ids are `kind:slug`, for example `workflow:purchase.inward`. An id is never renamed or reused. Shared infrastructure (commit boundary, auth, workers) has no owning module. Every other node `belongs_to` a module or workflow.

Each node carries:

- `status`: `implemented`, `partial` or `disabled`. This is what the code on this branch shows. `partial` and `disabled` require a `gap`. Deployment is reported as `unverified` everywhere.
- `evidence`: code, spec, test and migration paths. A test fails if any path is missing.
- `telemetry`: which existing records describe it. This covers ops event names (each emitted name is bound to exactly one node, and reserved names are declared), operation types, insight rules, proposal capabilities and tables.
- `outcomes`: success and failure event pairs. A failure rate exists only where both sides are emitted. `purchase.failed` and `sale.failed` are emitted for both posts and returns, so their rates live on `module:purchase` and `module:sales`, not on a single workflow. Garment jobs emit no success event, so they have no failure rate.

Relationship kinds and the node kinds each may join (`EDGE_RULES`):

| Edge | From | To |
| --- | --- | --- |
| `belongs_to` | any non-module | module, workflow |
| `depends_on` | module, workflow, step, model, capability, integration | module, workflow, model, capability, integration, infrastructure |
| `reads_from` | workflow, step, model, capability, integration | entity |
| `writes_to` | workflow, step, capability, integration | entity |
| `triggers` | workflow, step | workflow, step |
| `produces` | workflow, step, model, capability | entity |
| `evaluated_by` | workflow, model, capability | infrastructure |

Current nodes:

- **Modules (10):** purchase, production, sales, masters, inventory, intelligence, vision, bridge, accounting, observability.
- **Workflows and steps:**
  - Purchase: inward and return. Invoice capture with three steps (upload, processing, review).
  - Production: job issue, job receive, workspace commands (partial).
  - Sales: sale and return.
  - Inventory: godown transfer, product search.
  - Masters: item catalogue (partial).
  - Vision: garment analysis.
  - Intelligence: Ask, Reports, insight evaluation, and the insight engagement step (partial).
  - Bridge: ERP sync and printing.
  - Observability: support report.
- **Capabilities:** six insight rules (two disabled with their blockers) and two approved actions.
- **Models:** invoice extraction, garment attribute classifiers.
- **Integrations:** accounting sync, Zoho Books.
- **Infrastructure:** diagnostic events, operational commit boundary, leased workers, Supabase auth, planner evaluation, vision benchmark, outcome assessments.
- **Entities (9):** purchase, sale, production job, product, inventory movement, invoice document, insight, proposal, accounting sync event.

Not on the graph because I could not verify their wiring well enough to state relationships: communications/WhatsApp, sharing, retail-specific flows, onboarding, the Owner dashboards and the Product Passport.

## 4. Measurement contract v1

`lib/living-map/measurement.ts`, `STAGES` records which record proves each stage.

| Question | Insight | Proposal |
| --- | --- | --- |
| Presented? | `generated`: `intelligence_insights`. An API response counts as served, not displayed, and is deliberately not recorded. | `generated`: `intelligence_proposals` |
| Engaged? | `displayed` and `opened` ops events. **Pending:** the cards do not send them yet. | Not recorded |
| Decision? | `intelligence.insight_decided`, emitted by the server on dismiss (rejected) and snooze (deferred). Insights have no accept or modify control. | Status: `awaiting`, `applied` or `failed` means accepted. `discarded` or `declined` means rejected. `ready` is pending. `stale` or `expired` means lapsed. Proposals are immutable, so modified is not observable. |
| Executed? | Not applicable: no action launches from a card | Only when `intelligence_audit` has the operation and, for due dates, the Production event exists on the proposal's job. An `applied` status alone is graded `insufficient`. |
| Accurate or outcome? | `status = resolved` is graded `system_observed` | Business effect is not evaluated in v1 |
| Did Threadflo cause it? | Never claimed. `causal_status` is `not_assessed` or `observed_change_only`. The database refuses anything else, because there is no holdout. | Same |

Evidence levels, weakest first: `unavailable`, `insufficient`, `user_reported`, `system_observed`, `transaction_verified`. An assessment can say `executed` only with `transaction_verified` and an operation id. Both the builder and a database constraint enforce this.

Engagement events use `ops_events`:

- Names: `intelligence.insight_displayed`, `intelligence.insight_opened`, `intelligence.insight_decided`.
- Metadata: `rule`, `ruleVersion`, `occurrence`, `surface` or `decision`. These are four new allowlisted keys, and each is a short token or a number.
- Idempotency keys: one per person, insight and occurrence (and decision).

## 5. Persistence

`supabase/migrations/089_living_map_outcome_assessments.sql`. It is additive and safe to replay.

- One row per assessment. The insert is idempotent on `(subject_kind, subject_id, subject_occurrence, method_version, assessment_hash)`.
- An update trigger makes rows immutable. A changed situation is a new row, so history keeps its `subject_version` (rule version or proposal rules).
- `subject_id` has no foreign key on purpose. An assessment outlives the insight retiring or the thread being deleted.
- RLS is on. `select` and `insert` are granted to `service_role` only, with nothing for `authenticated` or `anon`.
- Retention: kept while the business exists and removed by cascade with it. Rows hold enums, ids, versions and fixed sentences only. `ops_prune_telemetry` is unchanged and does not touch this table.

## 6. APIs

All live under `/api/internal/living-map`. All of them return `404` unless the session user is in `THREADFLO_OPERATOR_USER_IDS`, they set `cache-control: no-store`, and an unexpected error returns `503` without detail.

| Method and path | Returns |
| --- | --- |
| `GET /graph` | Versions, node and edge kinds, edge rules, every node and edge, and validation problems (expected empty) |
| `GET /nodes/:id` | The node, incoming and outgoing edges, related nodes, provenance (evidence and telemetry), metric definitions, and measurement stages |
| `GET /nodes/:id/metrics?days=30&businessId=` | Computed metrics. `days` is 1–90 (default 30). `businessId` optionally narrows to one store. |
| `GET /nodes/:id/agent-context` | Agent node context v1 (section 8) |
| `GET /overview?days=30` | For each module: node counts by status and the failure rates that are defined |
| `GET /assessments?nodeId=` | The latest 100 assessments for a node |
| `POST /assessments` `{subjectKind, subjectId}` | Derives an assessment from the authoritative records and stores it. `201` if new, `200` if identical to an existing one. The business id comes from the subject row, never the body. |

Use `module%3Apurchase` or `module:purchase` in the path; both work.

Merchant-side ingestion: `POST /api/intelligence/workspace` with `{action: "insight-engagement", id, entity, kind: "displayed" | "opened", surface: "ask_landing" | "insight_list" | "conversation"}`.

- It uses the existing session actor, origin check, body limit and branch check.
- It reuses the dismiss path's visibility check, so the row must be in the actor's business and branch and the user must be authorised for every domain of the rule.
- Unknown keys are refused.
- It returns `202 {accepted: true}`. The event is written after the response, best effort.

## 7. Metrics

Every result reports:

- `state`: `ok`, `insufficient_data` or `unavailable`, with a `reason`.
- `value`, `numerator`, `denominator` and `sampleSize`.
- `minimumSample`, default 20 for rates.
- The window.
- `coverage`: the number of businesses, plus for each source the rows loaded, the limit, whether it was truncated and whether it was available.
- Caveats.

`value` is `null` unless the state is `ok`. A source that hits the 10,000-row limit makes the result `insufficient_data` (`row_limit_reached`); it does not quietly undercount.

| Metric | Node(s) | Status |
| --- | --- | --- |
| `workflow.failure_rate`, `workflow.retry_rate` | `module:purchase`, `module:sales`, job issue, job receive, godown transfer, invoice upload, invoice processing | Live |
| `invoice.unfinished_rate` | Invoice upload, invoice processing | Live |
| `insight.generated`, `insight.resolution_rate` | Four enabled insight rules | Live |
| `insight.decisions` | Four enabled insight rules | Live from this change onward |
| `insight.display_rate`, `insight.open_rate`, `insight.rejection_rate` | Four enabled insight rules | **Pending**: returns `unavailable` / `not_instrumented` |
| `proposal.acceptance_rate`, `proposal.verified_execution_rate`, `proposal.lapse_rate` | Both actions | Live |
| `extraction.failure_rate`, `extraction.review_rate` (by `model@prompt_version`) | Invoice extraction | Live. `needs_review` is the model's own flag, not ground truth |
| `vision.corrections` | Garment attributes | Live as a count. No reviewed denominator, so there is no rate |
| `assessment.coverage` | Insight rules and actions | Live |

These cannot be measured yet:

- Insight display, open and dismissal rates, until the cards post `insight-engagement`.
- Production workspace and catalogue failure rates, because no ops events are emitted there.
- Garment job failure rate, because no success event is emitted.
- Product search failure rate, because successes are sampled.
- Proposal display, insight-to-action linkage and modified decisions.
- Invoice field-level correction rate and verified ground truth for invoice extraction.
- Any business-outcome or causal measure.

## 8. Agent node context v1

`lib/living-map/agent-context.ts`. It needs `read_product_node`, a new action in `agents.ts`. That action is allowed for `investigation` (operator only), `later` for engineering, verification and product, and denied for helper. `deploy` and `mutate_business` stay denied for every role.

The context contains the node, its relationships, aggregate metrics, evidence paths and tables, signal fingerprints and counts, open issue counts and recent `app_version`s. It also includes explicit limitations, all-false `permissions`, `contentOrigin: "system_derived"` and `trustedInstructions: null`.

It contains no business ids, no report text, no customer or invoice data and no commit history (`release.commit` is `null`). Nothing consumes it yet.

## 9. Reliability and privacy

- Business writes are untouched. The only change on a merchant path is a best-effort event after a dismiss or snooze has already committed. `noteEngagement` never throws, and a test drives it with a failing sink.
- Loaders name their columns and never select descriptions, titles, evidence payloads, extraction JSON, messages or stacks. A test fails if any of these is requested.
- Operator reads use the service role behind the operator check. Merchant users have no grant on the new table or on `ops_events`, which the PGlite tests verify.
- Every query is bounded by a window of at most 90 days and 10,000 rows, and runs only when an operator asks. Nothing runs on the merchant path besides the one event insert.

## 10. Tests

| Command | Covers |
| --- | --- |
| `npm run test:living-map` | Graph validity and stable ids; that evidence paths exist; invalid relationships; that every ops event, rule and capability maps to a node; engagement sanitising, strict body parsing and dedupe; analytics failure isolation; proposal stages; assessment overclaim refusals; metric denominators, minimum samples, truncation, unavailable sources and pending instrumentation; business filter isolation; sensitive-column checks; linkage to a same-business audit row and job event; decision attribution; agent boundaries; operator-only routes |
| `npm run test:living-map-db` | 087 applies and replays; dedupe; constraints; immutability; that authenticated and anon are denied; per-business idempotency on `ops_events`; that `ops_prune_telemetry` still runs and leaves assessments; cascade on business deletion |

## 11. Deployment steps (each needs approval)

1. Review and merge `feature/living-map-phase1`.
2. Apply `089_living_map_outcome_assessments.sql` to a non-production project first, after checking its migration history. It depends only on `businesses`.
3. Deploy through the existing workflow. No new environment variable is required. The APIs stay at 404 until `THREADFLO_OPERATOR_USER_IDS` is set.
4. Optionally, wire the insight cards to post `insight-engagement` (display on first render in the viewport, open on "how was this found"). Until then the three display-based metrics report `not_instrumented`.

## 12. Phase 2 recommendation

Build the Living Map and Control Room as one internal page, `/internal/living-map`, behind the same operator check, reading only these APIs:

1. Wire display and open from the existing insight cards first, sending each once per card mount. This unlocks the engagement funnel. Each call re-checks insight visibility, so it should not fire on every re-render.
2. Lay out the graph by module (static layout from `belongs_to`, no editing). Colour nodes by status and badge them by metric state.
3. The node panel shows provenance, metrics with denominators and coverage, incidents and assessments, with an "Assess" button for a proposal or insight.
4. If operators use the page enough that the 10,000-row limit is reached, move the aggregation into SQL views.
