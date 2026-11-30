# 11 — Review verdicts

Reviewed checkpoint: `647ff7a76d2c1b7452280c1b6f55e38a78966e9e`. Closure migration: `020_connect_contract_closure.sql`. Live access stayed disabled. No hosted migration, merchant account, or paid host was used. Contract 1.2 is proposed for acceptance. Agent 2 at `2aae4e0d` has not acknowledged it.

| Finding | Verdict | Evidence |
| --- | --- | --- |
| 1. Downstream consent and privacy | PASS | `020` reapplies collection consent, including history, purpose and subprocessors, on `pending_evidence` and `evidence_source(observation, business)`. The business argument must match `tenants.operational_business_id`. `payloadHash` stays the original hash. `payloadIntegrity` is `redacted` or `original`. An older expired consent does not delete a connection a newer consent still allows. Consent tombstones are reapplied on restore. `npm run test:research:connect-enforcement` prints `connect-enforcement: ok`. |
| 2. Contract closure | PASS as a recorded proposal | Envelope `evidenceOrigin` is stamped from the adapter and fixture execution, not from the provider name alone. Tally's pinned adapter is unchanged. The envelope drops a `parent:child` prefix only when that parent key is an exact prefix. A spreadsheet keeps one dataset key across revisions. Cancellation stays `event: deletion` with `sourceState: cancelled`. Transport idempotency stays `deliveryId`. Destination receipt stays Agent 2's `canon1:` receipt. `privacy_purge` is emitted. Their consumer does not apply it and does not check the version string. Fixtures: `fixtures/connect-1.2-envelopes.json`. |
| 3. Engineering acceptance | PASS | `NODE_ENV=development npm run test:research` 45/45. `npm run test:research:ci` 34/34 at `2026-11-30T20:45:53.571Z`: the 28 research suites, TypeScript, lint, operational accounting, Zoho, Bridge, and operational integration. `npm run test:ocr:auth` passes. The four `ingest.ts` type errors are fixed. Egress isolation passed after an isolated `npm ci` in this worktree. Collector image `threadflo-research-local:dc38f0315134`, built from `dc38f031513421345200b52728ea5d06c36c8089`, completed one synthetic scheduled run (130 observations) and was removed with the database. |
| 4. Live-access handoff | PASS as a document only | `13-live-access-handoff.md`. The gate is unchanged. Connect still refuses non-synthetic providers, and `RESEARCH_LIVE_MODE=authorized` still throws in a Connect process. |
| 5. Pull request | PASS when this revision is on PR 55 | Base stays `docs/post-consolidation-audit`. Not merged. |

## Not claimed

Hosted CI was not re-run. A live provider was not contacted. Merchant data was not read. Agent 2 has not accepted 1.2. The collector container ran only against the disposable local database and was removed.
