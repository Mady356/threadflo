# Bridge Phase 1 and 2 review

Base `1ab95e8d367c8f14fcd5e2ac70925d9c451055b7` (PR #43), parent `12b1b97dd1343a275cb4ce44cc80c397bffe25cc` (main at start).

Electron loads the shared React desktop renderer in a sandbox. The preload forwards only named operations. The Rust stdio sidecar authenticates to the cloud, discovers Windows printers, and queries Tally over loopback. Cloud operations recheck the pairing owner's current role and scope printer/job/ERP operations to the paired business and device. Existing Zoho browser management retains its independent authenticated owner/admin boundary.

## Screen implementation matrix

Figma contains 52 references in total: 51 desktop frames and one main app status reference. Hardware outcomes and live provider acceptance require separate verification.

| Frame | Implementation | Screenshot and scope |
|---|---|---|
| [B01 · Printers & Queue](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2908-51348) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `desktop-2908-51348.png` |
| [B02 · ERP Connections](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2908-51395) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `bridge-2908-51395.png` |
| [B03 · TallyPrime · recovery](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2908-51423) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `bridge-2908-51423.png` · Recovery retains the saved company fence |
| [B04 · Print history](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9495) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `desktop-2910-9495.png` |
| [B05 · Printers & Queue · empty](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9527) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `desktop-2910-9527.png` |
| [B06 · Zoho Books · connect](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9560) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `zoho-2910-9560.png` · fixture |
| [B07 · Zoho Books · authorization](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9591) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `zoho-2910-9591.png` · fixture |
| [B08 · Zoho Books · select organization](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9615) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `zoho-2910-9615.png` · fixture |
| [B09 · Zoho Books · connected](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9649) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `zoho-2910-9649.png` · fixture |
| [B10 · Zoho Books · unavailable](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9689) | DesktopWorkspace shell and renderer. Existing status/workspace and fixed browser fallback. | `zoho-2910-9689.png` · fixture |
| [M01 · Connections · accounting status](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2910-9713) | Main app Connections API and existing management routes. | `bridge-2910-9713.png` · Main app route with isolated API fixtures |
| [P01 · Add printer · available devices](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9539) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9539.png` |
| [P02 · Add printer · choose purpose](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9584) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9584.png` |
| [P03 · Printer detail](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9627) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9627.png` |
| [P04 · Test print · review](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9671) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9671.png` |
| [P05 · Test print · result](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9698) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9698.png` |
| [P06 · Pending job · review](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9731) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9731.png` |
| [P07 · Reprint · confirm](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9777) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9777.png` · Original batch or recorded remainder. Individual selection deferred. |
| [P08 · No printers found](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9823) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2915-9823.png` |
| [P09 · Add printer · two printers added](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2921-9912) | Printers desktop routes. Existing discovery, add, test, scoped history and recovery extensions. | `desktop-2921-9912.png` |
| [T01 · TallyPrime · setup](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9850) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-9850.png` |
| [T02 · Select company](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9881) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-9881.png` |
| [T03 · Review exceptions](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9916) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-9916.png` |
| [T04 · Resolve sales ledger](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-9973) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-9973.png` |
| [T05 · Historical records · scope](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10011) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-10011.png` · Existing snapshot date rather than date range |
| [T06 · Historical records · review](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10055) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-10055.png` · Existing full evidence and approval controls |
| [T07 · Enable accounting sync](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10101) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-10101.png` |
| [T08 · Tally connected](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10145) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2915-10145.png` |
| [T09 · Discover accounting setup](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-9960) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2923-9960.png` |
| [T10 · No exceptions](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-9984) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2923-9984.png` |
| [T11 · Review suggested mappings](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10017) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2923-10017.png` |
| [T12 · Discovery failed](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10288) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2923-10288.png` |
| [T13 · Review exact payment ledgers](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10315) | Tally setup/review, pinned discovery and shop import APIs. | `bridge-2923-10315.png` |
| [Z04 · Review exceptions](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10204) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2915-10204.png` · fixture |
| [Z05 · Resolve sales account](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10260) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2915-10260.png` · fixture |
| [Z06 · Zoho · sync review](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10298) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2915-10298.png` · fixture |
| [Z07 · Zoho · sync active](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10344) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2915-10344.png` · fixture |
| [Z08 · Sync activity](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10393) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2915-10393.png` · fixture |
| [Z09 · Sync issue · review](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10432) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2915-10432.png` · fixture |
| [Z10 · Disconnect · confirmation](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10472) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2915-10472.png` · fixture |
| [Z11 · Discover accounting setup](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10069) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2923-10069.png` · fixture |
| [Z12 · No exceptions](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10093) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2923-10093.png` · fixture |
| [Z13 · Review suggested mappings](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10126) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2923-10126.png` · fixture |
| [Z14 · Resolve supplier match](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10178) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2923-10178.png` · fixture |
| [Z15 · Discovery failed](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10221) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2923-10221.png` · fixture |
| [Z16 · Review exact item links](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2923-10248) | Desktop fixture only. Live OAuth, mappings, matching and writes remain in Phases 3 and 4. | `zoho-2923-10248.png` · fixture |
| [S01 · Welcome](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10503) | Existing preload pairing, revocation, diagnostics and tray settings. | `desktop-2915-10503.png` |
| [S02 · Pairing code](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10511) | Existing preload pairing, revocation, diagnostics and tray settings. | `desktop-2915-10511.png` |
| [S03 · Pairing · error](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10526) | Existing preload pairing, revocation, diagnostics and tray settings. | `desktop-2915-10526.png` |
| [S04 · Pairing · complete](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10542) | Existing preload pairing, revocation, diagnostics and tray settings. | `desktop-2915-10542.png` |
| [S05 · Bridge settings](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10551) | Existing preload pairing, revocation, diagnostics and tray settings. | `desktop-2915-10551.png` |
| [S06 · Unpair confirmation](https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=2915-10593) | Existing preload pairing, revocation, diagnostics and tray settings. | `desktop-2915-10593.png` |

## Phase 1 baseline and verdict

PR #43 is open and mergeable. The parent is the reviewed main revision above. Its deferred-refund planner follows a payout's payable to the original return and its verified credit notes. The payout's own identity remains the replay key. The native changes replace an interrupted job with a durable result without requiring an extra journal slot, retain existing results and skip in-flight work. Interrupted financial writes remain non-retryable without reconciliation. Desktop and native development versions both report 0.5.1.

Source merge readiness for PR #43 is positive on automated evidence. The matching [Windows PR build](https://github.com/Mady356/threadflo/actions/runs/45863615454) and [Zoho isolated checks](https://github.com/Mady356/threadflo/actions/runs/45863615417) passed. The separate [Windows artifact run](https://github.com/Mady356/threadflo/actions/runs/45863619308) compiled and reached upload, which GitHub rejected because the artifact storage quota was exhausted. Current billing quota could not be read with the provided GitHub permissions. The repository's `vercel.json` disables automatic production deployment from main. Applicable GitHub checks still run on main.

## Phase 2 behavior and review limits

- **Shell and pairing.** The normal workspace has two tabs, a sidebar and separate settings. Welcome, TF code entry, expiry and pairing success use the same existing redemption protocol. Settings retains native diagnostics and startup controls in the system tray.
- **Printers and print outcomes.** The desktop discovers Windows-installed devices, presents only the two supported purposes, and keeps discovery open after adding a printer. Printer edits check the registered device and compatible installed driver. A configured default must be replaced before changing its purpose. Pending work is queried independently from history with deterministic cursor ordering. Removed printer jobs remain visible, with the original job and printer IDs intact. Opening an uncertain job changes nothing. A confirmed operator result is stored separately from native queue acceptance. Reprint acts on the original job and payload, for the original batch or its recorded unacknowledged portion. The backend does not yet support selecting individual missing pieces in P07. Old jobs with no recorded shop location can still require review via the existing browser queue when Bridge is paired to a specific location.
- **Tally.** Discovery searches loopback and checks the saved company name and GUID. Exception review retains deliberate customer, supplier and item decisions, exact ledger selection and explicit sync approval. Existing historical and financial review controls remain available from the connected screen. T05/T06 use the supported snapshot date and existing evidence and approval model. The Figma start-date field and a separate date-range import are unavailable. Existing diagnostic details and mandatory safety prompts differ from simplified Figma samples.
- **Zoho.** The desktop reads only the existing server connection and sync state, and uses the fixed authenticated browser management link. B06–B10 and Z04–Z16 render in an offline fixture harness using desktop components. Live desktop authorization, organization changes, matching, activity, retry and disconnect require the secure integration work in later phases. Main app Connections groups accounting status separately and preserves other provider links. M01 was rendered through the actual main app route with isolated API responses, and still needs hosted authenticated acceptance.
- **Parity.** The common geometry comes from the 1040×680 Figma frames, including the 222px sidebar, 740px content column, Manrope, action dimensions and dividers. Screenshots use controlled fixtures. The evidence does not certify pixel parity on every frame or Windows scaling. In particular, compare current Tally recovery, Tally discovery failure, the richer historical review, B06/B10 live fallback, and M01 with a signed-in Windows session during acceptance.

The additive migration `20261127073827_bridge_desktop_print_review.sql` adds operator review evidence and the chronological print index. Apply it in staging before deploying these desktop server routes. Pairing, user/tenant scoping, Electron sandboxing, native printing, ledger posting, and the shop reference import use the existing implementation. The migration does not initiate any accounting or print work.

## Evidence

| Command | Observed result |
|---|---|
| `npm run test:bridge` | 65/65 Bridge assertions, shop scan/replay, original-company reconciliation, desktop print migration and guided setup SQL passed |
| `node scripts/bridge-automation-tests.mjs` | Sales and purchase automation, exact receipts, supplier payments, returns, scope and replay tests passed |
| `npm run test:sales-refunds` | Deferred and split real-SQL payout tests passed, including no inventory replay |
| `npm run test:retail`, `npm run test:purchase-source`, `npm run test:inventory` | Purchase, Production, Sales and stock integrity regressions passed |
| `npm run test:accounting`, `npm run test:zoho` | Existing accounting and simulated Zoho read-back/idempotency checks passed |
| `node --import tsx scripts/bridge-desktop-print-tests.ts` | Scoped pending/history reads, over-100 records, common timestamps, archive history, same-barcode reprint and review replay passed |
| `cargo test --locked --manifest-path bridge-agent/src-tauri/Cargo.toml` | 24 native tests passed, including encrypted journal and interruption recovery |
| `npm --prefix bridge-desktop test`, `node --test scripts/ci/bridge-installer-inputs.test.mjs` | 5 desktop tests and 14 installer policy tests passed |
| `npm --prefix bridge-desktop run test:electron` | Local macOS Electron/Rust smoke passed in an isolated unpaired profile |
| `npm --prefix bridge-desktop run test:ui` | Chromium desktop renderer, printer/pairing, identity/refund, existing-shop, and 18 offline Zoho fixture states passed |
| `npm run test:more`, `node scripts/bridge-connections-browser-test.cjs` | More regressions and main app Connections with separated statuses and no writes passed |
| `tsc --noEmit --incremental false` | Passed |
| `npm run build` | Next production compilation and static route generation passed with repository lint warnings |

The Browser plugin was unavailable. Figma references and screenshot filenames are paired in the matrix. Playwright used the actual desktop bundle at `file://`, with synthetic adapters and screenshots at 1024px, 1280px and 1440px. Existing tests preserved the original voucher, stock, piece code and payment identity rules. No provider connection or merchant posting was performed during verification.

## Release verdict

- Phase 1 source stabilization is verified and PR #43 can be reviewed for merge. Actual Windows restart and physical-output acceptance remain separate.
- Phase 2 code is ready for review as a stacked draft. Strict parity and customer readiness remain open, as described in the screen-specific notes.
- Phase 3 retains shared exception handling and expanded matching.
- Phase 4 retains secure native Zoho OAuth, configuration and accounting acceptance.
- Phase 5 covers an end-to-end Windows 10/11 development installer, Tally and Zoho test organizations, label and document printers, clean install/upgrade/restart, display scaling and signed release readiness.
