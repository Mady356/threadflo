# Pilot Pulse (HQ agent, first version)

Status: **design + implementation + synthetic test evidence only.** Built for review under INT-AGT-008, asked for by Maadhavan on 24 Dec 2026. It is not one of the six approved agents and is not accepted scope. Nothing is scheduled, deployed or wired into HQ, and **no statement here has been run against a real database.** The Brain was not reachable while this was built; the limits it must keep were taken from the build brief.

Since 1 January 2027 the same statements and sums are used by the Pilots page in HQ ([hq-pilots.md](../architecture/hq-pilots.md)), where the app sends the counts for the shops a founder lists. That page is built and not switched on, so the line above still holds: nothing has run against a real database.

## Purpose

Pilot Pulse answers one question for the founders: **while people actually use the merchant app, how does that use show up, and where does it hurt?**

From one snapshot of aggregates it reports:

- **Adoption** per organisation: active days, people active, which app areas were used, first-time milestones, days since the last activity, and whether the organisation is a real shop, the demo or a test.
- **Funnels with drop-off**: invoice uploaded → read → draft saved → posted (and discarded); sale started → confirmed → paid; job drafted → issued → received; import started → confirmed.
- **Friction findings**, each with its numbers and one plain sentence.
- **Data health**: records that do not reconcile.
- A short plain-text **digest** and the same content as structured output.

It reads and proposes only. `authorizedActions` is always `[]`. **It never writes to HQ.** Its output is a proposal a founder could add to HQ.

## Complete on its own

Pilot Pulse needs one input: a snapshot JSON file. No other Threadflo part has to be set up. A snapshot with a single signal (say, only sync jobs) and one organisation label still gives an answer; everything it could not read is reported as unknown, not as zero. The test `stand-alone: one signal and one label is enough for an answer` covers this path.

## Where it lives

| Part                                     | Path                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Snapshot contract and report types       | `lib/intelligence/pilot-pulse/types.ts`                                                         |
| Read-only statements (text only)         | `lib/intelligence/pilot-pulse/snapshot.sql.ts`                                                  |
| Build a snapshot from rows, and check it | `lib/intelligence/pilot-pulse/snapshot.ts`                                                      |
| The engine                               | `lib/intelligence/pilot-pulse/pulse.ts`                                                         |
| Offline CLI                              | `scripts/hq-agents/pilot-pulse.mjs`                                                             |
| Tests (fast, no database)                | `scripts/hq-agents/pilot-pulse.test.ts` · `npm run test:agents:pilot-pulse`                     |
| SQL check on a throwaway local Postgres  | `scripts/hq-agents/pilot-pulse-sql-db.test.ts` · `npm run test:agents:pilot-pulse:db`           |
| Fixtures (all synthetic)                 | `fixtures/agents/pilot-pulse/production-like-20261224.json`, `healthy-pilot.json`, `empty.json` |

**One exception to the house pattern.** The other agents read a snapshot somebody else made. This one also ships the SQL text that makes its snapshot, because the snapshot has to come from the live merchant database. The exception is narrow: the file only holds text. No code in this repository connects to a database with it.

## Privacy rules

1. A snapshot holds **only aggregates** per organisation per day or week: counts, durations, rates and failure reason codes.
2. No customer, supplier or staff names. No phone numbers, e-mail addresses or GSTINs. No message, note or invoice text. No item names, codes or barcodes. No amounts of money.
3. An organisation is an id plus a **label the caller supplies**. The business name is never read from the database. Each organisation has a kind: `real`, `demo`, `test` or `unknown`.
4. Every row has the same shape: `org` (UUID or null), `day` (`YYYY-MM-DD` or null; a week is given by its Monday), `dims` (short lower-case codes) and `n` (numbers). `validateSnapshot` refuses anything else: an unknown key, a code with a space or a capital in it, a string where a number belongs.
5. A code column is passed through a token filter **inside the database**: a value that is not a token of at most 48 letters, digits, `_ . : -` becomes `other`. Free text cannot leave the database even where a column holds some. Only status, kind and failure-code columns may go through that filter; a test lists them, because a one-word name would pass it.
6. The label is data. It is cut to 40 characters on one line, and anything that looks like an e-mail address, a phone number or a GSTIN is removed. It never changes a result (`an organisation label is data, never an instruction`).

## What the app already records

Found on `main` at `af24e575`. "Read" says whether Pilot Pulse uses it.

