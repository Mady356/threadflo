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
- Capture existing-shop masters, full voucher history, balances, bills and stock/location evidence in a reviewed snapshot; reconcile original vouchers and explicitly link existing masters without replaying financial effects. See [shop import](SHOP_IMPORT.md).
- Automatically post customer collections, supplier payments, refunds and sales/purchase returns using canonical records and durable identities; read customer receipts back without duplicating existing money.
- Build sales and purchase voucher requests with a Threadflo REMOTEID.
- Read back imported identities using Tally's persisted RemoteGUID and provide
  ambiguous-write reconciliation controls. Live checks located the original
  sale and purchase once each, including after repeated requests. See the
  [21 October acceptance results](ACCEPTANCE_2026-10-21.md).
- Reject automatic resend of timed-out, interrupted, incomplete or oversized
  non-idempotent financial writes.
- Export an existing posted purchase with canonical invoice validation, a fresh
  company-fenced absence check, explicit owner/admin confirmation and a durable
  export identity. Repeated requests return the original job.
- Display desktop/engine versions, server environment, device, Windows, Tally,
  company/GUID and heartbeat diagnostics without exposing secrets.

ODBC, Success ERP exchange, and additional accounting providers are outside
this release scope.

## Guided desktop setup

The desktop starts with a pairing-code-only screen. After pairing, ERP
Connections guides company selection, customer/supplier/product review and
accounting mappings, then returns directly to the connected company card.
Printers & Queue and ERP Connections are the only main navigation items.
The renderer uses the Purchase palette and fonts; technical reconciliation
controls remain under Connection details → Diagnostics & reconciliation.

Deploy migration `070_bridge_guided_setup.sql` with the server update before
testing this flow on the Windows VM. It adds atomic, replay-safe master
creation and reuse of previously approved, unchanged source identities.
Names alone never trigger an automatic match. New products are draft masters;
setup does not import opening stock, balances or historical transactions.

The authenticated Threadflo pairing page binds the active store through a
validated inventory location. Desktop requests cannot choose a store. Existing
automation bindings remain immutable; an older device with neither a location
nor an existing binding may proceed only when its business has one store.
Ambiguous or changed context stops setup and requires pairing again from the
intended Threadflo store. No branch picker is shown.

The final Connect action confirms the required ledger choices, approves the
reviewed identity baseline and enables automation for future confirmed sales
and newly posted purchases. Migration 071 captures each purchase posting in a
durable queue within the same transaction. The paired computer's regular poll
performs a fresh Tally identity read, then exports an eligible purchase without
an additional browser click. Unmapped or uncertain purchases stop for review.
The posted purchase screen reads the saved status automatically; manual review
shares the same export key. Existing purchases are not backfilled.
Uncertain outcomes require a state refresh before another submission. Existing
voucher fencing, reconciliation and duplicate protections remain in force.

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

## Acceptance status

The [24 October shop acceptance](ACCEPTANCE_SHOP_IMPORT_2026-10-24.md) records the 0.5.0 upgrade, full native read, reconciliation and replay results. The [23 October financial acceptance](ACCEPTANCE_2026-10-23.md) records customer collections, supplier payments, refunds and returns. Windows installer CI passed. The actual shop component was also checked in a read-only browser harness backed by the real approved data, including bill/stock details and phone-width rendering.

The [21 October live acceptance](ACCEPTANCE_2026-10-21.md) enabled automation,
verified the original sale and purchase without duplicates, checked company
fencing and matching stock, produced a correct virtual PDF, and preserved both
original vouchers after a full process restart. Windows CI passed, and the user
installed 0.3.0 on the Server 2025 VM with pairing and automation preserved.
Post-upgrade reads again found each original voucher once and stock of one piece.
PR #10 is merged to main; the acceptance record distinguishes VM, server and
remaining release checks. The owner has no signing certificate, so the installer
remains a development build. See [the signing handoff](CODE_SIGNING.md).

Automated tests and simulated renderer fixtures do not certify TallyPrime,
Windows drivers or physical printers. The owner authorized the existing Azure
Windows Server 2025 VM and named fake business/company for these checks.
Results on that VM do not certify other Windows versions or physical printers.
The checklist is in
[`docs/BRIDGE_DESKTOP_IMPLEMENTATION.md`](../BRIDGE_DESKTOP_IMPLEMENTATION.md).

## Production release gates

- Complete the remaining version/platform, representative-shop and physical-printer acceptance gates in [implementation status](IMPLEMENTATION_STATUS.md).
- Review and explicitly deploy required migrations to staging, then production.
- Code-sign the sidecar and installer; verify SmartScreen, update, rollback and
  clean-install behavior.
- Confirm production server/update configuration and dependency review.
- Obtain business approval for live accounting and physical print validation.

No migration or production deployment is performed by build/test commands.
