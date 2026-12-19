# 04 Import lifecycle and recovery

Code: [`lib/research/engine.ts`](../../../lib/research/engine.ts), worker [`scripts/research/research-worker.mts`](../../../scripts/research/research-worker.mts).

## States

| Status | Meaning | Next |
|---|---|---|
| `queued` | waiting for a worker (also used for automatic transient retry with backoff) | → running |
| `running` | leased by one worker; heartbeat on every page | → any terminal state; or recovered by another worker after lease expiry |
| `completed` | provider finished and no gap was detected | — |
| `partially_completed` | finished with a gap: missing page, repeated cursor, truncation, early termination, or count below provider total | Retained as evidence; never becomes the dataset's complete evidence set |
| `failed` | invalid response, mutation attempt, or non-retryable error | Resume (manual) |
| `interrupted` | rate limit persisted after `maxRetries` | Resume (manual) once the limit clears |
| `cancelled` | researcher cancelled, or connection disconnected or revoked | — |
| `authorization_required` | 401 that refresh could not fix; the connection is also flagged | Reauthorize, then Resume |

## Modes

`full` (whole dataset), `incremental` (since the dataset's last `syncToken`, only where declared), `range` (`since`/`until`), `single` (`fetchRecord`). `enqueueRun` refuses unsupported modes rather than imitating them. A repeated request while a run is live returns the live run, because the partial unique index allows one live run per dataset.

## Asynchronous (pending) pages

Local connectors such as Tally through Bridge may answer later. A page with `pending` and no records stores its resume position in `import_runs.pending_cursor` and sets the run back to `queued`, with `next_attempt_at = now + retryAfterMs`. That releases the lease. Pending polls create no checkpoints and do not count as pages. The next claim resumes from `pending_cursor`. The first real page clears it in the same fenced commit as its records. If `pending_since` is older than the adapter's `maxPendingMs`, the run becomes `interrupted` (`source_pending_timeout`). Task submission uses `positionKey`, so a lost pending cursor re-attaches to the same device task (B06).

## The page loop

1. `claim_run(worker, lease)` (security definer) picks one runnable run with `FOR UPDATE SKIP LOCKED`. That is a `queued` run that is due, or a `running` run whose lease expired. It issues a new `lease_token`. Recovery of a stale lease is recorded as issue `lease_expired_recovered`.
2. The worker loads the last checkpoint. `cursor_out` of the last committed page is where it resumes. It decrypts credentials through `connection_secret()`, which only `research_worker` can call and only for active connections.
3. `fetchPage` runs through `ctx.http` with per-connection pacing (`requestsPerSecond`). `RateLimited` and `TransientProviderError` are retried with exponential backoff (`baseBackoffMs · 2^n`, honouring `Retry-After`) up to `maxRetries`. A single `AuthorizationRequired` triggers `refreshCredentials` if available.
4. Page validation: shape; record count ≤ requested; page-number continuity (`missing_page`); `truncated`; repeated cursor (`repeated_cursor`, which stops the loop); each record's id, type and completeness; ≤ 2 MB per record; parseable timestamps.
5. **Fenced atomic commit**, in one transaction:
   - update the run's lease *where `lease_token` is ours, status is `running`, and the connection is `active`*. If no row matches, a cancel, disconnect or takeover happened, and nothing is written;
   - persist records, versions and observations ([06](06-completeness-and-versioning.md));
   - insert the checkpoint `(seq+1, cursor_in, cursor_out, page_hash)`;
   - update counters and issues.

   The checkpoint therefore advances only together with the data. A crash before commit replays the page; replay is idempotent because unchanged content creates no version and the observation is unique per run.
6. Finalize (fenced): distinct records = `count(distinct record_id)` of the run's observations. A full run with a provider total above distinct gets `count_mismatch`. Any gap issue makes the run `partially_completed`. Only a **completed full** run updates `datasets.last_complete_run_id`. Only a completed run stores the new `syncToken` and `last_success_at`.

Terminal and requeue transitions after an error go through `research.finish_run(run, token, …)`. Only the current lease holder can finish a run, even if the requester's grant was revoked meanwhile.

## Recovery guarantees

| Situation | Behaviour | Test |
|---|---|---|
| Process dies mid-run (no state change) | lease expires; next claim resumes at the last checkpoint | A08 |
| Two workers | `SKIP LOCKED` claim; the stale worker's next commit fails its fence and writes nothing | A09 |
| Repeated click / enqueue | returns the live run | A09 |
| Rate limit | retried; persistent → `interrupted`, evidence pointer unchanged, Resume continues | A10 |
| Expired token | refresh; else `authorization_required` plus connection flag; Reauthorize then Resume | A02 |
| Gaps | `partially_completed` with a specific issue code; never a complete evidence set | A11 |
| Disconnect mid-run | next fence fails → `cancelled`; refresh after disconnect cannot re-store credentials | A24 |
| Transient 5xx after retries | requeued with backoff `5·2^attempt` s (≤ 15 min) up to `max_attempts` | engine |

## Completeness guarantees by capability

| Provider capability | What a `completed` run guarantees | What it does not |
|---|---|---|
| Cursor pagination, total reported | every page returned until the provider ended it; distinct ≥ total | a snapshot: records changed during the scan may appear in their newer state, and this is flagged as `source_changed_during_run` when seen twice |
| Page-number pagination, total pages | contiguous page numbers 1…N; distinct ≥ total | protection from offset shifts when data changes mid-scan (records can move between pages; see the `consistency` declaration) |
| No reported total | the provider's own end signal was reached | any count cross-check: the UI shows "not reported" |
| Incremental (`updated_since`) | changes since the stored high-water mark, as exposed | intermediate states between scans; deletions unless tombstones are declared |
| Single record | that object's detail as of now | anything about other records |

No adapter claims `snapshot` consistency except uploaded files.
