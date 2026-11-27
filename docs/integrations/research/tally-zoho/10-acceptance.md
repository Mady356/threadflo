# Local acceptance evidence

All provider verification used synthetic accounts, a synthetic Bridge device and disposable local data. The research channel was exercised with the real PostgreSQL queue and Bridge service. The Rust tests exercised the native Export guard and company identity parser on macOS. The Zoho browser suite used the installed local Chrome because the Playwright-managed Chromium binary and Browser plugin were unavailable.

| Command | Result |
|---|---|
| `npm run test:research:tally-zoho` | 16 cases. Covers both contract kits, all 33 configured datasets, worker-backed lifecycle, authorization and document negatives, cursor tampering, synthetic E01–E10 and the Bridge service with real PostgreSQL. |
| `npm run test:research` | 45 cases against the isolated research database, including web/worker key and database privilege isolation. |
| `npm run test:bridge` | 64 Bridge assertions plus migration, bootstrap, identity review, shop SQL and orchestration suites. |
| `cargo test --offline --locked --manifest-path bridge-agent/src-tauri/Cargo.toml` | 20 native tests. |
| `npm --prefix bridge-desktop test` and `npm --prefix bridge-desktop run test:ui` | Four desktop policy/version tests and five UI fixture suites. |
| `npm run test:zoho` and `npm run test:accounting` | Operational Zoho and accounting regressions passed. |
| `npm run test:zoho:e2e -- --retries=0` | Three tests against a credential-free local Next server and installed Chrome. |
| `npm run test:zoho:db` | Passed transactional Zoho integration assertions after loading the full migration chain in a disposable local PostgreSQL 17 database. |
| `tsc --noEmit --incremental false` and targeted ESLint | Whole-repository type checking and lint of changed application code. |

See [provider case evidence](evidence/acceptance.json) and [experiment results](evidence/experiments.json) for detailed outcomes. Agent 1's separate integrated candidate confirmed the shared Explorer can connect and collect both Tally and Zoho fixtures through the standard worker, inspect native records and profiles, and observe edits without creating duplicate versions on unchanged rescans. The results from that candidate exercise synthetic provider authorization and collection rather than a live Bridge installation. Production HTTPS, Windows pairing and real Zoho grant-scope verification require separate approval and testing.
