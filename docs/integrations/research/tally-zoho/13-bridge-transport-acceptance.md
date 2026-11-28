# Tally Bridge production transport acceptance

27 November 2026 · [Draft PR #51](https://github.com/Mady356/threadflo/pull/51) · [Review](11-bridge-transport-review.md) · [Trial runbooks](12-authorized-trial-runbooks.md)

T01–T21 use disposable PostgreSQL 17, the real queue migration and dedicated runtime and cleanup logins. Researcher proof is fixture-issued. Tally and the paired device are simulated except for a native macOS loopback HTTP fixture. Windows, the merchant's Tally books and a Zoho sandbox require their own acceptance.

| ID | Status | Observed result and limit |
| --- | --- | --- |
| T01 | PASS | A valid fixture authority for another operational business could not use the grant. Direct actor and business fields were rejected. |
| T02 | PASS | Another paired device could neither claim nor use the authorized target. Device bearer signature and expiration were exercised. |
| T03 | PASS | A different company GUID and changed stored company mapping were refused. |
| T04 | PASS | A second ERP connection on the same business and device was refused. |
| T05 | PASS | Expired proof, changed canonical body and missing independent authority were refused. The shipped route is unavailable. |
| T06 | PASS | Revoking the DB grant stopped retrieval. Removing current researcher authority blocked dispatch or completion after an earlier successful step. |
| T07 | PASS | XML submitted through worker task or target fields was rejected before queueing. The device prepare response contained no XML. |
| T08 | PASS | Voucher posting, an unsupported dataset and an oversized MasterID window were refused. Native fixture requests used Export. |
| T09 | PASS | URL, host, port and company overrides were refused by the API. Native tests rejected DNS, public and link-local destinations and a changed saved company. |
| T10 | PASS | A bounded read required a valid proof, matching grant and one-shot dispatch. The stored byte digest and retrieved result matched. |
| T11 | PASS | Concurrent duplicate queue submissions returned one job. Exact repeated upload acknowledged the prior result. Different bytes could not overwrite it. |
| T12 | PASS | An expired lease could not complete. |
| T13 | PASS | A superseded claim could not replace the new claim's persisted result. |
| T14 | PASS | Simulated device process loss and interrupted upload recovered through a new lease. Operational native restart fixtures also passed. The Windows device restart remains part of the trial. |
| T15 | PASS | A separately recreated worker/Bridge client could continue a pending job and request its finished result. |
| T16 | PASS | A queued offline-device read was recoverable. A Tally-unavailable failure deferred with backoff and then recovered. |
| T17 | PASS | A company-change result stored no XML. The native loopback HTTP test changed company after Export and discarded the bytes. The existing adapter fixtures verified incomplete scans and preserved earlier evidence. |
| T18 | PASS | Malformed, unrelated dataset, out-of-window and oversized XML were rejected before raw storage. |
| T19 | PASS | The separate cleanup login invoked the real CLI and deleted expired and revoked raw rows with no device or worker process required. Retrieval had already refused expired rows. Missing or stale cleanup heartbeat blocked the queue. |
| T20 | PASS | Disconnect/current-binding loss, unpairing and an old device epoch stopped completion or retrieval. |
| T21 | PASS | Operational posting, printing, financial, sales, purchase and inventory rows were unchanged in the disposable fixture. Actual Tally books and stock will be compared in the authorized trial. |
| T22 | PASS | The combined #43/#44/#51 local tree passed native tests (28), desktop policy/version tests (5), Bridge regressions (65), refund and restart recovery, print DB, focused print renderer and financial UI fixtures, shop import and financial automation. The full local renderer command on the transport-only tree stopped at Chrome screenshot capture, and Windows driver and Electron/native installer tests are covered by T23. |
| T23 | BLOCKED | GitHub Actions failed before its first job ran. The job annotation cites recent payment failure or the spending limit. Windows MSVC compilation, Electron/native smoke, release-engine and NSIS packaging, install/start and physical printer/Tally checks remain untested. macOS native tests (23) and debug build passed on the review branch. [Windows workflow](https://github.com/Mady356/threadflo/actions/runs/46090836205) · [Blocked setup job](https://github.com/Mady356/threadflo/actions/runs/46090836205/job/140811119247). |
| T24 | BLOCKED | The production worker lacks an independent proof issuer, and the Bridge lacks a verifier and shared provider-origin controls. The prior #50 fixture CI and the final local seven-provider Explorer run both passed. The local run used the standard separate worker and exercised collection, native evidence, profiling, repeats, checkpoint recovery, changed versions, document reads and disconnect. The run recorded zero page errors and zero external provider requests. [Exact candidate CI](https://github.com/Mady356/threadflo/actions/runs/46074562104). |
| T25 | BLOCKED | The Tally/Zoho adapter suite passed 15/15, the shared OAuth security suite passed 18/18, and the operational Zoho regression suite passed. These cover authenticated organization selection, regional and scope fencing, stale credential epochs, disconnect and revocation, and masking. Cross-process refresh serialization and real sandbox OAuth are still required for the full acceptance item. |

## Commands and evidence

The transport and diagnostic tests ran on macOS arm64 from code commit `20c293952c86679475e8f31854b105c4ee6c368f`. The blocked Windows dispatch targeted the earlier reviewed code commit `c6ed09d3e1013e5217c7c91fdc6a941558a63eee`. [Captured local queue results](evidence/bridge-transport-local.txt). The parent candidate plus transport loaded 192 ordered migrations. A separate, conflict-free merge simulation of the research code with stacked #44 `c2819d3dfcef9670a4676ee1d6acee7b72b5d0a4` loaded 193. Applying migrations on either run created only disposable local state. A dry `git merge-tree --write-tree` with #43 `1ab95e8d367c8f14fcd5e2ac70925d9c451055b7` also completed without conflicts.

```sh
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH node --import tsx scripts/research/tally-bridge-transport-tests.mts
./node_modules/.bin/tsc --noEmit --incremental false
./node_modules/.bin/eslint lib/bridge/tally-research-db.ts lib/bridge/tally-research-service.ts lib/bridge/erp/xml.ts lib/research/hosts/tally-bridge-authority.ts lib/research/hosts/tally-bridge-http.ts app/api/bridge/agent/research-tally/route.ts app/api/bridge/research/tally/route.ts
cargo test --offline --locked --manifest-path bridge-agent/src-tauri/Cargo.toml
cargo build --offline --locked --manifest-path bridge-agent/src-tauri/Cargo.toml
npm --prefix bridge-desktop test
npm run test:bridge
node scripts/bridge-automation-tests.mjs
npm run test:accounting
npm run test:zoho
npm --prefix bridge-desktop run test:ui
npm --prefix bridge-desktop run build
node bridge-desktop/tests/print-screen-fixtures.cjs
node bridge-desktop/tests/financial-fixture.cjs
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH npm run test:research:tally-zoho
PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH npm run test:research:oauth-security
npm run test:research:worker
gh workflow run bridge-windows.yml --repo Mady356/threadflo --ref codex/tally-bridge-transport-review -f upload_installer=false
gh run view 46090836205 --repo Mady356/threadflo --json status,conclusion,headSha,url,jobs
gh api repos/Mady356/threadflo/check-runs/140811119247/annotations
```

The three renderer commands that run Playwright locally used a temporary `NODE_OPTIONS=--require=...` preload pointing its Chromium launcher to installed Chrome. Focused print fixtures passed at 1024, 1280 and 1440 pixels. Financial UI passed its response-loss/reload and duplicate-prevention scenarios. The transport-only broad renderer suite reported `Page.captureScreenshot: Unable to capture screenshot`. The first local Explorer attempt timed out waiting for a collection response. The retry passed on the final code. The Windows setup job provided no step logs because its runner never started. Workflow dispatch disabled artifact upload. The Windows verdict can be updated once a runner completes the existing build script and the trial VM passes installation and device checks.

## Readiness verdicts

| Question | Verdict |
| --- | --- |
| Production transport code complete | NO |
| Production transport security review ready | YES |
| Windows build verified | NO |
| Existing Bridge functionality preserved | YES within the tested local regression scope |
| Ready for integration candidate review | YES |
| Ready for separately authorized test-device trial | NO |
| Ready for live merchant research | NO |
