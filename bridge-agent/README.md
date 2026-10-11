# Threadflo Bridge — local agent

A small tray app (Tauri 2 + Rust) that runs on the shop's Windows PC and
connects Threadflo to that computer's printers, barcode printers, TallyPrime /
local ERPs and approved folders. It contains no Threadflo business logic.

```
print.threadflo.in ⇄ Threadflo Cloud (Next.js API + Supabase) ⇄ this agent ⇄ printers · Tally · ERP · folders
```

## What it does

| | |
|---|---|
| Pairing | Enter the short-lived code from **Devices → Pair device**. The device secret goes into the OS keychain; the server keeps only its hash. |
| Background | Starts at login (`--background`), lives in the system tray, closing the window keeps it running, single instance. |
| Connection | 15-minute access tokens, refreshed automatically. Heartbeat every 30 s; long-poll (20 s) for work. HTTPS only. |
| Printers | Discovers OS printers (WMI on Windows, CUPS elsewhere). Prints raw ZPL (Zebra) / TSPL (TSC & most Indian label printers) via the spooler. ESC/POS and plain-text test pages. |
| Labels | Renders Threadflo label templates to printer commands (`src/engine/label.rs`). Values (SKU, barcode, MRP…) come from Threadflo; Bridge never invents them. |
| ERP | Executes connector instructions built in the cloud: HTTP to TallyPrime on `localhost:9000` (or another LAN ERP), file drops into approved folders. Loopback/private addresses only, and only those Threadflo lists for this computer. |
| Durable queue | Claimed jobs, per-batch print progress and unsent results are kept in an AES-256-GCM encrypted, fsync'd journal (`src/engine/journal.rs` + `src/store.rs`). |
| Offline | New print batches stop when a cloud progress/claim check cannot be acknowledged. Already-submitted OS work may finish; results are durably retained. ERP work received just before an outage waits and is handed back unstarted on reconnect. |
| Duplicate safety | Server claims are fenced by attempt number and printer device. A durable write-ahead marker precedes OS submission; a crash with that marker requires explicit review, never automatic batch resubmission. Saved progress counts OS acknowledgements, not physical labels. Interrupted jobs ask a person to verify the queue and explicitly authorise reprinting. |
| Folders | Bridge asks on this computer before reading/writing the import/export folders, and only touches plain file names inside them. |
| Updates | Signed auto-updates (Tauri updater), installed only when no job is in progress. |
| Logs | Rolling local log (7 days) in the app data folder; warnings/errors are sent to the connection log in Threadflo. |

Not in this version (by design, not faked): ODBC/database access (reports
`odbc_unavailable`), printing full invoices/documents from Threadflo (reports
`not_supported`; test pages work), Success ERP data exchange (connection check only).

## Layout

```
src-tauri/
  src/main.rs          tray, autostart, single-instance, updater, window commands
  src/worker.rs        heartbeat, long-poll, per-printer workers, ERP executor, outbox, crash recovery
  src/cloud.rs         Threadflo API client (pair, token, heartbeat, poll, reports, logs)
  src/printers/        discovery + raw printing (windows.rs: winspool FFI; unix.rs: CUPS)
  src/erp.rs           local_http / folder_* instruction executor with network guard
  src/store.rs         encrypted queue (AES-256-GCM) on top of engine::journal
  src/secrets.rs       OS keychain (device secret, queue key)
  src/config.rs        non-secret local settings (bridge.json)
  src/model.rs         API wire types
  src/engine/          dependency-free core: label rendering, journal, netguard, backoff
ui/                    pairing + status window (plain HTML/CSS/JS, Threadflo styling)
```

## Build

Prerequisites: Rust 1.80+, the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/)
(WebView2 on Windows), and the Tauri CLI: `cargo install tauri-cli --version "^2"`.

```bash
cd bridge-agent/src-tauri
cargo tauri dev                      # run against https://print.threadflo.in
THREADFLO_BRIDGE_SERVER=http://print.localhost:3000 cargo tauri dev   # against local Next.js
cargo tauri build                    # NSIS installer on Windows, .dmg on macOS
```

Engine tests need no crates and run anywhere:

```bash
cd bridge-agent/src-tauri/src/engine
rustc --edition 2021 --test mod.rs -o /tmp/bridge-engine-tests && /tmp/bridge-engine-tests
```

### Before the first release

1. `cargo tauri signer generate -w ~/.tauri/threadflo-bridge.key` and put the public key in
   `tauri.conf.json → plugins.updater.pubkey`. Keep the private key in CI secrets
   (`TAURI_SIGNING_PRIVATE_KEY`).
2. Host update manifests at the `endpoints` URL (or change it).
3. Code-sign the Windows installer (an EV certificate avoids SmartScreen warnings).
4. Set `NEXT_PUBLIC_BRIDGE_WINDOWS_URL` so print.threadflo.in/download links to the installer.

> This code was written in an environment without access to crates.io, so the
> Tauri app itself has been syntax-checked (`rustfmt`) and reviewed but not yet
> compiled. The `engine` module is compiled and unit-tested. Expect to fix any
> small API mismatches on the first `cargo tauri build`.
