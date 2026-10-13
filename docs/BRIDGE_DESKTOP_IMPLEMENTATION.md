# Threadflo Bridge desktop implementation

Status: **development implementation, Windows acceptance pending**. Branch `codex/bridge-desktop-final`.

## October 12 follow-up (supersedes the historical capability matrix below)

- Migration `064_bridge_automation_documents.sql` adds transactional confirmed-sale capture, explicit owner opt-in per company/branch, immutable receipt bill/payment-ledger links and the document snapshot column. It is not applied to a remote database by this task.
- The existing device poll drains a bounded durable outbox. Only future confirmed sales from the selected branch are exported. Customer/product identities and units must be explicitly approved; sales/tax/rounding ledger mappings must be configured. Unknown identities, unsupported exchanges/TCS/TDS and mismatched totals are blocked for review, never guessed.
- Incoming receipts are read periodically. Exact reviewed customer/bill/payment-ledger links use the canonical Sales payment command. Unmapped, cancelled, over-balance, changed-version and changed-company evidence stays in review/conflict. ERP receipts already recorded by staff must be reconciled, not imported a second time.
- The native engine verifies the pinned company GUID immediately before each Tally request. Failed/uncertain ERP writes are not blindly retried.
- Desktop reconciliation exposes master matching/exclusion, baseline approval, branch selection, ledger mappings, receipt review/link/application, automation pause and blocked-export recheck.
- Sales invoices, posted purchase copies and issued production job slips now have **Print with Bridge** entry points. The server builds immutable data-only A4/A5 snapshots from authorised canonical records. Windows renders text and job QR through its installed printer driver. Job reference photos remain in the existing PDF slip, not embedded in this compact driver layout. The existing PDF/browser printing paths remain available.
- Document printing persists intent before OS submission; a crash/timeout is uncertain and requires output inspection. OS queue acceptance is not proof of physical delivery. A4/A5 support depends on the installed printer/driver; label and receipt printers are refused.
- Windows build entry point: `bridge-desktop/build-windows.ps1`. The GitHub Actions workflow builds/tests the actual x64 native helper, checks the PE architecture, creates NSIS and retains the installer/checksum for 14 days. No publishing or signing credentials are used.

### Verification for this follow-up

`npm run test:bridge`: 38 tests plus migration checks. `node scripts/bridge-automation-tests.mjs`: disposable in-process PostgreSQL with the real canonical Sales command and actual Bridge migrations; confirmed sale replay, approved-baseline gating, exact bill/ledger matching, ₹10,000 less ₹4,000 once, unchanged sale/stock counts, changed receipt conflict, pause and company/tenant fences.

Native Rust tests: 18 passing. Desktop IPC tests, TypeScript and scoped lint pass. Seven simulated renderer states include explicit automation opt-in. These are local development results, not physical Windows/Tally acceptance.

### Windows acceptance checklist

1. Install on Windows 10/11 x64 as a normal user; confirm tray close vs Quit, launch-at-login, restart, single instance, OS credential storage, revocation and 100/125/150% display scaling.
2. Pair to an isolated staging business running migration 064. Verify wrong-device/tenant access is refused. Do not start with a live shop's accounting company.
3. Select the exact Tally test company and Threadflo branch, read/review masters, configure exact ledgers, approve baseline, then explicitly enable automation. A new confirmed sale must create one voucher; replay/restart must not create another. Check inclusive GST, charge/discount/rounding values and inventory quantities against Threadflo.
4. Check a ₹10,000 credit sale, approve a receipt bill/payment-ledger link, receive ₹4,000 and confirm ₹6,000 outstanding once. Verify unmapped names, wrong bank, other branch, cancellation, overpayment and edited receipt versions do not silently post.
5. Stop Tally/network, resume, replace a same-name company with a different GUID, revoke the owner/device and pause automation. Ensure no wrong-company or unapproved writes. Reconcile ambiguous writes in Tally before retrying.
6. Print actual multi-page sales invoices (A4), posted purchase copies and production slips (A5/A4). Check wrapping, GST values, ₹/Hindi glyphs, margins, QR scanning and paper-size refusal. Print a 42-label batch to verify labels still work.
7. Test printer unplug/reconnect and terminate Bridge during a document/label submission. Confirm uncertain output stops instead of duplicating. Check the OS spooler and physical pages before explicit reprint.
8. This build is unsigned development software. Certificate signing, SmartScreen reputation, hosted signed updates and upgrade/rollback testing remain release gates.