| What                             | Table · columns that matter                                                                                                        | Written by                                                                          | Read                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------- |
| Organisations, demo flag         | `businesses(id, created_at)`, `business_groups(auth_business_id, is_demo)`, `demo_seed_installations`                              | `create_owner_workspace` via `lib/server/onboarding.ts`; demo seed                  | yes                                      |
| Members and sign-in              | `business_memberships`, `auth.users.last_sign_in_at` (latest only)                                                                 | Supabase auth; `lib/server/onboarding.ts`                                           | yes                                      |
| Staff invitations                | `business_invitations(status, accepted_at)`                                                                                        | `lib/server/onboarding.ts`                                                          | yes                                      |
| Diagnostic events                | `ops_events(name, status, workflow, device_category, actor_user_id, metadata)`                                                     | `lib/observability/record.ts` through `hooks.ts`                                    | yes                                      |
| Search results                   | `ops_events` named `inventory.search_completed`, `metadata.resultCount`                                                            | `noteSearch`, from `app/api/production/products/search/route.ts` only               | yes                                      |
| Errors, including browser errors | `ops_errors(source, classification, retry_exhausted)`; message and stack are never read                                            | `record.ts`; `components/observability/OpsClientMonitor.tsx`                        | yes                                      |
| Need help? reports               | `support_issues(module, status, severity)`; the description is never read                                                          | `lib/observability/issues.ts`                                                       | yes                                      |
| Saved form drafts                | `voucher_drafts(document->>'form', updated_at)`; forms `pe`, `pr`, `si`, `sr`, `ji`, `jr`, `gt`                                    | `lib/server/voucher-drafts.ts`                                                      | yes                                      |
| Purchase draft discards          | `purchase_draft_discards(discarded_at)`                                                                                            | `discard_purchase_draft()` (migration 042)                                          | yes                                      |
| Scanned-invoice review drafts    | `draft_purchases(status)`                                                                                                          | `app/api/invoices/drafts/route.ts`                                                  | yes                                      |
| Purchases received and posted    | `purchase_invoice_receipts(stage, received_at, posted_at)`                                                                         | purchase lifecycle functions (migration 026 onward)                                 | yes                                      |
| Invoice upload                   | `invoice_ingestions(upload_status, created_at, source_ready_at)`                                                                   | `lib/server/invoice-ingestion.ts`                                                   | yes                                      |
| Invoice reading and its time     | `document_extractions(status, attempts, started_at, completed_at)`                                                                 | `lib/server/invoice-ingestion.ts`, `lib/server/vision-jobs.ts`                      | yes                                      |
| Smart-capture runs               | `capture_runs(mode, status, error, attempts, started_at, completed_at)`                                                            | `lib/server/capture-runs.ts`                                                        | yes                                      |
| Sales, payments                  | `sales_visits(status, total, paid, returned, sale_id, fulfilled)`, `sales_receipts(mode)`                                          | `sales_visit_command` via `lib/server/sales-workspace.ts`                           | yes                                      |
| Customer orders                  | `sales_orders(status)`                                                                                                             | `app/api/sales/orders/route.ts`                                                     | yes                                      |
| Returns, refunds                 | `sales_return_documents(outcome)`, `sales_refund_documents`                                                                        | Sales V2 return functions                                                           | yes                                      |
| Production                       | `production_orders`, `production_jobs`, `job_issue_slips`, `job_receive_records`                                                   | operational mutations `job_issue`, `job_receive`; `lib/server/production-orders.ts` | yes                                      |
| Stock movements, stock           | `inventory_movements(movement_type, related_entity_type, related_entity_id)`, `inventory_units(quantity)`                          | operational commit functions                                                        | yes                                      |
| Bridge sync jobs                 | `sync_jobs(category, direction, status, error_code, attempt_count)`, `erp_connections(provider)`                                   | `lib/bridge/service.ts`                                                             | yes                                      |
| Outboxes to the books            | `bridge_purchase_outbox`, `bridge_sale_outbox`, `bridge_financial_outbox`, `bridge_cloud_outbox` (`status`)                        | Bridge automation (migrations 064, 071, 074, 081)                                   | yes                                      |
| Cloud accounting events          | `accounting_sync_events(status, attempt_count)`                                                                                    | accounting outbox                                                                   | yes                                      |
| Print jobs                       | `print_jobs(kind, status, error_code, operator_outcome, quantity, labels_printed)`                                                 | `lib/bridge/service.ts`                                                             | yes                                      |
| Connections                      | `erp_connections`, `accounting_connections`, `provider_connections`, `bridge_devices`, `comms_connections`, `meta_ads_connections` | Connections screens; `lib/integrations/providers/store.ts`                          | yes                                      |
| Master file imports              | `merchant_csv_imports(kind, confirmed)`, `merchant_csv_import_rows(state)`                                                         | `lib/server/master-csv.ts`                                                          | yes                                      |
| Draft photo clean-up             | `purchase_photo_cleanup(status)`                                                                                                   | `lib/server/draft-photo-cleanup.ts`                                                 | yes                                      |
| Failed mutations                 | `operational_mutation_log(operation, error_category)`, `operational_idempotency_keys(status)`                                      | `lib/server/operational/authz.ts`                                                   | no: the same failures reach `ops_events` |
| Per-attempt detail               | `sync_attempts`, `print_job_attempts`, `accounting_sync_attempts`                                                                  | Bridge                                                                              | no: the job rows are enough for now      |
| Shared error signals             | `ops_issue_signals(occurrence_count, business_count, sharing)`                                                                     | `ops_note_signal`                                                                   | no: not per organisation                 |
| Business history                 | `activity_log`, `raw_data_events`, `bridge_events`, `connector_logs`                                                               | many                                                                                | no: they carry text                      |
| Garment photo corrections        | `visual_human_corrections(correction_type)`                                                                                        | visual review                                                                       | no: not invoice fields                   |
| Offline notes                    | browser storage only (`lib/pwa-offline-notes.ts`)                                                                                  | the phone                                                                           | cannot: never sent                       |

