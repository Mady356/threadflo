# Threadflo consolidated release report

The [current release report](release-reliability-pr67.md) records the integrated PR #67 fixes, the 18-file manifest and the retained installer path.

December 4, 2026 Pacific. **GO for independent audit and isolated synthetic acceptance. NO-GO for production cutover and merchant distribution.**

Release source `d265cbbfb3efe9b21b9862539422238dcb1b06d8` on `codex/threadflo-pilot-rc`. The evidence branch is a child of the release source and carries this report and its deployment hold. The Windows installer continues to identify the tested release source. Production `main` was verified at `12b1b97dd1343a275cb4ce44cc80c397bffe25cc`.

## Integration and architecture

| Input | Candidate evidence |
| --- | --- |
| Reviewed `197ecc42` baseline and PRs [#53](https://github.com/Mady356/threadflo/pull/53)–[#63](https://github.com/Mady356/threadflo/pull/63) | Verified every current PR head with `git merge-base --is-ancestor` against `d265cbbf`. GitHub still labels these stacked PRs open. Their reviewed commits are present in the release history. |
| [PWA #64](https://github.com/Mady356/threadflo/pull/64) | Head `ca42c1d4`, merged via `e72e108e`. The application shell, install manifest, protected page cache rules and controlled updates remain in place. |
| [Bridge #65](https://github.com/Mady356/threadflo/pull/65) | Head `6a31a3c0`, merged via `95bb5d3c`. Tally availability, origin-bound credentials and queues, and independent print processing remain in place. |
| [Living Map #66](https://github.com/Mady356/threadflo/pull/66) | Head `27b7eb3c`, merged via `ee3c73cf`. Metrics retain scope validation, explicit incomplete reads, and operator-only access. The Research egress fix isolates the loopback test and preserves the fixture-only provider gate. |

One Next.js application serves the browser and PWA. Supabase Auth, PostgREST, PostgreSQL and private Storage serve Purchase, Sales, Production, Masters, inventory and the operational accounting outbox. Windows Bridge consists of an Electron desktop and a Rust engine with its own encrypted journal, Windows printer support and Tally transport. The reviewed tree also carries Connect, canonical projection, versioned Vision and Intelligence. Provider collection, canonical adoption, dataset exports and optional schemas keep their separate authorizations.

## Database and Intelligence

- The [exact migration manifest](pending-migrations.json) has 17 pending files, zero held and SHA-256 `61e64a965c2b6ff430e6753567876348d08c0709d89772664afd68b32c964913`. The final Linux run applied all 208 operational migrations on disposable Supabase PostgreSQL 17.6. An exact-SHA backup rehearsal checked the synthetic dump, restored its 104-entry predecessor, injected a failure after file eight, verified rollback to 104, and committed the same 17 on retry to reach 121. The earlier [catalog comparison](integrated-migration-verdict.json) separately measured preservation of 306 original public tables. The production ledger remains at 104.
- The original quoting correction fixed the installer crash. It left the ordinary migration role with an automatic grant carrying `ADMIN=true` under the bootstrap grantor. The corrected SQL uses a temporary installer role and removes it after ownership setup. The test now inspects JSON booleans and the actual grantor plus ADMIN, INHERIT and SET options. This run of `node scripts/bridge-tally-migration-role.mjs` returned no membership, no inheritance, no SET, no installer role, no API access and no owner writes to operational tables. Runtime could queue and cleanup could prune. The synthetic upgraded catalog also asserted service-only grants for stock and all three required operational RPC signatures.
- The Suits clarification was a date-dependent fixture. The test now names the seeded October range, selects the option returned by the chatbot and verifies the retained report definition, ₹400 total and contributing record. Exact Linux CI passed the complete deterministic Intelligence DB suite, including saved reports, source records, unsupported actions, approvals and tenant isolation.
- The read-only production catalog still reports `business_improvement` as the default for `intelligence_training_examples.data_use` and no partial unique version index. The current writer supplies the consent value explicitly and treats missing permission as `withheld`. Dataset export stays disabled pending separate consent, defaults and deduplication review.

## Integrated acceptance

| Area | Result and evidence class |
| --- | --- |
| TypeScript, lint, production build and dependencies | **PASS**, exact Linux CI. The high-severity dependency gate passed. Prior packaging review found six moderate build-tool findings. The packaged Electron version is `44.12.1`. |
| Database install and upgrade | **PASS**, exact Linux 208-file fresh install and exact synthetic 104→121 restore, rollback and upgrade. A prior two-object synthetic Storage export/restore was reverified against its archived checksums. A managed production database, Auth and Storage restore rehearsal is pending approval. |
| Native operational workflows | **PASS** for fresh `test:integration:operational` on disposable PostgreSQL. It covered Production custody, charges, payments and branch fencing, plus connected Sales, exchange, competing return, collection and replay. The exact authenticated module smoke opened Purchase, Sales, Production and Masters, verified workspace isolation and replayed one supplier registration without duplication. The identical web source also passed worker-payment recovery and accounting outbox. |
| Purchase, Masters, inventory and documents | **PASS**, exact authenticated Purchase run across 25 states, including photo retake, private original and file handoff, plus a second run across five selected-piece states. Barcode search and saved draft recovery preserved the original invoice. The stale-selection transaction rolled back atomically and the ₹1,575 return credit was idempotent. A separate exact Linux run passed all six document sharing and export checks. |
| Invoice camera and digital PDF | **PASS** for exact authenticated synthetic camera and generated native-text PDF. Both reached durable review in one worker attempt, preserved the private original hash across reload and created zero stock before confirmation. The model response came from a local fixture with off-host fetches denied. Earlier fixtures also exercised offline PDF recovery. Physical camera, device PDF picker and native share sheets remain **NOT RUN**. |
| PWA security | **PASS**, exact connected Chromium with real local GoTrue/PostgREST/Storage for two owners, persistent sessions, offline recovery, cross-tab logout and protected responses outside browser caches. Exact Linux ran fixture install/update and safe-refresh checks. Prior same-account switching test denied foreign access and cleared stale scope. Actual Android and iPhone install, update and share remain **NOT RUN**. |
| Living Map | **PASS**, exact connected operator scope, rejected malformed scope and denied nonoperators. Global/scoped concurrent maxima were 28/31 ms on loopback. The tests distinguish capped or incomplete reads from a complete assessment. Hosted response timings remain pending. |
| Worker account and accounting | **PASS**, real local browser and database using the unchanged web source. ₹700 was paid once after a lost response, the private original reopened, and the unapproved ₹900 did not enter the balance. Account UI was ready in 836 ms first, 836–841 ms warm and 933–935 ms over four concurrent tabs. A separate full-resource load measured 15.6 s. Measure both on the approved host. |
| Research and canonical | **PASS**, exact Research CI passed 35/35 suites, including seven egress isolation checks. The exact local canonical run passed 32 checks, and the separate synthetic Tally research transport run passed 21 covering restart, wrong company, revocation and unchanged operational rows. |
| Bridge cloud, Rust, Electron and installer | **PASS**, exact Windows CI ran Bridge cloud fixtures, 30 native Rust tests, Electron renderer and native smoke and NSIS packaging. Exact Linux Bridge device DB tests verified concurrent selected-label replay and scoped synthetic Zoho transport. Fixtures cover Tally downtime, wrong-company refusal, printer independence, duplicate prevention and uncertain-write reconciliation. |
| Authorized Windows VM | **PASS** prerequisite installation. The exact build command reached GitHub sign-in for the private checkout. Source build on this VM, clean installation, isolated-profile upgrade, hosted pairing and revocation and disposable TallyPrime acceptance remain **NOT RUN**. |
| Physical printing | **NOT RUN** for actual ZPL/TSPL label output, A4/A5 documents, glyphs, reconnect and audited reprint. |

[Exact Linux CI](https://github.com/Mady356/threadflo/actions/runs/47456523455) · [Exact Windows CI](https://github.com/Mady356/threadflo/actions/runs/47456540925) · [Exact full Research CI](https://github.com/Mady356/threadflo/actions/runs/47460639239) · [Corrected PR Research CI](https://github.com/Mady356/threadflo/actions/runs/47450169635) · [Machine-readable acceptance](acceptance-evidence-d265cbbf.json) · [Prior browser evidence](final-integrated-report.md#fresh-integrated-test-matrix)

## Installer and operator session

Bridge Setup `0.5.1`, Windows x64, Electron `44.12.1`, Rust MSVC `1.100.1`, Authenticode `NotSigned`. SHA-256 `48125747e5b710e76f8cc00a19d702280add9e2d2b15c26bf8c5d0910c0fcd31`. Both the downloaded Actions archive and its installer bytes matched the published digests. This is an internal development installer. Merchant distribution requires a trusted Authenticode publisher and the separate acceptance checks. [Private Windows installer](https://github.com/Mady356/threadflo/actions/runs/47456540925/artifacts/15905637199)

1. Complete Git Credential Manager sign-in on the VM. The pending clone uses `%LOCALAPPDATA%\threadflo-vm-d265cbbf`. Use the PowerShell commands below to verify and build that checkout. The script runs TypeScript, cloud and native regressions, Electron and NSIS packaging. Record the VM build's own hash and signature.
2. Use a disposable Windows profile for the clean install and a saved disposable profile for the upgrade. The packaged client uses a fixed app-data path per Windows user. Pair to protected staging, confirm credentials and queues are origin-bound, then stop/restart, revoke, re-pair and confirm the old device is refused. Treat the existing operational profile as reserved.
3. Open only the named disposable TallyPrime company. Record its GUID privately. Confirm discovery and wrong-company refusal, hold reads while Tally is stopped, execute one authorized read after restart, and reconcile one synthetic uncertain write without replay. Run the deferred research transport scenario under its separate authorized Tally scope. Confirm the label and A4/A5 printer still finish when Tally is closed.
4. One Android and iPhone session covers actual installation, session recovery, business switch, camera and barcode, digital PDF, one Purchase and Sale, native sharing, offline recovery and a safe update. Use the label and document printers in the same session to record readability, copies, margins and reconnect behavior. [Device checklist](../pwa/device-checklist.md) · [Bridge acceptance](../bridge/acceptance-and-distribution.md)

```powershell
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' +
    [Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:Path
Set-Location (Join-Path $env:LOCALAPPDATA 'threadflo-vm-d265cbbf')
if ((git rev-parse HEAD) -ne 'd265cbbfb3efe9b21b9862539422238dcb1b06d8') {
    throw 'The VM checkout does not match the release source.'
}
$env:THREADFLO_BRIDGE_SERVER = 'http://127.0.0.1:9195'
& .\bridge-desktop\build-windows.ps1
$installer = '.\bridge-desktop\release\Threadflo Bridge Setup 0.5.1.exe'
Get-FileHash -LiteralPath $installer -Algorithm SHA256
Get-AuthenticodeSignature -LiteralPath $installer
```

The build uses an unpaired local test origin. Use the approved staging HTTPS origin for the later install, upgrade, pairing and disposable Tally session.

## Hosted staging and cutover

Use the [protected staging runbook](protected-staging.md) to authorize an existing $0 isolated host or check Oracle Always Free capacity. A complete paid x86 option is a $48/month DigitalOcean Basic server. A separate $25/month Supabase Pro Micro and the existing protected Vercel Preview are also available with an approved Bridge machine-access path. Staging identity, network access and DNS changes need authorization. The integration-test project stays reserved.

1. Approve the recovery destination, encrypted backup storage, retention, recovery point and time objectives. Record the serving app and print aliases, Git SHA, database and Auth configuration, private buckets and pending jobs. Run a timed managed restore rehearsal and prove database, Auth and Storage together.
2. During the approved change window, freeze app, upload, Bridge, provider and scheduled writers. Reconcile in-flight jobs. Capture and verify the 104-entry preflight witness, database backup, separate Storage bytes and private access checks.
3. Apply only the exact 17 digest-verified SQL files with the ordinary migration login in one transaction. Hold writers while checking 121 entries, Tally role isolation, accounting outbox, operational RPCs and private originals. Resume only after an approved smoke on the immutable production build. Obtain explicit authorization before routing production aliases.
4. Before commit, verify the original 104-entry baseline if the transaction fails. After commit and before writes reopen, use the tested compatible prior app or authorized verified restore. After writers reopen, capture a new recovery point and reconcile confirmed financial, inventory and print outcomes before an app rollback, forward repair or separately approved data restore. [Detailed cutover plan](release-plan.md)

## Palki capability decision

| Capability | Decision |
| --- | --- |
| Browser Auth, business switching, roles and Masters/inventory | GO on synthetic review. Merchant NO-GO until protected staging and cutover approval. |
| Native Purchase, Production, Sales, returns, collections and worker payments | GO on synthetic review. Merchant NO-GO until workflow-specific staging acceptance and production authorization. |
| PWA, device camera, barcode, file picker and native sharing | GO for browser fixtures. Merchant NO-GO until the real Android and iPhone session. |
| Windows Bridge and physical printing | GO for the retained internal artifact and automated Windows tests. Merchant NO-GO until isolated install, upgrade, signer and physical printing are accepted. |
| Tally, Zoho, Palitu live integration, canonical adoption and experimental schemas | Separate NO-GO gates. Prior disposable Zoho revocation still needs owner confirmation. No live providers, real merchant accounting or historical adoption are in the native Palki scope. |
| Existing Intelligence and Living Map | GO for scoped fixture review. Keep operator surfaces restricted. Merchant access, model/data consent, training export and provider use follow their separate approvals. |

## Run the audit before production

Check out `d265cbbfb3efe9b21b9862539422238dcb1b06d8` in a clean directory. Use Node.js 22, `npm ci`, the pinned PG17 image from the [exact workflow](../../../.github/workflows/pilot-candidate.yml) and the release owner's synthetic 104-entry archive for upgrade or 121-entry checkpoint for a connected preview. Request the local fixture credentials privately. The [baseline report](final-integrated-report.md#independent-audit-and-local-execution) gives the database and test commands. Set `V3_AUTHENTICATED_BASE=http://127.0.0.1:3251`, and use the separate DB, Auth, Storage and `.test` fixtures with live providers disabled. No production branch merge is required for audit.