### Co-founder branch compatibility

Fetched `origin/codex/purchase-inventory-workflows` (b0bc96f). Its Item Master/colour inventory work is separate from Bridge's direct file edits. Main has migration 060 and that branch has 061–063, so Bridge uses 064. Non-mutating `git merge-tree --write-tree` checks passed for Bridge against both fetched main and the co-founder branch. A text merge check does not replace combined business-workflow testing, especially changed purchase units/product identities.

### Windows build delivered

After the user reauthorized GitHub, branch commit `8c06bc147cc6bf108cbb00c2b55021627d7f02b2` was pushed and [Windows Actions run 38332768058](https://github.com/Mady356/threadflo/actions/runs/38332768058) succeeded in 24m51s. Windows passed 38 Bridge tests, migration/automatic-sync database checks, 18 native Rust tests and 2 desktop IPC tests. The x64 helper compiled and NSIS produced `Threadflo Bridge Setup 0.2.0.exe` with a SHA-256 file in artifact `Threadflo-Bridge-Windows-x64-development` (14-day retention).

This is an unsigned development build, not Windows hardware/Tally acceptance or a production release. Main and production remain unchanged; migration 064 still needs an explicitly authorized staging rollout before end-to-end sync/document testing.

---
Historical desktop milestone report follows; unfinished items below describe the earlier state.
No production deployment, remote migration, real print job or live accounting write was performed.
Existing unrelated vision changes were preserved.

## Architecture and delivered changes

`components/bridge/desktop/DesktopWorkspace.tsx` is the shared renderer. Electron bundles it locally; the internal Next preview imports the same component. Existing Bridge styles, view types, authorization, queue services and Rust engine are reused. There is no privileged remote website inside Electron.

The renderer opens on Printers & Queue, with exactly two sidebar destinations. It includes the empty/connected printer states, installed-printer dialog, queue filters/search, contextual test/removal, ERP cards, native Tally discovery, explicit company selection, connection details/disconnection, focused registration and contextual settings. Unsupported connectors say Coming soon. Saving a company explicitly does **not** certify bidirectional sync.

`bridge-desktop/main.cjs`, `preload.cjs`, `policy.cjs` implement the Electron shell. `bridge-agent/src-tauri/src/desktop.rs` exposes a private, bounded JSON-lines channel to the existing engine. No local network listener is created. The renderer cannot specify an executable, filesystem path, URL, XML request, business ID or SQL statement.

The native layer retains encrypted recovery journals, OS credential storage, existing printer APIs, durable cloud claims, background polling and Tally transport. Concurrent engine access to a profile now takes an OS file lock. Secure-storage initialization is asynchronous; an OS credential prompt cannot freeze renderer/status IPC. Failed keychain reads must not overwrite an existing queue key. Quit terminates the sidecar; closing the window retains the tray engine.

The device workspace endpoint rechecks the registering owner's current business and role, and filters printers, jobs and connections to that device. Tally setup pins the selected GUID; a same-name replacement company fails its health check.

### Routes and customer onboarding

- Internal preview root, `/printers`, `/erp`: shared renderer; no Home view.
- `/setup`, `/activity`, `/devices`, `/settings`, `/printers/add`, `/printers/templates/[id]`: redirect to `/printers` on the preview host.
- `/erp/add`: redirects to `/erp`.
- Existing detailed identity/receipt/history pages remain internal diagnostics; they are **not yet exposed in the new desktop's contextual review UI**.
- Preview is disabled by default. Enable `THREADFLO_BRIDGE_PREVIEW_ENABLED=true` AND set `THREADFLO_BRIDGE_PREVIEW_USER_IDS` to explicit authenticated internal user IDs. Native-only preview actions refuse execution.
- Customer registration is `/settings/bridge` on the normal Threadflo application. Only an authenticated owner/admin can generate the expiring, single-use pairing code. No visit to `print.threadflo.in` is needed.
- Main-app print feedback no longer links customers to the preview dashboard.
- `/api/bridge/agent/*` remains available independently of preview enablement.

## Capability matrix — do not overstate this milestone

| Capability | Implemented / reused | Verification and remaining gap |
|---|---|---|
| Local Electron UI, navigation, dialogs | Yes | Native macOS launch and shared-renderer fixture tests |
| Registration, device-scoped configuration | Yes | Existing token/tenant tests; not paired to a live shop in this run |
| Windows printer discovery and raw spool submission | Existing WMI + winspool engine | Windows hardware not available; discovery currently cannot distinguish every OS failure from an empty list |
| ZPL/TSPL labels, stable identities, uncertain-output journal | Existing engine and queues | Regression tests; actual 42-label hardware acceptance still required |
| Contextual test print and printer removal | New IPC using existing audited services | No physical test submitted |
| A4/A5 production/invoice printing | **Not complete** | Existing engine explicitly returns `not_supported` for operational documents; document-printer test output is not full document support |
| Tally local discovery and explicit company GUID selection | Yes | Fixed read-only XML over loopback HTTP; UI fixtures, not real Tally |
| Tally outgoing vouchers | Existing durable API/connector | XML/queue tests only; canonical Sales confirmation is not yet automatically wired to the outbox |
| Incoming receipt evidence | Existing durable staging | Local DB proves approved ₹4,000 allocation against ₹10,000 leaves ₹6,000 once |
| Fully automatic ERP receipt application | **Not complete** | Requires approved durable bill/party mappings and canonical command integration; no inferred name-based posting added |
| Master identity baseline | Existing immutable reviewed crosswalk | Local DB tests; no new duplicate masters created |
| Offline claims/recovery/conflicts | Existing engine/backend | Journal/backoff/replay tests; real offline Tally acceptance not run |
| QuickBooks / Zoho / Other | Not implemented | Coming soon, no fake Connect action |
| Windows installer | Reproducible script/config prepared | **No Windows installer produced** on this Apple Silicon host; only `aarch64-apple-darwin` Rust target installed |
| Signed updates | Fail-closed scaffolding | Disabled in development; certificate, publisher, hosted feed and Windows update acceptance required |

## Security and storage

- Sandboxed renderer, context isolation, Node disabled; CSP denies renderer network access.
- Sender/frame/file URL validation on IPC; allowlisted fields; 8 KiB IPC body, 16 KiB native request, at most 16 pending calls.
- Native Tally discovery cannot accept arbitrary hosts or XML. Existing transport bounds responses, times out and forbids redirects.
- Company XML rejects DTD/entity input; company GUID is preserved and checked.
- OS credential access may require approval after rebuilding an unsigned helper on macOS. This run observed a Keychain wait, verified by a process stack sample. It is displayed honestly; encryption is not bypassed.
- Stop the old installed Tauri helper before switching desktop shells. Both newly built shells use the same native profile lock; older binaries do not know about this lock.
- Windows signing credentials were not available. Development installers must not be distributed as production-signed.
- Signed update mode requires baked publisher policy and matching updater publisher metadata. No update is downloaded without consent; no automatic quit/install is configured. The updater endpoint is configuration scaffolding, not a verified published service.
- Runtime npm audit: zero reported production dependency vulnerabilities. Installer/development tree reported eight moderate advisories; assess/update build dependencies before release.

## Commands and maintenance runbook

Prerequisites: Node >=22.12, Rust >=1.89; on Windows, Visual Studio C++ build tools and dependencies needed by the existing Tauri engine build.

```sh
npm ci
npm ci --prefix bridge-desktop
node bridge-desktop/node_modules/electron/install.js
cargo build --locked --manifest-path bridge-agent/src-tauri/Cargo.toml
npm --prefix bridge-desktop start
```

On Windows, run `bridge-desktop/build-windows.ps1`. It builds the real release engine before packaging NSIS. Expected output directory: `bridge-desktop/release/` (gitignored). Do not substitute a Mac binary into the Windows installer.

For a signed release, set `THREADFLO_BRIDGE_SIGNED_RELEASE=true` and the exact certificate subject in `THREADFLO_BRIDGE_PUBLISHER`, configure electron-builder signing credentials securely, rebuild assets, and package using `electron-builder.signed.cjs` with `--publish never`. It enforces code signing. Publishing the feed is a separate authorized deployment step.

Register through the owner account's Settings → Connect a shop computer. Enter the code in the installed app. Select an installed label printer; test only with user approval. Tally must be running with its XML/HTTP service enabled on port 9000 and the intended company open. Select the exact company. Connection health is not a substitute for accounting write verification.

Close hides to tray; Quit ends processing. The computer must be powered on and the Windows user logged in. Startup is configurable through the tray. Recovery uses existing journals; never delete queue/keychain files to resolve an uncertain print. Reconcile original output before an explicit reprint. Owner device revocation remains enforced by the existing backend.

Technical references: [Electron security](https://github.com/electron/electron/blob/main/docs/tutorial/security.md), [Tally XML integration](https://help.tallysolutions.com/xml-integration/).

## Tests and measured performance

- `npm run test:bridge`: **34/34** tests plus migration assertions passed.
- Rust `cargo test --locked --manifest-path bridge-agent/src-tauri/Cargo.toml`: **16/16** passed; existing dead-code warnings remain.
- `npm --prefix bridge-desktop test`: **2/2** IPC policy tests passed.
- Repeat visual checks with `npm --prefix bridge-desktop run test:ui` and `npm --prefix bridge-desktop run test:electron`. The former needs the existing Playwright Chromium install (set `PLAYWRIGHT_BROWSERS_PATH` if using the repo cache); screenshots and isolated profiles go to the OS temp directory. The native test refuses a registered profile.
- Full TypeScript check passed; scoped new-component ESLint passed after cleanup.
- `NEXT_DIST_DIR=.next-bridge-desktop npm run build`: passed, 238 static pages; existing repository hook/image and Supabase Edge warnings remain. Build-generated tsconfig include was removed afterward.
- Local rollback-only receipt test: ₹10,000 minus ₹4,000 → ₹6,000; one accounting payment, no new sale/stock movement; replay, changed-version conflict and tenant rejection passed.
- Local rollback-only identity test: complete snapshots, immutable GUID/version crosswalk, unresolved-baseline blocking, owner/tenant permissions and company-change fencing passed.
- Six shared-renderer browser states passed using explicitly fictional fixtures: empty, printer modal, connected queue, ERP cards, discovering Tally, company selection. **These are not native hardware tests.**
- Native Electron smoke: `file://` page, correct title, exactly two navigation buttons, unprivileged renderer, no page errors; settings/registration and ERP navigation respond while secure storage waits.
- Final measured native run on this Mac: main-process window-ready **1,112 ms**; harness-to-visible **1,785 ms**; warm navigation end-to-end **43 ms**; renderer click-to-next-frame **3 ms**. Single-run development measurements, not Windows percentiles.
- Repeat run using the checked-in smoke command: **812 ms** window-ready, **1,167 ms** harness-to-visible, **46 ms** warm navigation, **2 ms** click-to-frame. Both final runs reported secure storage initializing rather than pretending the engine was registered/online.
- Earlier cold runs were 6.66 s and 8.43 s; one native request timed out on Keychain before asynchronous initialization was added. These are not a controlled old-website/new-desktop comparison. No hosted before/after improvement is claimed.
- Queue/ERP network load, actual printer discovery and reconnection timing remain unmeasured without an approved registered test environment.

### Visual fidelity ledger

| Reference | Rendered result / intentional difference |
|---|---|
| Two-entry fixed sidebar | Matches; settings is a small footer control |
| Light surface, indigo actions, serif headings | Reuses Bridge tokens and locally bundled Threadflo fonts |
| Empty printer + queue on one page | Matches; honest secure-storage notice can add vertical space |
| Radio printer selection | Matches; adds necessary printer-purpose choice |
| Compact ERP cards | Matches layout; unsupported providers are Coming soon, not decorative Connect buttons |
| Three-stage Tally setup | Matches; displays stable company GUID rather than inventing local data paths |
| Printer/product logos | Generic local icons used; no invented printer photo or unsupported brand connection claim |

## Release gates / next implementation work

1. Finish canonical sale-event → durable ERP outbox wiring and verified incoming bill/party allocation automation. Expose approved identity, conflict and receipt review context in the desktop. Do not replace review with name similarity.
2. Finish native operational document rendering/printing, purpose compatibility and selected-label reprint UI. Fix discovery diagnostics for actual OS failures.
3. Produce the Windows development installer on an approved Windows build host; then execute real printer, isolated Tally, restart/offline, revocation, signing/update and scaling acceptance checks.
4. Approve OS secure-storage access for local Mac engine verification if desired. No password should be sent in chat.

The final end-to-end product acceptance standard has **not** been met yet. This delivery is a working shared desktop/native boundary and design milestone, not a claim of completed automatic two-way accounting or verified Windows production operation.