Two existing readers overlap and are left alone. `lib/observability/review.ts` (`/internal/ops`) shows recent reports and events to an operator. `lib/living-map/metrics.ts` gives per-item failure and retry rates from `ops_events`. Pilot Pulse adds what those do not have: the business tables, the organisation's kind, funnels and reconciliation.

## How HQ represents app areas

HQ's map items are the Living Map graph nodes in `lib/living-map/graph.ts` (`GRAPH_NODES`), shown with reviews from `lib/living-map/atlas.ts`. An item id such as `workflow:purchase.new` is stable and never renamed. Each node can list its telemetry (`opsEvents`, `tables`). Today's "needs attention" rows are built by `attentionItems` in `lib/living-map/hq-today.ts` from jobs, notes, Logistics and agent verdicts (see `docs/architecture/hq-today.md`); it has no row kind for a merchant-app finding yet. Item manifestos come from `npm run manifesto`.

Every Pilot Pulse finding carries one of these item ids in `area`, so HQ could show it on the right item. A test checks each id and name against `GRAPH_NODES`:

`infra:threadflo`, `workflow:purchase.invoice-capture`, `step:invoice.upload`, `step:invoice.processing`, `workflow:purchase.new`, `workflow:purchase.inward`, `workflow:purchase.return`, `workflow:sales.sale`, `workflow:sales.orders`, `workflow:sales.return`, `workflow:production.job-issue`, `workflow:production.job-receive`, `workflow:inventory.godown-transfer`, `workflow:inventory.product-search`, `module:inventory`, `workflow:bridge.erp-sync`, `workflow:bridge.printing`, `integration:tally`, `integration:accounting.sync`, `workflow:more.connections`, `workflow:masters.item-catalogue`, `workflow:observability.support-report`, `infra:ops-events`, `infra:supabase-auth`.

Each `urgent` or `watch` finding also comes as a `record_output` proposal in the shape the other HQ agents use (`lib/living-map/agents/shared/ledger-records.ts`), with the item id as `component`. Nothing submits it.

## The statements

36 statements, one per signal, in `PULSE_STATEMENTS`. `$1` is the window start and `$2` the window end. "As of" statements describe the state at the window end.

