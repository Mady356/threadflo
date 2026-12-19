# Runtime corrections and regressions

Versions under test: Electron desktop `0.5.1`, Rust package `threadflo-bridge` `0.5.1`. Cloud behavior in this branch is compatible with that same desktop build. It is not a compatibility claim against a migration file the release agent has not published yet.

## Corrections

- Automatic Tally reads and financial enqueue stop while the connection is in an availability or company-review hold. Printing continues.
- Heartbeat `connections[connectionId] = { reachable, code }` pauses queued idempotent reads when Tally is down or the company is wrong, and resumes only availability pauses (`tally_not_running`, `tally_no_company`, `tally_company_closed`) after a reachable probe. Mismatch and unpinned company do not auto-resume. Failed financial writes stay failed.
- A refused idempotent read is paused instead of retried to `max_attempts`. Non-idempotent writes are unchanged, including ambiguous transport errors.
- Open equivalent idempotent reads dedupe only while `queued` or `running`.
- `https://app.threadflo.in` keeps the existing `bridge.json`, `queue.bin`, and keychain accounts (`device:{id}`, `queue-key`). Any other origin uses `origins/{tag}/` and keychain accounts scoped by that tag. `THREADFLO_BRIDGE_SERVER` selects the origin at startup.
- HTTP is accepted only for the exact hosts `localhost`, `127.0.0.1`, `::1`, and `print.localhost`. Prefixes such as `localhost.evil.com` are rejected. The HTTP client does not follow redirects, and `https_only` is on unless the parsed origin is loopback.
- The Zoho settings link and the Electron external-link allowlist use the paired origin and the exact path `/more/settings/bridge/zoho`.

## What passed on this machine

| Check | Result |
| --- | --- |
| `npm run test:bridge` | Passed. 66/66 service tests, then migration, bootstrap, shop SQL, and shop orchestration. |
| `node --test bridge-desktop/tests/*.test.cjs` | 6/6, including origin-bound Zoho links and the 0.5.1 version pin. |
| `cargo test --locked --bin threadflo-bridge -- --test-threads=1` | 30/30. Includes origin parsing and staging state isolation. |
| `node scripts/bridge-tally-migration-role.mjs` | Fails on purpose. Backend stays up and registration works; the migrator is still a member of `bridge_research_owner`. See [migration-compatibility.md](migration-compatibility.md). |

The new service test is "Tally downtime pauses reads, keeps the printer queue, and does not revive a failed write". It covers a refused receipt read, a live printer job, a purchase that fails with `timeout`, resume of the read when Tally answers, and a later company-mismatch heartbeat that leaves the purchase failed.

## What was not run

Electron is not installed in this worktree, so `npm --prefix bridge-desktop run test:ui` and `test:electron` were not run. No hosted production database was queried. No Windows installer was built. No physical printer and no disposable Tally company were exercised. Repeat the database-backed and Windows checks after the release agent publishes the corrected migration, against that exact schema.
