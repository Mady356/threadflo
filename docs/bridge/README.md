# Threadflo Bridge

Threadflo Bridge connects the Threadflo cloud application to hardware and
TallyPrime on a Windows computer. Normal operational workflows remain in
Threadflo; Bridge is the local execution boundary.

## Current architecture

```
Threadflo web app / API
          │ authenticated HTTPS heartbeat, poll and reports
          ▼
Rust sidecar (`bridge-agent/src-tauri`)
          │ private bounded stdin/stdout protocol
          ▼
Electron shell (`bridge-desktop`)

Rust sidecar ── Windows spooler ── label and document printers
Rust sidecar ── XML/HTTP ───────── TallyPrime on localhost:9000
```

The Electron renderer is local, sandboxed and has no Node or network access. A
narrow preload API calls the Rust sidecar. The browser application never calls
localhost Tally or printers directly. Cloud services, tenant fencing and job
claims live under `app/api/bridge`, `lib/bridge` and the Bridge migrations.

The old Tauri UI is not the packaged desktop architecture. Tauri configuration
files remain with the Rust crate, while the released installer is Electron plus
the Rust engine.

## Implemented scope

- Pair/revoke a Windows device and run Bridge from the system tray.
- Discover Windows printers; print ZPL/TSPL labels and A4/A5 data-only document
  snapshots through a compatible installed driver.
- Persist claimed jobs, submission intent, progress and unsent results in an
  encrypted local queue.
- Discover and pin a Tally company by name and GUID.
- Read Tally ledgers, parties, stock items and receipt evidence.
- Write supported sales and purchase vouchers with stable Threadflo REMOTEIDs.
- Read sales/purchases back by REMOTEID after an ambiguous write:
  zero matches permits only an explicit retry, one exact match links the job,
  and multiple/conflicting matches stop for review.
- Reject automatic resend of timed-out, interrupted, incomplete or oversized
  non-idempotent financial writes.
- Display desktop/engine versions, server environment, device, Windows, Tally,
  company/GUID and heartbeat diagnostics without exposing secrets.

ODBC, Success ERP exchange, and additional accounting providers are outside
this release scope.

## Verification

```sh
npm run test:bridge
node scripts/bridge-automation-tests.mjs
cargo test --locked --manifest-path bridge-agent/src-tauri/Cargo.toml
npm --prefix bridge-desktop test
npm --prefix bridge-desktop run test:ui
npm --prefix bridge-desktop run test:electron
```

On Windows x64, `bridge-desktop/build-windows.ps1` is the authoritative
development packaging command. `.github/workflows/bridge-windows.yml` runs for
relevant pull requests and Bridge changes on `main`, packages NSIS x64, and
uploads installer SHA-256 checksums.

## Acceptance pending

Automated tests and simulated renderer fixtures do not certify TallyPrime,
Windows drivers or physical printers. Acceptance must use an isolated Windows
10/11 x64 VM or computer, a disposable Tally company, staging Threadflo data and
test printers. The checklist is in
[`docs/BRIDGE_DESKTOP_IMPLEMENTATION.md`](../BRIDGE_DESKTOP_IMPLEMENTATION.md).

## Production release gates

- Complete and record isolated Windows/Tally acceptance.
- Review and explicitly deploy required migrations to staging, then production.
- Code-sign the sidecar and installer; verify SmartScreen, update, rollback and
  clean-install behavior.
- Confirm production server/update configuration and dependency review.
- Obtain business approval for live accounting and physical print validation.

No migration or production deployment is performed by build/test commands.