| Signal                       | Tables                                                                                                                                                                                                                                    | Scope  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `organisations`              | `businesses`, `business_groups`, `demo_seed_installations`, `business_memberships`                                                                                                                                                        | as of  |
| `sign_ins`                   | `business_memberships`, `auth.users`                                                                                                                                                                                                      | as of  |
| `people_active`              | `ops_events`, `voucher_drafts`, `purchase_invoice_receipts`, `purchase_draft_discards`, `invoice_ingestions`, `capture_runs`, `sales_visits`, `sales_visit_events`, `sales_orders`, `production_orders`, `godown_transfers`, `print_jobs` | window |
| `ops_events`                 | `ops_events`                                                                                                                                                                                                                              | window |
| `search_results`             | `ops_events`                                                                                                                                                                                                                              | window |
| `ops_errors`                 | `ops_errors`                                                                                                                                                                                                                              | window |
| `support_reports`            | `support_issues`                                                                                                                                                                                                                          | window |
| `saved_drafts`               | `voucher_drafts`                                                                                                                                                                                                                          | window |
| `open_drafts`                | `voucher_drafts`, `purchase_draft_discards`                                                                                                                                                                                               | as of  |
| `invoice_review_drafts`      | `draft_purchases`                                                                                                                                                                                                                         | window |
| `purchase_discards`          | `purchase_draft_discards`                                                                                                                                                                                                                 | window |
| `purchase_receipts`          | `purchase_invoice_receipts`                                                                                                                                                                                                               | window |
| `invoice_uploads`            | `invoice_ingestions`                                                                                                                                                                                                                      | window |
| `invoice_extractions`        | `document_extractions`                                                                                                                                                                                                                    | window |
| `capture_runs`               | `capture_runs`                                                                                                                                                                                                                            | window |
| `sales_visits`               | `sales_visits`                                                                                                                                                                                                                            | window |
| `sales_receipts`             | `sales_receipts`, `sales_visits`                                                                                                                                                                                                          | window |
| `sales_orders`               | `sales_orders`                                                                                                                                                                                                                            | window |
| `sales_returns`              | `sales_return_documents`, `sales_refund_documents`                                                                                                                                                                                        | window |
| `job_work`                   | `production_orders`, `production_jobs`, `job_issue_slips`, `job_receive_records`, `business_groups`                                                                                                                                       | window |
| `stock_movements`            | `inventory_movements`, `business_groups`                                                                                                                                                                                                  | window |
| `sync_jobs`                  | `sync_jobs`, `erp_connections`                                                                                                                                                                                                            | window |
| `sync_outboxes`              | `bridge_purchase_outbox`, `bridge_sale_outbox`, `bridge_financial_outbox`, `bridge_cloud_outbox`                                                                                                                                          | as of  |
| `accounting_events`          | `accounting_sync_events`                                                                                                                                                                                                                  | window |
| `print_jobs`                 | `print_jobs`                                                                                                                                                                                                                              | window |
| `connections`                | `erp_connections`, `accounting_connections`, `provider_connections`, `bridge_devices`, `comms_connections`, `meta_ads_connections`, `business_groups`                                                                                     | as of  |
| `master_imports`             | `merchant_csv_imports`                                                                                                                                                                                                                    | window |
| `master_import_rows`         | `merchant_csv_import_rows`, `merchant_csv_imports`                                                                                                                                                                                        | window |
| `staff_invitations`          | `business_invitations`                                                                                                                                                                                                                    | window |
| `milestones`                 | `document_extractions`, `purchase_invoice_receipts`, `sales_visits`, `job_issue_slips`, `production_jobs`, `business_groups`, `sync_jobs`, `print_jobs`                                                                                   | as of  |
| `health_purchase_stock`      | `purchase_invoice_receipts`, `inventory_movements`                                                                                                                                                                                        | window |
| `health_sales_money`         | `sales_visits`, `sales_receipts`                                                                                                                                                                                                          | window |
| `health_negative_stock`      | `inventory_units`, `company_entities`, `business_groups`                                                                                                                                                                                  | as of  |
| `health_duplicate_purchases` | `purchase_entries`, `business_groups`                                                                                                                                                                                                     | as of  |
| `health_unattributed`        | `purchase_entries`, `sale_entries`, `production_jobs`, `inventory_movements`, `job_receive_records`                                                                                                                                       | window |
| `stuck_work`                 | `invoice_ingestions`, `document_extractions`, `capture_runs`, `print_jobs`, `sync_jobs`, `purchase_photo_cleanup`                                                                                                                         | as of  |

Rules each statement keeps, all checked by the fast tests:

