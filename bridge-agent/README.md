# Threadflo Bridge native engine

The installed Windows application is an Electron desktop shell in
`bridge-desktop/` with this Rust process as a private sidecar. Electron owns the
window, tray, launch-at-login and updater UI. The sidecar owns credentials,
durable queues, printers, TallyPrime transport and communication with Threadflo.
They communicate over bounded JSON lines on stdin/stdout; no local web server is
opened.

```
Threadflo Cloud ⇄ Rust sidecar ⇄ Windows printers / TallyPrime
                         ⇅
                 Electron desktop UI
```

## Implemented

- Device pairing, short-lived access tokens and OS credential storage.
- Heartbeat and long-poll processing with encrypted, durable local journals.
- Windows printer discovery and raw ZPL/TSPL label submission.
- A4/A5 data-only document snapshots rendered through the installed Windows
  printer driver. OS spool acceptance is not proof of physical output.
- Tally XML/HTTP on an allowlisted private target (normally
  `127.0.0.1:9000`), with selected-company GUID verification before requests.
- Sale and purchase voucher writes carrying stable
  `REMOTEID="threadflo-{localId}"`, plus read-back by that identity for
  ambiguous-result reconciliation.
- Crash/timeout safety: a started non-idempotent ERP write is never silently
  resent; an uncertain print submission also stops for review.

ODBC and Success ERP data exchange are not implemented in this release.

## Layout

```
src-tauri/src/desktop.rs   bounded Electron sidecar protocol
src-tauri/src/worker.rs    heartbeat, polling, queues, diagnostics, recovery
src-tauri/src/cloud.rs     authenticated Threadflo API client
src-tauri/src/printers/    Windows spooler and non-Windows development adapters
src-tauri/src/erp.rs       guarded local HTTP and folder instructions
src-tauri/src/store.rs     encrypted durable queue
src-tauri/src/secrets.rs   OS credential storage
src-tauri/src/engine/      label/document rendering, journal, network guard
```

The retained Tauri configuration is not the shipped desktop shell. The Windows
installer is built from `bridge-desktop/package.json` and embeds the release
Rust executable as `engine/threadflo-bridge.exe`.

## Development and verification

```sh
cd bridge-agent/src-tauri
cargo test --locked
cargo build --locked

cd ../../bridge-desktop
npm test
npm run test:ui
npm run test:electron
```

On a Windows x64 build host, run `bridge-desktop/build-windows.ps1`. It builds
the x64 MSVC sidecar, runs the Bridge tests, packages an NSIS installer and
creates SHA-256 checksum output. Do not put a macOS binary in a Windows package.

## Acceptance and release status

The implementation is ready for an isolated Windows/Tally acceptance pass, but
that pass remains required. Use a disposable Tally company and a staging
Threadflo business. Verify a real sale, purchase, read-back, timeout/restart,
company-GUID mismatch, printer output and physical document formatting.

Production release additionally requires Windows code signing, SmartScreen and
upgrade/rollback testing, a signed update feed, dependency review, and explicit
approval of the required database migrations and production configuration.