- It starts with `SELECT` or `WITH` and holds no write or schema keyword (`INSERT`, `UPDATE`, `DELETE`, `ALTER`, `DROP`, `GRANT`, `CREATE`, `TRUNCATE`, `COPY`, and also `INTO`, `SET`, `CALL`, `DO`, `LOCK`, `MERGE` and others), no semicolon, no comment, no row lock.
- It uses only `$1` and `$2`, both as `timestamptz`, and ends with one `LIMIT` (500 or 5,000). Reaching the limit marks the signal `truncated`, so its totals are a lower bound.
- It aggregates. It never uses `SELECT *`.
- It names none of 67 personal or free-text columns (name, phone, email, address, GSTIN, notes, text, message, description, title, payload, barcode, bill number, error message and more). A null test on such a column is allowed. One statement groups by supplier and bill number to count duplicates and returns only the count.
- From the two JSON columns it reads only `document->>'form' | 'id' | 'confirmed' | 'recordId'` and `metadata->>'resultCount'`.
- Its declared tables match the tables in its text, and every table exists in `supabase/migrations`.

**How the SQL was validated.** By parsing, in the fast tests above. And, because the repository has a throwaway-Postgres harness for the real migration chain (`scripts/vision-real-schema-harness.ts`), also by running: `scripts/hq-agents/pilot-pulse-sql-db.test.ts` starts a local PostgreSQL, applies all 239 migrations, switches the session to read-only and runs every statement, first on empty tables and then with a few invented records that put names, a phone number and an error message into columns. It asserts the exact result columns, zero or null on empty tables, the expected counts, and that none of the invented text appears in any output or in the report. It passed here on PostgreSQL 16.15. It needs `initdb` on PATH and a non-root user, so it is not in the fast checks. The harness stands in for `auth.users`; the test adds `last_sign_in_at`, which hosted Supabase has. **No statement was run against staging or production.**

## What the engine reports

### Adoption

Per organisation: `activeDays` and `peopleActive` (from `people_active`; without it, active days are a lower bound counted from the records present and people is unknown), `lastActiveDay`, `daysSinceLastActivity` (from the window end), the 15 areas with `used` true, false or null (unknown), six milestones (first invoice read, purchase posted, sale, job issued, entry sent to the books, label printed) and a few plain counts.

**Only a `real` organisation counts as adoption.** `demo`, `test` and `unknown` never do. The database's demo flag sets `demo` when the caller says nothing; a kind the caller gives wins. When no real shop is present the report says so as its first finding.

### Friction

| Finding                                                                             | Area                                     | From                                            |
| ----------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------- |
| High discard rate of purchase drafts                                                | New purchase                             | `purchase_discards`, `purchase_receipts`        |
| Drafts idle over 7 days, never posted (per form)                                    | the form's area                          | `open_drafts`                                   |
| Slow invoice reading; failed readings                                               | Invoice extraction                       | `invoice_extractions`                           |
| The same error class, failing step or capture failure 3 times or more               | Diagnostic events, or the step's area    | `ops_errors`, `ops_events`, `capture_runs`      |
| Sync failures, one finding per provider and reason                                  | Tally, or Bridge ERP sync                | `sync_jobs`                                     |
| Cloud accounting entries failed or needing review                                   | Accounting sync                          | `accounting_events`                             |
| Print failures; jobs staff said did not come out                                    | Bridge label printing                    | `print_jobs`                                    |
| Entries waiting over a day for the books; entries blocked                           | Bridge ERP sync                          | `sync_outboxes`                                 |
| Work started and never finished (uploads, readings, print, sync, photo clean-up)    | the work's area                          | `stuck_work`                                    |
| Sales left open; imports not confirmed; rows needing correction; invitations unused | Post sale, Maintain item catalogue, auth | `sales_visits`, `master_*`, `staff_invitations` |
| Product searches that find nothing                                                  | Product search                           | `search_results`                                |
| Need help? reports still open                                                       | Need help? report                        | `support_reports`                               |
| Members who never signed in                                                         | Supabase auth and tenancy                | `sign_ins`                                      |
| Areas where no real shop saved anything; a real shop gone quiet; no real use at all | the area, or Threadflo                   | adoption                                        |

**Tally not running is expected.** Failure codes `tally_not_running`, `tally_no_company` and `tally_company_closed` (the app's `TALLY_RESUME_CODES`, checked by a test) give severity `expected` and the sentence says reading resumes by itself and that it is not urgent (INT-W01). A queue waiting for the books is `info`, never `watch`; a blocked entry is `watch`. Paused sync jobs are `expected`.

### Data health

Posted purchases with no stock-in movement linked to them; confirmed sales with no invoice record; sales showing more paid or more returned than billed; a payment on a sale closed without a purchase; stock below zero; one supplier bill number on more than one purchase; records that belong to no organisation and job receipts linked to no job; a connection reporting a fault; a connection that says connected but has not worked for over 7 days.

Two of these are marked `unverified` because a harmless cause exists (a purchase with no stock lines; a supplier reusing a bill number). A person should open the records.

### Every finding

`group`, `kind`, `org` and label, `area` and its name, `severity` (`urgent`, `watch`, `info`, `expected`), one plain `sentence`, the `numbers` behind it, a `rate` state where a rate applies, the `signals` it came from, caveats, a stable `fingerprint` (kind, organisation, area, reason) and a `revision` that changes with the numbers.

Against the previous snapshot each finding is `new` or `still_present`, with `firstSeen` carried forward. A finding that is gone is `resolved` only when every signal behind it was read in full again; otherwise it is `cannot_tell`. With no previous snapshot the status is `first_snapshot`.

Findings from a demo or test organisation are prefixed "Demo data:" or "Test use:" and never rise above `info`. The exception is a record that does not reconcile, which stays at most `watch`: it is a fault whoever caused it.

## Thresholds

This agent's choice, not calibrated on real data. All are in `PULSE_THRESHOLDS` and can be overridden per run.

| Threshold               | Value | Use                                                                                                                                                                       |
| ----------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `minRateSample`         | 20    | A rate is given only when its denominator is at least this. Same floor as `DEFAULT_MIN_SAMPLE` in `lib/living-map/metrics.ts`. Below it: "Too little use to tell a rate." |
| `minTimedSample`        | 5     | An average duration is judged only from this many timed runs                                                                                                              |
| `highDiscardRate`       | 0.5   | Discarded ÷ (discarded + posted)                                                                                                                                          |
| `idleDraftsWatch`       | 5     | Idle drafts of one form at which `info` becomes `watch`                                                                                                                   |
| `slowExtractionSeconds` | 30    | Mean seconds per invoice reading. The 24 Dec figure of about 18 seconds does not trip it                                                                                  |
| `extractionFailureRate` | 0.2   | Failed ÷ finished readings                                                                                                                                                |
| `repeatedFailureCount`  | 3     | The same error class or failing step this many times                                                                                                                      |
| `syncFailureRate`       | 0.1   | Failed ÷ all sync jobs, for reasons that are not the expected Tally ones                                                                                                  |
| `printFailureRate`      | 0.1   | Failed ÷ (failed + printed)                                                                                                                                               |
| `searchMissRate`        | 0.3   | Searches with no result ÷ searches                                                                                                                                        |
| `unfinishedSalesWatch`  | 5     | Sales left open at which `info` becomes `watch`                                                                                                                           |
| `inactiveDays`          | 7     | A real shop with nothing recorded for this many days                                                                                                                      |
| `staleSnapshotHours`    | 48    | A snapshot read this long after it was taken is flagged `source_stale`                                                                                                    |

Fixed inside the statements: drafts idle over 7 and 30 days; outbox entries waiting over 1 day; connections quiet over 7 days; uploads, readings and capture runs unfinished after 1 hour; print, sync and clean-up work unfinished after 1 day.

## What it abstains on

- A signal that was not read is `missing`: its numbers are null, areas are "unknown", and no "never used" or "resolved" claim is made from it. Caveat `source_missing` lists the signals.
- A signal that hit its row limit: `source_truncated`. A finding that disappears is then `cannot_tell`, not resolved.
- Tiny numbers: `too_little_use` instead of a rate.
- An organisation nobody has classified: `organisation_unclassified`, not counted as adoption.
- No earlier snapshot: `insufficient_history`.
- A snapshot older than 48 hours when the reader says what time it is: `source_stale`. The engine never reads a clock itself.
- Funnel steps are counted separately inside the window, not by following the same records: `not_one_cohort`. When a later step is larger than the one before, no drop-off is given.
- "No real shop saved anything in an area" means no record was saved, not that nobody looked: `opening_is_not_recorded`.
- It makes no forecast and computes no money, profit or margin. It reads no private messages.

## Signals to add

Not recorded today, so Pilot Pulse cannot speak about them. Listed in every report as `notMeasured`. **None of these was added.**

1. **Invoice field corrections.** Which fields staff change after an invoice is read is not stored, so correction effort cannot be counted. (`visual_human_corrections` covers garment photos only.)
2. **Screen time to complete.** No start event is written for a purchase or a sale (`sale.started` and `purchase.updated` are reserved names, never emitted).
3. **Abandoned before saving.** A form opened and left before its first save never reaches the server.
4. **Search and scan misses.** Only the production product search records a result count. Other pickers, and a barcode scan that finds nothing, are not recorded.
5. **Offline notes.** They stay in the phone's storage. How many were written, entered later or left behind is not sent anywhere.
6. **Sign-in history.** Only each person's latest sign-in exists. No per-day sign-ins and no failed sign-ins per organisation.
7. **Screens opened.** Opening a screen writes nothing, so an area counts as used only when a record is saved.
8. **Recovery messages shown.** "Retry" and "your draft was kept" messages are not counted (only `invoice.processing_retried` is).
9. **Why a sale or draft was dropped.** A discard or a sale closed without a purchase has no reason code.
10. **One invoice followed through.** Funnel steps are counted per day, not per invoice from photo to posted purchase. The link keys exist (`draft_purchases.extraction_id`, `purchase_invoice_receipts.draft_id`); a cohort statement was not written.

Partly recorded and worth knowing: browser errors are stored (`ops_errors` with source `frontend`) but capped at three per page load and twenty per person per hour, with the client stack ignored; diagnostic events are best effort and pruned after 90 days.

## How a founder would run it, read-only

Nothing below is automated, and none of it was done while building this.

1. Print the query for a window (times in UTC; India midnight is 18:30 UTC the day before):

   ```
   node --import tsx scripts/hq-agents/pilot-pulse.mjs --print-sql \
     --from 2026-11-30T18:30:00Z --to 2026-12-24T18:30:00Z > pulse.sql
   ```

   It is one `SELECT` wrapped in `begin transaction read only; … rollback;`. The two times are checked and written in as literals.

2. Run `pulse.sql` yourself against the merchant database with a read-only connection (a role with `SELECT` only is best), and save the single JSON value it returns as `rows.json`. `sign_ins` needs read access to `auth.users`; if a statement cannot run, remove its key and the signal is reported as missing.

3. Write `labels.json`, naming each organisation and saying what it is:

   ```json
   { "<organisation id>": { "label": "Shop A", "kind": "real" } }
   ```

4. Build the snapshot and read the report:

   ```
   node --import tsx scripts/hq-agents/pilot-pulse.mjs --rows rows.json --labels labels.json \
     --from 2026-11-30T18:30:00Z --to 2026-12-24T18:30:00Z --generated-at 2026-12-24T12:00:00Z > snapshot.json
   node --import tsx scripts/hq-agents/pilot-pulse.mjs --snapshot snapshot.json --previous last-week.json
   ```

   Add `--json` for the structured report. Keep `snapshot.json` for next time's `--previous`.

A snapshot holds no personal data, but it does describe a shop's activity. Treat it like any other internal figure and keep it out of the repository.

## Fixtures

All three are synthetic and say so in `synthetic` and `note`.

- `production-like-20261224.json` mirrors the totals reported on 24 Dec 2026: four organisations, one the demo; 56 purchase drafts saved, 38 discards, 4 purchases posted; 17 invoices read at about 18 seconds; 1 sale; 2 job drafts; 608 sync jobs with 68 failed, 42 of them because Tally was not running; 1 label job printed and 1 failed. The ids, labels and the split between organisations are invented, and the 21 signals that review did not report are left `missing`.
- `healthy-pilot.json`: two invented shops in steady use and the demo business.
- `empty.json`: every statement ran and returned nothing.

## Open questions for the owner

1. **Who labels the organisations?** Three of the four production organisations have no kind anywhere in the database. Until a founder names them `real` or `test`, the report shows them as "not confirmed" and counts no adoption.
2. **Which role runs the query?** A dedicated read-only database role would be the safe way. None exists in the repository.
3. **Should HQ show these?** Today has no attention kind for a merchant-app finding, and the proposals are only shaped for the existing `record_output` path. Wiring either is a separate decision. Asked for per shop by Maadhavan on 1 January 2027: the Pilots page shows them ([hq-pilots.md](../architecture/hq-pilots.md)). Today still shows none.
4. **Is "expected" right for every Tally hold?** `tally_company_mismatch` is treated as a real failure, since the app does not resume from it by itself.
5. **Day boundaries** use India time for every organisation, not each entity's `reporting_timezone`.
6. **Which of the signals to add come first?** Field corrections and a start event for purchase and sale would answer the most.
